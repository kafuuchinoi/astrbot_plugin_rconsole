const bridge = window.AstrBotPluginView || window.AstrBotPluginPage;
const form = document.getElementById("settings");
const search = document.getElementById("search");
const nav = document.getElementById("groups");
const list = document.getElementById("fields");
const title = document.getElementById("section-title");
const loadPanel = document.getElementById("load-panel");
const loadStatus = document.getElementById("load-status");
const retry = document.getElementById("retry");
const saveStatus = document.getElementById("save-status");
const saveButton = document.getElementById("save");
const discard = document.getElementById("discard");

const platformGroup = { name: "解析平台" };
const groups = [
  { name: "通用与部署", match: /^(privateResolve|global|nodeExecutable|onebotMediaPath|proxy|identifyPrefix|forceOverseasServer|deepl)/ },
  platformGroup,
  { name: "点歌与云盘", match: /^(songRequest|netease|kugou|qqMusic|useLocalNeteaseAPI|useNeteaseSongRequest|isSendVocal)/ },
  { name: "下载与缓存", match: /.*/ },
];
const options = {
  songRequestPlatform: [["netease", "网易云音乐"], ["kugou", "酷狗音乐"], ["qq", "QQ 音乐"]],
  videoCodec: [["auto", "自动"], ["av1", "AV1"], ["hevc", "H.265"], ["avc", "H.264"]],
  douyinBGMSendType: [["voice", "语音"], ["card", "音乐卡片"]],
  linkSummaryResolveMode: [["general", "通用模式"], ["yuanbao", "腾讯元宝"]],
};
const priorityFields = ["privateResolve", "globalBlackList"];
const labels = {
  privateResolve: "私聊自动解析",
  globalBlackList: "解析黑名单",
  globalImageLimit: "图片合并转发阈值",
  proxyAddr: "代理地址",
  proxyPort: "代理端口",
  nodeExecutable: "Node.js 可执行文件",
  onebotMediaPath: "OneBot 媒体目录",
  useNeteaseSongRequest: "启用点歌",
  songRequestPlatform: "点歌平台",
  videoCodec: "视频编码",
  douyinBGMSendType: "抖音背景音乐发送方式",
  linkSummaryResolveMode: "链接总结模式",
  deeplApiUrls: "DeepL 接口地址",
  biliSessData: "哔哩哔哩 SESSDATA",
  xCookie: "X（Twitter）Cookie",
  xiaoheiheCookie: "小黑盒 Cookie",
  weiboCookie: "微博 Cookie",
  weixinChannelYuanbaoCookie: "视频号 / 腾讯元宝 Cookie",
  qqMusicCookie: "QQ 音乐 Cookie",
  kugouCookie: "酷狗音乐 Cookie",
  douyinCookie: "抖音 Cookie",
  douyinDuration: "抖音视频时长上限",
  douyinCompression: "压缩抖音视频",
  douyinEnableSsrBackup: "抖音 SSR 备用解析",
  douyinDisplayCover: "显示抖音封面",
  douyinComments: "显示抖音评论",
  douyinMusic: "发送抖音背景音乐",
  neteaseCookie: "网易云 Cookie",
  neteaseCloudCookie: "网易云云盘 Cookie",
  useLocalNeteaseAPI: "使用自建网易云 API",
  biliUseBBDown: "使用 BBDown 下载",
  biliSmartResolution: "智能选择哔哩哔哩画质",
  biliDisplayInfo: "显示哔哩哔哩视频信息",
  youtubeGraphicsOptions: "YouTube 下载画质",
  imageBatchThreshold: "图片分批发送阈值",
  msgElementLimit: "转发消息元素上限",
  queueConcurrency: "哔哩哔哩下载队列并发数",
  videoDownloadConcurrency: "视频下载线程数",
  autoclearTrashtime: "缓存自动清理时间",
  aiApiKey: "AI API Key",
  aiBaseURL: "AI 接口地址",
  aiModel: "AI 模型",
};

let fields = [];
let platforms = [];
let activeGroup = groups[0];
let activePlatform = null;
let saving = false;
let scanningNode = false;
let nodeCandidates = null;
const drafts = new Map();

