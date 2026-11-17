import asyncio
import base64
import json
import os
import re
import shutil
from pathlib import Path
from urllib.parse import unquote, urlsplit

from astrbot.api import AstrBotConfig, logger
from astrbot.api.event import AstrMessageEvent, MessageChain, filter
from astrbot.api.star import Context, Star, StarTools

try:
    from .web_settings import WebSettings
except ModuleNotFoundError as exc:
    if exc.name != "astrbot.api.web":
        raise
    WebSettings = None

ROOT = Path(__file__).resolve().parent
ENGINE = ROOT / "engine"
RULES = [
    (re.compile(rule["reg"], re.ASCII), rule)
    for rule in json.loads((ROOT / "rules.json").read_text(encoding="utf-8"))
]
CONFIG_SCHEMA = json.loads((ROOT / "_conf_schema.json").read_text(encoding="utf-8"))
PLATFORMS = json.loads((ENGINE / "constants" / "platforms.json").read_text(encoding="utf-8"))
RESOLVER_NAMES = {platform["id"]: platform["blacklist"] for platform in PLATFORMS}
OPTION_KEYS = CONFIG_SCHEMA.keys() - {"nodeExecutable", "onebotMediaPath"}
READ_ACTIONS = {
    "get_msg", "get_group_msg_history", "get_group_file_url",
    "get_login_info", "get_status", "get_version_info",
}
SEND_ACTIONS = {"send_group_msg", "send_private_msg"}
NODE_MIN_MAJOR = 22
NODE_VERSION_RE = re.compile(r"^v?(\d+)\.(\d+)\.(\d+)")
REQUIRED_PACKAGES = (
    "node-schedule",
    "yaml",
    "playwright",
    "axios",
    "art-template",
)


def worker_env(executable: str) -> dict[str, str]:
    env = os.environ.copy()
    try:
        node_dir = str(Path(executable).parent)
    except OSError:
        node_dir = ""
    if node_dir and node_dir != ".":
        current_path = env.get("PATH", "")
        entries = [p for p in current_path.split(os.pathsep) if p]
        if node_dir not in entries:
            env["PATH"] = node_dir + (os.pathsep + current_path if current_path else "")
    return env


def engine_deps_ready() -> bool:
    node_modules = ENGINE / "node_modules"
    return all((node_modules / pkg).is_dir() for pkg in REQUIRED_PACKAGES)


def find_npm_command(executable: str, env: dict[str, str]) -> list[str] | None:
    node_path = Path(executable)
    node_dir = node_path.parent
    for npm_cli in (
        node_dir / "node_modules" / "npm" / "bin" / "npm-cli.js",
        node_dir.parent / "lib" / "node_modules" / "npm" / "bin" / "npm-cli.js",
        node_dir.parent / "libexec" / "lib" / "node_modules" / "npm" / "bin" / "npm-cli.js",
    ):
        try:
            if npm_cli.is_file():
                return [executable, str(npm_cli)]
        except OSError:
            pass
    for name in (("npm.cmd", "npm.exe", "npm") if os.name == "nt" else ("npm",)):
        candidate = node_dir / name
        try:
            if candidate.is_file():
                if os.name == "nt" and candidate.suffix.lower() in {".cmd", ".bat"}:
                    return [os.environ.get("COMSPEC", "cmd.exe"), "/d", "/s", "/c", str(candidate)]
                return [str(candidate)]
        except OSError:
            pass
    which_npm = shutil.which("npm", path=env.get("PATH"))
    if which_npm:
        if os.name == "nt" and which_npm.lower().endswith((".cmd", ".bat")):
            return [os.environ.get("COMSPEC", "cmd.exe"), "/d", "/s", "/c", which_npm]
        return [which_npm]
    return None


