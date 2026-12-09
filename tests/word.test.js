import test from "node:test";
import assert from "node:assert/strict";
import { createWordBridge } from "../js/word.js";
import { defaults, makeEntry, parseEntries } from "../js/library.js";
import { wordHost } from "./support/word-host.js";

const marks = state => state.controls.filter(control => control.tag?.startsWith("dictation-mark-"));
const hints = state => state.controls.filter(control => control.tag === "dictation-hint");
const beforeKeeps = "\rOne apple a day ";

async function setup(options) {
  const model = wordHost(options);
  const settings = { ...defaults };
  const view = {
    settings: () => settings,
    entries: () => [makeEntry("apple", "One apple a day keeps the doctor away"), makeEntry("春天", "春风")],
    connection(state, text) { this.connected = state; this.warning = text; },
    practice(current, results) { this.current = current; this.results = results; },
    message(text, warning = false) { this.notice = text; this.warningShown = warning; }
  };
  const bridge = createWordBridge(view, model.host);
  await bridge.connect();
  return { ...model, settings, view, bridge, commands: model.state.commands };
}

async function economics(options) {
  const model = await setup(options);
  const entries = parseEntries([
    "term,definition,brief,parts",
    "market failure,市场失灵,市场未能有效配置资源。,monopoly; externalities; public goods; information asymmetry",
    "monopoly,垄断,市场由一家企业控制。,",
    "externalities,外部性,交易影响第三方。,",
    "failure,失败,,"
  ].join("\r\n"), "csv");
  model.view.entries = () => entries;
  return model;
}

const marketNotes = "\rmarket failure：市场未能有效配置资源。\r1. monopoly\r2. externalities" +
  "\r3. public goods\r4. information asymmetry";

const knownTopic = { topics: ["market failure"], confidence: "high" };
async function topicSetup(options, recognize = async () => knownTopic) {
  const model = await economics(options);
  const requests = [], busy = [];
  Object.assign(model.view, {
    identifyTopic(text) { requests.push(text); return recognize(text); },
    topicBusy(value) { busy.push(value); },
    topicResult(line, moved) { this.topic = { line, moved }; }
  });
  return { ...model, requests, busy };
}

test("识别跨段选区只发送题目，在末段后写普通笔记并去重，清理后还能选词解释", async () => {
  const question = "工厂排放污水。\r为什么均衡产量偏高？";
  const first = "复习：" + question + "（附注）", initial = first + "\r下一题";
  const { state, view, press, bridge, requests, busy } = await topicSetup({ initial });
  state.caret = first.indexOf(question);
  state.selection = state.caret + question.length;
  state.paragraphStyle = "复习笔记";
  const line = "Topic：market failure";
  await press("Ctrl+Alt+Shift+T");
  assert.deepEqual(requests, [question]);
  assert.deepEqual(busy, [true, false]);
  assert.deepEqual(view.topic, { line, moved: false });
  assert.equal(state.caret, first.indexOf(question));
  assert.equal(state.selection, state.caret + question.length);
  assert.equal(state.selections, 0);
  assert.equal(state.insertedParagraphs[0].style, "复习笔记");
  assert.equal(state.controls.length, 0);
  await bridge.command("topic");
  await bridge.command("clean");
  assert.equal(state.tracked.size, 0);
  assert.equal(state.insertedParagraphs.length, 1);
  assert.equal(state.text, first + "\r" + line + "\r下一题");
  state.caret = state.text.indexOf("market failure");
  state.selection = state.caret + "market failure".length;
  await bridge.command("explain");
  assert.equal(state.text, first + "\r" + line + marketNotes + "\r下一题");
});

test("光标取整段，整段选区带段落标记时不越过下一段，两个 topic 按顺序写入", async () => {
  const question = "为什么私人收益与社会收益存在差异？", prefix = "之前的题\r";
  for (const selected of [false, true]) {
    const initial = prefix + question + "\r我的旧笔记";
    const { state, bridge, view, requests } = await topicSetup({ initial, events: false }, async () => ({
      topics: ["externalities", "market failure"], confidence: "high"
    }));
    state.caret = prefix.length + (selected ? 0 : 3);
    if (selected) state.selection = initial.indexOf("我的旧笔记");
    await bridge.command("topic");
    assert.deepEqual(requests, [question]);
    const line = "Topic：externalities；market failure";
    assert.equal(state.text, prefix + question + "\r" + line + "\r我的旧笔记");
    assert.deepEqual(view.topic, { line, moved: false });
    assert.equal(state.tracked.size, 1); // 兼容模式的基线仍在。
    bridge.stopPolling();
  }
});

test("低把握写入同样的面板和正文提示，两种 Topic 开头都保留已有笔记", async () => {
  for (const confidence of ["low", "high"]) {
    let result = { ...knownTopic, confidence };
    const { state, view, bridge } = await topicSetup({ initial: "题目\r下一题" }, async () => result);
    state.caret = 1;
    const line = confidence === "low" ? "Topic（把握不大）：market failure" : "Topic：market failure";
    await bridge.command("topic");
    assert.deepEqual(view.topic, { line, moved: false });
    result = { topics: ["monopoly"], confidence: confidence === "low" ? "high" : "low" };
    await bridge.command("topic");
    assert.equal(state.text, "题目\r" + line + "\r下一题");
    assert.equal(state.insertedParagraphs.length, 1);
    assert.equal(state.tracked.size, 0);
  }
});

test("空词库不请求，没匹配时只在面板提示并释放范围", async () => {
  for (const empty of [false, true]) {
    const initial = "无关的题目";
    const { state, view, bridge, requests, busy } = await topicSetup({ initial },
      async () => ({ topics: [], confidence: "low" }));
    if (empty) view.entries = () => [];
    await bridge.command("topic");
    assert.deepEqual(requests, empty ? [] : [initial]);
    assert.equal(view.topic.line, empty ? "词库是空的，请先导入词条" : "词库里没有对得上的 topic，可能这部分内容还没加进词库");
    assert.equal(state.text, initial);
    assert.equal(state.insertedParagraphs.length, 0);
    assert.equal(state.tracked.size, 0);
    assert.deepEqual(busy, [true, false]);
  }
});

test("AI 等待期间可继续输入，不并发请求，移到相同文字或等长改写时只显示结果", async () => {
  const initial = "相同题目\r相同题目";
  for (const mode of ["type", "caret", "selection", "edit", "duringSync"]) {
    const ready = Promise.withResolvers(), pending = Promise.withResolvers();
    const { state, view, commands, bridge, type, replace, requests, busy } = await topicSetup({ initial }, () => {
      ready.resolve();
      return pending.promise;
    });
    state.caret = mode === "selection" ? 0 : 2;
    if (mode === "selection") state.selection = 4;
    const work = commands.DictationTopic();
    await ready.promise;
    await bridge.command("topic");
    assert.deepEqual(requests, ["相同题目"]);
    assert.deepEqual(busy, [true]);
    if (mode === "type") await type("新");
    if (mode === "caret") state.caret++;
    if (mode === "selection") { state.caret += 5; state.selection += 5; }
    if (mode === "edit") replace(0, 1, "不");
    if (mode === "duringSync") state.onSync = () => { state.onSync = null; state.caret = 0; };
    const edited = state.text;
    pending.resolve(knownTopic);
    await work;
    assert.deepEqual(busy, [true, false]);
    assert.equal(state.text, edited, mode);
    assert.equal(state.tracked.size, 0);
    assert.deepEqual(view.topic, { line: "Topic：market failure", moved: true }, mode);
  }
});

test("空白与超长不调用 AI，服务失败不写入，均释放题目范围和按钮", async () => {
  for (const initial of [" \r　", "问".repeat(4001), "问题"]) {
    const { state, view, bridge, requests, busy } = await topicSetup({ initial }, async () => null);
    state.selection = 0;
    await bridge.command("topic");
    if (initial === "问题") assert.deepEqual(requests, [initial]);
    else {
      assert.deepEqual(requests, []);
      assert.match(view.notice, initial.trim() ? /选中的内容太长，请只选一道题/ : /请选中题目/);
    }
    assert.equal(state.text, initial);
    assert.deepEqual(busy, [true, false]);
    assert.equal(view.topic, undefined);
    assert.equal(state.tracked.size, 0);
  }
});

test("默写中识别题目保留当前灰字，继续提示、输入和交卷时不算入 topic", async () => {
  const { state, view, type, bridge } = await topicSetup();
  view.entries = () => [makeEntry("apple", "One apple a day")];
  await type("apple（");
  await type("One apple\r");
  await bridge.command("hint");
  const control = hints(state)[0], before = state.text;
  state.caret = 0;
  state.selection = 5;
  await bridge.command("topic");
  assert.equal(hints(state)[0], control);
  assert.equal(state.text, before + "\rTopic：market failure");
  assert.deepEqual(view.current, { term: "apple", hintCount: 1 });
  state.selection = null;
  state.caret = control.start;
  await bridge.command("hint");
  await type("a day");
  await bridge.command("submit");
  assert.equal(view.results.result.correct, 4);
  assert.deepEqual(view.results.result.extra, []);
  assert.equal(view.results.hintCount, 2);
  assert.equal(state.text, "apple（One apple\ra day\rTopic：market failure");
  assert.equal(state.tracked.size, 0);
});

test("Word 拒绝写入 topic 时保留面板关键词，报告步骤和错误码，释放跟踪范围", async t => {
  t.mock.method(console, "warn", () => {});
  const { state, view, bridge, busy } = await topicSetup({ initial: "问题" });
  state.paragraphError = Object.assign(Error("Protected"), { code: "AccessDenied" });
  await bridge.command("topic");
  assert.match(view.notice, /写出 topic：AccessDenied/);
  assert.equal(view.topic.line, "Topic：market failure");
  assert.equal(state.text, "问题");
  assert.equal(state.tracked.size, 0);
  assert.deepEqual(busy, [true, false]);
});

