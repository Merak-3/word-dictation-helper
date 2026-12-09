import {
  matchTerm, insertedAt, tokenize, compare, startPractice, nextHint, recordHint, hintPassed, colorPlan
} from "./practice.js";

const tag = "dictation-hint";
const literal = { matchWildcards: false, matchCase: true, matchWholeWord: false,
  ignorePunct: false, ignoreSpace: false };

// 只删除本插件的灰字，绝不按颜色、当前选区或正文中的相同单词删除。
async function clearHints(context) {
  const controls = context.document.contentControls.getByTag(tag);
  controls.load("id");
  await context.sync();
  const count = controls.items.length;
  for (const control of controls.items) control.delete(false); // false 同时删除灰字内容
  if (count) await context.sync();
  return count;
}

async function insertHint(context, caret, text, color) {
  // 先写入文字再包裹，避免空控件的默认占位符进入作答。
  const range = caret.insertText(text, "Start");
  const control = range.insertContentControl();
  control.tag = tag;
  control.appearance = "Hidden";
  control.font.color = color;
  // Before 在控件的开始标记外。Start 在标记内，会导致用户的输入也被删除。
  control.getRange("Before").select("Start");
  await context.sync();
}

async function readAnswer(context, session) {
  const selection = context.document.getSelection();
  selection.load("isEmpty");
  const caret = selection.getRange("Start");
  // 以左括号的起点为锚。即使 Word 扩展了跟踪范围的终点，也不会吞掉首个答案字符。
  const start = session.anchor.getRange("Start");
  const relation = start.compareLocationWith(caret);
  const span = start.expandToOrNullObject(caret);
  span.load("text");
  await context.sync();
  if (!selection.isEmpty || !["Before", "AdjacentBefore"].includes(relation.value) ||
      span.isNullObject || !span.text.startsWith(session.bracket)) return null;
  return { caret, span, text: span.text.slice(1) };
}

// WordApi 1.3 没有按 JS 字符下标构造 Range 的接口。仅在本次作答范围内查找
// 待着色的原文，再用从括号到命中位置的实际文本核对偏移，避免误染重复词和子串。
async function paint(context, session, answer, settings, result) {
  const tokens = result?.actual ?? tokenize(answer.text, settings.punctuationCounts);
  const plan = colorPlan(session, tokens, settings, result);
  const changes = new Map();
  for (const index of new Set([...session.painted.keys(), ...plan.keys()])) {
    const token = tokens[index], previous = session.painted.get(index);
    if (!token) continue;
    const color = plan.get(index);
    if (previous && previous.start === token.start && previous.text === token.text &&
        previous.color === color) continue;
    if (!color && previous?.start !== token.start) continue;
    changes.set(token.start, { index, token, color, previous });
  }
  if (!changes.size) return true;
  const groups = new Map();
  for (const { token } of changes.values()) {
    if (groups.has(token.text)) continue;
    // Word 查找框将 ^ 解释为特殊字符前缀，单次查找也有长度上限。
    const query = token.text.replaceAll("^", "^^");
    if (query.length > 255) continue;
    const hits = answer.span.search(query, literal);
    hits.load("text");
    groups.set(token.text, hits);
  }
  await context.sync();
  const candidates = [];
  for (const [text, hits] of groups) {
    for (const hit of hits.items) {
      if (hit.text !== text) continue;
      const prefix = answer.span.getRange("Start").expandTo(hit.getRange("Start"));
      prefix.load("text");
      hit.font.load("color"); // 记录原色，关闭标记时只还原本插件改动过的词。
      candidates.push({ prefix, hit });
    }
  }
  await context.sync();
  const applied = [];
  for (const { prefix, hit } of candidates) {
    const change = changes.get(prefix.text.length - 1);
    if (!change || change.token.text !== hit.text ||
        prefix.text !== session.bracket + answer.text.slice(0, change.token.start)) continue;
    const { index, token, color, previous } = change;
    const original = previous?.start === token.start ? previous.original : hit.font.color;
    if (color) {
      hit.font.color = color;
      applied.push([index, { start: token.start, text: token.text, color, original }]);
    } else {
      if (hit.font.color?.toLowerCase() === previous.color.toLowerCase() && original) hit.font.color = original;
      applied.push([index, null]);
    }
    changes.delete(token.start);
  }
  await context.sync();
  for (const [index, state] of applied) {
    if (state) session.painted.set(index, state);
    else session.painted.delete(index);
  }
  return changes.size === 0;
}

