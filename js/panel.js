import { termKey } from "./practice.js?v=13";
import { makeEntry, mergeEntries, openLibrary, parseEntries, previewImport, readBackup, exportCSV } from "./library.js?v=13";
import { createWordBridge } from "./word.js?v=16";
import { shortcutLabels, shortcutNames } from "./shortcuts.js?v=13";
import { createTopicPanel } from "./topic-panel.js?v=16";
import { download } from "./download.js";

const $ = id => document.getElementById(id);
const tabs = [...document.querySelectorAll('[role="tab"]')];
const path = new URL(".", location.href).pathname;
const storageKey = "dictation-helper:v1:" + path;
const library = openLibrary(window, storageKey);
const { data } = library;
let practicing = false, editing = null, pending = null, limit = 50, revision = 0;

function note(id, text) {
  $(id).textContent = text;
  $(id).hidden = !text;
}
function message(text, error = false) {
  $("message").classList.toggle("error", error);
  note("message", text);
  if (text && window.scrollY > 0) window.scrollTo(0, 0);
}
function updateLibrary(update) {
  const previous = data.settings;
  const warning = update();
  note("save-warning", warning);
  showSettings();
  for (const key of Object.keys(previous)) {
    if (previous[key] !== data.settings[key]) word.settingsChanged(key);
  }
  if (!practicing) {
    welcome();
    if (!$("library").hidden && !$("browse").hidden) renderEntries();
  }
  return !warning;
}
async function save(snapshot, changes) {
  // 可用时把多个面板的「重读、合并、写回」放进同一个跨窗口锁。
  let started = false;
  const write = () => {
    started = true;
    return updateLibrary(() => library.save(snapshot, changes));
  };
  try {
    if (navigator.locks?.request) return await navigator.locks.request(storageKey, write);
  } catch (error) {
    if (started) throw error; // WebView 拒绝加锁时可直接保存，已执行过的写入不能重放。
  }
  return write();
}
function element(tag, text, style) {
  const node = document.createElement(tag);
  node.textContent = text;
  if (style) node.className = style;
  return node;
}
function tab(name) {
  if (practicing && name === "library") return;
  if (name !== "settings") {
    word.shortcuts.cancel();
    topic.hideKey();
  }
  message("");
  for (const button of tabs) {
    const active = button.getAttribute("aria-controls") === name;
    button.setAttribute("aria-selected", String(active));
    button.tabIndex = active ? 0 : -1;
    $(button.getAttribute("aria-controls")).hidden = !active;
  }
  if (name === "library" && !$("browse").hidden) renderEntries();
  window.scrollTo(0, 0);
}
for (const button of tabs) {
  button.onclick = () => tab(button.getAttribute("aria-controls"));
  button.onkeydown = event => {
    if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
    event.preventDefault();
    const enabled = tabs.filter(item => !item.disabled);
    const shift = event.key === "ArrowLeft" ? -1 : 1;
    const next = event.key === "Home" ? enabled[0] : event.key === "End" ? enabled.at(-1) :
      enabled[(enabled.indexOf(button) + shift + enabled.length) % enabled.length];
    next.click();
    next.focus();
  };
}

function keycaps(combo, platform) {
  if (combo === null) return element("span", "有冲突，未生效", "key-conflict");
  const group = element("span", "", "keycaps");
  for (const key of shortcutLabels(combo, platform)) group.append(element("kbd", key));
  return group;
}

function keyButton(text, name, handler, style, disabled = false) {
  const button = element("button", text, style);
  button.setAttribute("aria-label", name + " · " + text);
  button.disabled = disabled;
  button.onclick = handler;
  return button;
}

