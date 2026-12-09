import test from "node:test";
import assert from "node:assert/strict";
import { defaultShortcuts, duplicateShortcut, shortcutError, shortcutFromEvent, shortcutLabels } from "../js/shortcuts.js";
import { createWordBridge } from "../js/word.js";
import { defaults, makeEntry } from "../js/library.js";
import { wordHost } from "./support/word-host.js";

const mac = { mac: true };
const hint = "DictationHint", submit = "DictationSubmit", clean = "DictationCancel";
const ctrlAlt = code => ({ code, ctrlKey: true, altKey: true });

test("按物理键位录制 Option 特殊字符、数字和标点，按 Mac 习惯显示键帽", () => {
  assert.equal(shortcutFromEvent({ ...ctrlAlt("KeyK"), key: "˚" }), "Ctrl+Alt+K");
  assert.equal(shortcutFromEvent({ code: "Digit1", metaKey: true, shiftKey: true, key: "!" }), "Cmd+Shift+1");
  assert.equal(shortcutFromEvent({ code: "AltLeft", altKey: true }), null);
  assert.equal(shortcutFromEvent({ code: "Minus", ctrlKey: true }), "Ctrl+-");
  assert.equal(shortcutFromEvent({ code: "Minus", ctrlKey: true, shiftKey: true }), "Ctrl+Shift+_");
  assert.equal(shortcutFromEvent({ code: "Equal", altKey: true, shiftKey: true }), "Alt+Shift++");
  assert.equal(shortcutFromEvent({ code: "NumpadAdd", ctrlKey: true }), "Ctrl++");
  assert.deepEqual(shortcutLabels("ctrl+alt+k", mac), ["Control", "Option", "K"]);
  assert.deepEqual(shortcutLabels("Command+Shift+1", mac), ["⌘", "Shift", "1"]);
  assert.deepEqual(shortcutLabels("Ctrl+Option+H"), ["Ctrl", "Alt", "H"]);
  assert.deepEqual(shortcutLabels("Ctrl+Shift++", mac), ["Control", "Shift", "+"]);
});

test("校验修饰键、单一主键、平台限制与浏览器保留组合", () => {
  for (const code of ["Tab", "Escape", "Enter", "ArrowLeft", "Space", "F1", "Equal", "Delete", "Backspace"]) {
    assert.match(shortcutError(shortcutFromEvent(ctrlAlt(code)), mac), /主键/, code);
  }
  for (const value of ["K", "Shift+K", "Ctrl+K+L", "Ctrl+Ctrl+K", "Ctrl+", "Ctrl+=", "Ctrl+.", "Ctrl+Alt"]) {
    assert.ok(shortcutError(value, mac), value);
  }
  for (const value of ["Alt+K", "Ctrl+Alt+X", "Cmd+Shift+1", "Option+-", "Ctrl+_", "Ctrl++"]) {
    assert.equal(shortcutError(value, mac), "", value);
  }
  assert.match(shortcutError("Cmd+K"), /Mac/);
  for (const value of ["Ctrl+X", "Ctrl+C", "Ctrl+V", "Ctrl+N", "Ctrl+W", "Shift+Ctrl+T", "Alt+Shift+S"]) {
    assert.match(shortcutError(value, { web: true }), /网页版/, value);
    assert.equal(shortcutError(value, mac), "");
  }
  assert.equal(shortcutError("Ctrl+Alt+X", { web: true }), "");
});

test("重复判断兼容 Office 返回的别名、修饰键顺序和同键符号，忽略自己和失效项", () => {
  const values = { [hint]: "Option+Control+k", [submit]: "Ctrl+-", [clean]: null };
  assert.equal(duplicateShortcut(values, submit, "Ctrl+Alt+K"), hint);
  assert.equal(duplicateShortcut(values, hint, "Ctrl+_"), submit);
  assert.equal(duplicateShortcut(values, hint, "Ctrl+Alt+K"), undefined);
  assert.equal(duplicateShortcut(values, clean, "Cmd+Alt+K"), undefined);
});

