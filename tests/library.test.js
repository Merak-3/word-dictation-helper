import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  makeEntry, parseEntries, previewImport, mergeEntries, exportCSV, readBackup, defaults, openLibrary
} from "../js/library.js";

test("解析 BOM、中文表头、逗号、双引号、引号内换行和末尾空行", () => {
  const rows = parseEntries('\uFEFF词条,释义\r\n"New York","A city, called ""NY""."\r\n春天,"第一行\r\n第二行"\r\n\r\n', "csv");
  assert.deepEqual(rows, [makeEntry("New York", 'A city, called "NY".'), makeEntry("春天", "第一行\n第二行")]);
  assert.deepEqual(parseEntries(exportCSV(rows), "csv"), rows);
});

test("无表头、Tab 表格、竖线和前后空格", () => {
  const expected = [makeEntry("a", "1"), makeEntry("b", "2")];
  assert.deepEqual(parseEntries("term\tdefinition\ra\t1\t\rb\t2\t"), expected);
  assert.deepEqual(parseEntries(" a | 1\n\n b | 2"), expected);
  assert.deepEqual(parseEntries("a,1\nb,2", "csv"), expected);
  assert.deepEqual(parseEntries('a | "one | two"'), [makeEntry("a", "one | two")]);
});

test("格式错误不会静默丢掉某行或截断释义", () => {
  for (const text of ['a,"unclosed', "a,b,c,d,e", "a,", ",b", "term,definition", 'a,"b"c',
    "term,definition,parts,brief\na,b,c,d"]) {
    assert.throws(() => parseEntries(text, "csv"));
  }
  assert.throws(() => makeEntry("a\nb", "c"));
});

test("一句话解释和组成部分只保存非空单行文字，最多 20 项", () => {
  const entry = makeEntry("a", "b");
  assert.deepEqual(makeEntry("a", "b", {}, "  ", ["", "   "]), entry);
  assert.deepEqual(makeEntry("a", "b", {}, " 简介 ", [" 甲 ", "", "乙 "]),
    { ...entry, brief: "简介", parts: ["甲", "乙"] });
  const twenty = Array.from({ length: 20 }, (_, i) => String(i));
  assert.deepEqual(makeEntry("a", "b", {}, "", [...twenty, " "]).parts, twenty);
  for (const brief of ["一\n二", 7, null]) {
    assert.throws(() => makeEntry("a", "b", {}, brief), /一句话解释/);
  }
  for (const parts of ["甲;乙", ["甲\r乙"], [3], [...twenty, "21"]]) {
    assert.throws(() => makeEntry("a", "b", {}, "", parts), /组成部分/);
  }
});

test("CSV、Tab 和竖线支持两到四列，中英文表头和分号，保留旧版表格末尾的 Tab", () => {
  const expected = [
    makeEntry("a", "1"), makeEntry("b", "2", {}, "简介"),
    makeEntry("c", "3", {}, "", ["甲", "乙", "丙"]), makeEntry("d", "4", {}, "说明", ["小项"])
  ];
  for (const [delimiter, header] of [[",", "term,definition,BRIEF,Parts"],
    ["\t", "词条,释义,一句话解释,组成部分"], ["|", "词条,释义,简介,组成部分"]]) {
    const format = delimiter === "," ? "csv" : "paste";
    const lines = ["a,1", "b,2,简介", "c,3,, 甲; ;乙； 丙；", "d,4,说明,小项"];
    for (const rows of [lines, [header, ...lines]]) {
      const text = rows.map(line => line.replaceAll(",", delimiter) + (delimiter === "\t" ? "\t" : "")).join("\n");
      assert.deepEqual(parseEntries(text, format), expected);
    }
  }
  assert.deepEqual(parseEntries("词条|释义|简介\nb|2|简介"), [expected[1]]);
  assert.throws(() => parseEntries('a,b,"一\n二"', "csv"), /一句话解释/);
  assert.throws(() => parseEntries('a,b,,"甲\n乙"', "csv"), /组成部分/);
});

test("四列 CSV 导出后可带引号、逗号和组成部分再次导入，示例可连查两层", () => {
  const rows = parseEntries(readFileSync(new URL("../sample.csv", import.meta.url), "utf8"), "csv");
  const market = rows.find(row => row.term === "market failure");
  assert.ok(market.brief);
  assert.deepEqual(market.parts, ["monopoly", "externalities", "public goods", "information asymmetry"]);
  assert.ok(rows.find(row => row.term === market.parts[0]).brief);
  rows.push(makeEntry("a", "b", {}, '一句,"说明"', ["a,b", 'c"d']));
  const csv = exportCSV(rows);
  assert.ok(csv.startsWith("\uFEFFterm,definition,brief,parts\r\n"));
  assert.ok(csv.includes('"monopoly; externalities; public goods; information asymmetry"'));
  assert.deepEqual(parseEntries(csv, "csv"), rows);
});

