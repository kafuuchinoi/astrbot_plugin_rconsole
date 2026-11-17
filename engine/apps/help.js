import Help from "../model/help.js";
import puppeteer from "../render.js";
import md5 from "md5";

export class help extends plugin {
    constructor(e) {
        super({
            name: "R插件帮助",
            dsc: "R插件帮助插件帮助",
            event: "message",
            priority: 500,
            rule: [
                {
                    reg: "^#*(R|r)(插件)?(命令|帮助|菜单|help|说明|功能|指令|使用说明)$",
                    fnc: "help",
                },
                { reg: "^#*R(插件)?版本$", fnc: "version" },
                { reg: "^#*R(插件)?(强制更新|更新)$", fnc: "update", permission: "master" },
            ],
        });
    }

    async help() {
        let data = await Help.get(this.e);
        if (!data) {
            return;
        }
        try {
            const img = await this.cache(data);
            if (await this.reply(img)) return;
        } catch {
            // Chromium 可选，缺少浏览器时发送文字菜单。
        }
        const menu = data.helpData.map(({ group, list }) =>
            [group, ...list.map(({ title, desc }) => title + "  " + desc)].join("\n")
        ).join("\n\n");
        await this.reply(menu);
    }

    async version() {
        const data = await Help.get(this.e);
        await this.reply("R 插件 AstrBot 移植版 v1.4.0（上游版本 " + data.version + "）");
    }

    async update() {
        await this.reply("请在 AstrBot WebUI 的插件页安装新版 R 插件 ZIP。");
    }

    async cache(data) {
        let tmp = md5(JSON.stringify(data));
        if (help.helpData.md5 === tmp) {
            return help.helpData.img;
        }

        help.helpData.img = await puppeteer.screenshot("help", data);
        help.helpData.md5 = tmp;

        return help.helpData.img;
    }

    static helpData = {
        md5: "",
        img: "",
    };
}
