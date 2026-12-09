import { termKey } from "./practice.js?v=6";

export const defaults = Object.freeze({
  hintMode: "firstLetter", autoHintAfterSpace: false,
  markHinted: true, compareOnSubmit: true, punctuationCounts: false,
  hintedColor: "#e58219", errorColor: "#d63638", hintColor: "#b0b6c0"
});

export function makeEntry(term, definition, history = {}) {
  if (typeof term !== "string" || typeof definition !== "string" ||
      !term.trim() || !definition.trim() || /[\r\n]/.test(term.trim())) {
    throw new Error("请填写单行词条和非空释义。");
  }
  return { term: term.trim(), definition: definition.trim(), history: {
    attempts: Number.isSafeInteger(history?.attempts) ? history.attempts : 0,
    lastScore: Number.isFinite(history?.lastScore) ? history.lastScore : null,
    hints: Number.isSafeInteger(history?.hints) ? history.hints : 0
  } };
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

export function readBackup(text) {
  let data;
  try { data = JSON.parse(text.replace(/^\uFEFF/, "")); }
  catch { throw new Error("文件无法读取，请选择由默写助手导出的 JSON 备份。"); }
  if (data?.version !== 1 || !Array.isArray(data.entries) ||
      !data.settings || typeof data.settings !== "object" || Array.isArray(data.settings)) {
    throw new Error("备份格式不匹配，请检查文件和版本。");
  }
  return { version: 1, settings: readSettings(data.settings),
    entries: data.entries.map(row => makeEntry(row?.term, row?.definition, row?.history)) };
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
  if (/^(term|word|词条|单词|词语|词汇)$/i.test(rows[0]?.[0]) &&
      /^(definition|meaning|释义|定义|解释|含义|意思)$/i.test(rows[0]?.[1])) rows.shift();
  if (!rows.length) throw new Error("没有找到词条，请先添加两列内容。");
  return rows.map((row, index) => {
    // Some Word table copies include a trailing empty cell delimiter.
    if (delimiter === "\t" && row.length === 3 && !row[2]) row.pop();
    if (row.length !== 2 || !row.every(Boolean)) {
      throw new Error("第 " + (index + 1) + " 条需要两列非空内容。请检查分隔符，CSV 中含逗号的释义请加双引号。");
    }
    return makeEntry(...row);
  });
}

export function exportCSV(entries) {
  const escape = value => '"' + value.replaceAll('"', '""') + '"';
  return "\uFEFFterm,definition\r\n" +
    entries.map(row => escape(row.term) + "," + escape(row.definition)).join("\r\n") + "\r\n";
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

// Accessing window.localStorage itself can throw in a restricted Word WebView.
export function openLibrary(host, key) {
  let data = { version: 1, entries: [], settings: { ...defaults } };
  let unavailable = false;
  try {
    const raw = host.localStorage.getItem(key);
    if (raw !== null) data = readBackup(raw);
  } catch { unavailable = true; }
  return {
    data,
    warning: unavailable ? "未能读取本机词库。为保护原数据，本次更改只在当前窗口有效，请及时导出备份。" : "",
    save() {
      if (unavailable) return this.warning;
      try {
        host.localStorage.setItem(key, JSON.stringify(data));
        return "";
      } catch {
        return "本机保存失败，可能是存储空间不足。本次更改只在当前窗口有效，请立即导出 JSON 备份。";
      }
    }
  };
}
