import { termKey } from "./practice.js?v=6";
import { makeEntry, mergeEntries, openLibrary, parseEntries, previewImport, readBackup, exportCSV } from "./library.js?v=6";
import { createWordBridge } from "./word.js?v=6";
import { download } from "./download.js";

const $ = id => document.getElementById(id);
const tabs = [...document.querySelectorAll('[role="tab"]')];
const storageKey = "dictation-helper:v1:" + new URL(".", location.href).pathname;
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
function save() {
  note("save-warning", library.save());
}
function element(tag, text, style) {
  const node = document.createElement(tag);
  node.textContent = text;
  if (style) node.className = style;
  return node;
}
function tab(name) {
  if (practicing && name === "library") return;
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
for (const container of document.querySelectorAll(".shortcuts")) {
  container.append($("keys").content.cloneNode(true));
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
  $("welcome").hidden = !!active || !!report;
  $("report").hidden = !report;
  $("current-term").textContent = active?.term ?? "";
  $("hint-count").textContent = "已提示 " + (active?.hintCount ?? 0) + " 次";
  if (report) renderReport(report);
  else if (!active) welcome();
  tab("practice");
}

function connection(state, warning) {
  const connected = state === "ready" || state === "poll";
  $("connection").textContent = { ready: "已连接", poll: "兼容模式", offline: "未连接" }[state];
  $("connection").classList.toggle("connected", connected);
  $("clean").disabled = !connected;
  $("resume-hint").disabled = $("resume-submit").disabled = !connected;
  note("host-warning", warning);
}
const word = createWordBridge({
  entries: () => data.entries, settings: () => data.settings, connection, practice, message
});
for (const action of ["hint", "submit", "cancel"]) $(action).onclick = () => word.command(action);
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
      editing = row;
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
  editing = row;
  $("edit-title").textContent = row ? "编辑词条" : "新增词条";
  $("term").value = row?.term ?? "";
  $("definition").value = row?.definition ?? "";
  showLibrary("edit");
  $("term").focus();
}
$("new-entry").onclick = () => editEntry(null);
$("edit").onsubmit = event => {
  event.preventDefault();
  if (practicing) return;
  try {
    const row = makeEntry($("term").value, $("definition").value, editing?.history);
    if (data.entries.some(item => item !== editing && termKey(item.term) === termKey(row.term))) {
      throw new Error("词条已存在，请编辑原词条。大小写不区分。");
    }
    if (editing) data.entries[data.entries.indexOf(editing)] = row;
    else data.entries.unshift(row);
    save();
    returnToList();
    message("已保存词条。");
  } catch (error) { message(error.message, true); }
};
$("delete").onclick = () => {
  data.entries = data.entries.filter(row => row !== editing);
  save();
  returnToList();
  message("已删除词条。");
};

function preview(rows, settings = null) {
  if (practicing) return;
  pending = { rows, settings };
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
    const res = await fetch("./sample.csv");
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
$("confirm").onclick = () => {
  if (practicing || !pending) return;
  data.entries = mergeEntries(data.entries, pending.rows, $("policy").value === "overwrite", !!pending.settings);
  if (pending.settings && $("restore").checked) {
    data.settings = pending.settings;
    showSettings();
  }
  save();
  returnToList();
  message("导入完成，共 " + data.entries.length + " 条。回到「练习」即可开始。");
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
  $("autoHintAfterSpace").disabled = data.settings.hintMode !== "letterByLetter";
}
function showSettings() {
  for (const field of document.querySelectorAll("#settings input")) {
    const key = field.name || field.id;
    const prop = field.type === "checkbox" ? "checked" : "value";
    if (field.type === "radio") field.checked = data.settings[key] === field.value;
    else field[prop] = data.settings[key];
    field.onchange = () => {
      data.settings[key] = field[prop];
      if (key === "hintMode") updateAutoHint();
      save();
      word.settingsChanged(key);
    };
  }
  updateAutoHint();
}
note("save-warning", library.warning);
showSettings();
welcome();
word.connect().catch(() => connection("offline", "连接 Word 失败，请在可编辑文档中重新打开加载项。"));