async def ensure_engine_dependencies(executable: str) -> None:
    if engine_deps_ready():
        return
    env = worker_env(executable)
    npm_cmd = find_npm_command(executable, env)
    if not npm_cmd:
        raise RuntimeError(f"engine/node_modules 未安装且未找到 npm（Node.js: {executable}）")
    logger.info("检测到 R 插件 engine 依赖尚未安装，正在自动执行 npm ci（首次启动可能需要 1~3 分钟）…")
    process = await asyncio.create_subprocess_exec(
        *npm_cmd,
        "ci",
        "--no-audit",
        "--no-fund",
        cwd=ENGINE,
        env=env,
        stdin=asyncio.subprocess.DEVNULL,
        stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.PIPE,
    )
    try:
        async with asyncio.timeout(300):
            stdout, stderr = await process.communicate()
    except (TimeoutError, asyncio.CancelledError):
        try:
            process.kill()
        except ProcessLookupError:
            pass
        await process.wait()
        raise
    if process.returncode != 0 or not engine_deps_ready():
        err_text = (stderr or stdout).decode("utf-8", errors="ignore").strip()
        last_line = err_text.splitlines()[-1] if err_text else f"exit code {process.returncode}"
        raise RuntimeError(f"自动执行 npm ci 失败: {last_line}")
    logger.info("R 插件 engine 依赖自动安装完成")


def normalize_node_path(executable: str) -> str | None:
    text = executable.strip()
    if not text:
        return None
    has_sep = os.sep in text or (os.altsep and os.altsep in text)
    target = text if (os.path.isabs(text) or has_sep) else shutil.which(text)
    if not target:
        return None
    path = Path(target).expanduser()
    try:
        if not path.is_file():
            return None
        if os.name == "nt":
            if path.stat().st_size == 0:
                return None
        elif not os.access(path, os.X_OK):
            return None
        return str(path.resolve()) if os.name == "nt" else os.path.abspath(path)
    except OSError:
        return None