function renderKeyEdit(row, edit, platform) {
  const { phase, id, combo, error } = edit;
  const box = element("div", "", "key-edit");
  const pending = phase === "checking" || phase === "saving";
  const prompt = element("div", "", "key-prompt");
  prompt.tabIndex = -1;
  prompt.setAttribute("role", "status");
  if (combo) prompt.append(edit.reset ? "默认组合" : "新组合", keycaps(combo, platform));
  else prompt.textContent = error || "请在面板中按下新组合";
  if (error) prompt.classList.add("key-conflict");
  box.append(prompt);
  if (phase === "confirm") {
    const warning = element("p", "这个组合已被 Word 或其他加载项使用，按下时 Word 可能会让你选择。", "key-conflict");
    warning.setAttribute("role", "alert");
    box.append(warning);
  }
  const buttons = element("div", "", "row");
  const label = { checking: "检查中…", confirm: "仍然保存", saving: "保存中…", record: "保存" }[phase];
  buttons.append(keyButton("取消", shortcutNames[id], word.shortcuts.cancel, "compact", phase === "saving"),
    keyButton(label, shortcutNames[id], word.shortcuts.save, "compact primary", pending || !combo));
  box.append(buttons);
  row.append(box);
}

function renderShortcuts({ values, platform, edit, loading, reason, fallback, canRead, message, error }) {
  const notes = [];
  if (loading) notes.push("正在读取 Word 快捷键…");
  else if (reason) notes.push(reason + (fallback ? "列表仅显示默认组合。" : error ? "列表为上次读取的组合。" : ""));
  const conflict = Object.values(values).includes(null);
  if (conflict) notes.push("在 Word 中搜索 Reset Office Add-in Shortcut Preferences，重置后按快捷键重新选择，再到设置页重新读取。");
  for (const page of ["practice", "settings"]) {
    const list = $(page + "-keys");
    list.replaceChildren();
    for (const [id, name] of Object.entries(shortcutNames)) {
      const row = element("div", "", "key-row");
      const line = element("div", "", "key-line");
      line.append(element("span", name), keycaps(values[id], platform));
      row.append(line);
      if (page === "settings" && !reason && !loading) {
        if (edit?.id === id) renderKeyEdit(row, edit, platform);
        else {
          const tools = element("div", "", "key-actions");
          tools.append(keyButton("恢复默认", name, () => word.shortcuts.reset(id), "link", !!edit),
            keyButton("更改", name, () => word.shortcuts.start(id), "compact", !!edit));
          row.append(tools);
        }
      }
      list.append(row);
    }
    note(page + "-keys-note", notes.join(""));
  }
  $("reload-keys").hidden = !canRead || !!(loading || edit);
  $("shortcut-message").classList.toggle("error", !!error);
  note("shortcut-message", message);
  if (edit && !$("settings").hidden) {
    const prompt = document.querySelector(".key-prompt");
    prompt.focus({ preventScroll: true });
    prompt.parentElement.scrollIntoView({ block: "nearest" });
  } else if (message && !$("settings").hidden) $("shortcut-message").scrollIntoView({ block: "nearest" });
}

function welcome() {
  const hasEntries = data.entries.length > 0;
  $("welcome-title").textContent = hasEntries ? "在 Word 正文开始默写" : "开始第一次默写";
  $("welcome-copy").textContent = hasEntries ? "输入词条，再紧接着输入一个左括号。" : "先添加词条和释义，或用示例词库试一试。";
  $("example-term").textContent = data.entries[0]?.term ?? "";
  $("start-options").hidden = hasEntries;
  $("example").hidden = !hasEntries;
}

function renderReport({ term, definition, hintCount, result }) {
  $("report-term").textContent = term + " · 对照结果";
  $("correct").textContent = result.correct;
  $("total").textContent = " / " + result.total + " 词";
  $("summary").textContent = "错写 " + result.wrong.length + " · 漏写 " + result.missing.length +
    " · 多写 " + result.extra.length + " · 提示 " + hintCount + " 次";
  let start = 0;
  for (const index of result.missing) {
    const token = result.expected[index];
    $("solution").append(definition.slice(start, token.start), element("mark", token.text));
    start = token.end;
  }
  $("solution").append(definition.slice(start));
  $("missing-legend").hidden = !result.missing.length;
}

