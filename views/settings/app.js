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

const groups = [
  { name: "通用与部署", match: /^(privateResolve|global|nodeExecutable|onebotMediaPath|proxy|identifyPrefix|forceOverseasServer|deepl)/ },
  { name: "哔哩哔哩", match: /^bili/ },
  { name: "抖音", match: /^douyin/ },
  { name: "点歌与云盘", match: /^(songRequest|netease|kugou|qqMusic|useLocalNeteaseAPI|useNeteaseSongRequest|isSendVocal)/ },
  { name: "其他平台", match: /^(youtube|xCookie|xiaohongshu|xiaoheihe|weibo|weixin)/ },
  { name: "AI 总结", match: /^(ai|linkSummary)/ },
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
let activeGroup = groups[0];
let saving = false;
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

function render() {
  const query = search.value.trim().toLowerCase();
  for (const [index, button] of [...nav.children].entries()) {
    button.setAttribute("aria-current", String(!query && groups[index] === activeGroup));
  }
  title.textContent = query ? "搜索结果" : activeGroup.name;
  const visible = query
    ? fields.map(field => ({ field, rank: searchRank(field, query) }))
        .filter(({ rank }) => rank >= 0)
        .sort((a, b) => a.rank - b.rank)
        .map(({ field }) => field)
    : fields.filter(field => groups.find(group => group.match.test(field.key)) === activeGroup);
  if (visible.length === 0) {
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
  list.replaceChildren(...ordered.map(renderField));
}

for (const group of groups) {
  const button = document.createElement("button");
  button.type = "button";
  button.textContent = group.name;
  button.addEventListener("click", () => {
    activeGroup = group;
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
    ({ fields } = await bridge.apiGet("settings"));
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