test("导入预览区分已存在与文件内重名，覆盖、跳过均忽略大小写", () => {
  const existing = [makeEntry("Apple", "old", { attempts: 3 })];
  const incoming = parseEntries("apple | new\nCat | first\ncAT | last");
  const info = previewImport(existing, incoming);
  assert.equal(info.duplicates, 1);
  assert.equal(info.repeats, 1);
  const merged = mergeEntries(existing, incoming, true);
  assert.deepEqual(merged.map(row => row.definition), ["new", "last"]);
  assert.equal(merged[0].history.attempts, 3);
  assert.deepEqual(mergeEntries(existing, incoming, false).map(row => row.definition), ["old", "first"]);
  assert.equal(existing[0].definition, "old");
});

test("JSON 和本机存储完整保留词库、开关与颜色", () => {
  const map = new Map();
  const host = { localStorage: { getItem: key => map.get(key) ?? null, setItem: (key, text) => map.set(key, text) } };
  const library = openLibrary(host, "local");
  assert.deepEqual(library.data.settings, defaults);
  library.data.entries.push(makeEntry("apple", "apple", { attempts: 4, lastScore: 0.8, hints: 2 }, "苹果", ["果皮", "果肉"]));
  Object.assign(library.data.settings, { hintMode: "wholeWord", errorColor: "#aa3355", markHinted: false });
  assert.equal(library.save(), "");
  assert.deepEqual(openLibrary(host, "local").data, library.data);
  assert.deepEqual(readBackup(JSON.stringify(library.data)), library.data);
  assert.equal(library.data.version, 1);
  assert.deepEqual(readBackup('{"version":1,"entries":[{"term":"a","definition":"b"}],"settings":{}}').entries,
    [makeEntry("a", "b")]);
  assert.throws(() => readBackup('{"version":1,"entries":[{"term":"a","definition":"b","parts":"x"}],"settings":{}}'), /组成部分/);
  assert.throws(() => readBackup('{"version":1,"entries":[],"settings":{"hintColor":"red"}}'));
  assert.throws(() => readBackup("{}"));
});

test("旧词库和备份默认使用首字母，提示方式只接受约定的值", () => {
  const backup = settings => JSON.stringify({ version: 1, entries: [makeEntry("a", "b")], settings });
  const old = backup({ hintColor: "#303030", markHinted: false });
  const library = openLibrary({ localStorage: { getItem: () => old } }, "local");
  assert.equal(library.warning, "");
  assert.equal(library.data.entries[0].term, "a");
  assert.deepEqual(library.data.settings, { ...defaults, hintMode: "firstLetter", hintColor: "#303030", markHinted: false });
  for (const hintMode of ["firstLetter", "wholeWord", "letterByLetter"]) {
    assert.equal(readBackup(backup({ hintMode })).settings.hintMode, hintMode);
  }
  for (const hintMode of ["#112233", "other", true, null]) {
    assert.throws(() => readBackup(backup({ hintMode })), /提示方式/);
  }
});

test("逐字母自动提示默认关闭，开启后可从本机存储和 JSON 恢复", () => {
  let raw = JSON.stringify({ version: 1, entries: [], settings: { hintMode: "letterByLetter" } });
  const host = { localStorage: { getItem: () => raw, setItem: (_, text) => { raw = text; } } };
  const library = openLibrary(host, "local");
  assert.equal(library.data.settings.autoHintAfterSpace, false);
  library.data.settings.autoHintAfterSpace = true;
  assert.equal(library.save(), "");
  assert.deepEqual(openLibrary(host, "local").data, library.data);
  assert.deepEqual(readBackup(raw).settings, { ...defaults, hintMode: "letterByLetter", autoHintAfterSpace: true });
  assert.throws(() => readBackup(raw.replace('"autoHintAfterSpace":true', '"autoHintAfterSpace":"true"')), /开关/);
});

test("存储不可用、配额不足和损坏的旧数据不会导致崩溃或覆盖旧值", () => {
  const unavailable = openLibrary({ get localStorage() { throw Error("denied"); } }, "test");
  assert.match(unavailable.save(), /未能读取/);
  const quota = openLibrary({ localStorage: { getItem: () => null, setItem: () => { throw Error("full"); } } }, "test");
  assert.match(quota.save(), /保存失败/);
  let written = false;
  const broken = openLibrary({ localStorage: { getItem: () => "?", setItem: () => { written = true; } } }, "test");
  broken.save();
  assert.equal(written, false);
});

function sharedLibrary(entries = []) {
  let raw = JSON.stringify({ version: 1, entries, settings: {} });
  const localStorage = {
    getItem: () => raw,
    setItem: (_, text) => { raw = text; }
  };
  const open = () => openLibrary({ localStorage }, "shared");
  return { a: open(), b: open(), open, localStorage };
}