function status(message = drafts.size ? `${drafts.size} 项更改未保存` : "所有修改均已保存", error = false) {
  saveStatus.textContent = message;
  saveStatus.classList.toggle("error", error);
}

function updateButtons() {
  saveButton.disabled = discard.disabled = saving || drafts.size === 0;
  saveButton.textContent = saving ? "正在保存…" : "保存配置";
}

function setDraft(field, value) {
  const unchanged = field.secret
    ? !value && !field.configured
    : JSON.stringify(value) === JSON.stringify(field.value);
  if (unchanged) drafts.delete(field.key);
  else drafts.set(field.key, value);
  status();
  updateButtons();
}

function makeControl(field) {
  const value = drafts.has(field.key) ? drafts.get(field.key) : field.value;
  let control;
  if (options[field.key]) {
    control = document.createElement("select");
    const values = options[field.key];
    for (const [item, text] of values) control.add(new Option(text, item));
    if (!values.some(([item]) => item === value)) control.add(new Option(value, value));
    control.value = value;
    control.addEventListener("change", () => setDraft(field, control.value));
  } else if (field.type === "list") {
    control = document.createElement("textarea");
    control.value = Array.isArray(value) ? value.join("\n") : "";
    control.placeholder = "每行一项";
    control.addEventListener("input", () => setDraft(field, control.value
      .split("\n").map(item => item.trim()).filter(Boolean)));
  } else {
    control = document.createElement("input");
    if (field.type === "bool") {
      control.type = "checkbox";
      control.checked = value === true;
      control.addEventListener("change", () => setDraft(field, control.checked));
    } else if (field.type === "int") {
      control.type = "number";
      control.step = "1";
      if (["queueConcurrency", "videoDownloadConcurrency"].includes(field.key)) control.min = "1";
      control.value = value ?? "";
      control.addEventListener("input", () => setDraft(field, control.valueAsNumber));
    } else {
      control.type = field.secret ? "password" : "text";
      control.value = value ?? "";
      control.autocomplete = "off";
      control.spellcheck = false;
      control.addEventListener("input", () => {
        if (field.secret && !control.value.trim()) {
          drafts.delete(field.key);
          status();
          updateButtons();
        } else {
          setDraft(field, field.secret ? control.value.trim() : control.value);
        }
      });
    }
  }
  control.id = field.key;
  return control;
}