test("括住词条不启动默写，快捷键写出解释和四个组成部分，可逐项再解释、去重、保留笔记", async () => {
  const { state, type, view, press, bridge } = await economics();
  for (const part of ["（", "market failure", "）"]) {
    await type(part);
    assert.equal(view.current, undefined);
  }
  const initial = state.text;
  await press("Ctrl+Alt+Shift+E");
  assert.equal(state.text, initial + marketNotes);
  assert.equal(state.caret, initial.length);
  assert.equal(state.selection, null);
  assert.equal(state.controls.length, 0);
  assert.equal(view.current, undefined);
  await bridge.command("explain");
  assert.match(view.notice, /下面已经有解释了/);
  assert.equal(state.text, initial + marketNotes);

  for (const [target, note] of [["monopoly", "monopoly：市场由一家企业控制。"],
    ["2. externalities\r", "externalities：交易影响第三方。"], ["public goods", null]]) {
    const before = state.text;
    const start = before.indexOf(target), end = start + target.length;
    state.caret = start;
    state.selection = end;
    await bridge.command("explain");
    assert.equal(state.caret, start);
    assert.equal(state.selection, end);
    const boundary = before.indexOf("\r", start);
    if (note) assert.equal(state.text, before.slice(0, boundary) + "\r" + note + before.slice(boundary));
    else {
      assert.match(view.notice, /词库里没有「public goods」，可以在词库里添加/);
      assert.equal(state.text, before);
    }
  }
  const notes = state.text;
  await bridge.command("clean");
  assert.equal(state.text, notes);
  assert.equal(state.controls.length, 0);
});

test("正文解释保留含缩写的第一句和超过 200 字的整句，手填简介始终优先", async () => {
  const long = "Stakeholders are people or groups who can influence a project or be affected by its decisions, " +
    "including employees, customers, investors, suppliers, local communities, public officials and local authorities.";
  assert.ok(long.length > 200);
  for (const [term, sentence, brief] of [
    ["U.S. health trade-offs", "The U.S. mixes public and private insurance."],
    ["Treaties", "Agreements such as Missouri v. Holland show that treaties can expand federal power."],
    ["Policy myopia", "Policy myopia is common in the U.S. political system because … elections."],
    ["Stakeholders", long], ["Stakeholders", long, "项目的利益相关者。"]
  ]) {
    const { view, state, bridge } = await setup({ initial: term });
    view.entries = () => [makeEntry(term, sentence + " More details.", {}, brief)];
    state.caret = 0;
    state.selection = term.length;
    await bridge.command("explain");
    assert.equal(state.text, term + "\r" + term + "：" + (brief || sentence));
  }
});

test("下一段已有本人改写的解释时，根据词条前缀去重，不覆盖笔记", async () => {
  const initial = "(apple)\rapple：我的笔记\r下一段";
  const { state, view, bridge } = await setup({ initial });
  state.caret = initial.indexOf("\r");
  await bridge.command("explain");
  assert.equal(state.text, initial);
  assert.match(view.notice, /下面已经有解释了/);
});

test("选区、混用括号内的光标和最长后缀都在整段之后写笔记，保留选区方向、原色与后文", async () => {
  for (const mode of ["selection", "inside", "suffix", "priority"]) {
    const bracketed = mode === "inside" || mode === "priority";
    const paragraph = bracketed ? "复习（Market Failure) 后文" : "复习 Market Failure 后文";
    const { state, bridge } = await economics({ initial: paragraph + "\r下一段", shortcuts: false,
      inheritHintColor: true, events: false });
    const caret = paragraph.indexOf("Failure") + (mode === "inside" ? 2 : "Failure".length);
    const selection = mode === "selection" ? paragraph.indexOf("Market") :
      mode === "priority" ? paragraph.indexOf("Failure") : null;
    state.caret = caret;
    state.selection = selection;
    state.colors.fill("#135792", 0, paragraph.length);
    state.paragraphStyle = "复习笔记";
    state.failColor = true;
    await bridge.command("explain");
    const notes = mode === "priority" ? "\rfailure：失败" : marketNotes;
    assert.equal(state.text, paragraph + notes + "\r下一段", mode);
    assert.equal(state.insertedParagraphs.length, mode === "priority" ? 1 : 5);
    assert.ok(state.insertedParagraphs.every(item => item.style === "复习笔记"));
    assert.equal(state.caret, caret);
    assert.equal(state.selection, selection);
    assert.ok(state.colors.slice(0, paragraph.length + notes.length).every(color => color === "#135792"));
    assert.equal(state.colors.at(-1), "#000000");
    assert.equal(state.controls.length, 0);
    bridge.stopPolling();
  }
});

test("过长或跨段的括号和选区只提示，未知词条不回退到括号或后缀", async () => {
  const long = "字".repeat(101);
  for (const [initial, caret, selection, missing] of [
    ["（market\rfailure）"], ["（market\rfailure）", 3], ["market\rfailure", 0, 14],
    // 光标前的 failure 本身在词库中，不能把跨段括号误当成普通后缀。
    ["（market\rfailure\r结尾）", "（market\rfailure".length],
    ["（market\r中间段\rfailure）", "（market\r中间段\rfailure".length],
    ["（failure\r中间段\r结尾）", "（failure".length],
    ["（开头\r甲\rfailure\r乙\r结尾）", "（开头\r甲\rfailure".length],
    ["(" + long + ")"], [long, 0, long.length], ["（market failure）", 2, 6, "arke"],
    ["（system outage）", undefined, null, "system outage"]
  ]) {
    const { state, view, commands } = await economics({ initial });
    state.caret = caret ?? initial.length;
    state.selection = selection ?? null;
    await commands.DictationExplain();
    if (missing) assert.ok(view.notice.includes("词库里没有「" + missing + "」，可以在词库里添加"), initial);
    else assert.match(view.notice, /请只括住或选中一个词条/, initial);
    assert.equal(state.text, initial);
    assert.equal(state.caret, caret ?? initial.length);
    assert.equal(state.selection, selection ?? null);
  }
});

test("明确选中的部分词名和包含词条的短语可以双向按完整单词匹配", async () => {
  for (const [initial, selection, expected] of [
    ["（market failure）", 7, marketNotes], ["（system failure）", null, "\rfailure：失败"]
  ]) {
    const { state, bridge } = await economics({ initial });
    if (selection) { state.caret = 1; state.selection = selection; }
    await bridge.command("explain");
    assert.equal(state.text, initial + expected);
  }
});

test("默写中解释先清灰字，光标前的词可以查，后续提示和交卷不把笔记算进作答", async () => {
  const { state, view, type, bridge, settings } = await setup();
  Object.assign(settings, { hintMode: "wholeWord", autoHintAfterSpace: true });
  await type("apple（");
  await type("\rOne apple");
  const answer = state.text;
  await bridge.command("hint");
  assert.equal(hints(state)[0].text, "a");
  await bridge.command("explain");
  const note = "\rapple：One apple a day keeps the doctor away";
  assert.equal(state.text, answer + note);
  assert.equal(hints(state).length, 0);
  assert.equal(state.caret, answer.length);
  assert.deepEqual(view.current, { term: "apple", hintCount: 1 });
  await type(" ");
  assert.equal(hints(state).length, 0);
  await bridge.command("hint");
  assert.equal(hints(state)[0].text, "a");
  await type("a day keeps the doctor away");
  await bridge.command("submit");
  assert.equal(view.results.result.correct, 8);
  assert.equal(view.results.hintCount, 2);
  assert.equal(state.text, answer + " a day keeps the doctor away" + note);
});

test("回头查多段作答中的词时，解释放在作答末段之后，交卷不把笔记算成多写", async () => {
  const answer = "apple（One apple\ra day keeps the doctor away";
  for (const mode of ["events", "poll", "resume"]) {
    const { state, type, view, bridge } = await setup({
      events: mode !== "poll", initial: mode === "resume" ? answer : ""
    });
    if (mode === "resume") await bridge.command("hint");
    else {
      await type("apple（");
      await type(answer.slice("apple（".length));
    }
    state.caret = answer.lastIndexOf("apple");
    state.selection = state.caret + 5;
    await bridge.command("explain");
    await bridge.command("explain");
    assert.match(view.notice, /下面已经有解释了/);
    assert.equal(state.text, answer + "\rapple：One apple a day keeps the doctor away", mode);
    assert.equal(state.caret, answer.lastIndexOf("apple"));
    assert.equal(state.selection, state.caret + 5);
    state.selection = null;
    state.caret = answer.length;
    await bridge.command("submit");
    assert.equal(view.results.result.correct, 8);
    assert.deepEqual(view.results.result.extra, []);
    assert.deepEqual(marks(state), []);
    assert.equal(state.tracked.size, mode === "poll" ? 1 : 0);
    bridge.stopPolling();
  }
});

test("作答中的光标不拿触发括号查词，明确选中作答文字仍能解释", async () => {
  const { state, type, view, bridge } = await setup();
  await type("apple（");
  await type("春天）");
  const original = state.text;
  for (const caret of [original.indexOf("春") + 1, original.length]) {
    state.caret = caret;
    await bridge.command("explain");
    assert.equal(state.text, original, "光标位置 " + caret);
    assert.equal(state.caret, caret);
  }
  state.caret = original.indexOf("春");
  state.selection = state.caret + 2;
  await bridge.command("explain");
  assert.equal(state.text, original + "\r春天：春风");
  assert.equal(view.current.term, "apple");
  state.selection = null;
  state.caret = state.text.length;
  await type("\r（春天）");
  await bridge.command("explain");
  assert.ok(state.text.endsWith("\r（春天）\r春天：春风"));
});

test("Word 拒绝写段落时报告写出解释和实际错误码", async t => {
  const warnings = t.mock.method(console, "warn", () => {});
  const { state, view, bridge } = await setup({ initial: "(apple)" });
  state.paragraphError = Object.assign(Error("Protected"), { code: "AccessDenied" });
  await bridge.command("explain");
  assert.equal(state.text, "(apple)");
  assert.equal(view.warningShown, true);
  assert.match(view.notice, /写出解释：AccessDenied/);
  assert.equal(warnings.mock.calls[0].arguments[0], "Word 写出解释");
});

async function letterPractice(autoHintAfterSpace = false, options) {
  const model = await setup(options);
  Object.assign(model.settings, { hintMode: "letterByLetter", autoHintAfterSpace });
  await model.type("apple（");
  await model.type(beforeKeeps);
  assert.equal(hints(model.state).length, 0);
  return model;
}

async function wholePractice(options) {
  const model = await setup(options);
  Object.assign(model.settings, { hintMode: "wholeWord", autoHintAfterSpace: true });
  await model.type("apple（");
  await model.type(beforeKeeps);
  assert.equal(hints(model.state).length, 0);
  await model.bridge.command("hint");
  assert.equal(hints(model.state)[0].text, "keeps");
  return model;
}

