import { fileURLToPath } from "node:url";

export const resourceURL = new URL("../resources/", import.meta.url);

export default class Base {
    static pluginName = "rconsole-plugin";

    constructor(e = {}) {
        this.e = e;
        this.userId = e.user_id;
        this.model = Base.pluginName;
    }

    get prefix() {
        return `Yz:${Base.pluginName}:${this.model}:`;
    }

    get screenData() {
        return {
            saveId: this.userId,
            tplFile: fileURLToPath(new URL(`html/${this.model}/${this.model}.html`, resourceURL)),
            pluResPath: resourceURL.href,
        };
    }
}