def candidate_node_paths(configured: str = "") -> list[str]:
    names = ("node.exe", "node") if os.name == "nt" else ("node", "nodejs")
    raw: list[str] = []

    def add(value: str | Path | None):
        if value:
            text = str(value).strip()
            if text:
                raw.append(text)

    def add_glob(base: str | Path | None, pattern: str):
        if not base:
            return
        try:
            matches = sorted(Path(base).expanduser().glob(pattern), reverse=True)
        except OSError:
            return
        for item in matches:
            add(item)

    if configured:
        add(configured)
        add(shutil.which(configured))
    for name in names:
        add(shutil.which(name))

    for entry in os.environ.get("PATH", "").split(os.pathsep):
        entry = entry.strip().strip('"')
        if entry:
            for name in names:
                add(Path(entry) / name)

    for env_key in ("NVM_BIN", "NVM_SYMLINK", "FNM_MULTISHELL_PATH"):
        env_val = os.environ.get(env_key)
        if env_val:
            for name in names:
                add(Path(env_val) / name)
                add(Path(env_val) / "bin" / name)

    for nvm_env in ("NVM_DIR", "NVM_HOME"):
        nvm_dir = os.environ.get(nvm_env)
        if nvm_dir:
            for name in names:
                add_glob(nvm_dir, f"versions/node/*/bin/{name}")
                add_glob(nvm_dir, f"*/bin/{name}")
                add_glob(nvm_dir, f"*/{name}")

    fnm_dir = os.environ.get("FNM_DIR")
    if fnm_dir:
        for name in names:
            add_glob(fnm_dir, f"node-versions/*/installation/bin/{name}")
            add_glob(fnm_dir, f"node-versions/*/installation/{name}")

    volta_home = os.environ.get("VOLTA_HOME")
    if volta_home:
        for name in names:
            add(Path(volta_home) / "bin" / name)
            add_glob(volta_home, f"tools/image/node/*/bin/{name}")
            add_glob(volta_home, f"tools/image/node/*/{name}")

    conda_prefix = os.environ.get("CONDA_PREFIX")
    if conda_prefix:
        for name in names:
            add(Path(conda_prefix) / "bin" / name)
            add(Path(conda_prefix) / name)
            add(Path(conda_prefix) / "Library" / "bin" / name)

    homes: list[Path] = []
    try:
        homes.append(Path.home())
    except RuntimeError:
        pass
    if os.name != "nt":
        homes.append(Path("/root"))
        try:
            homes.extend(sorted(Path("/home").iterdir()))
        except OSError:
            pass

    for home in homes:
        for name in names:
            add_glob(home, f".nvm/versions/node/*/bin/{name}")
            add_glob(home, f".local/share/fnm/node-versions/*/installation/bin/{name}")
            add_glob(home, f".fnm/node-versions/*/installation/bin/{name}")
            add_glob(home, f"Library/Application Support/fnm/node-versions/*/installation/bin/{name}")
            add(home / ".volta" / "bin" / name)
            add_glob(home, f".volta/tools/image/node/*/bin/{name}")
            add_glob(home, f".asdf/installs/nodejs/*/bin/{name}")
            add_glob(home, f".local/share/mise/installs/node/*/bin/{name}")
            add_glob(home, f".local/share/pnpm/nodejs/*/bin/{name}")
            add_glob(home, f"Library/pnpm/nodejs/*/bin/{name}")
            add_glob(home, f".nodenv/versions/*/bin/{name}")
            add_glob(home, f"n/versions/node/*/bin/{name}")
            add_glob(home, f"scoop/apps/nodejs*/current/{name}")

    if os.name == "nt":
        for env_key in ("ProgramW6432", "ProgramFiles", "ProgramFiles(x86)", "LOCALAPPDATA", "APPDATA", "ProgramData"):
            base = os.environ.get(env_key)
            if not base:
                continue
            add(Path(base) / "nodejs" / "node.exe")
            add(Path(base) / "Programs" / "nodejs" / "node.exe")
            add(Path(base) / "Volta" / "bin" / "node.exe")
            add_glob(base, "nvm/*/node.exe")
            add_glob(base, "fnm/node-versions/*/installation/node.exe")
            add_glob(base, "pnpm/nodejs/*/node.exe")
            add_glob(base, "chocolatey/lib/nodejs*/tools/node.exe")
    else:
        for directory in ("/usr/local/bin", "/opt/homebrew/bin", "/usr/bin", "/bin", "/snap/bin"):
            for name in names:
                add(Path(directory) / name)
        for name in names:
            add_glob("/opt/homebrew/opt", f"node*/bin/{name}")
            add_glob("/usr/local/opt", f"node*/bin/{name}")
            add_glob("/usr/local/n/versions/node", f"*/bin/{name}")
            add_glob("/usr/local/nvm/versions/node", f"*/bin/{name}")
            add_glob("/opt/nvm/versions/node", f"*/bin/{name}")
            add_glob("/www/server/nodejs", f"*/bin/{name}")
            add_glob("/www/server/nvm/versions/node", f"*/bin/{name}")
            add_glob("/opt/1panel/runtime/node", f"*/bin/{name}")
            add_glob("/opt", f"node*/bin/{name}")
            add_glob("/usr/local", f"node*/bin/{name}")

    seen: set[str] = set()
    candidates: list[str] = []
    for item in raw:
        normalized = normalize_node_path(item)
        if not normalized:
            continue
        key = normalized.lower() if os.name == "nt" else normalized
        if key in seen:
            continue
        seen.add(key)
        if os.name != "nt":
            real = os.path.realpath(normalized)
            if os.path.basename(real) in {"node", "nodejs"}:
                if real in seen:
                    continue
                seen.add(real)
        candidates.append(normalized)
    return candidates


async def probe_node(executable: str) -> dict | None:
    target = normalize_node_path(executable)
    if not target:
        return None
    try:
        process = await asyncio.create_subprocess_exec(
            target,
            "-p",
            "process.versions.node",
            stdin=asyncio.subprocess.DEVNULL,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.DEVNULL,
        )
    except OSError:
        return None
    try:
        async with asyncio.timeout(3):
            stdout, _ = await process.communicate()
    except (TimeoutError, asyncio.CancelledError):
        try:
            process.kill()
        except ProcessLookupError:
            pass
        await process.wait()
        return None
    if process.returncode != 0:
        return None
    lines = stdout.decode("utf-8", errors="ignore").strip().splitlines()
    if not lines:
        return None
    match = NODE_VERSION_RE.match(lines[-1].strip())
    if not match:
        return None
    major, minor, patch = int(match.group(1)), int(match.group(2)), int(match.group(3))
    return {
        "path": target,
        "version": f"{major}.{minor}.{patch}",
        "major": major,
        "minor": minor,
        "patch": patch,
        "supported": major >= NODE_MIN_MAJOR,
    }