for (const markHinted of [true, false]) {
  test("整词只按一次键连续提示 keeps、the、doctor，交卷按开关标记并能清理 · " + markHinted, async () => {
    const { state, settings, bridge, view, type, change } = await wholePractice({ inheritHintColor: true });
    settings.markHinted = markHinted;
    const start = state.caret;
    for (const [word, next] of [["keeps", "the"], ["the", "doctor"], ["doctor", "away"]]) {
      await change(); // 插件自身的段落变化不能重插或计数。
      assert.equal(hints(state).length, 1);
      assert.equal(hints(state)[0].text, word);
      assert.equal(hints(state)[0].font.color, settings.hintColor);
      for (const letter of word) {
        await type(letter);
        assert.equal(hints(state).length, 0);
        assert.ok(state.colors.slice(start).every(color => color === "#000000"));
      }
      await type(" ");
      assert.equal(state.text.slice(state.caret), next);
      assert.equal(view.current.hintCount, 1);
    }
    await bridge.command("submit");
    assert.equal(view.results.hintCount, 1);
    assert.equal(view.results.result.correct, 7);
    assert.deepEqual(view.results.result.missing, [7]);
    assert.equal(state.text.slice(start), "keeps the doctor ");
    assert.deepEqual(marks(state).map(c => c.text), markHinted ? ["keeps", "the", "doctor"] : []);
    assert.ok(marks(state).every(c => c.font.color === settings.hintedColor));
    await bridge.command("clean");
    assert.equal(state.controls.length, 0);
    assert.ok(state.colors.every(color => color === "#000000"));
  });
}

test("整词接续处理标点、合并事件、漏词和已有后文，只标实际显示过的词", async () => {
  const { state, type, settings, bridge, view } = await setup({ initial: "已有后文" });
  Object.assign(settings, { hintMode: "wholeWord", autoHintAfterSpace: true });
  state.caret = 0;
  await type("apple（");
  await type("\rapple a day");
  await bridge.command("hint");
  await type(" ");
  assert.equal(state.text.slice(state.caret), "keeps已有后文");
  await type("keeps,");
  assert.equal(hints(state).length, 0);
  await type(" ");
  assert.equal(hints(state)[0].text, "the");
  await type("the doctor ");
  assert.equal(hints(state)[0].text, "away");
  await type("away ");
  assert.equal(hints(state).length, 0);
  await bridge.command("submit");
  assert.deepEqual(view.results.result.missing, [0]);
  assert.equal(view.results.hintCount, 1);
  assert.deepEqual(marks(state).map(c => c.text), ["keeps", "the", "away"]);
  assert.equal(state.text, "apple（\rapple a day keeps, the doctor away 已有后文");
});

test("整词打成 tha 后停止，改正和空格不会重启，再按提示键才会接续", async () => {
  const { state, type, replace, change, view, bridge } = await wholePractice();
  await type("keeps ");
  assert.equal(hints(state)[0].text, "the");
  await type("tha ");
  assert.equal(hints(state).length, 0);
  replace(state.caret - 2, state.caret - 1, "e");
  await change();
  await type(" ");
  assert.equal(hints(state).length, 0);
  await bridge.command("hint");
  assert.equal(hints(state)[0].text, "doctor");
  await type("doctor ");
  assert.equal(hints(state)[0].text, "away");
  assert.equal(view.current.hintCount, 2);
});

test("整词中文无需空格，在兼容模式和 Mac 取色降级时连续换字、标色并清理", async t => {
  t.mock.method(console, "warn", () => {});
  for (const events of [true, false]) {
    const { state, type, settings, bridge, view } = await setup({ events, failTextColor: true, inheritHintColor: true });
    Object.assign(settings, { hintMode: "wholeWord", autoHintAfterSpace: true });
    await type("春天（");
    await bridge.command("hint");
    assert.equal(hints(state)[0].text, "春");
    await type("春");
    assert.equal(state.text, "春天（春风");
    assert.equal(hints(state)[0].text, "风");
    await type("风");
    assert.equal(hints(state).length, 0);
    await bridge.command("submit");
    assert.equal(view.results.hintCount, 1);
    assert.deepEqual(marks(state).map(c => c.text), ["春", "风"]);
    await bridge.command("clean");
    assert.equal(state.text, "春天（春风");
    assert.ok(state.colors.every(color => color === "#000000"));
    assert.deepEqual(state.colorFailures, ["textColor"]);
    bridge.stopPolling();
  }
});

test("整词等待中关闭开关、切换方式、交卷、取消、清理、新题和离开作答都终止接续", async () => {
  for (const end of ["autoHintAfterSpace", "hintMode", "submit", "cancel", "clean", "new", "move", "select"]) {
    const { state, type, change, settings, bridge } = await wholePractice();
    await type("keeps");
    if (end in settings) {
      const original = settings[end];
      settings[end] = end === "hintMode" ? "firstLetter" : false;
      await bridge.settingsChanged(end);
      settings[end] = original;
      await bridge.settingsChanged(end);
    } else if (end === "new") await type("\r春天（");
    else if (end === "move" || end === "select") {
      if (end === "move") state.caret--;
      else state.selection = state.caret - 1;
      await change();
      state.caret = state.text.length;
      state.selection = null;
    } else await bridge.command(end);
    await type(" ");
    assert.equal(hints(state).length, 0, end);
  }
});

test("整词开关关闭和首字母方式均不自动接续，开关开启不追溯此前的手动提示", async () => {
  for (const hintMode of ["wholeWord", "firstLetter"]) {
    const { state, type, settings, bridge } = await setup();
    Object.assign(settings, { hintMode, autoHintAfterSpace: hintMode === "firstLetter" });
    await type("apple（");
    await bridge.command("hint");
    await type("One ");
    assert.equal(hints(state).length, 0);
    await bridge.command("hint");
    settings.autoHintAfterSpace = true;
    await bridge.settingsChanged("autoHintAfterSpace");
    await type("apple ");
    assert.equal(hints(state).length, 0);
  }
});

test("整词自动插入期间移动光标、选中文字或 Word 写入报错时静默停止，清理已建控件", async t => {
  const warnings = t.mock.method(console, "warn", () => {});
  for (const issue of ["move", "select", "fail"]) {
    const { state, type, change, view } = await wholePractice();
    await type("keeps");
    const original = state.text;
    state.onSync = () => {
      if (issue === "fail" && !hints(state).length) return;
      state.onSync = null;
      if (issue === "move") state.caret = 0;
      if (issue === "select") state.selection = state.caret - 1;
      if (issue === "fail") throw Object.assign(Error("write failed"), { code: "GeneralException" });
    };
    await type(" ");
    assert.equal(view.notice, undefined);
    assert.equal(view.current.hintCount, 1);
    assert.equal(state.text, original + " ");
    assert.equal(hints(state).length, 0);
    state.caret = state.text.length;
    state.selection = null;
    await change();
    await type("the ");
    assert.equal(hints(state).length, 0);
  }
  assert.equal(warnings.mock.callCount(), 1);
  assert.equal(warnings.mock.calls[0].arguments[0], "Word 插入提示");
});

test("整词自动接续中改写灰字仍保留文字、提醒核对并终止接续", async () => {
  const { state, type, editLegacyHint, change, view } = await wholePractice();
  await type("keeps ");
  editLegacyHint("我的正文");
  const original = state.text;
  await change();
  assert.equal(state.text, original);
  assert.equal(hints(state).length, 0);
  assert.match(view.notice, /有 1 处提示内容被保留，请核对/);
  await type(" ");
  assert.equal(hints(state).length, 0);
});

test("整词取色时才移开光标也不能拉回，合并输入与分开输入都撤下旧提示", async () => {
  for (const combined of [true, false]) {
    const { state, type, view } = await wholePractice();
    if (!combined) await type("keeps");
    const colorBatch = state.syncCount + 2;
    state.onSync = () => {
      if (state.syncCount !== colorBatch) return;
      state.onSync = null;
      state.caret = 0;
    };
    await type(combined ? "keeps " : " ");
    assert.equal(state.caret, 0);
    assert.equal(state.text, "apple（" + beforeKeeps + "keeps ");
    assert.equal(hints(state).length, 0);
    assert.equal(view.notice, undefined);
    state.caret = state.text.length;
    await type("the ");
    assert.equal(hints(state).length, 0);
  }
});

for (const [option, location] of [
  ["failWildcardSearch", "search"], ["failTextColor", "textColor"],
  ["failCollectionParent", "parentContentControlOrNullObject"]
]) {
  const options = { [option]: true, inheritHintColor: true };
  test("Mac 拒绝 " + location + " 时，三种方式都可补登记 Principal(、重复提示和清理", async t => {
    const warnings = t.mock.method(console, "warn", () => {});
    for (const hintMode of ["firstLetter", "wholeWord", "letterByLetter"]) {
      const { state, settings, view, bridge } = await setup({ ...options, initial: "Principal(" });
      view.entries = () => [makeEntry("Principal", "Most important")];
      settings.hintMode = hintMode;
      await bridge.command("hint");
      assert.equal(view.current.term, "Principal");
      assert.equal(state.text, "Principal(" + (hintMode === "wholeWord" ? "Most" : "M"));
      assert.equal(hints(state)[0].font.color, settings.hintColor);
      assert.equal(state.caret, "Principal(".length);
      await bridge.command("hint");
      assert.equal(state.text, "Principal(" + (hintMode === "letterByLetter" ? "M" : "Most"));
      assert.equal(view.current.hintCount, 2);
      assert.equal(view.notice, undefined);
      await bridge.command("clean");
      assert.equal(state.text, "Principal(");
      assert.equal(hints(state).length, 0);
      assert.equal(view.warningShown, false);
      assert.deepEqual(state.colorFailures, [location]);
    }
    assert.equal(warnings.mock.callCount(), 3);
    assert.deepEqual(warnings.mock.calls[0].arguments, ["Word 读取颜色", {
      code: "GeneralException", message: "Unsupported " + location, debugInfo: { errorLocation: location }
    }]);
  });

  test("Mac 拒绝 " + location + " 时，keeps 连续跟随、词尾撤下，交卷清理保留蓝色正文", async t => {
    t.mock.method(console, "warn", () => {});
    const { state, bridge, settings, view, type } = await letterPractice(false, options);
    const start = state.caret;
    state.colors[start - 1] = "#135792";
    await bridge.command("hint");
    assert.deepEqual(state.inputColor, { at: start, color: "#135792" });
    for (const letter of "keeps") {
      assert.equal(hints(state).length, 1);
      assert.equal(hints(state)[0].text, letter);
      assert.equal(state.colors[state.caret], settings.hintColor);
      await type(letter);
      assert.deepEqual(state.colors.slice(start, state.caret), Array(state.caret - start).fill("#135792"));
    }
    assert.equal(hints(state).length, 0);
    assert.equal(state.text, "apple（" + beforeKeeps + "keeps");
    assert.equal(view.notice, undefined);
    await bridge.command("submit");
    assert.equal(marks(state)[0].font.color, settings.hintedColor);
    await bridge.command("clean");
    assert.equal(view.warningShown, false);
    assert.deepEqual(state.colors.slice(start), Array(5).fill("#135792"));
    assert.deepEqual(state.colorFailures, [location]);
  });
}