function renderField(field) {
  const row = document.createElement("div");
  row.className = "field";
  const description = document.createElement("div");
  const label = document.createElement("label");
  label.htmlFor = field.key;
  label.textContent = fieldTitle(field);
  const control = makeControl(field);
  const controls = document.createElement("div");
  controls.className = field.type === "bool" ? "field-control switch" : "field-control";
  description.append(label);
  if (field.secret) {
    const wrapper = document.createElement("div");
    const clear = document.createElement("button");
    const credentialStatus = document.createElement("span");
    wrapper.className = "secret-input";
    credentialStatus.className = "field-meta credential-status";
    clear.type = "button";
    function syncSecretStatus() {
      const pendingClear = drafts.get(field.key) === "";
      credentialStatus.textContent = pendingClear ? "保存后清除" :
        drafts.has(field.key) ? "替换待保存" : field.configured ? "已设置" : "未设置";
      control.placeholder = field.configured ? "输入以替换" : "未设置";
      clear.textContent = pendingClear ? "取消清除" : "清除";
    }
    clear.hidden = !field.configured;
    clear.addEventListener("click", () => {
      if (drafts.get(field.key) === "") {
        drafts.delete(field.key);
        status();
        updateButtons();
      } else {
        control.value = "";
        setDraft(field, "");
      }
      syncSecretStatus();
    });
    control.addEventListener("input", syncSecretStatus);
    syncSecretStatus();
    wrapper.append(control, clear);
    controls.append(credentialStatus, wrapper);
  } else if (field.key === "nodeExecutable") {
    const wrapper = document.createElement("div");
    const scanButton = document.createElement("button");
    const nodeStatus = document.createElement("span");
    const candidateSelect = document.createElement("select");
    wrapper.className = "secret-input";
    nodeStatus.className = "field-meta credential-status";
    nodeStatus.setAttribute("aria-live", "polite");
    scanButton.type = "button";
    candidateSelect.setAttribute("aria-label", "已扫描到的 Node.js 列表");

    function syncNodeStatus() {
      scanButton.disabled = scanningNode || saving;
      scanButton.textContent = scanningNode ? "正在扫描…" : "自动扫描";
      if (!Array.isArray(nodeCandidates)) {
        nodeStatus.hidden = true;
        candidateSelect.hidden = true;
        return;
      }
      nodeStatus.hidden = false;
      const current = control.value.trim();
      const matched = nodeCandidates.find(item => item.path === current);
      if (matched) {
        nodeStatus.textContent = matched.supported
          ? `Node.js v${matched.version}（可用）`
          : `Node.js v${matched.version}（版本过低，需 22+）`;
      } else if (nodeCandidates.length === 0) {
        nodeStatus.textContent = "未扫描到 Node.js";
      } else {
        const supportedCount = nodeCandidates.filter(item => item.supported).length;
        nodeStatus.textContent = `已扫描到 ${nodeCandidates.length} 个环境（${supportedCount} 个 22+）`;
      }
      candidateSelect.replaceChildren();
      if (nodeCandidates.length === 0) {
        candidateSelect.hidden = true;
        return;
      }
      if (!matched) {
        candidateSelect.add(new Option(current ? `当前路径：${current}` : "选择扫描到的 Node.js…", current));
      }
      for (const item of nodeCandidates) {
        const tag = item.supported ? "可用" : "需 22+";
        candidateSelect.add(new Option(`Node.js v${item.version}（${tag}）— ${item.path}`, item.path));
      }
      candidateSelect.value = current;
      candidateSelect.hidden = nodeCandidates.length <= 1 && Boolean(matched);
    }

    scanButton.addEventListener("click", async () => {
      if (scanningNode || saving) return;
      scanningNode = true;
      syncNodeStatus();
      status("正在扫描系统中的 Node.js…");
      try {
        const result = await bridge.apiPost("settings", { action: "scan_node" });
        nodeCandidates = Array.isArray(result.candidates) ? result.candidates : [];
        if (result.best?.path) {
          control.value = result.best.path;
          setDraft(field, result.best.path);
          status(
            drafts.has(field.key)
              ? `已扫描并填入 Node.js v${result.best.version}，请保存配置`
              : `当前已是最佳 Node.js v${result.best.version}`
          );
        } else if (nodeCandidates.length > 0) {
          status(`仅扫描到 Node.js v${nodeCandidates[0].version}，R 插件需要 22 或更高版本`, true);
        } else {
          status("未扫描到可用的 Node.js，请确认已安装 Node.js 22+", true);
        }
      } catch (error) {
        status(error.message || "扫描 Node.js 失败", true);
      } finally {
        scanningNode = false;
        syncNodeStatus();
      }
    });

    candidateSelect.addEventListener("change", () => {
      control.value = candidateSelect.value;
      setDraft(field, control.value);
      syncNodeStatus();
    });
    control.addEventListener("input", syncNodeStatus);
    syncNodeStatus();
    wrapper.append(control, scanButton);
    controls.append(nodeStatus, wrapper, candidateSelect);
  } else {
    controls.append(control);
    if (field.key === "globalBlackList") {
      const count = document.createElement("span");
      count.className = "field-meta list-count";
      count.setAttribute("aria-live", "polite");
      function syncCount() {
        const pending = drafts.has(field.key);
        const values = pending ? drafts.get(field.key) : field.value;
        const countLabel = Array.isArray(values) ? new Set(values).size : 0;
        count.textContent = pending ? `将禁用 ${countLabel} 项解析` : `已禁用 ${countLabel} 项解析`;
      }
      syncCount();
      control.addEventListener("input", syncCount);
      controls.prepend(count);
    }
  }
  const details = [label.textContent !== field.label ? field.label : "", field.hint]
    .filter(text => text && text !== field.key)
    .join(" ");
  if (details) {
    const hint = document.createElement("p");
    hint.className = "hint";
    hint.id = field.key + "-hint";
    hint.textContent = details;
    control.setAttribute("aria-describedby", hint.id);
    description.append(hint);
  }
  row.append(description, controls);
  return row;
}

function fieldTitle(field) {
  if (labels[field.key]) return labels[field.key];
  const brief = field.label.split(/[：，；]/u)[0];
  return brief.length >= 4 ? brief : field.label;
}

