import test from "node:test";
import assert from "node:assert/strict";
import { createWordBridge } from "../js/word.js";
import { defaults, makeEntry } from "../js/library.js";
import { wordHost } from "./support/word-host.js";

async function setup(options) {
  const model = wordHost(options);
  const settings = { ...defaults };
  const view = {
    settings: () => settings,
    entries: () => [makeEntry("apple", "One apple a day keeps the doctor away"), makeEntry("春天", "春风")],
    connection(state, text) { this.connected = state; this.warning = text; },
    practice(current, results) { this.current = current; this.results = results; },
    message(text) { this.notice = text; }
  };
  const bridge = createWordBridge(view, model.host);
  await bridge.connect();
  return { ...model, settings, view, bridge, commands: model.state.commands };
}

test("模拟 Word 跨行验收，提示不进入答案，交卷只染当前作答", async () => {
  const { state, type, view, commands, change } = await setup({ initial: "apple（旧答案\r" });
  await type("apple（");
  assert.deepEqual(view.current, { term: "apple", hintCount: 0 });
  await type("\rOne");
  await commands.DictationHint();
  assert.ok(state.text.endsWith("Onea…"));
  assert.equal(state.caret, state.text.length - 2);
  assert.equal(state.controls[0].appearance, "Hidden");
  assert.equal(state.controls[0].tag, "dictation-hint");
  assert.equal(state.colors.at(-1), defaults.hintColor);
  await change();
  await commands.DictationHint();
  assert.ok(state.text.endsWith("Oneapple"));
  assert.equal(state.caret, state.text.length - 5);
  assert.equal(state.controls.length, 1);
  await type(" ");
  for (const char of "apple") await type(char);
  assert.equal(state.controls.length, 0);
  assert.ok(state.text.endsWith("One apple"));
  assert.deepEqual(state.colors.slice(-5), Array(5).fill(defaults.hintedColor));
  await type(" a night the doctor away");
  await commands.DictationSubmit();
  assert.equal(view.current, null);
  assert.equal(view.results.hintCount, 2);
  assert.equal(view.results.result.correct, 6);
  assert.deepEqual(view.results.result.missing, [4]);
  assert.equal(state.colors[state.text.indexOf("night")], defaults.errorColor);
  assert.equal(state.colors[state.text.lastIndexOf("apple")], defaults.hintedColor);
  assert.notEqual(state.colors[0], defaults.hintedColor);
  assert.equal(state.tracked.size, 0);
  assert.ok(!state.text.includes("keeps"));
});

test("快速连按、换词、中文提示和取消均只处理专用控件", async () => {
  const { state, type, view, commands } = await setup();
  const other = { tag: "other", start: 0, end: 0 };
  state.controls.push(other);
  await type("APPLE(");
  await Promise.all([commands.DictationHint(), commands.DictationHint()]);
  assert.equal(state.text, "APPLE(One");
  await type("\r春天（");
  assert.equal(state.text, "APPLE(\r春天（");
  assert.equal(view.current.term, "春天");
  await commands.DictationHint();
  assert.ok(state.text.endsWith("春天（春"));
  await commands.DictationCancel();
  assert.equal(view.current, null);
  assert.deepEqual(state.controls, [other]);
  assert.equal(state.tracked.size, 0);
});

test("关闭整句对照仅清理，不生成报告也不标色", async () => {
  const { state, type, settings, view, bridge } = await setup();
  settings.compareOnSubmit = false;
  await type("apple(");
  await bridge.command("hint");
  await type("wrong ");
  await bridge.command("hint");
  await bridge.command("submit");
  assert.equal(state.text, "apple(wrong ");
  assert.equal(state.controls.length, 0);
  assert.equal(view.results, undefined);
  assert.ok(state.colors.every(color => color === "#000000"));
});

test("正在作答时关闭标记会还原提示色，全文结尾提示不添加内容", async () => {
  const { state, type, settings, view, bridge } = await setup();
  await type("apple(");
  await bridge.command("hint");
  await type("One");
  assert.equal(state.colors.at(-1), settings.hintedColor);
  settings.markHinted = false;
  await bridge.settingsChanged();
  assert.equal(state.colors.at(-1), "#000000");
  await type(" apple a day keeps the doctor away");
  await bridge.command("hint");
  assert.equal(view.notice, "已到释义结尾");
  assert.equal(state.controls.length, 0);
});

test("同样的单词出现多次，只改错误位置，光标后的原文保持原样", async () => {
  const { state, type, commands } = await setup({ initial: "后文 apple" });
  state.caret = 0;
  await type("apple(");
  await type("One apple a apple keeps the doctor away");
  await commands.DictationSubmit();
  assert.equal(state.colors[10], "#000000");
  assert.equal(state.colors[state.text.indexOf("apple keeps")], defaults.errorColor);
  assert.equal(state.colors.at(-1), "#000000");
  assert.ok(state.text.endsWith("后文 apple"));
});

test("初始旧括号、远程事件、其他段落事件均不触发", async () => {
  const { state, view, change } = await setup({ initial: "apple（" });
  await change();
  state.caret = 3;
  await change();
  state.caret = 6;
  await change("Remote");
  await change("Local", ["other"]);
  assert.equal(view.current, undefined);
});

for (const options of [{ events: false }, { failEvents: true }]) {
  test("不支持事件或注册失败时自动回退，移到旧括号不触发 " + JSON.stringify(options), async () => {
    const { view, state, type, change, bridge } = await setup({ ...options, initial: "apple(\r其他段落" });
    assert.equal(view.connected, "poll");
    assert.equal(state.interval, 400);
    state.caret = 6;
    await change();
    await change();
    assert.equal(view.current, undefined);
    await type(" apple（");
    assert.equal(view.current.term, "apple");
    await bridge.command("cancel");
    bridge.stopPolling();
    assert.equal(state.poll, null);
  });
}

test("面板重开后，即使没有活动会话也可清理残留灰字", async () => {
  const { state, type, bridge, host } = await setup();
  await type("apple(");
  await bridge.command("hint");
  const reopened = createWordBridge({ connection() {}, practice() {}, message() {} }, host);
  await reopened.connect();
  await reopened.command("clean");
  assert.equal(state.text, "apple(");
  assert.equal(state.controls.length, 0);
});

test("兼容模式在空段落第一次输入完整词条后也能触发", async () => {
  const { view, type, bridge } = await setup({ events: false });
  await type("apple（");
  assert.equal(view.current.term, "apple");
  await bridge.command("hint");
  await type("\rOne");
  await bridge.command("submit");
  assert.equal(view.results.result.correct, 1);
  bridge.stopPolling();
});

test("不支持快捷键可通过按钮操作，不支持 Word 时报告状态", async () => {
  const { state, bridge, view, type } = await setup({ shortcuts: false });
  assert.match(view.warning, /面板按钮/);
  assert.deepEqual(state.commands, {});
  await type("apple(");
  await bridge.command("hint");
  assert.ok(state.text.endsWith("O…"));
  await createWordBridge(view, {}).connect();
  assert.equal(view.connected, "offline");
});
