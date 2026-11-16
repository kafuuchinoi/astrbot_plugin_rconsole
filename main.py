import asyncio
import base64
import json
import re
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
            WebSettings(context, config, CONFIG_SCHEMA, PLATFORMS, self.save_options)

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
                logger.warning("R 插件引擎尚未就绪 (%s)，请检查 Node.js 和 npm ci", type(error).__name__)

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
                logger.warning("R 插件运行异常 (%s)", type(error).__name__)
                await event.send(MessageChain().message(
                    "R 插件运行失败，请确认已在插件的 engine 目录执行 npm ci，并检查 Node.js 配置。"
                ))
                event.stop_event()

    async def start_worker(self):
        if self.process and self.process.returncode is None:
            return
        self.directory.mkdir(parents=True, exist_ok=True)
        self.process = await asyncio.create_subprocess_exec(
            self.config.get("nodeExecutable") or "node",
            str(ENGINE / "worker.js"),
            cwd=self.directory,
            stdin=asyncio.subprocess.PIPE,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.DEVNULL,
            limit=64 * 1024 * 1024,
        )
        async with asyncio.timeout(30):
            if (await self.read_frame()).get("kind") != "ready":
                raise RuntimeError("R 插件引擎启动失败")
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
                            data["file"] = self.onebot_path(media)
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
