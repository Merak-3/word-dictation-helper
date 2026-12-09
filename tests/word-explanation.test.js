import test from "node:test";
import assert from "node:assert/strict";
import { wordHost } from "./support/word-host.js";
import { createWordBridge } from "../js/word.js";
import { requestExplanation } from "../js/topic-panel.js";
import { openAISettings } from "../js/ai-settings.js";
import { defaults, makeEntry } from "../js/library.js";

const beveridge = makeEntry("Beveridge model", "详细释义", {}, "税收筹资。", ["taxes", "hospitals"]);
const bismarck = makeEntry("Bismarck model", "社会保险。下一句。");
const insurance = makeEntry("National Health Insurance", "全民医保。");
const library = [beveridge, bismarck, insurance];
const notes = "\rBeveridge model：税收筹资。\r1. taxes\r2. hospitals";
const social = "\rBismarck model：社会保险。";
const key = "sk-proj-simulated";

// 从读取选区一直走到适配器，只有 Word 和 HTTP 是模拟的。
async function setup(t, initial, { entries = library, ai = true, events = true } = {}) {
  const model = wordHost({ initial, events });
  let saved;
  const store = openAISettings({ localStorage: {
    getItem: () => saved ?? null, setItem: (_, value) => { saved = value; }
  } }, "/");
  if (ai !== null) store.save({ key, explain: ai });
  const requests = [];
  const view = {
    entries: () => entries, settings: () => defaults, connection() {}, practice() {},
    message(text) { this.notice = text; },
    identifyExplanation: (input, start) => requestExplanation(store, input, start),
    explanationResult(result) { this.panel = result; }
  };
  t.mock.method(globalThis, "fetch", async (_, { body }) => {
    const { messages } = JSON.parse(body);
    requests.push({ prompt: messages[0].content, ...JSON.parse(messages[1].content) });
    const result = await view.respond();
    return Response.json({ choices: [{ message: { content: JSON.stringify(result) } }] });
  });
  const bridge = createWordBridge(view, model.host);
  await bridge.connect();
  t.after(bridge.stopPolling);
  return { ...model, bridge, view, requests };
}

test("括住部分词名时按原名写出简介和组成部分，精确命中时保持旧提示，均不发请求", async t => {
  const initial = "（beveridge）\r（Beveridge model）";
  const { state, press, view, bridge, requests } = await setup(t, initial);
  state.caret = initial.indexOf("\r");
  await press("Ctrl+Alt+Shift+E");
  assert.equal(state.text, "（beveridge）" + notes + "\r（Beveridge model）");
  assert.equal(view.notice, "已按「Beveridge model」解释");
  assert.equal(state.caret, initial.indexOf("\r"));
  await bridge.command("explain");
  assert.equal(view.notice, "下面已经有解释了");
  state.caret = state.text.length;
  await bridge.command("explain");
  assert.equal(view.notice, "已在下方写出「Beveridge model」的解释。");
  assert.equal(state.insertedParagraphs.length, 6);
  assert.equal(state.tracked.size, 0);
  assert.deepEqual(requests, []);
});

for (const ai of [null, false]) {
  test((ai === null ? "无密钥" : "开关关闭") + "时不联网，列最短的八项，点击仅写一次，未命中不写入", async t => {
    const entries = [...library, ...Array.from({ length: 7 }, (_, i) => makeEntry(i + " model", "例"))];
    const initial = "（陌生词）\r（model）";
    const { state, bridge, view, requests } = await setup(t, initial, { entries, ai });
    await bridge.command("explain");
    const { choices } = view.panel;
    assert.deepEqual(choices.map(choice => choice.label), [...entries.slice(3), bismarck].map(item => item.term));
    assert.equal(state.text, initial);
    await Promise.all([choices[7].select(), choices[7].select()]);
    assert.equal(state.text, initial + social);
    assert.equal(view.notice, "已按「Bismarck model」解释");
    state.caret = initial.indexOf("\r");
    await bridge.command("explain");
    assert.equal(view.notice, "词库里没有「陌生词」，可以在词库里添加");
    assert.equal(state.text, initial + social);
    assert.equal(state.tracked.size, 0);
    assert.deepEqual(requests, []);
  });
}

test("多候选只发同级列表，中文译名无本机候选时按全词库编号，high 自动插入", async t => {
  const initial = "雇主与员工缴费（model）\r（俾斯麦模式）";
  const { state, bridge, view, requests } = await setup(t, initial);
  view.respond = () => ({ ids: [requests.length], confidence: "high" });
  state.caret = initial.indexOf("\r");
  await bridge.command("explain");
  assert.match(requests[0].prompt, /1\. Bismarck model .*\n2\. Beveridge model /);
  assert.ok(!requests[0].prompt.includes(insurance.term));
  assert.equal(requests[0].paragraph, initial.split("\r")[0]);
  state.caret = state.text.length;
  await bridge.command("explain");
  assert.equal(requests[1].query, "俾斯麦模式");
  for (const [i, entry] of library.entries()) assert.ok(requests[1].prompt.includes((i + 1) + ". " + entry.term));
  assert.equal(state.text, initial.replace("\r", social + "\r") + social);
  assert.equal(view.notice, "已按「Bismarck model」解释");
  assert.equal(state.tracked.size, 0);
});

