import platforms from "./platforms.json" with { type: "json" };

export const REDIS_YUNZAI_RESOLVE_CONTROLLER = "Yz:rconsole:resolve:controller";

export const RESOLVE_CONTROLLER_NAME_ENUM = Object.fromEntries(
    platforms.map(({ id, blacklist }) => [id, blacklist])
);
