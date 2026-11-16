import { replyWithRetry } from "../utils/retry.js";
import axios from "axios";
import fetch from "node-fetch";
// 常量
import { CAT_LIMIT, COMMON_USER_AGENT } from "../constants/constant.js";
import config from "../model/config.js";
import { sendImagesInBatches } from "../utils/yunzai-util.js";

async function fetchJson(url) {
    const response = await fetch(url, { signal: AbortSignal.timeout(15000) });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return response.json();
}

function arrayOrEmpty(value) {
    return Array.isArray(value) ? value : [];
}

export class query extends plugin {

    constructor() {
        super({
            name: "R插件查询类",
            dsc: "R插件查询相关指令",
            event: "message.group",
            priority: 500,
            rule: [
                {
                    reg: "^#医药查询(.*)$",
                    fnc: "doctor",
                },
                {
                    reg: "^#cat$",
                    fnc: "cat",
                },
                {
                    reg: "^#推荐软件$",
                    fnc: "softwareRecommended",
                },
                {
                    reg: "^#买家秀$",
                    fnc: "buyerShow",
                },
                {
                    reg: "^#累了$",
                    fnc: "cospro",
                }
            ],
        });
        // 加载配置
        this.toolsConfig = config.getConfig("tools");
        this.imageBatchThreshold = this.toolsConfig.imageBatchThreshold ?? this.toolsConfig.douyinImageBatchThreshold ?? 50;
    }

    async doctor(e) {
        const keyword = e.msg.replace("#医药查询", "").trim();
        const url = `https://server.dayi.org.cn/api/search?keyword=${encodeURIComponent(keyword)}&pageNo=1&pageSize=10`;
        try {
            const response = await axios.get(url, { timeout: 15000 });
            const res = arrayOrEmpty(response.data?.list);

            if (!res || res.length === 0) {
                e.reply("未找到相关医药信息");
                return true;
            }

            let msg = res.map(element => {
                const title = this.removeTag(element.title);
                const intro = this.removeTag(element.introduction);
                const template = `📌 ${title} - ${element.secondTitle}\n\n📝 简介：${intro}`;
                return {
                    message: { type: "text", text: template },
                    nickname: e.sender.card || e.user_id,
                    user_id: e.user_id,
                };
            });

            await replyWithRetry(e, Bot, await Bot.makeForwardMsg(msg));
        } catch (err) {
            console.error(`[R插件][医药查询] 请求失败:`, err.message);
            e.reply("医药查询失败，请稍后重试");
        }
        return true;
    }

    async cat(e) {
        const [shibes, cats] = await Promise.allSettled([
            fetchJson(`https://shibe.online/api/cats?count=${CAT_LIMIT}`),
            fetchJson(`https://api.thecatapi.com/v1/images/search?limit=${CAT_LIMIT}`),
        ]);

        const shibeUrls = arrayOrEmpty(shibes.value);
        const catUrls = arrayOrEmpty(cats.value).map(item => item?.url);
        const reqRes = [...shibeUrls, ...catUrls].filter(url => typeof url === "string" && /^https?:\/\//i.test(url));
        if (!reqRes.length) {
            await e.reply("暂时没有获取到猫图，请稍后重试");
            return true;
        }

        e.reply("涩图也不看了,就看猫是吧");

        const images = reqRes.map(item => ({
            message: segment.image(item),
            nickname: this.e.sender.card || this.e.user_id,
            user_id: this.e.user_id,
        }));
        await sendImagesInBatches(e, images, this.imageBatchThreshold);
        return true;
    }

    async softwareRecommended(e) {
        // 接口
        const urls = [
            "https://www.ghxi.com/ghapi?type=query&n=pc",
            "https://www.ghxi.com/ghapi?type=query&n=and",
        ];
        // 一起请求
        const results = await Promise.allSettled(urls.map(fetchJson));
        const msg = results
            .flatMap(result => arrayOrEmpty(result.value?.data?.list))
            .filter(element => typeof element?.title === "string" && typeof element?.url === "string")
            .map(element => {
                const template = `推荐软件：${element.title}\n地址：${element.url}\n`;
                return {
                    message: { type: "text", text: template },
                    nickname: e.sender.card || e.user_id,
                    user_id: e.user_id,
                };
            });
        if (!msg.length) {
            await e.reply("暂时没有获取到软件推荐，请稍后重试");
            return true;
        }

        // 异步操作
        e.reply(await Bot.makeForwardMsg(msg));

        return true;
    }

    async buyerShow(e) {
        try {
            // 使用素言网API获取买家秀
            const data = await fetchJson("https://api.suyanw.cn/api/tbmjx.php?return=json");

            if (data.imgurl) {
                e.reply(segment.image(data.imgurl));
            } else {
                e.reply("获取买家秀失败");
            }
        } catch (error) {
            console.error(`[R插件][买家秀] API失败: ${error.message}`);
            e.reply("获取买家秀失败，请稍后重试");
        }
        return true;
    }

    async cospro(e) {
        // 恢复原来的cos图API
        const results = await Promise.allSettled([
            fetchJson("https://imgapi.cn/cos2.php?return=jsonpro"),
            fetchJson("https://imgapi.cn/cos.php?return=jsonpro"),
        ]);
        const req = results.flatMap(result => arrayOrEmpty(result.value?.imgurls))
            .filter(url => typeof url === "string" && /^https?:\/\//i.test(url));
        if (!req.length) {
            await e.reply("暂时没有获取到图片，请稍后重试");
            return true;
        }
        e.reply("哪天克火掉一定是在这个群里面...");
        let images = req.map(item => ({
            message: segment.image(encodeURI(item)),
            nickname: this.e.sender.card || this.e.user_id,
            user_id: this.e.user_id,
        }));
        await sendImagesInBatches(e, images, this.imageBatchThreshold);
        return true;
    }


    // 删除标签
    removeTag(title) {
        const titleRex = /<[^>]+>/g;
        return String(title ?? "").replace(titleRex, "");
    }
}
