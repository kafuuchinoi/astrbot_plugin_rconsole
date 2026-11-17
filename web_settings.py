from astrbot.api import logger
from astrbot.api.web import error_response, json_response, request


def is_secret(key: str) -> bool:
    return ("cookie" in key.lower() and not key.endswith("Path")) or key in {
        "biliSessData", "aiApiKey",
    }


def valid_value(key: str, value: object, kind: str) -> bool:
    if kind == "bool":
        return type(value) is bool
    if kind == "int":
        if type(value) is not int or abs(value) > 2**53 - 1:
            return False
        return key not in {"queueConcurrency", "videoDownloadConcurrency"} or value > 0
    if kind == "list":
        return isinstance(value, list) and all(isinstance(item, str) for item in value)
    return isinstance(value, str)


class WebSettings:
    def __init__(self, context, config, schema, platforms, save, scan_node=None):
        self.config = config
        self.schema = schema
        self.platforms = platforms
        self.save = save
        self.scan_node = scan_node
        route = "/astrbot_plugin_rconsole/settings"
        context.register_web_api(route, self.get_settings, ["GET"], "读取 R 插件设置")
        context.register_web_api(route, self.update_settings, ["POST"], "保存 R 插件设置")
        if scan_node is not None:
            context.register_web_api(
                "/astrbot_plugin_rconsole/node_scan",
                self.handle_scan_node,
                ["GET", "POST"],
                "扫描 Node.js 可执行文件",
            )

    def fields(self) -> list[dict]:
        fields = []
        for key, definition in self.schema.items():
            current = self.config.get(key, definition["default"])
            field = {
                "key": key, "label": definition["description"],
                "type": definition["type"], "hint": definition.get("hint", ""),
                "secret": is_secret(key),
            }
            if field["secret"]:
                field["configured"] = bool(current)
            else:
                field["value"] = current
            fields.append(field)
        return fields

    async def handle_scan_node(self):
        if not request.username:
            return error_response("请登录 AstrBot 后再打开配置页", status_code=401)
        if self.scan_node is None:
            return error_response("当前实例未启用 Node.js 扫描功能", status_code=501)
        return json_response(
            await self.scan_node(),
            headers={"Cache-Control": "no-store"},
        )

    async def get_settings(self):
        if not request.username:
            return error_response("请登录 AstrBot 后再打开配置页", status_code=401)
        return json_response(
            {"fields": self.fields(), "platforms": self.platforms},
            headers={"Cache-Control": "no-store"},
        )

    async def update_settings(self):
        if not request.username:
            return error_response("请登录 AstrBot 后再打开配置页", status_code=401)
        payload = await request.json(default={})
        if isinstance(payload, dict) and payload.get("action") == "scan_node":
            return await self.handle_scan_node()
        changes = payload.get("changes") if isinstance(payload, dict) else None
        if not isinstance(changes, dict) or not changes:
            return error_response("请选择要修改的设置", status_code=400)
        for key, value in changes.items():
            definition = self.schema.get(key)
            if definition is None:
                return error_response("提交包含未知的设置项", status_code=400)
            if not valid_value(key, value, definition["type"]):
                return error_response(f"设置值无效：{definition['description']}", status_code=400)

        try:
            await self.save(changes)
        except OSError:
            logger.warning("R 插件网页配置写入失败")
            return error_response("保存失败，请检查 AstrBot 配置目录的写入权限", status_code=500)
        return json_response(
            {
                "fields": self.fields(),
                "reload": bool({"nodeExecutable", "autoclearTrashtime"} & changes.keys()),
            },
            headers={"Cache-Control": "no-store"},
        )