test("Mac 直接交卷时主题色读取失败按 RGB 标色，清理混色词不依赖通配符", async t => {
  t.mock.method(console, "warn", () => {});
  const { state, bridge, view, settings } = await setup({
    initial: "apple(wrong", failTextColor: true, failWildcardSearch: true
  });
  state.colors.fill("#135792", 6);
  await bridge.command("submit");
  assert.equal(view.results.result.wrong.length, 1);
  assert.equal(marks(state)[0].font.color, settings.errorColor);
  state.colors[7] = "#00bb00";
  await bridge.command("clean");
  assert.deepEqual(state.colors.slice(6), ["#135792", "#00bb00", "#135792", "#135792", "#135792"]);
  assert.equal(view.warningShown, false);
  assert.equal(marks(state).length, 0);
});

test("交卷无法取得原色仍给出评分，清理时无法核对混色词则保留记录并报告步骤", async t => {
  t.mock.method(console, "warn", () => {});
  for (const clean of [false, true]) {
    const { state, bridge, view } = await setup({
      initial: "apple(wrong", failTextColor: !clean, failWildcardSearch: clean
    });
    state.onSync = () => {
      if (!state.colorFailures.length) return;
      state.onSync = null; // 只拒绝后备的 RGB 批次，仍可解除跟踪或重试清理。
      throw Object.assign(Error("No RGB"), { code: "NotSupported" });
    };
    await bridge.command("submit");
    assert.equal(view.results.result.wrong.length, 1);
    if (!clean) {
      assert.equal(marks(state).length, 0);
      assert.match(view.notice, /跳过这些标色/);
      continue;
    }
    state.colors[7] = "#00bb00";
    await bridge.command("clean");
    assert.equal(marks(state).length, 1);
    assert.match(view.notice, /清理未完成（读取颜色：NotSupported）/);
    await bridge.command("clean");
    assert.equal(marks(state).length, 0);
    assert.equal(state.colors[7], "#00bb00");
  }
});

test("逐字取色、光标 RGB 和括号取色都失败时仍跟随和清理，本题不反复尝试", async t => {
  const warnings = t.mock.method(console, "warn", () => {});
  const { state, bridge, type, view } = await letterPractice(false, { failWildcardSearch: true });
  let rejected = 0;
  state.onSync = () => {
    if (state.colorFailures.length && rejected < 2) {
      rejected++;
      throw Object.assign(Error("No RGB"), { code: "NotSupported" });
    }
  };
  await bridge.command("hint");
  for (const letter of "keeps") {
    assert.equal(hints(state)[0].text, letter);
    await type(letter);
  }
  assert.equal(hints(state).length, 0);
  await type(" ");
  await bridge.command("hint");
  assert.equal(hints(state)[0].text, "t");
  assert.equal(view.notice, undefined);
  await bridge.command("clean");
  assert.equal(state.text, "apple（" + beforeKeeps + "keeps ");
  assert.equal(view.warningShown, false);
  assert.deepEqual(state.colorFailures, ["search"]);
  assert.equal(warnings.mock.callCount(), 3);
});

test("跟随中第一次取色失败会重查光标位置，移开光标后只撤下灰字", async t => {
  const warnings = t.mock.method(console, "warn", () => {});
  for (const move of [true, false]) {
    const { state, bridge, change, replace, view } = await letterPractice(false, { inheritHintColor: true });
    await bridge.command("hint");
    const start = state.caret;
    replace(start, start, "k");
    if (move) state.caret = start;
    const colorBatch = state.syncCount + 2;
    state.onSync = () => {
      if (state.syncCount === colorBatch) throw Object.assign(Error("Color"), { code: "GeneralException" });
    };
    await change();
    assert.equal(view.notice, undefined);
    assert.equal(state.text, "apple（" + beforeKeeps + (move ? "k" : "ke"));
    assert.equal(state.caret, start + (move ? 0 : 1));
    if (!move) assert.equal(state.colors[start], "#000000");
    await bridge.command("cancel");
    assert.equal(hints(state).length, 0);
  }
  assert.equal(warnings.mock.callCount(), 2);
});

test("Mac 取色降级只在本题生效，跳过已有控件和手动颜色，最后一次输入不等事件也能清理", async t => {
  t.mock.method(console, "warn", () => {});
  const { state, bridge, view, settings, type, replace } = await letterPractice(false, {
    inheritHintColor: true, failCollectionParent: true
  });
  const start = state.caret;
  state.colors[5] = "#135792";
  state.colors[start - 1] = settings.hintColor;
  const protectedIndex = state.text.indexOf("e", 6);
  const custom = { id: 90, start: protectedIndex, end: protectedIndex + 1, tag: "user" };
  state.controls.push(custom);
  state.colors[protectedIndex] = settings.hintColor;
  await bridge.command("hint");
  await type("k");
  replace(state.caret, state.caret, "ee");
  state.colors[start + 1] = "#00bb00";
  await bridge.command("cancel");
  assert.equal(view.warningShown, false);
  assert.deepEqual(state.colors.slice(start), ["#135792", "#00bb00", "#135792"]);
  assert.equal(state.colors[protectedIndex], settings.hintColor);
  assert.deepEqual(state.controls, [custom]);
  await type("\rapple（");
  await bridge.command("hint");
  assert.equal(hints(state)[0].text, "O");
  assert.deepEqual(state.colorFailures, Array(2).fill("parentContentControlOrNullObject"));
});

test("操作失败时面板显示具体步骤和错误码，完整诊断只写入控制台", async t => {
  const warnings = t.mock.method(console, "warn", () => {});
  const error = Object.assign(Error("内部诊断"), { code: "InvalidArgument", debugInfo: { errorLocation: "Word.Range" } });
  const fail = () => { throw error; };
  for (const step of ["查找开头", "读取作答", "插入提示", "更新跟随", "清除灰字", "交卷标色"]) {
    const { state, bridge, view, type, settings } = await setup();
    settings.hintMode = "letterByLetter";
    if (step !== "查找开头") await type("apple(");
    if (step === "查找开头") state.onSync = () => { if (state.previousReads.length) fail(); };
    if (step === "读取作答") state.onSync = fail;
    if (step === "插入提示") state.onSync = () => { if (hints(state).length) fail(); };
    if (step === "更新跟随" || step === "清除灰字") {
      await bridge.command("hint");
      hints(state)[0][step === "更新跟随" ? "insertText" : "delete"] = fail;
    }
    if (step === "交卷标色") {
      await type("wrong");
      state.onSync = () => { if (marks(state).length) fail(); };
    }
    if (step === "更新跟随") await type("O");
    else await bridge.command(step === "交卷标色" ? "submit" : step === "清除灰字" ? "cancel" : "hint");
    assert.equal(view.warningShown, true);
    assert.equal(view.notice, "操作未完成（" + step + "：InvalidArgument）。请把光标放在可编辑正文的作答末尾再试，必要时点击「一键清理」。");
    assert.deepEqual(warnings.mock.calls.at(-1).arguments, ["Word " + step, {
      code: error.code, message: error.message, debugInfo: error.debugInfo
    }]);
  }
});

for (const markHinted of [true, false]) {
  test("继承提示灰后逐字还原 keeps 和自动提示的 the，交卷和清理保留正文色 " + markHinted, async () => {
    const { state, commands, settings, type } = await letterPractice(true, { inheritHintColor: true });
    settings.markHinted = markHinted;
    const start = state.caret;
    state.colors[start - 1] = "#1255ab";
    await commands.DictationHint();
    for (const letter of "keeps the") {
      const before = state.syncCount;
      await type(letter);
      assert.deepEqual(state.colors.slice(start, state.caret), Array(state.caret - start).fill("#1255ab"));
      if (hints(state).length) assert.equal(state.colors[state.caret], settings.hintColor);
      assert.ok(state.syncCount - before <= 3, "跟随时合并读写批次");
    }
    await commands.DictationSubmit();
    const color = markHinted ? settings.hintedColor : "#1255ab";
    assert.deepEqual(state.colors.slice(start), [...Array(5).fill(color), "#1255ab", ...Array(3).fill(color)]);
    await commands.DictationCancel();
    assert.deepEqual(state.colors.slice(start), Array(9).fill("#1255ab"));
  });
}

test("首字母、整个词和中文提示撤下时恢复正文色，不依赖标色或交卷", async () => {
  for (const hintMode of ["firstLetter", "wholeWord", "letterByLetter"]) {
    for (const [term, answer] of [["apple", "One"], ["春天", "春"]]) {
      const { state, settings, type, bridge } = await setup({ inheritHintColor: true, desktopColors: false });
      Object.assign(settings, { hintMode, markHinted: false });
      await type(term + "（");
      await bridge.command("hint");
      for (const char of answer) {
        await type(char);
        assert.equal(state.colors[state.caret - 1], "#000000", hintMode + char);
      }
      await bridge.command("submit");
      assert.ok(state.colors.every(color => color === "#000000"));
    }
  }
});