function searchRank(field, query) {
  const name = fieldTitle(field).toLowerCase();
  if (name.startsWith(query)) return 0;
  if (name.includes(query)) return 1;
  if ([field.key, field.label, field.hint].some(text => text?.toLowerCase().includes(query))) return 2;
  return -1;
}

function platformTitle(platform) {
  return platform.title || platform.blacklist;
}

function platformFields(platform) {
  return fields.filter(({ key }) => platform.settings?.includes(key) ||
    platform.prefixes?.some(prefix => key.startsWith(prefix)));
}

function blacklistField() {
  return fields.find(field => field.key === "globalBlackList");
}

function blacklist() {
  return drafts.get("globalBlackList") ?? blacklistField().value;
}

function showPlatform(platform) {
  activeGroup = platformGroup;
  activePlatform = platform;
  search.value = "";
  render();
  window.scrollTo(0, 0);
}

function platformCard(platform, detail, onChange) {
  const card = document.createElement("article");
  card.className = "platform-card";
  card.dataset.platform = platform.id;
  const label = document.createElement("div");
  label.className = "platform-name";
  const name = platformTitle(platform);
  if (detail) {
    label.textContent = name;
  } else {
    const open = document.createElement("button");
    open.type = "button";
    open.className = "platform-open";
    open.textContent = name;
    open.addEventListener("click", () => showPlatform(platform));
    label.append(open);
  }
  const detailText = document.createElement("p");
  detailText.className = "platform-settings-count";
  const optionCount = platformFields(platform).length;
  detailText.textContent = platform.services?.join("、") ||
    (optionCount ? `${optionCount} 项专属设置` : "使用通用设置");
  label.append(detailText);
  const toggle = document.createElement("input");
  toggle.type = "checkbox";
  toggle.setAttribute("aria-label", `启用${name}解析`);
  const state = document.createElement("span");
  state.className = "platform-state";
  function sync() {
    toggle.checked = !blacklist().includes(platform.blacklist);
    const savedEnabled = !blacklistField().value.includes(platform.blacklist);
    state.textContent = toggle.checked === savedEnabled
      ? (toggle.checked ? "已启用" : "已禁用")
      : (toggle.checked ? "待启用" : "待禁用");
    state.classList.toggle("enabled", toggle.checked);
  }
  toggle.addEventListener("change", () => {
    const values = blacklist();
    const next = toggle.checked
      ? values.filter(value => value !== platform.blacklist)
      : [...values, platform.blacklist];
    setDraft(blacklistField(), next);
    sync();
    onChange?.();
  });
  sync();
  const controls = document.createElement("div");
  controls.className = "platform-controls";
  controls.append(state, toggle);
  card.append(label, controls);
  return card;
}

function renderPlatforms(items, summary = false) {
  const section = document.createElement("section");
  section.className = "platform-section";
  const count = document.createElement("p");
  count.className = "field-meta";
  count.setAttribute("aria-live", "polite");
  function refreshCount() {
    const blocked = blacklist();
    const total = items.filter(platform => blocked.includes(platform.blacklist)).length;
    count.textContent = drafts.has("globalBlackList")
      ? `共 ${items.length} 个平台 · 保存后 ${total} 个禁用`
      : `共 ${items.length} 个平台 · ${total} 个已禁用`;
  }
  if (summary) {
    refreshCount();
    section.append(count);
  }
  const grid = document.createElement("div");
  grid.className = "platform-grid";
  grid.append(...items.map(platform => platformCard(platform, false, summary ? refreshCount : null)));
  section.append(grid);
  return section;
}

function renderPlatformDetail(platform) {
  title.textContent = platformTitle(platform);
  const section = document.createElement("section");
  section.className = "platform-section";
  const back = document.createElement("button");
  back.type = "button";
  back.className = "platform-back";
  back.textContent = "返回全部解析平台";
  back.addEventListener("click", () => showPlatform(null));
  section.append(back, platformCard(platform, true));
  list.replaceChildren(section, ...platformFields(platform).map(renderField));
}

