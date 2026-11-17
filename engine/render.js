import fsSync from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { chromium } from "playwright";
import template from "art-template";

let browser;
let browserPromise;

function candidateBrowserPaths() {
    if (process.platform === "win32") {
        const roots = [
            process.env.ProgramFiles,
            process.env["ProgramFiles(x86)"],
            process.env.ProgramW6432,
            process.env.LOCALAPPDATA,
        ].filter(Boolean);
        const suffixes = [
            "Microsoft\\Edge\\Application\\msedge.exe",
            "Google\\Chrome\\Application\\chrome.exe",
            "Chromium\\Application\\chrome.exe",
        ];
        return roots.flatMap(root => suffixes.map(rel => path.join(root, rel)));
    }
    return [
        "/usr/bin/chromium",
        "/usr/bin/chromium-browser",
        "/usr/bin/google-chrome",
        "/usr/bin/google-chrome-stable",
        "/usr/bin/microsoft-edge",
        "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
        "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
    ];
}

async function launchBrowser() {
    const attempts = [
        () => chromium.launch(),
        () => chromium.launch({ channel: "msedge" }),
        () => chromium.launch({ channel: "chrome" }),
    ];
    for (const exe of candidateBrowserPaths()) {
        if (fsSync.existsSync(exe)) {
            attempts.push(() => chromium.launch({ executablePath: exe }));
        }
    }
    let lastError;
    for (const attempt of attempts) {
        try {
            return await attempt();
        } catch (err) {
            lastError = err;
        }
    }
    throw lastError || new Error("未找到可用的 Chromium / Edge / Chrome 浏览器");
}

async function browserInit() {
    if (!browser?.isConnected()) {
        browserPromise ??= launchBrowser().then(value => { browser = value; })
            .finally(() => { browserPromise = undefined; });
        await browserPromise;
    }
}

export default {
    browserInit,
    get browser() { return browser; },
    async screenshot(_name, data) {
        await browserInit();
        const html = template(data.tplFile, {
            headStyle: "", resPath: data.pluResPath, ...data,
        });
        const dir = await fs.mkdtemp(path.resolve("data/render-"));
        try {
            const file = path.join(dir, "index.html");
            await fs.writeFile(file, html);
            const page = await browser.newPage({ viewport: { width: 1440, height: 1200 } });
            try {
                await page.goto(pathToFileURL(file).href, { waitUntil: "load", timeout: 15000 });
                const container = page.locator("#container");
                const image = await (await container.count()
                    ? container.screenshot({ timeout: 15000 })
                    : page.screenshot({ fullPage: true, timeout: 15000 }));
                return segment.image(image);
            } finally {
                await page.close();
            }
        } finally {
            await fs.rm(dir, { recursive: true, force: true });
        }
    },
};