async def scan_node_executables(configured: str = "") -> list[dict]:
    paths = candidate_node_paths(configured)
    if not paths:
        return []
    semaphore = asyncio.Semaphore(8)

    async def check(path: str) -> dict | None:
        async with semaphore:
            return await probe_node(path)

    probed = [item for item in await asyncio.gather(*(check(path) for path in paths)) if item]
    configured_norm = normalize_node_path(configured) if configured else None
    probed.sort(
        key=lambda item: (
            item["supported"],
            item["path"] == configured_norm,
            (item["major"], item["minor"], item["patch"]),
        ),
        reverse=True,
    )
    return [
        {
            "path": item["path"],
            "version": item["version"],
            "major": item["major"],
            "supported": item["supported"],
        }
        for item in probed
    ]


def raw_event(event: AstrMessageEvent) -> dict:
    raw = event.message_obj.raw_message
    return raw if isinstance(raw, dict) else {}


def original_message(event: AstrMessageEvent) -> str:
    raw = raw_event(event).get("message")
    if isinstance(raw, list):
        text = "".join(
            str(item.get("data", {}).get("text", ""))
            for item in raw if item.get("type") == "text"
        ).strip()
        if text:
            return text
        for item in raw:
            if item.get("type") in {"json", "xml"}:
                data = item.get("data", {}).get("data")
                if isinstance(data, str):
                    return data.replace("\\/", "/")
    return event.get_message_str().strip()


def matching_message(event: AstrMessageEvent, *, admin: bool) -> str | None:
    if event.get_platform_name() != "aiocqhttp":
        return None
    for text in dict.fromkeys((original_message(event), event.get_message_str().strip())):
        for pattern, rule in RULES:
            if bool(rule.get("permission") == "master") != admin:
                continue
            if rule["groupOnly"] and not event.get_group_id():
                continue
            if pattern.search(text):
                return text
    return None


class UserRule(filter.CustomFilter):
    def filter(self, event: AstrMessageEvent, cfg: AstrBotConfig) -> bool:
        return matching_message(event, admin=False) is not None


class AdminRule(filter.CustomFilter):
    def filter(self, event: AstrMessageEvent, cfg: AstrBotConfig) -> bool:
        return matching_message(event, admin=True) is not None


