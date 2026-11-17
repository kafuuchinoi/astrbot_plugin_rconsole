import fs from "node:fs";
import { Console } from "node:console";
import readline from "node:readline";
import schedule from "node-schedule";
import config, { setSettings, takeChanges } from "./model/config.js";

const stdout = process.stdout.write.bind(process.stdout);
const send = value => stdout(JSON.stringify(value, (_key, item) => (
    item?.type === "Buffer" && Array.isArray(item.data)
        ? "base64://" + Buffer.from(item.data).toString("base64")
        : item
)) + "\n");
globalThis.console = new Console(process.stderr, process.stderr);
globalThis.logger = {
    debug() {},
    info: console.info,
    warn: console.warn,
    error: console.error,
    mark: console.info,
    yellow: value => value,
};

const media = type => file => ({ type, file });
globalThis.segment = {
    image: media("image"),
    video: media("video"),
    record: media("record"),
    at: qq => ({ type: "at", qq }),
};
globalThis.Bot = { makeForwardMsg: data => ({ type: "node", data }) };
globalThis.plugin = class {
    constructor({ event, priority, rule }) {
        this.event = event;
        this.priority = priority;
        this.rule = rule;
    }

    reply(...args) {
        return this.e.reply(...args);
    }
};

// 原插件以 Redis 保存点歌缓存、信任用户与解析开关。
const statePath = "state.json";
let state = fs.existsSync(statePath) ? JSON.parse(fs.readFileSync(statePath, "utf8")) : {};
globalThis.redis = {
    get: key => state[key] ?? null,
    exists: key => Object.hasOwn(state, key),
    set(key, value) {
        const next = { ...state, [key]: value };
        fs.writeFileSync(statePath + ".tmp", JSON.stringify(next), { mode: 0o600 });
        fs.renameSync(statePath + ".tmp", statePath);
        state = next;
    },
};

fs.mkdirSync("data/rcmp4", { recursive: true });
const { help } = await import("./apps/help.js");
const { switchers, autoclearTrash } = await import("./apps/switchers.js");
const { query } = await import("./apps/query.js");
const { songRequest } = await import("./apps/songRequest.js");
const { tools } = await import("./apps/tools.js");
const classes = [switchers, help, query, songRequest, tools];

function getApps() {
    return classes.map(App => {
        const app = new App();
        if (App === tools) {
            for (const rule of app.rule) rule.link = !rule.permission && rule.fnc !== "trans";
        }
        return app;
    }).sort((a, b) => a.priority - b.priority);
}

if (process.argv.includes("--rules")) {
    send(getApps().flatMap(app => app.rule.map(rule => ({
        ...rule, groupOnly: app.event === "message.group",
    }))));
    process.exit(0);
}

let callId = 0;
const pending = new Map();

function makeEvent(input) {
    const requests = [];
    let closed = false;
    const api = async (action, params = {}) => {
        if (closed) throw new Error("消息处理已结束");
        const id = ++callId;
        const p = new Promise((resolve, reject) => pending.set(id, { resolve, reject }));
        send({ kind: "api", id, action, params });
        return p;
    };
    // 上游有部分 fire-and-forget 回复，结束事件前也等待它们发完。
    const track = callback => (...args) => {
        const p = callback(...args);
        requests.push(p);
        p.catch(() => {});
        return p;
    };
    const upload = track(file => api("upload", { file }));
    return {
        async finish() {
            let cursor = 0;
            while (cursor < requests.length) {
                const batch = requests.slice(cursor);
                cursor = requests.length;
                await Promise.allSettled(batch);
            }
            closed = true;
        },
        requests,
        e: {
            ...input,
            isGroup: Boolean(input.group_id),
            isPrivate: !input.group_id,
            reply: track((message, quote = false) => api("reply", { message, quote }).catch(() => false)),
            getReply: async () => {
                if (!input.reply_id) return undefined;
                const data = await api("get_msg", { message_id: input.reply_id });
                return {
                    ...data,
                    user_id: String(data.sender?.user_id ?? ""),
                    message: (data.message || []).map(item => ({ ...item, ...item.data })),
                };
            },
            bot: { sendApi: track(async (action, params) => ({ data: await api(action, params) })) },
            friend: { sendFile: upload },
            group: { sendFile: upload },
        },
    };
}

let active = false;
let cleanupJob;
let cron;
function updateSchedule() {
    const value = config.getField("tools", "autoclearTrashtime");
    if (cron === value) return;
    cron = value;
    cleanupJob?.cancel();
    if (value) {
        cleanupJob = schedule.scheduleJob(value, async () => {
            if (active) return;
            active = true;
            try {
                await autoclearTrash();
            } catch (error) {
                console.warn("[R插件] 自动清理失败", error.message);
            } finally {
                active = false;
            }
        });
    }
}

async function dispatch(input) {
    if (active) {
        send({ kind: "done", handled: false, busy: true });
        return;
    }
    active = true;
    const { e, requests, finish } = makeEvent(input.event);
    let handled = false;
    let failed = false;
    try {
        setSettings(input.config);
        updateSchedule();
        for (const app of getApps()) {
            if (app.event === "message.group" && !e.isGroup) continue;
            app.e = e;
            for (const rule of app.rule) {
                if (!new RegExp(rule.reg).test(e.msg)) continue;
                const requiresAdmin = rule.permission === "master";
                if (requiresAdmin !== input.admin || (requiresAdmin && !e.isMaster)) continue;
                if (!e.isGroup && rule.link && !input.config.privateResolve) continue;
                handled = true;
                const replyCount = requests.length;
                if (await app[rule.fnc](e) !== false || requests.length > replyCount) return;
                handled = requests.length > 0;
            }
        }
    } catch (error) {
        // 避免输出第三方 HTTP 请求中可能包含的登录凭据。
        const brief = String(error?.message || "").split("\n")[0].replace(/\?[^\s)]+/g, "").slice(0, 160);
        console.warn("[R插件] 功能执行失败", error?.name || "Error", error?.code ?? "", brief);
        failed = true;
    } finally {
        await finish();
        active = false;
        send({ kind: "done", handled, failed, changes: takeChanges() });
    }
}

setSettings({});
send({ kind: "ready" });
const lines = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
lines.on("line", line => {
    const frame = JSON.parse(line);
    if (frame.kind === "configure") {
        setSettings(frame.config);
        updateSchedule();
    } else if (frame.kind === "dispatch") {
        void dispatch(frame);
    } else if (frame.kind === "result") {
        const request = pending.get(frame.id);
        pending.delete(frame.id);
        if (frame.ok) request?.resolve(frame.value);
        else request?.reject(new Error("OneBot 操作失败"));
    }
});
lines.on("close", () => process.exit(0));