test("两面板合并保留解释和组成部分，对同一条的数组原地修改也会发现冲突", () => {
  const { a, b, open } = sharedLibrary([makeEntry("a", "b", {}, "旧", ["甲"])]);
  a.data.entries[0].brief = "新";
  assert.equal(a.save(), "");
  b.data.settings.markHinted = false;
  assert.equal(b.save(), "");
  assert.deepEqual(b.data.entries, [makeEntry("a", "b", {}, "新", ["甲"])]);
  a.data.entries[0].parts.push("乙");
  b.data.entries[0].parts[0] = "丙";
  assert.equal(a.save(), "");
  assert.match(b.save(), /待核对/);
  assert.deepEqual(open().data.entries, [
    makeEntry("a", "b", {}, "新", ["甲", "乙"]),
    makeEntry("a（待核对）", "b", {}, "新", ["丙"])
  ]);
});

test("两面板只合并各自的词条和设置，旧窗口的保存不会撤销删除", () => {
  const { a, b, open, localStorage } = sharedLibrary();
  a.data.entries.push(makeEntry("apple", "fruit"));
  a.data.settings.hintMode = "wholeWord";
  assert.equal(a.save(), "");
  b.data.settings.markHinted = false;
  assert.equal(b.save(), "");
  assert.deepEqual(open().data.entries, a.data.entries);
  assert.equal(b.data.settings.hintMode, "wholeWord");
  a.data.entries = [];
  a.save();
  b.data.entries.push(makeEntry("pear", "another fruit"));
  b.data.settings.errorColor = "#112233";
  assert.equal(b.save(), "");
  assert.deepEqual(open().data.entries, [makeEntry("pear", "another fruit")]);
  assert.equal(open().data.settings.markHinted, false);
  assert.equal(JSON.parse(localStorage.getItem()).revision, 4);
});

test("同名词条并发新增、编辑或导入时保留双方内容及历史，待核对副本不重名", () => {
  for (const existing of [false, true]) {
    const { a, b, open } = sharedLibrary(existing ? [makeEntry("Apple", "base")] : []);
    a.data.entries = [makeEntry("apple", "A"), makeEntry("APPLE（待核对）", "old")];
    a.save();
    b.data.entries = [makeEntry("APPLE", "B", { hints: 4 })];
    assert.match(b.save(), /其他面板.*待核对/);
    const rows = open().data.entries;
    assert.deepEqual(rows, [...a.data.entries, makeEntry("APPLE（待核对 2）", "B", { hints: 4 })]);
    assert.deepEqual(readBackup(JSON.stringify(b.data)).entries, rows);
    assert.equal(b.save(), "");
    assert.deepEqual(open().data.entries, rows);
  }
});

test("编辑表单打开期间接到刷新，提交旧表单也能发现冲突，不丢失别的词条", () => {
  const { a, b, open } = sharedLibrary([makeEntry("apple", "base")]);
  const snapshot = { ...b.data };
  a.data.entries[0].definition = "new";
  a.data.entries.push(makeEntry("added", "A"));
  a.data.settings.compareOnSubmit = false;
  a.save();
  assert.equal(b.reload(), "");
  assert.deepEqual(b.data, a.data);
  assert.match(b.save(snapshot, { entries: [makeEntry("apple", "draft")] }), /核对/);
  assert.deepEqual(open().data.entries.map(row => row.definition), ["new", "A", "draft"]);
  assert.equal(b.data.settings.compareOnSubmit, false);
});

test("删除与编辑同一词条都要提醒，既不复活原键也不丢失新释义", () => {
  for (const removeFirst of [true, false]) {
    const { a, b, open } = sharedLibrary([makeEntry("A", "base")]);
    a.data.entries = [];
    b.data.entries[0].definition = "new";
    const [first, last] = removeFirst ? [a, b] : [b, a];
    assert.equal(first.save(), "");
    assert.match(last.save(), /核对/);
    assert.deepEqual(open().data.entries, [makeEntry(removeFirst ? "A（待核对）" : "A", "new")]);
  }
});

test("保存失败后仍能导出未写入的更改，其他面板刷新与本机重试均保留这些内容", () => {
  const { a, b, open, localStorage } = sharedLibrary();
  const write = localStorage.setItem;
  localStorage.setItem = () => { throw Error("full"); };
  a.data.entries.push(makeEntry("A", "draft"));
  assert.match(a.save(), /本机保存失败/);
  localStorage.setItem = write;
  b.data.entries.push(makeEntry("B", "other"));
  b.save();
  assert.match(a.reload(), /本机保存失败/);
  assert.deepEqual(a.data.entries.map(row => row.term), ["B", "A"]);
  assert.equal(a.save(), "");
  assert.deepEqual(open().data, a.data);
});
