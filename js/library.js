import { termKey } from "./practice.js?v=13";

export const defaults = Object.freeze({
  hintMode: "firstLetter", autoHintAfterSpace: false,
  markHinted: true, compareOnSubmit: true, punctuationCounts: false,
  hintedColor: "#e58219", errorColor: "#d63638", hintColor: "#b0b6c0"
});

export function makeEntry(term, definition, history = {}, brief = "", parts = []) {
  if (typeof term !== "string" || typeof definition !== "string" ||
      !term.trim() || !definition.trim() || /[\r\n]/.test(term.trim())) {
    throw new Error("请填写单行词条和非空释义。");
  }
  const singleLine = value => typeof value === "string" && !/[\r\n\v\f\u2028\u2029]/.test(value.trim());
  if (!singleLine(brief)) throw new Error("一句话解释必须是单行文字。");
  if (!Array.isArray(parts) || !parts.every(singleLine)) {
    throw new Error("组成部分必须是单行文字列表，每行一项。");
  }
  const items = parts.map(part => part.trim()).filter(Boolean);
  if (items.length > 20) throw new Error("组成部分最多 20 项。");
  const entry = { term: term.trim(), definition: definition.trim(), history: {
    attempts: Number.isSafeInteger(history?.attempts) ? history.attempts : 0,
    lastScore: Number.isFinite(history?.lastScore) ? history.lastScore : null,
    hints: Number.isSafeInteger(history?.hints) ? history.hints : 0
  } };
  if (brief.trim()) entry.brief = brief.trim();
  if (items.length) entry.parts = items;
  return entry;
}

