import fs from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { chromium } from "playwright";
import template from "art-template";

let browser;
let browserPromise;

async function browserInit() {
    if (!browser?.isConnected()) {
        browserPromise ??= chromium.launch().then(value => { browser = value; })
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