function practice(active, report) {
  practicing = !!active;
  // 清空旧成绩、编辑表单、导入预览和导出文本，避免从隐藏标签页找回答案。
  if (practicing) resetLibraryViews();
  $("tab-library").disabled = practicing;
  $("tab-library").title = practicing ? "交卷或取消后可以查看词库" : "";
  $("solution").replaceChildren();
  $("active").hidden = !active;
  $("explain-help").hidden = practicing;
  $("explain-active").hidden = !practicing;
  $("welcome").hidden = !!active || !!report;
  $("report").hidden = !report;
  $("current-term").textContent = active?.term ?? "";
  $("hint-count").textContent = "已提示 " + (active?.hintCount ?? 0) + " 次";
  if (report) renderReport(report);
  else if (!active) welcome();
  tab("practice");
}

function explanationResult({ line = "", detail = "", choices = [], cancel, busy = false } = {}) {
  const notice = $("explanation-notice");
  $("explain").disabled = busy;
  $("explain").setAttribute("aria-busy", String(busy));
  $("explanation-line").textContent = line;
  note("explanation-detail", detail);
  const buttons = $("explanation-choices");
  buttons.replaceChildren(...choices.map(({ label, select }) => {
    const button = element("button", label, "compact");
    button.dir = "auto";
    button.onclick = select;
    return button;
  }));
  if (cancel) {
    const button = element("button", "取消", "link");
    button.onclick = cancel;
    buttons.append(button);
  }
  notice.hidden = !line;
  if (line) notice.scrollIntoView({ block: "nearest" });
}

function connection(state, warning) {
  const connected = state === "ready" || state === "poll";
  $("connection").textContent = { ready: "已连接", poll: "兼容模式", offline: "未连接" }[state];
  $("connection").classList.toggle("connected", connected);
  $("clean").disabled = $("explain").disabled = !connected;
  $("topic").disabled = !connected;
  $("resume-hint").disabled = $("resume-submit").disabled = !connected;
  note("host-warning", warning);
}
const topic = createTopicPanel({ path, entries: () => data.entries, openSettings: () => tab("settings") });
const word = createWordBridge({
  entries: () => data.entries, settings: () => data.settings, connection, practice, message, shortcuts: renderShortcuts,
  identifyTopic: topic.identifyTopic, topicResult: topic.topicResult,
  identifyExplanation: topic.identifyExplanation, explanationResult,
  topicBusy(busy) {
    if (busy) message("");
    topic.topicBusy(busy);
  }
});
renderShortcuts(word.shortcuts.state);
$("reload-keys").onclick = () => word.shortcuts.refresh();
window.addEventListener("keydown", event => {
  if (!word.shortcuts.recording) return;
  // 允许用 Tab 移到取消或保存，再用键盘操作按钮。Tab 本身不会成为组合键。
  const plain = !event.ctrlKey && !event.altKey && !event.metaKey;
  if (plain && event.code === "Tab") return;
  if (plain && ["Enter", "Space"].includes(event.code) && event.target.closest?.("button")) return;
  event.preventDefault();
  event.stopPropagation();
  word.shortcuts.keyDown(event);
}, true);
window.addEventListener("keyup", word.shortcuts.keyUp, true);
window.addEventListener("blur", word.shortcuts.cancel);
document.addEventListener("visibilitychange", () => { if (document.hidden) word.shortcuts.cancel(); });
for (const action of ["hint", "submit", "cancel", "explain", "topic"]) $(action).onclick = () => word.command(action);
for (const action of ["hint", "submit"]) $("resume-" + action).onclick = $(action).onclick;
$("clean").onclick = async () => {
  const button = $("clean");
  button.disabled = true;
  button.setAttribute("aria-busy", "true");
  message("正在清理当前文档…");
  try { await word.command("clean"); }
  finally {
    button.disabled = false;
    button.removeAttribute("aria-busy");
  }
};
$("again").onclick = () => practice(null);