test("清除灰字赶在输入事件前，仍恢复自动色或主题色，清理后不变灰", async () => {
  for (const end of ["submit", "cancel", "clean", "hint", "hintMode"]) {
    for (const style of [{ auto: true }, { theme: "Accent5", tint: -0.35 }]) {
      const { state, bridge, settings, replace } = await letterPractice(false, { inheritHintColor: true });
      const start = state.caret;
      Object.assign(state.attributes[start - 1], style);
      if (style.theme) state.colors[start - 1] = "#4080bc";
      await bridge.command("hint");
      replace(start, start, "keeps");
      assert.equal(state.colors[start], settings.hintColor);
      if (end === "hintMode") {
        settings.hintMode = "wholeWord";
        await bridge.settingsChanged(end);
      } else await bridge.command(end);
      if (end === "submit") assert.equal(state.colors[start], settings.hintedColor);
      if (end !== "submit" && end !== "hintMode") assert.notEqual(state.colors[start], settings.hintColor, end);
      await bridge.command("clean");
      for (let i = start; i < start + 5; i++) {
        assert.equal(state.colors[i], style.theme ? "#4080bc" : "#000000", end);
        for (const [key, value] of Object.entries(style)) assert.equal(state.attributes[i][key], value);
      }
    }
  }
});

test("灰字回退到括号色，只修正本次作答内的同色字，保留其他颜色和已有控件", async () => {
  const { state, bridge, settings, type, replace, change } = await setup({ inheritHintColor: true, initial: "前\r后" });
  state.caret = 2;
  state.colors.fill(settings.hintColor);
  await type("apple（");
  state.colors[state.caret - 1] = "#0000ff";
  await type(beforeKeeps);
  const start = state.caret;
  state.colors[start - 1] = settings.hintColor;
  state.colors[start - 3] = settings.hintColor;
  state.controls.push({ tag: "dictation-mark-hint", id: 80, start: start - 3, end: start - 2 });
  Object.assign(settings, { hintMode: "letterByLetter", markHinted: false });
  await bridge.command("hint");
  assert.equal(hints(state)[0].text, "k");
  replace(start, start, "kee");
  state.colors[start + 1] = "#bb00bb";
  await change();
  assert.deepEqual(state.colors.slice(start - 1, state.caret), ["#0000ff", "#0000ff", "#bb00bb", "#0000ff"]);
  assert.equal(state.colors[start - 3], settings.hintColor);
  assert.equal(state.colors[0], settings.hintColor);
  assert.equal(state.colors.at(-1), settings.hintColor);
  assert.equal(hints(state)[0].font.color, settings.hintColor);
  await bridge.command("cancel");
  assert.equal(state.colors.at(-1), settings.hintColor);
});

test("更换灰字颜色按实际显示色还原，空格后重新读取正文色，打错停止也不留灰", async () => {
  const { state, bridge, settings, type, replace, change } = await letterPractice(true, { inheritHintColor: true });
  await bridge.command("hint");
  settings.hintColor = "#aa4499";
  await bridge.settingsChanged("hintColor");
  await type("k");
  assert.equal(state.colors[state.caret - 1], "#000000");
  assert.equal(hints(state)[0].font.color, settings.hintColor);
  await type("eeps");
  replace(state.caret, state.caret, " ");
  state.colors[state.caret - 1] = "#0000ff";
  await change();
  assert.equal(hints(state)[0].text, "t");
  await type("tx");
  assert.equal(hints(state).length, 0);
  assert.deepEqual(state.colors.slice(-8), [...Array(5).fill("#000000"), ...Array(3).fill("#0000ff")]);
});

test("标色前才继承到的灰色也不能写进原色记录", async () => {
  const { state, bridge, settings, type } = await letterPractice(false, { inheritHintColor: true });
  const start = state.caret;
  state.colors[start - 1] = "#135792";
  await bridge.command("hint");
  await type("keeps");
  const afterCleanup = state.syncCount + 2;
  state.onSync = () => {
    // 模拟清除控件之后 Word 才把格式传给整个词。
    if (state.syncCount !== afterCleanup) return;
    state.colors.fill(settings.hintColor, start);
    state.onSync = null;
  };
  await bridge.command("submit");
  assert.equal(marks(state)[0].font.color, settings.hintedColor);
  await bridge.command("clean");
  assert.deepEqual(state.colors.slice(start), Array(5).fill("#135792"));
});

test("逐字母 k → e → e → p → s，原控件内更新，词尾清除，默认不接续", async () => {
  const { state, commands, type, change, view, settings } = await letterPractice();
  const start = state.text;
  await commands.DictationHint();
  const [control] = hints(state);
  let typed = "";
  for (const letter of "keeps") {
    assert.deepEqual(hints(state), [control]);
    assert.equal(state.text, start + typed + letter);
    assert.equal(state.caret, control.start);
    assert.equal(control.text, letter);
    assert.equal(state.colors.at(-1), settings.hintColor);
    await change(); // 插件自身的写入也会产生段落事件。
    await type(letter);
    typed += letter;
  }
  assert.equal(state.replacements, 3);
  assert.equal(state.selections, 1);
  assert.equal(hints(state).length, 0);
  await type(" ");
  assert.equal(state.text, start + "keeps ");
  await commands.DictationSubmit();
  assert.equal(view.results.hintCount, 1);
  assert.equal(view.results.result.correct, 5);
  assert.deepEqual(marks(state).map(control => control.text), ["keeps"]);
  assert.equal(marks(state)[0].font.color, settings.hintedColor);
});

test("逐字母打错立刻停止，改正不自行重启，手动重启从当前前缀继续", async () => {
  const { state, commands, type, change, replace, view } = await letterPractice(true);
  const start = state.text;
  await commands.DictationHint();
  await type("k");
  await type("a");
  assert.equal(state.text, start + "ka");
  assert.equal(hints(state).length, 0);
  await commands.DictationHint();
  assert.equal(view.notice, "当前词与释义不符");
  assert.equal(view.current.hintCount, 1);
  assert.equal(hints(state).length, 0);
  replace(state.caret - 1, state.caret, "e");
  await change();
  assert.equal(state.text, start + "ke");
  await commands.DictationHint();
  assert.equal(state.text.slice(state.caret), "e");
  await type("e");
  assert.equal(state.text.slice(state.caret), "p");
  assert.equal(view.current.hintCount, 2);
});

for (const markHinted of [true, false]) {
  test("自动提示接续 the 并在末尾停止，按开关标记实际提示过的词 " + markHinted, async () => {
    const { state, commands, type, settings, view } = await letterPractice(true);
    settings.markHinted = markHinted;
    await commands.DictationHint();
    await type("keeps");
    assert.equal(hints(state).length, 0);
    await type(" ");
    assert.equal(state.text.slice(state.caret), "t");
    await type("t");
    assert.equal(state.text.slice(state.caret), "h");
    await type("he doctor a");
    assert.equal(state.text.slice(state.caret), "w");
    await type("way ");
    assert.equal(hints(state).length, 0);
    await commands.DictationHint();
    assert.equal(view.notice, "已到释义结尾");
    await commands.DictationSubmit();
    assert.equal(view.results.result.correct, 8);
    assert.equal(view.results.hintCount, 1);
    assert.deepEqual(marks(state).map(control => control.text), markHinted ? ["keeps", "the", "away"] : []);
    await commands.DictationCancel();
    assert.equal(state.controls.length, 0);
    assert.equal(state.text, "apple（" + beforeKeeps + "keeps the doctor away ");
  });
}

test("连续输入合并处理，灰字始终在光标后，保留后文并忽略过期的刷新", async () => {
  const model = await setup({ initial: "原有后文" });
  const { state, commands, type, settings, change, replace } = model;
  Object.assign(settings, { hintMode: "letterByLetter", autoHintAfterSpace: true });
  state.caret = 0;
  await type("apple（");
  await type(beforeKeeps);
  await commands.DictationHint();
  await Promise.all([type("k"), type("e"), type("e")]);
  assert.equal(state.text.slice(state.caret), "p原有后文");
  const previous = state.replacements;
  let pending, syncs = 0;
  state.onSync = () => {
    // 在读取答案的批次中，用户已经输入了余下字母和新词的开头。
    if (++syncs !== 2) return;
    replace(state.caret, state.caret, "s th");
    pending = change();
  };
  await type("p");
  await pending;
  assert.equal(state.replacements, previous); // 落后的那一帧已撤下，没有写入过时的 s。
  assert.equal(state.text, "apple（" + beforeKeeps + "keeps the原有后文");
  assert.equal(state.text.slice(state.caret), "e原有后文");
  assert.equal(state.selections, 2); // 停顿后只在最新光标处重新建立一次灰字。
  await commands.DictationCancel();
  assert.equal(state.text, "apple（" + beforeKeeps + "keeps th原有后文");
  assert.equal(state.controls.length, 0);
});

test("移动光标或选中文字后不把灰字移入正文，不改变选区", async () => {
  for (const select of [true, false]) {
    const { state, commands, type, change } = await letterPractice(true);
    await commands.DictationHint();
    await type("ke");
    const expected = state.text.slice(0, state.caret);
    state.caret--;
    if (select) state.selection = state.caret + 1;
    const before = state.caret;
    await change();
    assert.equal(state.text, expected);
    assert.equal(state.caret, before);
    assert.equal(state.selections, 1);
    assert.equal(hints(state).length, 0);
  }
});

test("逐字母提示被改写时保留用户内容，被手动删除时不再重建", async () => {
  for (const edit of [true, false]) {
    const { state, commands, type, change, replace, view } = await letterPractice(true);
    const original = state.text;
    await commands.DictationHint();
    const [control] = hints(state);
    if (edit) replace(control.start, control.end, "改");
    else control.delete(false);
    await change();
    assert.equal(state.text, original + (edit ? "改" : ""));
    if (edit) assert.match(view.notice, /保留手动编辑/);
    await type("k");
    assert.equal(hints(state).length, 0);
  }
});

test("逐字母尚未拼完就交卷，排除灰字，错误色优先，关闭对照时不留标记", async () => {
  for (const compareOnSubmit of [true, false]) {
    const { state, commands, settings, type, view } = await letterPractice(true);
    settings.compareOnSubmit = compareOnSubmit;
    await commands.DictationHint();
    await type("ke");
    assert.equal(state.text.slice(state.caret), "e");
    await commands.DictationSubmit();
    assert.equal(state.text, "apple（" + beforeKeeps + "ke");
    assert.equal(view.current, null);
    assert.equal(hints(state).length, 0);
    if (compareOnSubmit) {
      assert.equal(view.results.result.actual.at(-1).text, "ke");
      assert.equal(marks(state)[0].font.color, settings.errorColor);
    } else {
      assert.equal(view.results, undefined);
      assert.equal(marks(state).length, 0);
    }
  }
});