test("选中缩写时截取附近一千个字符，low 需要确认，取消或发起新查词会释放旧范围", async t => {
  const prefix = "上段\r" + "𠮷".repeat(1010);
  const initial = prefix + "NHI 例子\r下段";
  const { state, bridge, view, requests } = await setup(t, initial);
  state.caret = prefix.length;
  state.selection = state.caret + 3;
  view.respond = () => ({ ids: [3], confidence: "low" });
  await bridge.command("explain");
  assert.equal(requests[0].query, "NHI");
  assert.equal(requests[0].paragraph, "𠮷".repeat(994) + "NHI 例子");
  assert.equal(view.panel.line, "你是不是要找「National Health Insurance」？");
  assert.deepEqual(view.panel.choices.map(item => item.label), ["解释它"]);
  const stale = view.panel.choices[0];
  await view.panel.cancel();
  assert.equal(state.tracked.size, 0);
  await bridge.command("explain");
  const superseded = view.panel.choices[0];
  await bridge.command("explain");
  await stale.select();
  await superseded.select();
  assert.equal(state.text, initial);
  assert.equal(state.tracked.size, 1);
  await view.panel.choices[0].select();
  assert.equal(state.text, prefix + "NHI 例子\rNational Health Insurance：全民医保。\r下段");
  assert.equal(state.tracked.size, 0);
});

test("无匹配时只提示，多编号、越界、空结果或网络故障时仍可手选本机候选", async t => {
  const initial = "（陌生词）\r（model）";
  const { state, view, bridge } = await setup(t, initial);
  state.caret = initial.indexOf("\r");
  view.respond = () => ({ ids: [], confidence: "low" });
  await bridge.command("explain");
  assert.equal(view.notice, "词库里没有「陌生词」，可以在词库里添加");
  assert.equal(state.tracked.size, 0);
  state.caret = initial.length;
  for (const ids of [[], [1, 2], [3], null]) {
    view.respond = () => {
      if (ids === null) throw new Error(key);
      return { ids, confidence: "high" };
    };
    await bridge.command("explain");
    assert.equal(state.text, initial);
    assert.deepEqual(view.panel.choices.map(item => item.label), [bismarck.term, beveridge.term]);
    if (ids?.length === 0) assert.match(view.panel.line, /词库里没有「model」/);
    else assert.match(view.panel.detail, ids ? /无法识别/ : /网络/);
    assert.ok(!view.panel.detail.includes(key));
  }
  await view.panel.choices[1].select();
  assert.equal(state.text, initial + notes);
  assert.equal(state.tracked.size, 0);
});

test("手选回查多段作答时沿用末段样式，重复解释不会覆盖已有笔记", async t => {
  const entries = [...library, makeEntry("test", "model and data")];
  const { state, view, bridge, type } = await setup(t, "", { ai: null, entries, events: false });
  await type("test（");
  await type("model\rand data");
  const answer = state.text;
  state.caret = answer.indexOf("model");
  state.selection = state.caret + 5;
  state.paragraphStyle = "复习";
  for (let i = 0; i < 2; i++) {
    await bridge.command("explain");
    await view.panel.choices[0].select();
    assert.equal(state.text, answer + social);
    assert.equal(state.insertedParagraphs[0].style, "复习");
    assert.equal(state.selections, 0);
  }
  assert.equal(view.notice, "下面已经有解释了");
  state.selection = null;
  state.caret = answer.length;
  await bridge.command("submit");
  assert.equal(state.tracked.size, 1); // 兼容模式仍需跟踪当前段落。
});

test("AI 命中后 Word 拒绝插入时报告错误码并释放查词范围", async t => {
  t.mock.method(console, "warn", () => {});
  const { state, view, bridge } = await setup(t, "（model）");
  view.respond = () => ({ ids: [2], confidence: "high" });
  state.paragraphError = Object.assign(Error("Protected"), { code: "AccessDenied" });
  await bridge.command("explain");
  assert.equal(state.text, "（model）");
  assert.match(view.notice, /写出解释：AccessDenied/);
  assert.equal(state.tracked.size, 0);
  assert.equal(view.panel, undefined);
});

for (const mode of ["等待时输入", "移到同文段落", "核对时移动", "手选前改写", "确认前改变选区"]) {
  test("等待查词不占用 Word 队列，" + mode + "只在面板显示结果", async t => {
    const initial = "甲（model）\r甲（model）";
    const { state, bridge, view, requests, type, replace } = await setup(t, initial);
    const started = Promise.withResolvers(), pending = Promise.withResolvers();
    view.respond = () => { started.resolve(); return pending.promise; };
    if (mode === "确认前改变选区") { state.caret = 2; state.selection = 7; }
    const work = bridge.command("explain");
    await started.promise;
    assert.equal(view.panel.line, "正在查找词条…");
    await bridge.command("explain");
    assert.equal(requests.length, 1);
    if (mode === "等待时输入") await type("新");
    if (mode === "移到同文段落") state.caret = initial.indexOf("\r");
    if (mode === "核对时移动") state.onSync = () => { state.onSync = null; state.caret = 0; };
    pending.resolve({ ids: mode === "手选前改写" ? [] : [1], confidence: mode === "确认前改变选区" ? "low" : "high" });
    await work;
    if (mode === "手选前改写") replace(initial.lastIndexOf("甲"), initial.lastIndexOf("甲") + 1, "乙");
    if (mode === "确认前改变选区") state.selection--;
    if (view.panel?.choices) await view.panel.choices[0].select();
    assert.equal(state.insertedParagraphs.length, 0);
    assert.equal(view.panel.line, social.slice(1));
    assert.match(view.panel.detail, /未写入正文/);
    assert.equal(state.tracked.size, 0);
  });
}