function resetLibraryViews() {
  revision++;
  editing = null;
  pending = null;
  $("edit").reset();
  for (const id of ["paste", "file", "raw-backup", "search"]) $(id).value = "";
  for (const id of ["entries", "preview-list", "remove-copy", "preview-stats"]) $(id).replaceChildren();
  $("copy-backup").hidden = true;
  for (const section of $("library").children) section.hidden = section.id !== "browse";
}
function showLibrary(id) {
  if (practicing) return;
  revision++;
  for (const section of $("library").children) section.hidden = section.id !== id;
  tab("library");
}
function returnToList() {
  resetLibraryViews();
  limit = 50;
  showLibrary("browse");
  welcome();
}
for (const button of document.querySelectorAll("[data-back]")) button.onclick = returnToList;

function entryNode(entry) {
  const node = element("article", "", "entry");
  node.dir = "auto";
  node.append(element("strong", entry.term), element("p", entry.definition));
  if (entry.brief) node.append(element("small", "一句话解释 · " + entry.brief, "minor"));
  if (entry.parts?.length) node.append(element("small", "组成部分 · " + entry.parts.join("、"), "minor"));
  return node;
}
function renderEntries() {
  if (practicing) return;
  const query = termKey($("search").value);
  const rows = data.entries.filter(row => termKey(row.term).includes(query) || termKey(row.definition).includes(query));
  $("count").textContent = data.entries.length;
  $("entries").replaceChildren();
  $("more").hidden = rows.length <= limit;
  if (!rows.length) {
    $("entries").append(element("p", query ? "没有匹配的词条。" : "词库还是空的。点击「新增」或「批量导入」添加第一条。", "empty"));
  }
  for (const row of rows.slice(0, limit)) {
    const node = entryNode(row);
    const edit = element("button", "编辑", "link");
    const remove = element("button", "删除", "link remove");
    edit.onclick = () => editEntry(row);
    remove.onclick = () => {
      editing = { row, snapshot: { ...data } };
      $("remove-copy").textContent = "确定从本机词库删除「" + row.term + "」吗？";
      showLibrary("remove");
    };
    const controls = element("div", "", "row");
    controls.append(edit, remove);
    node.append(controls);
    $("entries").append(node);
  }
}
$("search").oninput = () => { limit = 50; renderEntries(); };
$("more").onclick = () => { limit += 50; renderEntries(); };
function editEntry(row) {
  editing = { row, snapshot: { ...data } };
  $("edit-title").textContent = row ? "编辑词条" : "新增词条";
  $("term").value = row?.term ?? "";
  $("definition").value = row?.definition ?? "";
  $("brief").value = row?.brief ?? "";
  $("parts").value = row?.parts?.join("\n") ?? "";
  showLibrary("edit");
  $("term").focus();
}
$("new-entry").onclick = () => editEntry(null);
$("edit").onsubmit = async event => {
  event.preventDefault();
  if (practicing || !editing) return;
  try {
    const { row: original, snapshot } = editing;
    const row = makeEntry($("term").value, $("definition").value, original?.history,
      $("brief").value, $("parts").value.split("\n"));
    if (snapshot.entries.some(item => item !== original && termKey(item.term) === termKey(row.term))) {
      throw new Error("词条已存在，请编辑原词条。大小写不区分。");
    }
    const entries = original ? snapshot.entries.map(item => item === original ? row : item) : [row, ...snapshot.entries];
    const ok = await save(snapshot, { entries });
    if (snapshot !== editing?.snapshot) return;
    returnToList();
    if (ok) message("已保存词条。");
  } catch (error) { message(error.message, true); }
};
$("delete").onclick = async () => {
  if (practicing || !editing) return;
  const { row, snapshot } = editing;
  const ok = await save(snapshot, { entries: snapshot.entries.filter(item => item !== row) });
  if (snapshot !== editing?.snapshot) return;
  returnToList();
  if (ok) message("已删除词条。");
};