function readSettings(raw) {
  const settings = { ...defaults };
  for (const [key, fallback] of Object.entries(defaults)) {
    const value = raw?.[key];
    if (value === undefined) continue;
    if (key === "hintMode") {
      if (!["firstLetter", "wholeWord", "letterByLetter"].includes(value)) {
        throw new Error("备份中的提示方式无效。");
      }
    } else if (typeof value !== typeof fallback ||
               (typeof value === "string" && !/^#[0-9a-f]{6}$/i.test(value))) {
      throw new Error("备份中的颜色或开关设置无效。");
    }
    settings[key] = value;
  }
  return settings;
}

function readData(text) {
  let data;
  try { data = JSON.parse(text.replace(/^\uFEFF/, "")); }
  catch { throw new Error("文件无法读取，请选择由默写助手导出的 JSON 备份。"); }
  if (data?.version !== 1 || !Array.isArray(data.entries) ||
      !data.settings || typeof data.settings !== "object" || Array.isArray(data.settings)) {
    throw new Error("备份格式不匹配，请检查文件和版本。");
  }
  return { version: 1, revision: Number.isSafeInteger(data.revision) ? data.revision : 0,
    settings: readSettings(data.settings),
    entries: data.entries.map(row => makeEntry(row?.term, row?.definition, row?.history, row?.brief, row?.parts)) };
}

export function readBackup(text) {
  const { version, settings, entries } = readData(text);
  return { version, settings, entries };
}

// Read a whole file, since a quoted CSV / Excel cell can contain real line breaks.
function rowsOf(text, delimiter) {
  text = text.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  let field = "", quoted = false, closed = false, row = [];
  const rows = [];
  for (let i = 0; i <= text.length; i++) {
    const ch = text[i] ?? "\n";
    if (quoted) {
      if (ch !== '"') field += ch;
      else if (text[i + 1] === '"') { field += '"'; i++; }
      else { quoted = false; closed = true; }
    } else if (ch === delimiter || ch === "\n") {
      row.push(field.trim());
      field = "";
      closed = false;
      if (ch === "\n") {
        if (row.some(Boolean)) rows.push(row);
        row = [];
      }
    } else if (ch === '"' && !field.trim() && !closed) {
      quoted = true;
      field = "";
    } else if (closed && !/\s/.test(ch)) {
      throw new Error("引号后有多余的文字，请检查第 " + (rows.length + 1) + " 条。");
    } else field += ch;
  }
  if (quoted) throw new Error("有一处双引号未闭合，请检查导入内容。");
  return rows;
}

export function parseEntries(text, format = "paste") {
  const delimiter = format === "csv" ? "," : (text.includes("\t") ? "\t" : "|");
  const rows = rowsOf(text, delimiter);
  // Some Word table copies include a trailing empty cell delimiter.
  if (delimiter === "\t") {
    for (const row of rows) if (row.length === 5 && !row[4]) row.pop();
  }
  if (/^(term|word|词条|单词|词语|词汇)$/i.test(rows[0]?.[0]) &&
      /^(definition|meaning|释义|定义|解释|含义|意思)$/i.test(rows[0]?.[1])) {
    const header = rows.shift();
    if (header.length > 4 || (header[2] && !/^(brief|一句话解释|简介)$/i.test(header[2])) ||
        (header[3] && !/^(parts|组成部分)$/i.test(header[3]))) {
      throw new Error("表头依次为词条、释义、一句话解释、组成部分，后两列可省略。");
    }
  }
  if (!rows.length) throw new Error("没有找到词条，请先添加词条和释义。");
  return rows.map((row, index) => {
    const [term, definition, brief, parts] = row;
    if (!term || !definition || row.length > 4) {
      throw new Error("第 " + (index + 1) + " 条需要 2–4 列，词条和释义不能为空。CSV 中含逗号的字段请加双引号。");
    }
    return makeEntry(term, definition, undefined, brief, parts?.split(/[;；]/));
  });
}

export function exportCSV(entries) {
  const escape = value => '"' + value.replaceAll('"', '""') + '"';
  return "\uFEFFterm,definition,brief,parts\r\n" +
    entries.map(row => [row.term, row.definition, row.brief ?? "", row.parts?.join("; ") ?? ""]
      .map(escape).join(",")).join("\r\n") + "\r\n";
}

export function previewImport(existing, incoming) {
  const keys = new Set(existing.map(row => termKey(row.term)));
  const seen = new Set();
  const rows = incoming.map(row => {
    const key = termKey(row.term);
    const status = { row, existing: keys.has(key), repeated: seen.has(key) };
    seen.add(key);
    return status;
  });
  return { rows, duplicates: rows.filter(item => item.existing).length,
    repeats: rows.filter(item => item.repeated).length };
}

export function mergeEntries(existing, incoming, overwrite, restoreHistory = false) {
  const unique = new Map(existing.map(row => [termKey(row.term), row]));
  for (const row of incoming) {
    const key = termKey(row.term);
    const old = unique.get(key);
    if (old && !overwrite) continue;
    unique.set(key, old && !restoreHistory ? { ...row, history: old.history } : row);
  }
  return [...unique.values()];
}

const byTerm = rows => new Map(rows.map(row => [termKey(row.term), row]));
const sameEntry = (a, b) => a === b || JSON.stringify(a) === JSON.stringify(b);

// 以打开表单或上次读取时的内容为基准。没改过的键完全服从最新值，包括删除。
function mergeChanges(base, draft, latest) {
  const settings = { ...latest.settings };
  for (const key of Object.keys(defaults)) {
    if (base.settings[key] !== draft.settings[key]) settings[key] = draft.settings[key];
  }
  // 没有外部改动时沿用本窗口的排列（例如新增置顶）。
  if (base.entries === latest.entries || (base.revision === latest.revision &&
      base.entries.length === latest.entries.length &&
      base.entries.every((row, i) => sameEntry(row, latest.entries[i])))) {
    return { entries: draft.entries, settings, warning: "" };
  }
  const before = byTerm(base.entries), local = byTerm(draft.entries), result = byTerm(latest.entries);
  let copies = 0, skipped = 0;
  for (const key of new Set([...before.keys(), ...local.keys()])) {
    const old = before.get(key), row = local.get(key), current = result.get(key);
    if (sameEntry(row, old) || sameEntry(row, current)) continue;
    if (sameEntry(old, current)) {
      if (row) result.set(key, row);
      else result.delete(key);
    } else if (!row) {
      skipped++; // 不能按旧的删除确认框删除他人刚修改的版本。
    } else {
      // 对方删除时不复活原键。副本也要能搜索、导出和再次导入。
      let n = 1, term;
      do {
        term = row.term + "（待核对" + (n === 1 ? "" : " " + n) + "）";
        n++;
      } while (result.has(termKey(term)) || local.has(termKey(term)));
      result.set(termKey(term), { ...row, term });
      copies++;
    }
  }
  const warning = (copies ? "其他面板也改动了相同词条，已保留对方的更改，并将本次内容另存为 " +
    copies + " 条「待核对」副本，请在词库中核对。" : "") +
    (skipped ? "其他面板已更新 " + skipped + " 条词条，已跳过删除，请核对。" : "");
  return { entries: [...result.values()], settings, warning };
}

const readWarning = "未能读取本机词库。为保护原数据，本次更改只在当前窗口有效，请及时导出备份。";
const saveWarning = "本机保存失败，可能是存储空间不足。本次更改只在当前窗口有效，请立即导出 JSON 备份。";

export function openLibrary(host, key) {
  const empty = () => ({ version: 1, revision: 0, entries: [], settings: { ...defaults } });
  function read() {
    const raw = host.localStorage.getItem(key);
    return raw === null ? empty() : readData(raw);
  }
  let base, warning = "";
  try { base = read(); }
  catch { base = empty(); warning = readWarning; }
  const unavailable = !!warning;
  // 面板保留 data 引用。单独保存基准，避免直接编辑释义或练习记录时改变它。
  const data = { version: 1 };
  function display({ entries, settings }) {
    data.entries = entries.map(row => ({
      ...row, history: { ...row.history }, ...(row.parts && { parts: [...row.parts] })
    }));
    data.settings = { ...settings };
  }
  display(base);

  function sync(write) {
    if (unavailable) return warning;
    try {
      const latest = read();
      const merged = mergeChanges(base, data, latest);
      const { entries, settings } = merged;
      if (write) {
        const next = { version: 1, revision: latest.revision + 1, entries, settings };
        host.localStorage.setItem(key, JSON.stringify(next));
        base = next;
        warning = "";
      } else base = latest;
      display(merged);
      return warning + merged.warning;
    } catch {
      warning = saveWarning;
      return warning;
    }
  }

  return {
    data, warning,
    reload: () => sync(false),
    save(snapshot, changes) {
      // storage 事件可能在编辑、确认删除或预览导入过程中刷新了 data。
      let conflict = "";
      if (snapshot) {
        const merged = mergeChanges(snapshot, { ...snapshot, ...changes }, data);
        display(merged);
        conflict = merged.warning;
      }
      return conflict + sync(true);
    }
  };
}