test("自动提示等空格时关闭开关、切换方式、交卷、清理或开始新词条都会结束跟随", async () => {
  for (const end of ["autoHintAfterSpace", "hintMode", "submit", "clean", "cancel", "new"]) {
    const { state, bridge, settings, type, view } = await letterPractice(true);
    await bridge.command("hint");
    await type("keeps");
    if (end === "new") {
      await type("\r春天（");
      assert.equal(view.current.term, "春天");
    } else if (end in settings) {
      const original = settings[end];
      settings[end] = end === "hintMode" ? "wholeWord" : false;
      await bridge.settingsChanged(end);
      settings[end] = original;
      await bridge.settingsChanged(end);
    } else await bridge.command(end);
    await type(" ");
    assert.equal(hints(state).length, 0, end);
  }
});

test("兼容模式换行后自动跟随，切换到中文按整字提示，取消后没有残留", async () => {
  const { state, bridge, type, view } = await letterPractice(true, { events: false });
  await bridge.command("hint");
  await type("keeps");
  await type("\r");
  assert.equal(state.text.slice(state.caret), "t");
  await type("th");
  assert.equal(state.text.slice(state.caret), "e");
  await type(" 春天（");
  assert.equal(view.current.term, "春天");
  assert.equal(hints(state).length, 0);
  await bridge.command("hint");
  assert.equal(state.text.slice(state.caret), "春");
  await type("春");
  assert.equal(hints(state).length, 0);
  await bridge.command("hint");
  assert.equal(state.text.slice(state.caret), "风");
  await bridge.command("cancel");
  assert.equal(state.controls.length, 0);
  assert.ok(state.text.endsWith("春天（春"));
  bridge.stopPolling();
});