function preview(rows, settings = null) {
  if (practicing) return;
  pending = { rows, settings, snapshot: { ...data } };
  const info = previewImport(data.entries, rows);
  $("preview-stats").textContent = "共 " + rows.length + " 条，其中 " + info.duplicates +
    " 条与已有词条重复。" + (info.repeats ? "本次导入另有 " + info.repeats + " 条重名，覆盖保留最后一条，跳过保留第一条。" : "");
  $("duplicates").hidden = !(info.duplicates || info.repeats);
  $("policy").value = "overwrite";
  $("restore-option").hidden = !settings;
  $("restore").checked = !!settings;
  $("preview-list").replaceChildren();
  for (const { row, existing, repeated } of info.rows) {
    const node = entryNode(row);
    if (existing || repeated) node.firstChild.after(element("span", "重复", "badge"));
    $("preview-list").append(node);
  }
  showLibrary("preview");
}
async function loadFile(getText, isBackup = false) {
  const id = ++revision;
  try {
    const text = await getText();
    if (id !== revision || practicing) return;
    if (isBackup) {
      const backup = readBackup(text);
      preview(backup.entries, backup.settings);
    } else preview(parseEntries(text, "csv"));
  } catch (error) {
    if (id === revision && !practicing) message(error.message, true);
  }
}
function sample() {
  return loadFile(async () => {
    const res = await fetch("./sample.csv?v=12");
    if (!res.ok) throw new Error("示例加载失败，请检查网站中的 sample.csv。");
    return res.text();
  });
}
$("try-sample").onclick = $("sample").onclick = sample;
$("import-first").onclick = $("open-import").onclick = $("revise").onclick = () => showLibrary("import");
$("file").onchange = () => {
  const file = $("file").files[0];
  $("file").value = "";
  if (file) loadFile(() => file.text(), /\.json$/i.test(file.name));
};
$("preview-text").onclick = () => {
  try { preview(parseEntries($("paste").value)); }
  catch (error) { message(error.message, true); }
};
$("confirm").onclick = async () => {
  if (practicing || !pending) return;
  const { snapshot, rows, settings } = pending;
  const changes = { entries: mergeEntries(snapshot.entries, rows, $("policy").value === "overwrite", !!settings) };
  if (settings && $("restore").checked) changes.settings = settings;
  const ok = await save(snapshot, changes);
  if (snapshot !== pending?.snapshot) return;
  returnToList();
  if (ok) message("导入完成，共 " + data.entries.length + " 条。回到「练习」即可开始。");
};
$("open-export").onclick = () => showLibrary("export");
function exportFile(json) {
  if (practicing) return;
  const text = json ? JSON.stringify(data, null, 2) : exportCSV(data.entries);
  $("raw-backup").value = text;
  $("copy-backup").hidden = false;
  const date = new Date().toISOString().slice(0, 10);
  try {
    download(text, json ? "application/json" : "text/csv", "dictation-backup-" + date + (json ? ".json" : ".csv"));
  } catch { message("Word 未能直接下载，请使用下方的复制方式。", true); }
}
$("csv").onclick = () => exportFile(false);
$("json").onclick = () => exportFile(true);
$("select-all").onclick = () => { $("raw-backup").focus(); $("raw-backup").select(); };

function updateAutoHint() {
  $("autoHintAfterSpace").disabled = data.settings.hintMode === "firstLetter";
}
function showSettings() {
  // 仅练习设置自动保存。AI 密钥、模型不得写入词库或被词库的跨面板刷新覆盖。
  for (const field of document.querySelectorAll("#settings .setting input")) {
    const key = field.name || field.id;
    const prop = field.type === "checkbox" ? "checked" : "value";
    if (field.type === "radio") field.checked = data.settings[key] === field.value;
    else field[prop] = data.settings[key];
    field.onchange = () => save({ ...data }, { settings: { ...data.settings, [key]: field[prop] } });
  }
  updateAutoHint();
}
window.addEventListener("storage", event => {
  if (event.key === storageKey || event.key === null) updateLibrary(library.reload);
});
note("save-warning", library.warning);
showSettings();
welcome();
word.connect().catch(() => connection("offline", "连接 Word 失败，请在可编辑文档中重新打开加载项。"));