export const actions = { DictationHint: "hint", DictationSubmit: "submit", DictationCancel: "cancel" };

export function createWordBridge(view, host = globalThis) {
  const { Office } = host;
  let Word;
  let session = null, ready = false, events = false, lastStart = null;
  let queue = Promise.resolve(), polling = false, timer;
  const snapshots = new Map();
  const supports = (name, version) => {
    try { return !!Office.context.requirements.isSetSupported(name, version); }
    catch { return false; }
  };

  // 事件、快捷键和面板按钮共用一个串行队列，防止快速连按时叠放多个灰字。
  function enqueue(task) {
    queue = queue.then(async () => {
      const scope = session?.anchor ?? lastStart;
      // 让跟踪的 Range 始终使用创建它的 RequestContext。
      if (scope) await Word.run(scope, task);
      else await Word.run(task);
    }).catch(error => {
      console.warn("Word 操作未完成", error?.code ?? error?.name);
      view.message("操作未完成。请把光标放在可编辑正文的作答末尾再试，必要时点击「清理残留提示」。", true);
    });
    return queue;
  }

  function finish(context) {
    if (session) session.anchor.untrack(); // 释放原会话范围，无需向文档写入书签。
    session = null;
    return context.sync();
  }

  async function begin(context, prefix, entry) {
    const bracket = prefix.text.at(-1);
    // 只跟踪紧邻光标的左括号，不锁住段落，不插入右括号。
    const hits = prefix.search(bracket, literal);
    hits.load("text");
    await context.sync();
    const found = hits.items.filter(hit => hit.text === bracket).at(-1);
    if (!found) return;
    const anchor = found.getRange("Start").track();
    await context.sync();
    try {
      if (session) await clearHints(context);
      await finish(context);
    } catch (error) {
      anchor.untrack();
      await context.sync();
      throw error;
    }
    session = { ...startPractice(entry), anchor, bracket, painted: new Map() };
    view.practice({ term: entry.term, hintCount: 0 });
  }

  async function refresh(context, force = false) {
    if (!session || (!force && !session.hinted.size)) return;
    const answer = await readAnswer(context, session);
    if (!answer) return;
    const settings = view.settings();
    if (hintPassed(session, answer.text, settings.punctuationCounts)) {
      await clearHints(context);
      session.visibleHint = null;
      // 清理后重新读取。即使光标曾被移到灰字后，提示文字也不会参与标色。
      const clean = await readAnswer(context, session);
      if (clean) await paint(context, session, clean, settings);
    } else if (!session.visibleHint || force) {
      await paint(context, session, answer, settings);
    }
  }

  async function observe(context, source, ids) {
    const selection = context.document.getSelection();
    selection.load("isEmpty");
    const caret = selection.getRange("Start");
    const paragraph = caret.paragraphs.getFirst();
    paragraph.load(events ? "text,uniqueLocalId" : "text");
    const start = paragraph.getRange("Start");
    const prefix = start.expandTo(caret); // 只读当前段起点至插入点，不扫描整篇文档。
    prefix.load("text");
    // 在空段开头输入时，跟踪点本身可能随文字右移，比较其所在段的起点更可靠。
    const relation = lastStart?.getRange("Start").paragraphs.getFirst().getRange("Start").compareLocationWith(start);
    await context.sync();
    const id = events ? paragraph.uniqueLocalId.toLowerCase() : "current";
    if (ids?.length && !ids.some(value => value.toLowerCase() === id)) return;
    // 在没有段落 ID 的旧版 Word 上跟踪本段起点，切到新段时先建立基线。
    if (!events && relation?.value !== "Equal") {
      lastStart?.untrack();
      lastStart = start.track();
      snapshots.clear();
      await context.sync();
    }
    const old = snapshots.get(id);
    snapshots.set(id, paragraph.text);
    if (snapshots.size > 12) snapshots.delete(snapshots.keys().next().value);
    if (source === "baseline") return;
    const changed = old !== paragraph.text && (old !== undefined || source === "edit");
    if (changed && selection.isEmpty && insertedAt(old, paragraph.text, prefix.text.length - 1)) {
      const entry = matchTerm(prefix.text, view.entries());
      if (entry) return begin(context, prefix, entry);
    }
    if (changed || source === "edit") await refresh(context);
  }

  async function execute(context, action) {
    if (action === "cancel" || action === "clean") {
      const count = await clearHints(context);
      await finish(context);
      view.practice(null);
      view.message(action === "cancel" ? "已取消默写，作答文字保留。" : "已清理 " + count + " 处灰色提示。");
      return;
    }
    if (!session) {
      view.message("请先在 Word 正文输入词条和左括号，例如 apple（。");
      return;
    }
    const settings = view.settings();
    // 交卷前必须清掉所有灰字。重新提示时保留上次的位置与级别，但不复用灰字文本。
    if (session.visibleHint || action === "submit") await clearHints(context);
    if (action === "submit" && !settings.compareOnSubmit) {
      if (session.painted.size) await refresh(context, true);
      await finish(context);
      view.practice(null);
      view.message("默写已结束，未进行整句对照。");
      return;
    }
    const answer = await readAnswer(context, session);
    if (!answer) {
      session.visibleHint = null;
      view.message("请取消选区，把光标放在触发括号之后的作答末尾。", true);
      return;
    }
    if (action === "hint") {
      const hint = nextHint(session, answer.text, settings.punctuationCounts);
      session.visibleHint = null;
      if (!hint) {
        view.message("已到释义结尾");
        return;
      }
      await insertHint(context, answer.caret, hint.text, settings.hintColor);
      recordHint(session, hint);
      view.practice({ term: session.term, hintCount: session.hintCount });
    } else if (action === "submit") {
      const result = compare(session.definition, answer.text, settings.punctuationCounts);
      const complete = await paint(context, session, answer, settings, result);
      const { definition, term, hintCount } = session;
      await finish(context);
      view.practice(null, { term, definition, hintCount, result });
      if (!complete) view.message("部分文字无法在 Word 中准确定位，已跳过这些标色。请查看对照结果。", true);
    }
  }

  function command(action) {
    if (!ready) {
      view.message("请先在支持此加载项的 Word 文档中打开默写助手。", true);
      return Promise.resolve();
    }
    return enqueue(context => execute(context, action));
  }

  function poll() {
    if (polling) return;
    polling = true;
    enqueue(context => observe(context, "poll")).finally(() => { polling = false; });
  }

  async function connect() {
    if (!Office?.onReady) return view.connection("offline", "请在 Word 中打开加载项。");
    const info = await Office.onReady();
    Word = host.Word;
    if (info.host !== Office.HostType.Word || !Word) return view.connection("offline", "浏览器中只能试用词库和设置。");
    if (!supports("WordApi", "1.3")) {
      return view.connection("offline", "当前 Word 缺少 WordApi 1.3，请更新 Word 后再练习。");
    }
    let shortcuts = supports("SharedRuntime", "1.1") && supports("KeyboardShortcuts", "1.1")
      && !!Office.actions?.associate;
    if (shortcuts) {
      try {
        for (const [id, action] of Object.entries(actions)) {
          Office.actions.associate(id, () => command(action));
        }
      } catch { shortcuts = false; }
    }
    if (supports("WordApi", "1.6")) {
      try {
        await Word.run(async context => {
          const onChange = event => {
            if (!ready || !events || event.source === "Remote") return;
            return enqueue(ctx => observe(ctx, "edit", event.uniqueLocalIds));
          };
          // 新建段落和在原段落输入分别由两个事件报告。
          context.document.onParagraphChanged.add(onChange);
          context.document.onParagraphAdded.add(onChange);
          await context.sync();
          events = true;
        });
      } catch { events = false; }
    }
    await Word.run(context => observe(context, "baseline"));
    if (!events) {
      // 旧版 Word 没有可靠的内容变化事件，选区变化仅唤醒检测，仍须比较文本。
      try { Office.context.document.addHandlerAsync(Office.EventType.DocumentSelectionChanged, poll); }
      catch { /* 定时检查仍可工作 */ }
      timer = host.setInterval(poll, 400);
    }
    ready = true;
    view.connection(events ? "ready" : "poll",
      shortcuts ? "" : "当前 Word 不支持自定义快捷键，请使用面板按钮。");
  }

  return { connect, command, settingsChanged: () => session && enqueue(ctx => refresh(ctx, true)),
    stopPolling: () => host.clearInterval(timer) };
}