async function setup(options, configure) {
  const model = wordHost(options);
  configure?.(model.host.Office.actions, model.state);
  const view = {
    settings: () => defaults, entries: () => [makeEntry("apple", "One apple a day")],
    connection() {}, practice() {}, message() {},
    shortcuts(state) { this.keys = state; }
  };
  const bridge = createWordBridge(view, model.host);
  await bridge.connect();
  const editor = bridge.shortcuts;
  function record(id, event) {
    editor.start(id);
    editor.keyDown(event);
    editor.keyUp(event);
  }
  return { ...model, editor, view, record, bridge };
}

test("启动读取实际键位，保存后从 Office 回读，新键生效、旧键停用，重开保留并能恢复默认", async () => {
  const { host, state, editor, view, record, type, press } = await setup({ bindings: { [submit]: "Alt+M" } });
  assert.equal(view.keys.values[submit], "Alt+M");
  assert.equal(state.shortcutReads, 1);
  await type("apple（");
  record(hint, ctrlAlt("KeyK"));
  assert.equal(view.keys.edit.combo, "Ctrl+Alt+K");
  assert.equal(view.keys.values[hint], defaultShortcuts[hint]);
  await editor.save();
  assert.deepEqual(state.checks, [["Ctrl+Alt+K"]]);
  assert.deepEqual(state.writes, [{ [hint]: "Ctrl+Alt+K" }]);
  assert.equal(state.shortcutReads, 2);
  assert.equal(view.keys.values[hint], "Ctrl+Alt+K");
  await press("Ctrl+Alt+H");
  assert.equal(state.text, "apple（");
  await press("Ctrl+Alt+K");
  assert.equal(state.text, "apple（O");
  const reopened = createWordBridge(view, host);
  await reopened.connect();
  assert.equal(view.keys.values[hint], "Ctrl+Alt+K");
  await reopened.shortcuts.reset(hint);
  assert.deepEqual(state.writes.at(-1), { [hint]: null });
  assert.equal(view.keys.values[hint], defaultShortcuts[hint]);
  assert.equal(view.keys.values[submit], "Alt+M");
  assert.equal(state.shortcutReads, 4);
});

test("解释键可以更改和恢复，录制时检查其他动作是否已占用", async () => {
  const { state, editor, record, view, press, type } = await setup();
  const id = "DictationExplain";
  assert.equal(view.keys.values[id], "Ctrl+Alt+Shift+E");
  record(hint, { ...ctrlAlt("KeyE"), shiftKey: true });
  assert.match(view.keys.edit.error, /解释/);
  editor.cancel();
  record(id, ctrlAlt("KeyB"));
  await editor.save();
  assert.deepEqual(state.checks, [["Ctrl+Alt+B"]]);
  await type("(apple)");
  await press(defaultShortcuts[id]);
  assert.equal(state.text, "(apple)");
  await press("Ctrl+Alt+B");
  assert.equal(state.text, "(apple)\rapple：One apple a day");
  await editor.reset(id);
  assert.equal(view.keys.values[id], defaultShortcuts[id]);
  assert.deepEqual(state.writes, [{ [id]: "Ctrl+Alt+B" }, { [id]: null }]);
});

test("识别 topic 可以改键、检测重复并恢复默认，旧键在改键后停用", async () => {
  const { editor, record, view, press, state } = await setup({ initial: "一道题" });
  const id = "DictationTopic";
  let calls = 0;
  view.identifyTopic = async () => { calls++; return null; };
  view.topicBusy = () => {};
  record(hint, { ...ctrlAlt("KeyT"), shiftKey: true });
  assert.match(view.keys.edit.error, /识别 topic/);
  editor.cancel();
  record(id, ctrlAlt("KeyK"));
  await editor.save();
  await press(defaultShortcuts[id]);
  assert.equal(calls, 0);
  await press("Ctrl+Alt+K");
  assert.equal(calls, 1);
  await editor.reset(id);
  await press("Ctrl+Alt+Shift+T");
  assert.equal(calls, 2);
  assert.deepEqual(state.writes, [{ [id]: "Ctrl+Alt+K" }, { [id]: null }]);
});

