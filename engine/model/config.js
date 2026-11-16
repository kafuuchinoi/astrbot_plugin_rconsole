import fs from "node:fs";
import YAML from "yaml";

const configRoot = new URL("../config/", import.meta.url);
const defaults = YAML.parse(fs.readFileSync(new URL("tools.yaml", configRoot), "utf8"));
let settings = { ...defaults };
let changes = {};

export function setSettings(values) {
    settings = { ...defaults, ...values, defaultPath: "./data/rcmp4/" };
    changes = {};
}

export function takeChanges() {
    return changes;
}

const config = {
    getConfig(name) {
        return name === "tools"
            ? { ...settings }
            : YAML.parse(fs.readFileSync(new URL(name + ".yaml", configRoot), "utf8"));
    },
    getYaml(name) {
        return this.getConfig(name);
    },
    getField(name, field) {
        return this.getConfig(name)[field];
    },
    updateField(name, field, value) {
        if (name !== "tools") throw new Error("只能更新工具配置");
        settings[field] = value;
        changes[field] = value;
    },
};

export default config;
