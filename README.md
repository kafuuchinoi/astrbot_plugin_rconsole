# R 插件 · AstrBot 移植版

适用于 AstrBot 的 QQ OneBot v11（`aiocqhttp`）适配器，例如 NapCat。移植自 [zhiyu1998/rconsole-plugin](https://github.com/zhiyu1998/rconsole-plugin) 的 `cedc79f`，已同步上游至 `9a8b3ab`，保留上游的木兰宽松许可证第 2 版及 Node.js 解析代码。AstrBot 负责接收消息、管理员鉴权和保存插件配置。

## 安装

1. 在 AstrBot WebUI 的「插件」页选择通过 URL 安装，填入 `https://github.com/koichinoi/astrbot_plugin_rconsole`。也可以从 [最新 Release](https://github.com/koichinoi/astrbot_plugin_rconsole/releases/latest) 下载 `astrbot_plugin_rconsole.zip`，再在 WebUI 上传文件。
2. 在 **AstrBot 实际运行的环境**安装 Node.js 22 或更新版本及 npm。如果 AstrBot 跑在 Docker 里，请在容器或自定义镜像里安装。进入 `data/plugins/astrbot_plugin_rconsole/engine` 后执行：

   ```sh
   npm ci
   npx playwright install chromium
   ```

   Chromium 用于卡片、评论截图和元宝浏览器流程。Linux 若缺少浏览器系统库，可用 `npx playwright install --with-deps chromium`。纯文字帮助可在没有 Chromium 的情况下使用。
3. 将 `ffmpeg` 和 `ffprobe` 放进服务进程的 PATH。按功能另外安装 `yt-dlp`（YouTube）、`tdl`（Telegram，需登录）、`freyr`（Apple Music / Spotify），以及选用的 BBDown、aria2c、wget 或 axel。
4. 在 WebUI 的 R 插件详情页打开「R 插件配置」视图，按所用平台填写 Cookie、API 或代理。插件启动时会自动扫描系统中的 Node.js 22+（支持 PATH、nvm、fnm、Volta、宝塔、1Panel 等常见安装位置）并保存路径，也可在配置页点击「自动扫描」选择版本。点击重载插件后，在 QQ 群发送 `#R帮助` 验证安装。

视频和群文件由 OneBot 端读取。若 AstrBot 和 NapCat 运行在不同容器，请把 AstrBot 的 `data/plugin_data/astrbot_plugin_rconsole` 挂载给 NapCat，并把插件配置中的 `onebotMediaPath` 填成 **NapCat 容器内该目录的路径**。两边绝对路径相同则可留空。

## 使用

- `#R帮助` 查看命令，`#R插件版本` 查看版本。
- 群里直接发送 B 站、抖音、小红书、微博、视频号等分享链接。打开 `privateResolve` 后，私聊也会自动解析链接。
- 使用 `#点歌 歌名`、`#听1`、`#播放 歌名` 前，请开启 `useNeteaseSongRequest`。通过 `songRequestPlatform` 选择网易云、酷狗或 QQ 音乐。点歌选择列表按群保存。
- `#RBQ`、`#RNQ`、`#RKQ`、`#设置海外解析`、信任用户管理、云盘维护和 `清理垃圾` 需要 AstrBot 管理员身份。视频号 Cookie 可以在 WebUI 填写，也可以由管理员私聊机器人发送 `#设置视频号Cookie <值>`。
- `#总结一下 https://…` 使用所配置的 AI 接口或腾讯元宝。通用总结的抓取限于公网 HTTP(S) 页面。
- `#R插件更新` 显示更新方式。更新时在 WebUI 上传新版 ZIP，再在新版的 `engine` 目录执行 `npm ci` 并重载。

## 迁移配置

在「R 插件配置」的「解析平台」可查看全部 24 项解析开关。点击平台名称可查看专属设置。快手、西瓜视频、皮皮虾、QQ 小世界和即刻共用「通用短视频」的开关。平台开关与「通用与部署」里的解析黑名单对应，点击「保存配置」后生效。Cookie 和 API Key 只显示设置状态，可以替换或清除。网页已在 AstrBot 4.29.4 验证，旧版 AstrBot 可使用原生配置入口。若视图提示设置接口尚未加载，请在插件列表启用并重载 R 插件。修改 Node.js 路径或定时清理设置后也需要重载。

在 AstrBot WebUI 的 R 插件配置页中填入原 `config/tools.yaml` 的同名设置。登录命令写入的 Cookie 也会保存到 AstrBot 插件配置。原 Redis 中的信任用户名单需在新实例重新添加。媒体缓存和运行状态位于 AstrBot 的插件数据目录，默认清理时间为服务器时区的每天早上 8 点。

`globalBlackList` 按以下名称逐项填写。抖音、哔哩哔哩、TikTok、Twitter、Instagram、Acfun、小红书、波点、通用（包含快手等）、YouTube、米游社、网易云音乐、微博、微视、最右、AM+Spotify、扣扣音乐、酷狗音乐、汽水音乐、小飞机、贴吧、小黑盒、视频号、AI总结。

第三方解析取决于接口可用性、有效凭据以及服务所在网络。示例安装针对 OneBot v11，音乐卡片、合并转发、文件上传还需要协议端实现相应 API。