test("模拟 Word 跨行验收，提示不进入答案，交卷只染当前作答", async () => {
  const { state, type, view, commands, change } = await setup({ initial: "apple（旧答案\r" });
  await type("apple（");
  assert.deepEqual(view.current, { term: "apple", hintCount: 0 });
  await type("\rOne");
  await commands.DictationHint();
  assert.ok(state.text.endsWith("Onea"));
  assert.equal(state.caret, state.text.length - 1);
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
  assert.deepEqual(state.controls.map(c => c.tag), ["dictation-mark-hint"]);
  assert.equal(state.controls[0].appearance, "Hidden");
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

test("练习中切换提示方式清掉旧灰字，切回首字母后从第一级开始", async () => {
  const { state, settings, type, commands, bridge } = await setup();
  await type("apple（");
  await type("\rOne ");
  await commands.DictationHint();
  assert.equal(state.text.slice(state.caret), "a");
  settings.hintMode = "wholeWord";
  await bridge.settingsChanged("hintMode");
  assert.equal(state.text, "apple（\rOne ");
  await commands.DictationHint();
  assert.equal(state.text.slice(state.caret), "apple");
  settings.hintMode = "firstLetter";
  await bridge.settingsChanged("hintMode");
  await commands.DictationHint();
  assert.equal(state.text.slice(state.caret), "a");
  assert.equal(state.controls.length, 1);
});

for (const markHinted of [true, false]) {
  test("整个词首次提示与交卷标色，标记开关 " + markHinted, async () => {
    const { state, settings, type, commands, view } = await setup();
    Object.assign(settings, { hintMode: "wholeWord", markHinted });
    await type("apple（");
    await type("\rOne ");
    await commands.DictationHint();
    assert.equal(state.text.slice(state.caret), "apple");
    await type("apple");
    await commands.DictationSubmit();
    assert.equal(view.results.hintCount, 1);
    assert.equal(view.results.result.correct, 2);
    assert.equal(state.text, "apple（\rOne apple");
    assert.deepEqual(state.colors.slice(-5), Array(5).fill(markHinted ? settings.hintedColor : "#000000"));
  });
}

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

test("面板打开前已经写了三段，首次按键批量补登记并提示，交卷沿用原锚", async () => {
  const { state, type, commands, view } = await setup({ initial: "apple（\rOne\rapple " });
  assert.equal(view.current, undefined);
  assert.deepEqual(state.previousReads, []);
  await commands.DictationHint();
  assert.deepEqual(view.current, { term: "apple", hintCount: 1 });
  assert.equal(hints(state)[0].text, "a");
  assert.equal(state.previousReads.length, 4);
  assert.equal(new Set(state.previousReads).size, 1);
  await type("a day keeps the doctor away");
  await commands.DictationSubmit();
  assert.equal(view.results.result.correct, 8);
  assert.equal(view.results.hintCount, 1);
  assert.equal(state.previousReads.length, 4);
  assert.equal(state.tracked.size, 0);
});

test("未登记会话时跨段找回漏词、词形变化的作答，首字母和整词对齐，交卷严格标错", async () => {
  const initial = "deputy（person\rdirectly subordinated";
  const { state, commands, view, type, change, settings } = await setup({ initial });
  view.entries = () => [makeEntry("deputy", "A person directly subordinate to the head…")];
  await commands.DictationHint();
  assert.equal(hints(state)[0].text, "t");
  await change();
  await commands.DictationHint();
  assert.equal(hints(state)[0].text, "to");
  await type(" ");
  assert.equal(hints(state)[0].text, "to");
  await type("t");
  assert.equal(hints(state).length, 0);
  assert.equal(marks(state).length, 0);
  await type("o");
  assert.deepEqual(marks(state).map(mark => mark.text), ["to"]);
  await type(" the head");
  await commands.DictationSubmit();
  assert.equal(state.text, initial + " to the head");
  assert.equal(view.results.hintCount, 2);
  assert.equal(view.results.result.correct, 5);
  assert.deepEqual(view.results.result.missing, [0]);
  assert.deepEqual(view.results.result.wrong, [{ expected: 3, actual: 2 }]);
  assert.deepEqual(marks(state).map(mark => [mark.text, mark.font.color]),
    [["to", settings.hintedColor], ["subordinated", settings.errorColor]]);
});

test("多写一词后灰字不提前消失，提示词与多写词分别标色，后文不受影响", async () => {
  const { state, commands, view, settings, type, change } = await setup({ initial: "后文 keeps" });
  state.caret = 0;
  settings.hintMode = "wholeWord";
  await type("apple(");
  await type("One extra apple a day ");
  await commands.DictationHint();
  await change();
  assert.equal(hints(state)[0].text, "keeps");
  await type("k");
  assert.equal(hints(state).length, 0);
  assert.equal(marks(state).length, 0);
  await type("eeps");
  assert.deepEqual(marks(state).map(mark => mark.text), ["keeps"]);
  await commands.DictationSubmit();
  assert.deepEqual(view.results.result.extra, [1]);
  assert.equal(state.colors[state.text.indexOf("extra")], settings.errorColor);
  assert.equal(state.colors[state.text.indexOf("keeps")], settings.hintedColor);
  assert.equal(state.colors.at(-1), "#000000");
});

test("提示词已标色后删除前面的多写词，立即交卷不会重复标色或误报警告", async () => {
  const { state, commands, view, type, change, replace, settings } = await setup({ initial: "apple(One extra " });
  await commands.DictationHint();
  await type("apple");
  assert.deepEqual(marks(state).map(mark => mark.text), ["apple"]);
  const extra = state.text.indexOf("extra ");
  replace(extra, extra + "extra ".length, "");
  await change();
  await commands.DictationSubmit();
  assert.equal(view.notice, undefined);
  assert.equal(view.results.result.correct, 2);
  assert.equal(state.text, "apple(One apple");
  assert.deepEqual(marks(state).map(mark => [mark.text, mark.font.color]), [["apple", settings.hintedColor]]);
  await commands.DictationCancel();
  assert.deepEqual(state.controls, []);
  assert.ok(state.colors.every(color => color === "#000000"));
});

test("带括号的释义可补登记并逐字母接续，漏词后只标记实际看到提示的词", async () => {
  const initial = "apple(apple (a fruit）\ra day ke";
  const { state, commands, view, settings, type } = await setup({ initial });
  view.entries = () => [makeEntry("apple", "One apple (a fruit) a day keeps the doctor away")];
  Object.assign(settings, { hintMode: "letterByLetter", autoHintAfterSpace: true });
  await commands.DictationHint();
  assert.equal(hints(state)[0].text, "e");
  await type("e");
  assert.equal(hints(state)[0].text, "p");
  await type("ps");
  assert.equal(hints(state).length, 0);
  await type("\r");
  assert.equal(hints(state)[0].text, "t");
  await type("t");
  assert.equal(hints(state)[0].text, "h");
  await type("he doctor away");
  await commands.DictationSubmit();
  assert.equal(state.text, initial + "eps\rthe doctor away");
  assert.equal(view.results.hintCount, 1);
  assert.deepEqual(view.results.result.missing, [0]);
  assert.deepEqual(marks(state).map(mark => mark.text), ["keeps", "the"]);
});

test("首次直接交卷只处理光标前的答案，锚定跳过配对与非词条后的正确括号", async () => {
  const before = "apple(旧) apple(One apple (a fruit） a day (note";
  const initial = before + "） 春天（春风";
  const { state, view, commands } = await setup({ initial });
  state.caret = before.length;
  await commands.DictationSubmit();
  assert.equal(view.results.term, "apple");
  assert.deepEqual(view.results.result.actual.map(token => token.text), ["One", "apple", "a", "fruit", "a", "day", "note"]);
  assert.equal(view.results.hintCount, 0);
  assert.equal(state.text, initial);
  assert.ok(marks(state).every(mark => mark.start > initial.indexOf("One") && mark.end <= before.length));
  assert.equal(state.tracked.size, 0);
});

test("文首不足五段时兼容不允许从空段落继续回查的宿主", async () => {
  const { state, commands, view } = await setup({ initial: "apple(One " });
  state.onSync = () => {
    const requests = state.previousReads.filter(batch => batch === state.syncCount - 1);
    if (requests.length > 1) throw Object.assign(new Error(), { code: "InvalidObjectPath" });
  };
  await commands.DictationHint();
  assert.equal(hints(state)[0].text, "a");
  assert.equal(view.current.hintCount, 1);
});

test("补登记可从第五段恢复，超过五段、触发括号已闭合或没有词条时只给出提示", async () => {
  const model = await setup({ initial: "apple(\rOne\rapple\ra\rday ", events: false });
  await model.bridge.command("hint");
  assert.equal(hints(model.state)[0].text, "k");
  model.bridge.stopPolling();
  for (const initial of ["apple(\rOne\rapple\ra\rday\r", "apple（One) apple", "pineapple(One"]) {
    const { state, view, bridge } = await setup({ initial });
    for (const action of ["hint", "submit"]) {
      await bridge.command(action);
      assert.equal(view.notice, "没找到默写的开头，请在词条后重新输入左括号");
      assert.equal(view.warningShown, false);
      assert.equal(view.current, undefined);
      assert.equal(state.controls.length, 0);
      assert.equal(state.text, initial);
    }
  }
});

test("光标移到前一题或后一题时清掉原灰字并切换，选中文字时不改写", async () => {
  const { state, view, bridge, type, replace } = await setup({ initial: "春天（春\r" });
  await type("apple(");
  await bridge.command("hint");
  assert.equal(hints(state)[0].text, "O");
  state.caret = 4;
  await bridge.command("hint");
  assert.deepEqual(view.current, { term: "春天", hintCount: 1 });
  assert.equal(state.text, "春天（春风\rapple(");
  assert.equal(hints(state).length, 1);
  assert.equal(state.tracked.size, 1);
  state.caret = state.text.length;
  replace(state.caret, state.caret, "One apple"); // 模拟漏掉另一题的事件。
  await bridge.command("submit");
  assert.equal(view.results.term, "apple");
  assert.equal(view.results.result.correct, 2);
  assert.equal(view.results.hintCount, 0);
  assert.equal(state.text, "春天（春\rapple(One apple");
  assert.equal(state.tracked.size, 0);
  state.selection = state.caret;
  state.caret -= 2;
  await bridge.command("hint");
  assert.match(view.notice, /取消选区/);
  assert.equal(state.controls.length, 0);
});

test("已登记的长答案不需要五段回查，已闭合的旧题不会被继续评分", async () => {
  const { state, view, type, bridge } = await setup();
  await type("apple（");
  await type("\rOne\r\rapple\ra\rday");
  await bridge.command("hint");
  assert.equal(hints(state)[0].text, "k");
  assert.deepEqual(state.previousReads, []);
  await type(")其他文字");
  await bridge.command("submit");
  assert.match(view.notice, /没找到默写的开头/);
  assert.equal(view.results, undefined);
  assert.equal(marks(state).some(mark => mark.tag === "dictation-mark-error"), false);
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
  assert.equal(state.text, "apple(O");
  await createWordBridge(view, {}).connect();
  assert.equal(view.connected, "offline");
});

test("一键清理跨已交卷和正在练习的段落，保留正文、同色原文、格式、普通控件和用户书签", async () => {
  const { state, type, bridge, view, settings } = await setup({ initial: "保留红字和橙字\r" });
  state.colors[0] = settings.errorColor;
  state.colors[1] = settings.hintedColor;
  const custom = { start: 0, end: 2, tag: "custom" };
  state.controls.push(custom);
  state.bookmarks.set("_DHv1_user", { start: 0, end: 2 });
  await type("apple（");
  await type("\rOne ");
  await bridge.command("hint");
  await type("apple");
  await type(" a night the doctor away");
  const pos = state.text.indexOf("night");
  state.colors.fill("#135792", pos, pos + 5);
  Object.assign(state.attributes[pos], { bold: true, italic: true, underline: true, fontSize: 16 });
  await bridge.command("submit");
  assert.equal(state.colors[pos], settings.errorColor);
  assert.deepEqual(marks(state).map(c => c.tag), ["dictation-mark-hint", "dictation-mark-error"]);
  await type("\r春天（");
  await bridge.command("hint");
  const expectedText = state.text.slice(0, -1);
  await bridge.command("clean");
  assert.equal(view.current, null);
  assert.equal(state.text, expectedText);
  assert.deepEqual(state.colors.slice(0, 2), [settings.errorColor, settings.hintedColor]);
  assert.equal(state.colors[state.text.indexOf("One apple") + 4], "#000000");
  assert.deepEqual(state.colors.slice(pos, pos + 5), Array(5).fill("#135792"));
  for (const property of ["bold", "italic", "underline"]) assert.ok(state.attributes[pos][property]);
  assert.equal(state.attributes[pos].fontSize, 16);
  assert.deepEqual(state.controls, [custom]);
  assert.deepEqual([...state.bookmarks.keys()], ["_DHv1_user"]);
  assert.match(view.notice, /已清除 1 处提示字、2 处标记/);
  assert.equal(state.tracked.size, 0);
  const colors = state.colors.slice();
  await bridge.command("clean");
  assert.deepEqual(state.colors, colors);
  assert.equal(state.text, expectedText);
  assert.match(view.notice, /没有需要清理的内容/);
});

test("重开后无需会话和原有设置，词条移位仍按控件还原，错误色覆盖提示色后恢复首次原色", async () => {
  const { state, type, bridge, host, view, settings, replace } = await setup();
  settings.hintedColor = "#aa22ff";
  settings.errorColor = "#990011";
  await type("apple(");
  await bridge.command("hint");
  await type("wrong ");
  assert.equal(state.colors[6], settings.hintedColor);
  await bridge.command("submit");
  assert.equal(state.colors[6], settings.errorColor);
  assert.equal(marks(state).length, 1);
  assert.equal(marks(state)[0].tag, "dictation-mark-error");
  settings.errorColor = "#eeee22";
  replace(0, 0, "wrong\r");
  state.colors.fill("#990011", 0, 5);
  const reopened = createWordBridge(view, host);
  await reopened.connect();
  await state.commands.DictationCancel();
  assert.equal(state.text, "wrong\rapple(wrong ");
  assert.equal(state.colors[0], "#990011");
  assert.equal(state.colors[12], "#000000");
  assert.equal(marks(state).length, 0);
  assert.match(view.notice, /已清除 1 处标记/);
});

test("一键清理保留后来单字和整词的手动颜色，并处理多写词", async () => {
  const { state, type, bridge, view } = await setup();
  await type("apple(");
  await type("One pear a day keeps the doctor very away");
  await bridge.command("submit");
  assert.equal(marks(state).length, 2);
  const wrong = state.text.indexOf("pear"), extra = state.text.indexOf("very");
  state.colors[wrong + 1] = "#258186";
  state.colors.fill("#002211", extra, extra + 4);
  await bridge.command("clean");
  assert.deepEqual(state.colors.slice(wrong, wrong + 4), ["#000000", "#258186", "#000000", "#000000"]);
  assert.deepEqual(state.colors.slice(extra, extra + 4), Array(4).fill("#002211"));
  assert.equal(marks(state).length, 0);
  assert.match(view.notice, /手动改动/);
});

test("恢复 Word 自动色和主题色明暗值，保留相邻的中文标色范围", async () => {
  const { state, type, bridge } = await setup();
  await type("春天（");
  await type("夏雨");
  state.attributes[3].auto = true;
  Object.assign(state.attributes[4], { theme: "Accent5", tint: -0.35 });
  state.colors[4] = "#4080bc";
  await bridge.command("submit");
  assert.equal(marks(state).length, 2);
  assert.equal(state.attributes[3].auto, false);
  await bridge.command("clean");
  assert.equal(state.attributes[3].auto, true);
  assert.equal(state.attributes[4].theme, "Accent5");
  assert.equal(state.attributes[4].tint, -0.35);
  assert.equal(marks(state).length, 0);
});

test("开着修订或有历史修订时告知用户，既不关闭修订也不处理历史", async () => {
  const { state, type, bridge, view } = await setup();
  state.tracking = "TrackMineOnly";
  await type("apple(");
  await bridge.command("hint");
  await bridge.command("clean");
  assert.equal(state.tracking, "TrackMineOnly");
  assert.equal(view.warningShown, true);
  assert.match(view.notice, /审阅/);
  state.tracking = "Off";
  state.revisions.push({ type: "Deleted", text: "别人的修改" });
  await bridge.command("clean");
  assert.equal(state.revisions.length, 1);
  assert.equal(view.warningShown, true);
});

test("受保护时不丢失标色记录，解除保护后可重试", async () => {
  const { state, type, bridge, view } = await setup();
  await type("apple（");
  await type("wrong");
  await bridge.command("submit");
  state.failColor = true;
  await bridge.command("clean");
  assert.equal(marks(state).length, 1);
  assert.equal(view.warningShown, true);
  assert.match(view.notice, /未完成/);
  state.failColor = false;
  await bridge.command("clean");
  assert.equal(marks(state).length, 0);
  assert.equal(state.colors.at(-1), "#000000");
});

test("逐字打出的错词在提示、交卷改色与还原后都不遗留半截标记", async () => {
  const { state, type, bridge, settings } = await setup();
  await type("apple（");
  await bridge.command("hint");
  for (const c of "wrong") await type(c);
  assert.deepEqual(state.colors.slice(-5), Array(5).fill(settings.hintedColor));
  await bridge.command("submit");
  assert.deepEqual(state.colors.slice(-5), Array(5).fill(settings.errorColor));
  assert.equal(marks(state).length, 1);
  await bridge.command("clean");
  assert.equal(marks(state).length, 0);
  assert.deepEqual(state.colors.slice(-5), Array(5).fill("#000000"));
});

test("误在提示内部键入正文时解除控件但不删字，提示用户核对", async () => {
  const { state, type, bridge, view, replace } = await setup();
  await type("apple（");
  await bridge.command("hint");
  await bridge.command("hint"); // 整词提示才有可供插入的内部位置。
  assert.equal(state.text.slice(state.caret), "One");
  replace(state.caret + 1, state.caret + 1, "保留这段话");
  const before = state.text;
  await bridge.command("clean");
  assert.equal(state.text, before);
  assert.ok(state.text.includes("保留这段话"));
  assert.equal(state.controls.length, 0);
  assert.equal(view.warningShown, true);
  assert.match(view.notice, /手动编辑/);
});

test("混合原色、原文已有错误色和旧版无记录标色不做猜测性改动", async () => {
  const { state, type, bridge, view, settings } = await setup({ initial: "旧版\r" });
  state.colors.fill(settings.hintedColor, 0, 2);
  await type("apple（");
  await type("pear orange");
  state.colors[state.text.indexOf("pear")] = "#113355";
  state.colors.fill(settings.errorColor, state.text.indexOf("orange"));
  const original = state.colors.slice();
  await bridge.command("submit");
  assert.deepEqual(state.colors, original);
  await bridge.command("clean");
  assert.deepEqual(state.colors, original);
  assert.equal(marks(state).length, 0);
  assert.match(view.notice, /旧版/);
});

test("仅支持 WordApi 1.3 也能标色和一起清理错误色与灰字", async () => {
  const { state, type, bridge, view } = await setup({ events: false, tracking: false, desktopColors: false });
  await type("apple(");
  await type("error");
  await bridge.command("submit");
  assert.equal(view.results.result.correct, 0);
  assert.equal(state.colors.at(-1), defaults.errorColor);
  await type(" apple(");
  await bridge.command("hint");
  await bridge.command("clean");
  assert.equal(state.controls.length, 0);
  assert.ok(state.colors.every(color => color === "#000000"));
  assert.equal(view.warningShown, false);
  bridge.stopPolling();
});

test("无标题的旧版灰字即使看似未改也只解除控件，保留原色并提醒", async () => {
  const { state, type, bridge, view } = await setup();
  await type("普通灰字\r春天（");
  state.colors.fill(defaults.hintColor, 0, 4);
  await bridge.command("hint");
  delete state.controls[0].title;
  await bridge.command("clean");
  assert.equal(state.text, "普通灰字\r春天（春");
  assert.equal(state.colors.at(-1), defaults.hintColor);
  assert.match(view.notice, /有 1 处提示内容被保留，请核对灰字附近的文字.*灰色/);
  assert.deepEqual(state.colors.slice(0, 4), Array(4).fill(defaults.hintColor));
  assert.equal(state.controls.length, 0);
});

for (const action of ["clean", "cancel", "submit", "hint", "explain", "refresh", "new", "hintMode"]) {
  test("旧版整词提示里输入的正文不被删除，切换面板后仍提示核对 · " + action, async () => {
    const { state, type, bridge, settings, view, editLegacyHint, change } = await setup();
    settings.hintMode = "wholeWord";
    const practice = view.practice;
    view.practice = function (...args) {
      this.notice = ""; // 面板切换练习、交卷或取消时会清空此前的消息。
      practice.apply(this, args);
    };
    await type("apple(");
    await bridge.command("hint");
    const control = editLegacyHint("保留这段话");
    const before = state.text;
    if (action === "explain") {
      state.caret = 0;
      state.selection = "apple".length;
    }
    if (action === "refresh") await change();
    else if (action === "new") await type("\r春天（");
    else if (action === "hintMode") {
      settings.hintMode = "firstLetter";
      await bridge.settingsChanged(action);
    } else await bridge.command(action);
    assert.ok(state.text.startsWith(before));
    assert.ok(!state.controls.includes(control));
    assert.equal(view.warningShown, true);
    assert.match(view.notice, /有 1 处提示内容被保留，请核对灰字附近的文字.*灰色/);
    if (action === "submit") assert.ok(view.results);
    if (action === "explain") assert.ok(state.text.startsWith(before + "\rapple："));
    if (action === "new") assert.equal(view.current.term, "春天");
    if (action === "hint") assert.equal(view.current.hintCount, 2);
  });
}

test("手动提示从读作答到取色期间移动光标、选择文字或改写等长作答都放弃插入", async () => {
  for (const move of ["paragraph", "select", "edit"]) {
    for (const batch of [1, 2]) {
      const { state, type, bridge, view, replace } = await setup({ initial: "保留原文\r" });
      await type("apple(");
      await type(beforeKeeps);
      const before = state.text, count = state.syncCount;
      state.onSync = () => {
        if (state.syncCount !== count + batch) return;
        state.onSync = null;
        if (move === "paragraph") state.caret = 0;
        if (move === "select") state.selection = state.caret - 1;
        if (move === "edit") replace(state.caret - 2, state.caret - 1, "x");
      };
      await bridge.command("hint");
      assert.equal(state.text, move === "edit" ? before.slice(0, -2) + "x " : before);
      assert.equal(state.caret, move === "paragraph" ? 0 : before.length);
      assert.equal(state.selection, move === "select" ? before.length - 1 : null);
      assert.equal(state.selections, 0);
      assert.equal(state.controls.length, 0);
      assert.equal(view.current.hintCount, 0);
      assert.equal(view.notice, "光标已移动，请把光标放回作答末尾后重新按提示键");
      assert.equal(state.tracked.size, 1);
    }
  }
});

test("逐字母自动接续在读取期间移开光标或选中文字时静默暂停，下一次输入再判断", async () => {
  for (const select of [true, false]) {
    const { state, type, bridge, view } = await letterPractice(true);
    await bridge.command("hint");
    await type("keeps");
    const before = state.text + " ";
    state.onSync = () => {
      state.onSync = null;
      if (select) state.selection = state.caret - 1;
      else state.caret = 0;
    };
    await type(" ");
    assert.equal(state.text, before);
    assert.equal(hints(state).length, 0);
    assert.equal(view.notice, undefined);
    state.caret = before.length;
    state.selection = null;
    await type("t");
    assert.equal(hints(state)[0].text, "h");
    assert.equal(view.current.hintCount, 1);
  }
});

test("只有 WordApi 1.4 时普通原色仍可跨会话恢复", async () => {
  const { state, bridge, type, view } = await setup({ events: false, desktopColors: false });
  await type("apple(");
  await type("wrong");
  state.colors.fill("#123456", 6);
  await bridge.command("submit");
  assert.equal(state.colors[6], defaults.errorColor);
  await bridge.command("clean");
  assert.deepEqual(state.colors.slice(6), Array(5).fill("#123456"));
  assert.equal(view.warningShown, false);
  bridge.stopPolling();
});

test("交卷后按 X 清理 keep，恢复蓝色和粗体，再按一次给出空状态", async () => {
  const { type, state, commands, view } = await setup();
  await type("apple（");
  await type("One apple a day, keep the doctor away");
  const before = state.text, pos = before.indexOf("keep");
  state.colors.fill("#0000ff", pos, pos + 4);
  state.attributes[pos].bold = true;
  await commands.DictationSubmit();
  assert.equal(view.current, null);
  assert.deepEqual(state.controls.map(c => [c.tag, c.appearance, c.text]),
    [["dictation-mark-error", "Hidden", "keep"]]);
  assert.deepEqual(state.colors.slice(pos, pos + 4), Array(4).fill(defaults.errorColor));
  await commands.DictationCancel();
  assert.equal(state.text, before);
  assert.equal(state.controls.length, 0);
  assert.deepEqual(state.colors.slice(pos, pos + 4), Array(4).fill("#0000ff"));
  assert.equal(state.attributes[pos].bold, true);
  assert.match(view.notice, /已清除 1 处标记/);
  await commands.DictationCancel();
  assert.match(view.notice, /^没有需要清理的内容/);
  assert.equal(view.warningShown, false);
});

test("面板关闭后快捷键启动共享运行时，首次按键会等到初始化完成再清理", async () => {
  const { type, state, host, bridge, view } = await setup();
  await type("apple（");
  await type("wrong");
  await bridge.command("submit");
  let pending;
  host.Office.actions.associate = (id, callback) => {
    if (id === "DictationCancel") pending = callback();
  };
  const background = createWordBridge(view, host);
  await background.connect();
  await pending;
  assert.equal(state.controls.length, 0);
  assert.equal(state.text, "apple（wrong");
  assert.equal(state.colors.at(-1), "#000000");
  assert.match(view.notice, /已清除 1 处标记/);
});

test("原色记录损坏时保留文字和控件，避免猜测原色", async () => {
  const { type, state, bridge, view } = await setup();
  await type("apple（");
  await type("wrong");
  await bridge.command("submit");
  state.controls[0].title = "my title";
  await bridge.command("clean");
  assert.equal(state.text, "apple（wrong");
  assert.equal(state.colors.at(-1), defaults.errorColor);
  assert.equal(state.controls.length, 1);
  assert.equal(view.warningShown, true);
  assert.match(view.notice, /缺少有效的原色记录/);
});

test("标色不会把已有的用户控件嵌套起来", async () => {
  const { type, state, bridge, view } = await setup();
  await type("apple（");
  await type("wrong");
  const custom = { start: 6, end: 11, tag: "user" };
  state.controls.push(custom);
  await bridge.command("submit");
  assert.match(view.notice, /跳过/);
  await bridge.command("clean");
  assert.deepEqual(state.controls, [custom]);
  assert.equal(state.text, "apple（wrong");
  assert.ok(state.colors.every(color => color === "#000000"));
});

test("提示色和错误色相同时，交卷仍只留下一个错误标记并能还原", async () => {
  const { type, state, bridge, settings } = await setup();
  settings.hintedColor = settings.errorColor;
  await type("apple（");
  await bridge.command("hint");
  await type("wrong");
  assert.deepEqual(marks(state).map(c => c.tag), ["dictation-mark-hint"]);
  await bridge.command("submit");
  assert.deepEqual(marks(state).map(c => c.tag), ["dictation-mark-error"]);
  await bridge.command("clean");
  assert.equal(state.controls.length, 0);
  assert.ok(state.colors.every(color => color === "#000000"));
});

test("不支持自动色的客户端保留控件并提示，可回桌面版重试", async () => {
  const { host, state, type, bridge, view } = await setup();
  await type("apple（");
  await type("wrong");
  state.attributes[6].auto = true;
  await bridge.command("submit");
  const limited = { ...host, Office: { ...host.Office, context: { ...host.Office.context,
    requirements: { isSetSupported: name => name !== "WordApiDesktop" }
  } } };
  const other = createWordBridge(view, limited);
  await other.connect();
  await other.command("clean");
  assert.equal(state.controls.length, 1);
  assert.equal(view.warningShown, true);
  assert.match(view.notice, /桌面 Word/);
  await bridge.command("clean");
  assert.equal(state.controls.length, 0);
  assert.equal(state.attributes[6].auto, true);
});