function render() {
  const query = search.value.trim().toLowerCase();
  for (const [index, button] of [...nav.children].entries()) {
    button.setAttribute("aria-current", String(!query && groups[index] === activeGroup));
  }
  title.textContent = query ? "搜索结果" : activeGroup.name;
  if (!query && activeGroup === platformGroup) {
    if (activePlatform) renderPlatformDetail(activePlatform);
    else list.replaceChildren(renderPlatforms(platforms, true));
    return;
  }
  const matchingPlatforms = query ? platforms.filter(platform =>
    [platformTitle(platform), platform.blacklist, ...(platform.aliases || []), ...(platform.services || [])]
      .some(label => label.toLowerCase().includes(query))
  ) : [];
  const platformKeys = new Set(platforms.flatMap(platform => platformFields(platform).map(field => field.key)));
  const visible = query
    ? fields.map(field => ({ field, rank: searchRank(field, query) }))
        .filter(({ rank }) => rank >= 0)
        .sort((a, b) => a.rank - b.rank)
        .map(({ field }) => field)
    : fields.filter(field => groups.find(group => group.match?.test(field.key)) === activeGroup
        && (activeGroup !== groups.at(-1) || !platformKeys.has(field.key)));
  if (visible.length === 0 && matchingPlatforms.length === 0) {
    const empty = document.createElement("p");
    empty.className = "field";
    empty.textContent = "没有匹配的设置";
    list.replaceChildren(empty);
    return;
  }
  const ordered = query ? visible : [
    ...visible.filter(field => priorityFields.includes(field.key)),
    ...visible.filter(field => !priorityFields.includes(field.key)),
  ];
  const sections = matchingPlatforms.length ? [renderPlatforms(matchingPlatforms)] : [];
  list.replaceChildren(...sections, ...ordered.map(renderField));
}

for (const group of groups) {
  const button = document.createElement("button");
  button.type = "button";
  button.textContent = group.name;
  button.addEventListener("click", () => {
    activeGroup = group;
    activePlatform = null;
    search.value = "";
    render();
    window.scrollTo(0, 0);
  });
  nav.append(button);
}
search.addEventListener("input", render);
discard.addEventListener("click", () => {
  drafts.clear();
  status("已撤销修改");
  updateButtons();
  render();
});
form.addEventListener("submit", async event => {
  event.preventDefault();
  if (saving || drafts.size === 0) return;
  for (const [key, value] of drafts) {
    const minimum = ["queueConcurrency", "videoDownloadConcurrency"].includes(key) ? 1 : -Infinity;
    if (typeof value === "number" && (!Number.isSafeInteger(value) || value < minimum)) {
      status("请为 " + fieldTitle(fields.find(field => field.key === key)) +
        " 填写" + (minimum === 1 ? "正整数" : "整数"), true);
      return;
    }
  }
  saving = true;
  list.inert = true;
  status("正在保存配置…");
  updateButtons();
  try {
    const result = await bridge.apiPost("settings", { changes: Object.fromEntries(drafts) });
    fields = result.fields;
    drafts.clear();
    render();
    status(result.reload ? "已保存。请重载插件以应用运行环境或定时清理设置。" : "配置已保存");
  } catch (error) {
    status(error.message || "保存失败，请重试", true);
  } finally {
    saving = false;
    list.inert = false;
    updateButtons();
  }
});

async function loadSettings() {
  retry.hidden = true;
  loadPanel.classList.remove("error");
  loadStatus.textContent = "正在读取 AstrBot 插件配置…";
  try {
    if (!bridge) throw new Error("请从 AstrBot 的插件详情页打开此页面");
    await bridge.ready();
    const result = await bridge.apiGet("settings");
    if (!Array.isArray(result.platforms)) {
      throw new Error("解析平台列表尚未加载。请在插件列表重载 R 插件。");
    }
    ({ fields, platforms } = result);
    render();
    status();
    loadPanel.hidden = true;
    form.hidden = false;
    search.disabled = false;
  } catch (error) {
    const message = error.message || "读取配置失败";
    loadStatus.textContent = message.includes("未找到该路由")
      ? "设置接口尚未加载。请在插件列表启用并重载 R 插件，再返回此处重新加载。"
      : message;
    loadPanel.classList.add("error");
    retry.hidden = !bridge;
  }
}

retry.addEventListener("click", loadSettings);
await loadSettings();