test("录制时旧键不执行，取消和录制结束后恢复；无效组合和同时按两个主键都不能保存", async () => {
  const { state, view, editor, record, type, press } = await setup();
  await type("apple（");
  record(hint, ctrlAlt("KeyH"));
  for (const combo of Object.values(defaultShortcuts)) await press(combo);
  assert.equal(state.text, "apple（");
  assert.equal(state.tracked.size, 1);
  for (const event of [{ code: "KeyK", shiftKey: true }, { code: "KeyK" }, ctrlAlt("Tab"), ctrlAlt("KeyJ")]) {
    editor.keyDown(event);
    editor.keyUp(event);
    assert.ok(view.keys.edit.error);
    assert.equal(view.keys.edit.combo, null);
    await editor.save();
  }
  assert.match(view.keys.edit.error, /交卷/);
  editor.keyDown(ctrlAlt("KeyK"));
  editor.keyDown(ctrlAlt("KeyL"));
  assert.match(view.keys.edit.error, /一个主键/);
  await editor.save();
  assert.deepEqual(state.checks, []);
  assert.deepEqual(state.writes, []);
  editor.cancel();
  await press(defaultShortcuts[hint]);
  assert.equal(state.text, "apple（O");
});

test("被占用时先等待决定，取消不写入，确认只保存一次", async () => {
  const { state, view, editor, record } = await setup({ inUse: ["Ctrl+Alt+K"] });
  record(clean, ctrlAlt("KeyK"));
  await editor.save();
  assert.equal(view.keys.edit.phase, "confirm");
  assert.deepEqual(state.writes, []);
  editor.cancel();
  assert.equal(view.keys.values[clean], defaultShortcuts[clean]);
  record(clean, ctrlAlt("KeyK"));
  await editor.save();
  await Promise.all([editor.save(), editor.save()]);
  assert.deepEqual(state.writes, [{ [clean]: "Ctrl+Alt+K" }]);
  assert.equal(view.keys.values[clean], "Ctrl+Alt+K");
});

test("恢复默认同样检查重复或占用，冲突项不伪装成默认键位", async () => {
  const { state, view, editor } = await setup({
    bindings: { [hint]: null, [clean]: "Ctrl+Option+H" }, inUse: ["Ctrl+Alt+H"]
  });
  assert.equal(view.keys.values[hint], null);
  await editor.reset(hint);
  assert.match(view.keys.message, /一键清理/);
  assert.deepEqual(state.checks, []);
  await editor.reset(clean);
  await editor.reset(hint);
  assert.equal(view.keys.edit.phase, "confirm");
  assert.equal(view.keys.values[hint], null);
  await editor.save();
  assert.deepEqual(state.writes, [{ [clean]: null }, { [hint]: null }]);
  assert.equal(view.keys.values[hint], "Ctrl+Alt+H");
});

test("检查中取消后，迟到的检查结果不会写入或覆盖新的录制", async () => {
  const { host, state, view, editor, record } = await setup();
  const deferred = Promise.withResolvers();
  host.Office.actions.areShortcutsInUse = () => deferred.promise;
  record(hint, ctrlAlt("KeyK"));
  const pending = editor.save();
  editor.cancel();
  record(submit, ctrlAlt("KeyL"));
  deferred.resolve([{ shortcut: "Ctrl+Alt+K", inUse: false }]);
  await pending;
  assert.deepEqual(state.writes, []);
  assert.equal(view.keys.edit.combo, "Ctrl+Alt+L");
});

test("隐藏共享窗格会恢复正文快捷键，重开时读取 Office 的最新选择", async () => {
  const { state, editor, record, type, view, press } = await setup();
  await type("apple（");
  record(hint, ctrlAlt("KeyK"));
  await state.handlers.visibility({ visibilityMode: "Hidden" });
  assert.equal(editor.recording, false);
  await press(defaultShortcuts[hint]);
  assert.equal(state.text, "apple（O");
  state.bindings[hint] = null;
  await state.handlers.visibility({ visibilityMode: "Taskpane" });
  assert.equal(view.keys.values[hint], null);
  assert.deepEqual(state.writes, []);
});