class RConsolePlugin(Star):
    def __init__(self, context: Context, config: AstrBotConfig):
        super().__init__(context)
        self.config = config
        self.directory = StarTools.get_data_dir("astrbot_plugin_rconsole").resolve()
        self.process: asyncio.subprocess.Process | None = None
        self.lock = asyncio.Lock()
        self.config_lock = asyncio.Lock()
        self.recalls: set[asyncio.Task] = set()
        if WebSettings is not None:
            WebSettings(
                context, config, CONFIG_SCHEMA, PLATFORMS,
                self.save_options, self.scan_node,
            )

    async def scan_node(self) -> dict:
        configured = str(self.config.get("nodeExecutable") or "").strip()
        candidates = await scan_node_executables(configured)
        best = next((item for item in candidates if item["supported"]), None)
        return {"candidates": candidates, "best": best}

    async def resolve_node_executable(self) -> str:
        configured = str(self.config.get("nodeExecutable") or "").strip()
        if configured and configured != "node":
            info = await probe_node(configured)
            if info and info["supported"]:
                return configured
        elif configured in {"", "node"}:
            info = await probe_node("node")
            if info and info["supported"]:
                best_path = info["path"]
                if self.config.get("nodeExecutable") != best_path:
                    try:
                        await self.save_options({"nodeExecutable": best_path})
                    except OSError:
                        logger.warning("R 插件保存自动扫描的 Node.js 路径失败")
                logger.info("R 插件已自动识别 Node.js v%s: %s", info["version"], best_path)
                return best_path

        candidates = await scan_node_executables(configured)
        best = next((item for item in candidates if item["supported"]), None)
        if best:
            best_path = best["path"]
            if self.config.get("nodeExecutable") != best_path:
                try:
                    await self.save_options({"nodeExecutable": best_path})
                except OSError:
                    logger.warning("R 插件保存自动扫描的 Node.js 路径失败")
            logger.info("R 插件已自动扫描并选用 Node.js v%s: %s", best["version"], best_path)
            return best_path
        if candidates:
            logger.warning(
                "R 插件仅扫描到低版本 Node.js v%s (%s)，需要 Node.js %d+",
                candidates[0]["version"],
                candidates[0]["path"],
                NODE_MIN_MAJOR,
            )
        return configured or "node"

    async def save_options(self, changes: dict) -> None:
        async with self.config_lock:
            previous = {key: self.config[key] for key in changes if key in self.config}
            self.config.update(changes)
            try:
                await asyncio.to_thread(self.config.save_config)
            except OSError:
                for key, value in changes.items():
                    if self.config.get(key) != value:
                        continue
                    if key in previous:
                        self.config[key] = previous[key]
                    else:
                        self.config.pop(key, None)
                raise

    def engine_options(self) -> dict:
        return {key: self.config[key] for key in OPTION_KEYS if key in self.config}

    async def initialize(self):
        async with self.lock:
            try:
                await self.start_worker()
            except (OSError, ValueError, RuntimeError, TimeoutError) as error:
                await self.stop_worker()
                logger.warning("R 插件引擎尚未就绪 (%s: %s)，请检查 Node.js 和 npm ci", type(error).__name__, error)

    @filter.custom_filter(UserRule)
    async def handle_user(self, event: AstrMessageEvent):
        await self.handle(event, admin=False)

    @filter.permission_type(filter.PermissionType.ADMIN)
    @filter.custom_filter(AdminRule)
    async def handle_admin(self, event: AstrMessageEvent):
        await self.handle(event, admin=True)

    def rule_enabled(self, rule: dict, group: str | None) -> bool:
        if rule.get("link"):
            blacklist = self.config.get("globalBlackList") or []
            return bool(group or self.config.get("privateResolve")) and (
                RESOLVER_NAMES.get(rule["fnc"]) not in blacklist
            )
        if rule["fnc"] in {"pickSong", "playSong"}:
            return bool(self.config.get("useNeteaseSongRequest"))
        return True

    async def handle(self, event: AstrMessageEvent, *, admin: bool):
        msg = matching_message(event, admin=admin)
        if msg is None:
            return
        group = event.get_group_id()
        if not any(
            self.rule_enabled(rule, group)
            for pattern, rule in RULES
            if (rule.get("permission") == "master") == admin
            and (group or not rule["groupOnly"])
            and pattern.search(msg)
        ):
            return
        raw = raw_event(event)
        raw_segments = raw.get("message", [])
        reply_id = next(
            (item.get("data", {}).get("id") for item in raw_segments if item.get("type") == "reply"),
            None,
        ) if isinstance(raw_segments, list) else None
        payload = {
            "msg": msg,
            "user_id": str(event.get_sender_id()),
            "group_id": str(group) if group else None,
            "self_id": str(event.get_self_id()),
            "message_id": raw.get("message_id", event.message_obj.message_id),
            "isMaster": event.is_admin(),
            "sender": raw.get("sender") or {"nickname": event.get_sender_name()},
            "message": [{"type": "reply", "id": reply_id}] if reply_id else [],
        }
        if reply_id:
            payload["reply_id"] = reply_id
        # Only the matched handlers may execute. In particular, the user route
        # cannot execute an administrative rule embedded in a share message.
        async with self.lock:
            try:
                await self.start_worker()
                async with asyncio.timeout(600):
                    result = await self.dispatch(event, payload, self.engine_options(), admin)
                changes = result.get("changes", {})
                if changes:
                    await self.save_options({key: value for key, value in changes.items() if key in OPTION_KEYS})
                if result.get("busy"):
                    await event.send(MessageChain().message("R 插件正在自动清理缓存，请稍后重试。"))
                    event.stop_event()
                elif result.get("failed"):
                    await event.send(MessageChain().message("R 插件执行失败，请检查相关平台配置和依赖。"))
                    event.stop_event()
                elif result.get("handled"):
                    event.stop_event()
            except asyncio.CancelledError:
                await self.stop_worker()
                raise
            except (OSError, ValueError, RuntimeError, TimeoutError) as error:
                await self.stop_worker()
                logger.warning("R 插件运行异常 (%s: %s)", type(error).__name__, error)
                await event.send(MessageChain().message(
                    "R 插件运行失败，请确认已在插件的 engine 目录执行 npm ci，并检查 Node.js 配置。"
                ))
                event.stop_event()

    async def drain_stderr(self, stream: asyncio.StreamReader):
        try:
            while line := await stream.readline():
                text = line.decode("utf-8", errors="ignore").strip()
                if text and ("[R插件]" in text or "Error" in text or "失败" in text or "报错" in text):
                    logger.warning("%s", text[:300])
        except Exception:
            pass

    async def start_worker(self):
        if self.process and self.process.returncode is None:
            return
        self.directory.mkdir(parents=True, exist_ok=True)
        executable = await self.resolve_node_executable()
        await ensure_engine_dependencies(executable)
        self.process = await asyncio.create_subprocess_exec(
            executable,
            str(ENGINE / "worker.js"),
            cwd=self.directory,
            env=worker_env(executable),
            stdin=asyncio.subprocess.PIPE,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.PIPE,
            limit=64 * 1024 * 1024,
        )
        try:
            async with asyncio.timeout(30):
                if (await self.read_frame()).get("kind") != "ready":
                    raise RuntimeError("R 插件引擎启动失败")
        except Exception as error:
            stderr_text = ""
            if self.process and self.process.stderr:
                try:
                    async with asyncio.timeout(1):
                        stderr_bytes = await self.process.stderr.read(4096)
                        stderr_text = stderr_bytes.decode("utf-8", errors="ignore").strip()
                except Exception:
                    pass
            if stderr_text:
                lines = [line.strip() for line in stderr_text.splitlines() if line.strip()]
                detail = next((line for line in lines if "Error:" in line or "ERR_" in line), lines[-1])
                raise RuntimeError(f"R 插件引擎启动失败: {detail}") from error
            raise
        if self.process.stderr:
            task = asyncio.create_task(self.drain_stderr(self.process.stderr))
            self.recalls.add(task)
            task.add_done_callback(self.recalls.discard)
        await self.write_frame({"kind": "configure", "config": self.engine_options()})

    async def read_frame(self) -> dict:
        line = await self.process.stdout.readline()
        if not line:
            raise RuntimeError("R 插件引擎已停止")
        return json.loads(line)

    async def write_frame(self, frame: dict):
        self.process.stdin.write(json.dumps(frame, ensure_ascii=False).encode("utf-8") + b"\n")
        await self.process.stdin.drain()

    async def dispatch(self, event, payload, options, admin):
        await self.write_frame({
            "kind": "dispatch", "event": payload, "config": options, "admin": admin,
        })
        while True:
            frame = await self.read_frame()
            if frame.get("kind") == "done":
                return frame
            result = {"kind": "result", "id": frame["id"], "ok": True}
            try:
                result["value"] = await self.onebot(event, frame["action"], frame["params"])
            except Exception as error:
                logger.debug("R 插件 OneBot 操作失败 (%s): %s", frame["action"], type(error).__name__)
                result["ok"] = False
            await self.write_frame(result)

    async def onebot(self, event, action, params):
        group = event.get_group_id()
        routing = {"group_id": int(group)} if group else {"user_id": int(event.get_sender_id())}
        suffix = "group" if group else "private"
        raw = raw_event(event)
        self_id = raw.get("self_id")
        recall = 0
        if action == "reply":
            message = params["message"]
            options = params.get("quote")
            if isinstance(options, dict):
                recall = options.get("recallMsg", 0)
            if isinstance(message, dict) and message.get("type") == "node":
                nodes = [
                    {"type": "node", "data": {
                        "nickname": str(node.get("nickname") or event.get_sender_name()),
                        "user_id": str(event.get_sender_id()),
                        "content": await self.segments(node["message"]),
                    }}
                    for node in message["data"]
                ]
                if not nodes:
                    return {"message_id": 1}
                action, params = f"send_{suffix}_forward_msg", {**routing, "messages": nodes}
            else:
                chain = await self.segments(message)
                if not chain:
                    return {"message_id": 1}
                if params.get("quote") is True and raw.get("message_id") is not None:
                    chain.insert(0, {"type": "reply", "data": {"id": str(raw["message_id"])}})
                action, params = f"send_{suffix}_msg", {**routing, "message": chain}
        elif action == "upload":
            path = self.local_file(params["file"])
            action = f"upload_{suffix}_file"
            params = {**routing, "file": self.onebot_path(path), "name": path.name}
        elif action in SEND_ACTIONS:
            if action == "send_group_msg":
                if not group:
                    raise ValueError("缺少群会话")
                target = {"group_id": int(group)}
            else:
                target = {"user_id": int(event.get_sender_id())}
            params = {**target, "message": await self.segments(params["message"])}
        elif action in READ_ACTIONS:
            if action in {"get_group_msg_history", "get_group_file_url"}:
                if not group:
                    raise ValueError("缺少群会话")
                params["group_id"] = int(group)
        else:
            raise ValueError("未支持的 OneBot 操作")
        if self_id is not None:
            params["self_id"] = self_id
        try:
            async with asyncio.timeout(90):
                result = await event.bot.call_action(action, **params)
        except Exception:
            if action not in {"send_group_msg", "send_private_msg"} or not await self.fallback_video_base64(params.get("message")):
                raise
            async with asyncio.timeout(90):
                result = await event.bot.call_action(action, **params)
        if recall and isinstance(result, dict) and result.get("message_id"):
            task = asyncio.create_task(self.recall(event.bot, self_id, result["message_id"], recall))
            self.recalls.add(task)
            task.add_done_callback(self.recalls.discard)
        return result

    async def recall(self, bot, self_id, message_id, seconds):
        await asyncio.sleep(seconds)
        try:
            route = {"self_id": self_id} if self_id is not None else {}
            async with asyncio.timeout(15):
                await bot.call_action("delete_msg", message_id=message_id, **route)
        except Exception as error:
            logger.debug("R 插件撤回消息失败 (%s)", type(error).__name__)

    def local_file(self, value: str) -> Path:
        if value.startswith("file:"):
            parsed = urlsplit(value)
            if parsed.netloc:
                raise ValueError("无效的本地媒体路径")
            value = unquote(parsed.path)
            if re.match(r"^/[A-Za-z]:/", value):
                value = value[1:]
        path = (self.directory / value).resolve(strict=True)
        if not path.is_relative_to(self.directory / "data") or not path.is_file():
            raise ValueError("无效的插件媒体文件")
        return path

    def onebot_path(self, path: Path) -> str:
        remote = self.config.get("onebotMediaPath", "").rstrip("/\\")
        if remote:
            return remote + "/" + path.relative_to(self.directory).as_posix()
        return str(path)

    async def fallback_video_base64(self, message) -> bool:
        if not isinstance(message, list):
            return False
        converted = False
        for seg in message:
            if not isinstance(seg, dict) or seg.get("type") != "video":
                continue
            data = seg.get("data")
            file_val = data.get("file") if isinstance(data, dict) else None
            if not isinstance(file_val, str) or file_val.startswith(("https://", "http://", "base64://")):
                continue
            try:
                media = self.local_file(file_val)
                content = await asyncio.to_thread(media.read_bytes)
                data["file"] = "base64://" + base64.b64encode(content).decode("ascii")
                converted = True
            except Exception:
                pass
        return converted

    async def segments(self, message) -> list[dict]:
        entries = message if isinstance(message, list) else [message]
        result = []
        for item in entries:
            if isinstance(item, list):
                result.extend(await self.segments(item))
            elif isinstance(item, str) and item:
                result.append({"type": "text", "data": {"text": item}})
            elif isinstance(item, dict):
                kind = item["type"]
                data = dict(item.get("data") or {
                    key: value for key, value in item.items() if key != "type"
                })
                if kind in {"image", "record", "video"}:
                    value = data["file"]
                    if not value.startswith(("https://", "http://", "base64://")):
                        media = self.local_file(value)
                        if kind == "video":
                            remote = self.config.get("onebotMediaPath", "").rstrip("/\\")
                            data["file"] = self.onebot_path(media) if remote else media.as_uri()
                        else:
                            content = await asyncio.to_thread(media.read_bytes)
                            data["file"] = "base64://" + base64.b64encode(content).decode("ascii")
                result.append({"type": kind, "data": data})
        return result

    async def stop_worker(self):
        process, self.process = self.process, None
        if process and process.returncode is None:
            try:
                process.kill()
            except ProcessLookupError:
                pass
            await process.wait()

    async def terminate(self):
        async with self.lock:
            await self.stop_worker()
        tasks = tuple(self.recalls)
        for task in tasks:
            task.cancel()
        await asyncio.gather(*tasks, return_exceptions=True)