test("网页版录制拒绝保留按键，Mac 重录时允许 ⌘ 释放前遗漏主键抬起事件", async () => {
  const web = await setup({ platform: "OfficeOnline" });
  web.record(submit, { code: "KeyN", ctrlKey: true });
  assert.match(web.view.keys.edit.error, /网页版/);
  const { editor, view } = await setup();
  editor.start(hint);
  editor.keyDown({ code: "KeyK", metaKey: true });
  editor.keyUp({ code: "MetaLeft" });
  editor.keyDown({ code: "Digit1", metaKey: true, shiftKey: true });
  assert.equal(view.keys.edit.combo, "Cmd+Shift+1");
});

test("Office 保存成功但冲突未选中时，以回读的空值为准", async () => {
  const { host, view, record, editor } = await setup();
  record(submit, ctrlAlt("KeyK"));
  host.Office.actions.getShortcuts = async () => ({ ...defaultShortcuts, [submit]: null });
  await editor.save();
  assert.equal(view.keys.values[submit], null);
  assert.match(view.keys.message, /有冲突，未生效/);
});

test("检查和写入失败时给出中文原因，保留 Office 中原来的自定义组合", async () => {
  const { view, state, record, editor } = await setup({ bindings: { [hint]: "Ctrl+Alt+Y" } });
  state.checkError = { code: "NetworkError" };
  record(hint, ctrlAlt("KeyK"));
  await editor.save();
  assert.match(view.keys.message, /未能检查.*网络/);
  assert.deepEqual(state.writes, []);
  state.checkError = null;
  for (const code of ["InvalidArgument", "InvalidOperation", "NotSignedIn", "AnonymousUser", "ApiNotFound"]) {
    state.writeError = { code };
    record(hint, ctrlAlt("KeyK"));
    await editor.save();
    assert.match(view.keys.message, /原组合未变/);
    assert.match(view.keys.message, code.startsWith("Invalid") ? /不接受/ : code === "ApiNotFound" ? /不支持/ : /登录/);
    assert.equal(view.keys.values[hint], "Ctrl+Alt+Y");
    assert.equal(state.bindings[hint], "Ctrl+Alt+Y");
    assert.equal(editor.recording, false);
  }
  assert.match(view.keys.reason, /不支持/);
  editor.start(hint);
  assert.equal(editor.recording, false);
});

test("缺少接口时只读，有读取能力则保留实际值，读取失败可以重试", async () => {
  const options = { bindings: { [hint]: "Ctrl+Alt+K" } };
  for (const missing of ["getShortcuts", "replaceShortcuts", "areShortcutsInUse", "associate"]) {
    const { view, state, editor } = await setup(options, actions => delete actions[missing]);
    assert.match(view.keys.reason, /不支持/);
    assert.equal(view.keys.values[hint], ["getShortcuts", "associate"].includes(missing) ? "Ctrl+Alt+H" : "Ctrl+Alt+K");
    editor.start(hint);
    await editor.reset(hint);
    assert.equal(editor.recording, false);
    assert.deepEqual(state.writes, []);
  }
  const { state, view, editor, record } = await setup(options, (_, state) => { state.readError = { code: "Anonymous" }; });
  assert.match(view.keys.reason, /登录/);
  assert.ok(view.keys.fallback);
  state.readError = null;
  await editor.refresh();
  assert.equal(view.keys.values[hint], "Ctrl+Alt+K");
  state.readError = { code: "NetworkError" };
  record(hint, ctrlAlt("KeyL"));
  await editor.save();
  assert.match(view.keys.reason, /已接受更改.*无法确认/);
  assert.equal(view.keys.values[hint], "Ctrl+Alt+K");
  state.readError = null;
  await editor.refresh();
  assert.equal(view.keys.values[hint], "Ctrl+Alt+L");
});
