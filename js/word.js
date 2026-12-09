import {
  matchTerm, insertedAt, scanLimit, findTrigger, isCurrentAnswer,
  tokenize, compare, startPractice, nextHint, followHint, recordHint, hintPassed, colorPlan
} from "./practice.js?v=13";
import { findExplanation, findExplanationCandidates, explanationParagraphs } from "./explain.js?v=16";
import { emptyLibrary, validateTopicText } from "./ai-settings.js?v=16";
import { decodeColor, hintStamp, makeMark, originalColor, parseMark, rgb } from "./marks.js";
import { createShortcutEditor } from "./shortcut-editor.js?v=13";

const tag = "dictation-hint";
const hintMark = "dictation-mark-hint", errorMark = "dictation-mark-error";
const literal = { matchWildcards: false, matchCase: true, matchWholeWord: false,
  ignorePunct: false, ignoreSpace: false };

// 保留最内层的出错步骤，不改写 Office.js 抛出的原始错误。
class WordStepError extends Error {}

function wordStep(step, operation) {
  return async (...args) => {
    try { return await operation(...args); }
    catch (error) {
      if (error instanceof WordStepError) throw error;
      throw new WordStepError(step, { cause: error });
    }
  };
}

function reportError(error, step) {
  if (error instanceof WordStepError) {
    step = error.message;
    error = error.cause;
  }
  const code = error?.code || error?.debugInfo?.code || error?.name || "未知错误";
  console.warn("Word " + step, { code, message: error?.message, debugInfo: error?.debugInfo });
  return "（" + step + "：" + code + "）";
}

// 只删除本插件的灰字，绝不按颜色、当前选区或正文中的相同单词删除。
const clearHints = wordStep("清除灰字", async (context, session, entries) => {
  const controls = context.document.contentControls.getByTag(tag);
  controls.load("id,title,text");
  // 最后一次键入可能还没有触发段落事件。和读取控件共用一次同步。
  let answer;
  if (session?.hintColors) answer = await readAnswer(context, session, { repairFor: entries });
  else await context.sync();
  const count = controls.items.length;
  let kept = 0;
  for (const control of controls.items) {
    // 只允许删除校验通过的提示。无标题的旧版控件内也可能有用户的正文。
    const keep = control.title !== hintStamp(control.text);
    control.delete(keep);
    if (keep) kept++;
  }
  if (count || answer?.repaired) await context.sync();
  return { deleted: count - kept, kept };
});

// 和读取作答处于同一个 Word.run。重新读取实际选区，并核对从会话锚点到光标的全文。
function checkInsertion(context, session, answer) {
  const selection = context.document.getSelection();
  selection.load("isEmpty");
  const point = selection.getRange("Start");
  const position = answer.caret.compareLocationWith(point);
  const span = session.anchor.getRange("Start").expandToOrNullObject(point);
  span.load("text");
  return () => selection.isEmpty && position.value === "Equal" && !span.isNullObject &&
    span.text === session.bracket + answer.text;
}

async function writeHint(context, session, answer, text, color) {
  // 只写入读取作答时解析过的折叠范围，写入队列不再查询实时选区。
  const { caret } = answer;
  // 先写入文字再包裹，避免空控件的默认占位符进入作答。
  const range = caret.insertText(text, "Start");
  const control = range.insertContentControl();
  control.tag = tag;
  control.title = hintStamp(text);
  control.appearance = "Hidden";
  control.font.color = color;
  control.load("id");
  // Before 在控件的开始标记外。Start 在标记内，会导致用户的输入也被删除。
  const before = control.getRange("Before");
  before.select("Start");
  await context.sync();
  session.hintColors = { gray: rgb(color), body: answer.bodyColor, start: answer.text.length };
  // 单独设置控件外的折叠范围。即使宿主拒绝设置输入格式，提示也已成功插入。
  if (!session.features.charColors && session.features.inputColor && answer.bodyColor) {
    try {
      setOriginal(before.getRange("Start").font, answer.bodyColor);
      await context.sync();
    } catch (error) {
      session.features.inputColor = false;
      reportError(error, "恢复输入颜色");
    }
  }
  return control.id;
}

function fontColor(font, desktopColors) {
  const format = desktopColors ? font.textColor : null;
  return originalColor(font.color, desktopColors ? font.colorIndex : null,
    format?.objectThemeColor, format?.tintAndShade);
}

const readAnswer = wordStep("读取作答", async (context, session, {
  selection = context.document.getSelection(), sample, repairFor
} = {}) => {
  selection.load("isEmpty");
  const caret = selection.getRange("Start");
  // 以左括号的起点为锚。即使 Word 扩展了跟踪范围的终点，也不会吞掉首个答案字符。
  const start = session.anchor.getRange("Start");
  const relation = start.compareLocationWith(caret);
  const span = start.expandToOrNullObject(caret);
  span.load("text");
  // 先拿到可独立使用的作答。取色请求不能影响这次同步。
  await context.sync();
  if (!selection.isEmpty || !["Before", "AdjacentBefore"].includes(relation.value) ||
      span.isNullObject || !span.text.startsWith(session.bracket)) return null;
  const answer = { span, caret, text: span.text.slice(1) };
  if (sample || repairFor) await readColors(context, session, answer, { sample, repairFor });
  return answer;
});

function bodyColor(font, gray, desktopColors) {
  if (font && rgb(font.color) !== rgb(gray)) return fontColor(font, desktopColors);
}

async function readCharColors(context, session, answer, sample, repair) {
  const chars = answer.span.search("?", { matchWildcards: true });
  const desktop = sample && session.features.desktopColors;
  chars.load({ font: desktop
    ? { color: true, colorIndex: true, textColor: { objectThemeColor: true, tintAndShade: true } }
    : { color: true }, parentContentControlOrNullObject: { id: true } });
  await context.sync();
  if (sample && chars.items.length) {
    answer.bodyColor = bodyColor(chars.items.at(-1).font, sample, desktop)
      ?? bodyColor(chars.items[0].font, sample, desktop);
  }
  // 先读完所有属性，再排队写入。读取中途失败时不能留下半批修复。
  return repair ? chars.items.slice(1).filter(char =>
    rgb(char.font.color) === session.hintColors.gray && char.parentContentControlOrNullObject.isNullObject) : [];
}

// 每种字符只查一次。Word 的普通查找也要转义 ^，不把换行等控制符当作查询。
function literalColorGroups(span, characters) {
  const groups = new Map();
  for (const char of new Set(characters)) {
    if (/[\r\n\t]/u.test(char)) continue;
    const hits = span.search(char === "^" ? "^^" : char, literal);
    hits.load("items/font/color");
    groups.set(char, hits);
  }
  return groups;
}

// 后备方式只读光标的 RGB。需要时再定位左括号、查验本次提示后输入的同色字。
async function readBasicColors(context, session, answer, sample, repair) {
  const { span, caret, text } = answer;
  const colors = session.hintColors;
  if (sample && session.features.caretColor) {
    try {
      caret.font.load("color");
      await context.sync();
      answer.bodyColor = bodyColor(caret.font, sample, false);
    } catch (error) {
      session.features.caretColor = false;
      reportError(error, "读取颜色");
    }
  }
  const needBracket = sample && !answer.bodyColor;
  const letters = repair ? text.slice(colors.start) : "";
  if (sample && !needBracket && !letters) return [];
  const groups = literalColorGroups(span, (needBracket ? session.bracket : "") + letters);
  await context.sync();
  if (needBracket) {
    answer.bodyColor = bodyColor(groups.get(session.bracket).items[0]?.font, sample, false);
  }
  const candidates = [];
  if (repair) {
    for (const [char, hits] of groups) {
      for (const hit of hits.items.slice(char === session.bracket ? 1 : 0)) {
        if (rgb(hit.font.color) !== colors.gray) continue;
        const parent = hit.parentContentControlOrNullObject;
        parent.load("id");
        candidates.push({ hit, parent });
      }
    }
  }
  if (candidates.length) await context.sync();
  return candidates.filter(item => item.parent.isNullObject).map(item => item.hit);
}

async function readColors(context, session, answer, { sample, repairFor, control, verifyInsertion }) {
  const { features, hintColors: colors } = session;
  const repair = repairFor && colors?.body && isCurrentAnswer(answer.text, repairFor);
  const checkPosition = () => control?.getRange("Before").compareLocationWith(answer.caret);
  // 两种取色都至少同步一次，正常跟随时顺便确认光标仍在灰字控件前。
  for (const [feature, read] of [["charColors", readCharColors], ["basicColors", readBasicColors]]) {
    if (!features[feature] || (!sample && !repair)) continue;
    const position = checkPosition();
    // 正常跟随取色只有一次同步，顺便核对新提示的位置。降级或重试时丢弃旧批次的结果。
    const check = verifyInsertion && feature === "charColors" && checkInsertion(context, session, answer);
    let targets;
    try {
      targets = await read(context, session, answer, sample, repair);
    } catch (error) {
      features[feature] = false;
      reportError(error, "读取颜色");
      continue;
    }
    answer.atHint = !position || position.value === "Equal";
    answer.checkInsertion = check;
    for (const target of targets) setOriginal(target.font, colors.body);
    answer.repaired = targets.length > 0;
    return;
  }
  // 无法取色时独立确认位置，不能使用失败批次里的比较结果。
  const position = checkPosition();
  if (position) await context.sync();
  answer.atHint = !position || position.value === "Equal";
}

const readTrigger = wordStep("查找开头", async (context, entries, limit = scanLimit) => {
  const selection = context.document.getSelection();
  selection.load("isEmpty");
  const caret = selection.getRange("Start");
  let paragraph = caret.paragraphs.getFirst();
  const prefix = paragraph.getRange("Start").expandTo(caret);
  prefix.load("text");
  // 只排队读取前四段和本段光标左侧的文字，所有段落共用一次同步。
  const previous = [];
  for (let i = 1; i < limit; i++) {
    paragraph = paragraph.getPreviousOrNullObject();
    paragraph.load("text");
    previous.unshift(paragraph);
  }
  try {
    await context.sync();
  } catch (error) {
    // 若宿主拒绝在文首的空代理上继续取前段，缩短失败的请求。仅对成功的批次做一次匹配。
    if (limit > 2 && ["InvalidObjectPath", "ItemNotFound"].includes(error.code)) {
      return readTrigger(context, entries, limit - 1);
    }
    throw error;
  }
  if (!selection.isEmpty) return { selected: true };
  const parts = [...previous.filter(item => !item.isNullObject), prefix];
  const match = findTrigger(parts.map(item => item.text), entries);
  return match && { ...match, range: parts[match.paragraph], caret };
});

// 只操作字体颜色。桌面 Word 还可以保留“自动”和主题色的语义，避免一律改为黑色。
function setOriginal(font, code) {
  const original = decodeColor(code);
  if (original.auto) font.colorIndex = "Auto";
  else if (original.theme) {
    font.textColor.objectThemeColor = original.theme;
    font.textColor.tintAndShade = original.tint;
  } else font.color = original.color;
}

async function readMarks(context) {
  const groups = [hintMark, errorMark].map(name => context.document.contentControls.getByTag(name));
  for (const group of groups) group.load("id,title");
  await context.sync();
  return groups.flatMap(group => group.items);
}

// 用户只重涂了一个词的一部分时，逐字核对，保留其手工调整的颜色。
const readMixedColors = wordStep("读取颜色", async (context, mixed, features) => {
  if (features.charColors !== false) {
    try {
      const groups = mixed.map(({ range }) => range.search("?", { matchWildcards: true }));
      for (const group of groups) group.load("items/font/color");
      await context.sync();
      mixed.forEach((item, index) => { item.parts = groups[index].items; });
      return;
    } catch (error) {
      features.charColors = false;
      reportError(error, "读取颜色");
    }
  }
  const groups = mixed.map(({ range }) => literalColorGroups(range, range.text));
  await context.sync();
  mixed.forEach((item, index) => { item.parts = [...groups[index].values()].flatMap(group => group.items); });
});

// 只使用文档中的记录。无需当前会话、词库、颜色设置或上次保存时的光标位置。
async function restoreMarks(context, controls, features) {
  const stats = { removed: 0, edited: new Set(), unsupported: 0, invalid: 0 };
  if (!controls.length) return stats;
  const ranges = [];
  for (const control of controls) {
    const mark = parseMark(control.title);
    if (!mark) {
      stats.invalid++;
      continue;
    }
    const range = control.getRange("Content");
    range.load("isEmpty,text");
    range.font.load("color");
    ranges.push({ control, mark, range });
  }
  await context.sync();

  const mixed = ranges.filter(({ range }) => !range.isEmpty && !rgb(range.font.color));
  if (mixed.length) await readMixedColors(context, mixed, features);

  const remove = [];
  for (const { control, mark, range, parts } of ranges) {
    if (!range.isEmpty) {
      const targets = parts ?? [range];
      const ours = targets.filter(part => rgb(part.font.color) === mark.applied);
      if (ours.length !== targets.length || !targets.length) stats.edited.add(control.id);
      if (ours.length) {
        if (!features.desktopColors && !decodeColor(mark.original).color) {
          stats.unsupported++;
          continue; // 保留控件，以便在支持主题色的 Word 中重试。
        }
        for (const target of ours) setOriginal(target.font, mark.original);
      }
    }
    remove.push(control);
  }
  // 先确认还原成功，再仅解除控件。失败时原色记录仍可用于重试。
  await context.sync();
  for (const control of remove) control.delete(true);
  await context.sync();
  stats.removed = remove.length;
  return stats;
}

async function cleanForSharing(context, features, hints) {
  const doc = context.document;
  const marks = await readMarks(context);
  const stats = await restoreMarks(context, marks, features);

  // 复查实际剩余的控件。只检查修订，不替用户接受、拒绝或关闭它们。
  if (features.tracking) doc.load("changeTrackingMode");
  const controls = doc.contentControls.getByTag(tag);
  controls.load("id");
  const revisions = features.revisions ? doc.body.getTrackedChanges() : null;
  revisions?.load("type");
  const remaining = await readMarks(context);
  const warnings = [];
  if (stats.unsupported) warnings.push("部分自动色或主题色需用新版桌面 Word 还原。");
  if (stats.invalid) warnings.push("部分标记缺少有效的原色记录，已保留，请手动检查。");
  if (remaining.length > stats.unsupported + stats.invalid || controls.items.length) {
    warnings.push("仍有标记未清理，请检查文档权限后重试。");
  }
  if ((features.tracking && doc.changeTrackingMode !== "Off") || revisions?.items.length) {
    warnings.push("Word 已开启修订或有未处理的修订，请在「审阅」中检查后再发送。");
  }
  const counts = [];
  if (hints.deleted) counts.push(hints.deleted + " 处提示字");
  if (stats.removed) counts.push(stats.removed + " 处标记");
  let text = counts.length ? "已清除 " + counts.join("、") + "。" : "";
  if (!text && !warnings.length && !hints.kept) text = "没有需要清理的内容。旧版标色请手动检查。";
  if (stats.edited.size) text += "已保留手动改动的颜色。";
  if (warnings.length) text += warnings.join("");
  else if (counts.length && !hints.kept) text += "请保存文档后再发送。";
  return { text, warning: warnings.length > 0 };
}

// 直接交卷时可能尚未取过色。先读原色，失败后只重试 RGB，不重放任何文档写入。
async function readMarkColors(context, features, candidates) {
  async function load(desktop) {
    for (const { hit } of candidates) {
      hit.font.load(desktop ? "color,colorIndex" : "color");
      if (desktop) hit.font.textColor.load("objectThemeColor,tintAndShade");
    }
    await context.sync();
    for (const item of candidates) item.original = fontColor(item.hit.font, desktop);
  }
  if (features.markColors === false) return false;
  if (features.desktopColors && features.charColors) {
    try {
      await load(true);
      return true;
    } catch (error) {
      features.desktopColors = false;
      reportError(error, "读取颜色");
    }
  }
  try {
    await load(false);
    return true;
  } catch (error) {
    // 无法安全记录原色时仍给出评分，沿用交卷时的部分标色提示。
    features.markColors = false;
    reportError(error, "读取颜色");
    return false;
  }
}

// WordApi 1.3 没有按 JS 字符下标构造 Range 的接口。仅在本次作答范围内查找
// 待着色的原文，再用从括号到命中位置的实际文本核对偏移，避免误染重复词和子串。
async function paint(context, session, answer, settings, result) {
  const tokens = result?.actual ?? tokenize(answer.text, settings.punctuationCounts);
  const plan = colorPlan(session, tokens, settings, result, answer.text.length);
  const errors = new Set([...(result?.extra ?? []), ...(result?.wrong ?? []).map(pair => pair.actual)]);
  const markTag = index => errors.has(index) ? errorMark : hintMark;
  // 重新定位变长的单词、切换提示色或改标为错词前，先还原本轮对应的标记。
  const outdated = new Map();
  for (const [index, mark] of session.painted) {
    const token = tokens[index];
    if (!settings.markHinted || !settings.compareOnSubmit || !token ||
        mark.start !== token.start || mark.text !== token.text ||
        mark.color !== plan.get(index) || mark.tag !== markTag(index)) {
      outdated.set(mark.id, index);
    }
  }
  if (outdated.size) {
    const controls = (await readMarks(context)).filter(control => outdated.has(control.id));
    const stats = await restoreMarks(context, controls, session.features);
    for (const [id, index] of outdated) {
      session.painted.delete(index);
      if (stats.edited.has(id)) plan.delete(index);
    }
  }
  // 跟随期间不在插入点旁建立标色控件，也不为标色移动光标。交卷时再统一标记。
  if (!result && (settings.hintMode === "letterByLetter" || session.following?.mode === "wholeWord")) return true;
  const changes = new Map();
  for (const [index, color] of plan) {
    const token = tokens[index];
    if (!token || session.painted.has(index)) continue;
    changes.set(token.start, { index, token, color });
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
      if (hit.text === text) candidates.push({ hit });
    }
  }
  if (!candidates.length || !await readMarkColors(context, session.features, candidates)) return false;

  // 检查 Word 中的实时插入点，避免用户已继续输入时又把光标拉回刚标色的词尾。
  const selection = context.document.getSelection();
  selection.load("isEmpty");
  const caret = selection.getRange("Start");
  for (const item of candidates) {
    const { hit } = item;
    item.prefix = answer.span.getRange("Start").expandTo(hit.getRange("Start"));
    item.prefix.load("text");
    item.parent = hit.parentContentControlOrNullObject;
    item.parent.load("id");
    item.children = hit.contentControls;
    item.children.load("id");
    item.atCaret = hit.getRange("End").compareLocationWith(caret);
  }
  await context.sync();
  const applied = [];
  for (const { prefix, hit, parent, children, atCaret, original: recorded } of candidates) {
    const change = changes.get(prefix.text.length - 1);
    if (!change || change.token.text !== hit.text ||
        prefix.text !== session.bracket + answer.text.slice(0, change.token.start)) continue;
    const { index, token, color } = change;
    if (!parent.isNullObject || children.items.length) continue; // 不嵌套或改写其他控件。
    if (rgb(hit.font.color) === rgb(color)) {
      changes.delete(token.start); // 本来就是这个颜色，不写入插件标记。
      continue;
    }
    const original = session.hintColors && rgb(hit.font.color) === session.hintColors.gray
      ? session.hintColors.body : recorded;
    if (!original) continue; // 无法取得单一原色时不覆盖原有的多色格式。
    const control = hit.insertContentControl();
    control.tag = markTag(index);
    control.title = makeMark(original, color);
    control.appearance = "Hidden";
    control.font.color = color;
    control.load("id");
    if (selection.isEmpty && token.end === answer.text.length && atCaret.value === "Equal") {
      control.getRange("After").select("Start");
    }
    applied.push({ index, token, color, control });
    changes.delete(token.start);
  }
  await context.sync();
  for (const { index, token, color, control } of applied) {
    session.painted.set(index, { start: token.start, text: token.text, color, tag: markTag(index), id: control.id });
  }
  return changes.size === 0;
}

export const actions = {
  DictationHint: "hint", DictationSubmit: "submit", DictationCancel: "clean", DictationExplain: "explain",
  DictationTopic: "topic"
};

export function createWordBridge(view, host = globalThis) {
  const { Office } = host;
  const shortcuts = createShortcutEditor(state => view.shortcuts?.(state));
  let Word;
  let session = null, ready = false, events = false, lastStart = null;
  let identifying = false, topicRange = null;
  let explaining = false, pendingExplanation = null;
  let queue = Promise.resolve(), polling = false, timer, editRevision = 0;
  let kept = 0;
  const snapshots = new Map();
  const features = {};
  const supports = (name, version) => {
    try { return !!Office.context.requirements.isSetSupported(name, version); }
    catch { return false; }
  };

  // 切换练习页会清空面板消息。在本次串行操作的结果之后显示保留提醒。
  function message(text, warning = false) {
    if (kept) {
      text += "有 " + kept + " 处提示内容被保留，请核对灰字附近的文字。" +
        "插件会保留手动编辑的内容和无法核验的旧版提示，文字可能仍为灰色。";
      warning = true;
      kept = 0;
    }
    view.message(text, warning);
  }

  // 事件、快捷键和面板按钮共用一个串行队列，防止快速连按时叠放多个灰字。
  function enqueue(task, action) {
    queue = queue.then(async () => {
      const scope = session?.anchor ?? lastStart ?? topicRange ?? pendingExplanation?.range;
      // 让跟踪的 Range 始终使用创建它的 RequestContext。
      if (scope) await Word.run(scope, task);
      else await Word.run(task);
    }).catch(error => {
      const steps = { hint: "插入提示", submit: "交卷标色", cancel: "清除灰字", clean: "清除标记",
        explain: "写出解释", topic: "识别 topic" };
      const details = reportError(error, steps[action] ?? "更新跟随");
      if (action === "explain" || action === "topic") {
        message("操作未完成" + details + "。请检查当前段落是否可编辑，再试一次。", true);
        return;
      }
      message(action === "clean"
        ? "清理未完成" + details + "。请检查文档是否只读、控件是否锁定，然后重试一键清理。"
        : "操作未完成" + details + "。请把光标放在可编辑正文的作答末尾再试，必要时点击「一键清理」。", true);
    }).finally(() => { if (kept) message(""); });
    return queue;
  }

  function finish(context) {
    if (session) session.anchor.untrack(); // 释放原会话范围，无需向文档写入书签。
    session = null;
    return context.sync();
  }

  async function clearSessionHints(context, repair = true) {
    const hints = await clearHints(context, repair && session, repair && session?.hintColors && view.entries());
    kept += hints.kept;
    if (hints.kept && session) session.hintColors = null;
    return hints;
  }

  // 在多段作答中回头查词或识别题目时，笔记必须放在整份作答之后。
  function checkAnswerEnd(start) {
    const anchor = session?.anchor;
    if (!anchor) return () => null;
    const first = anchor.getRange("Start").paragraphs.getFirst().getRange("Start").compareLocationWith(start);
    const last = anchor.getRange("End").paragraphs.getFirst();
    const later = last.getRange("Start").compareLocationWith(start);
    anchor.load("text");
    return entries => ["Before", "AdjacentBefore", "Equal"].includes(first.value) &&
      ["After", "AdjacentAfter"].includes(later.value) && anchor.text.startsWith(session.bracket) &&
      isCurrentAnswer(anchor.text.slice(1), entries) ? last : null;
  }

  function releaseExplanation() {
    pendingExplanation?.range.untrack();
    pendingExplanation = null;
  }

  const readExplanation = wordStep("写出解释", async context => {
    releaseExplanation();
    if (session) {
      await clearSessionHints(context);
      session.visibleHint = session.following = null;
    }
    const selection = context.document.getSelection().getRange("Whole");
    selection.load("text,isEmpty");
    const point = selection.getRange("Start");
    let paragraph = point.paragraphs.getFirst();
    const start = paragraph.getRange("Start");
    const prefix = start.expandTo(point);
    const previous = paragraph.getPreviousOrNullObject();
    let next = paragraph.getNextOrNullObject();
    paragraph.load("text,style");
    prefix.load("text");
    next.load("text");
    const answerEnd = checkAnswerEnd(start);
    // 与读作答共用同步，明确选中文字时仍优先查选区。
    const answer = session && await readAnswer(context, session, { selection });
    if (!session) await context.sync();
    const entries = view.entries();
    // 紧跟触发括号的配对右括号时，光标刚刚离开作答，仍不能用这对括号查词。
    const input = {
      selection: selection.isEmpty ? null : selection.text,
      before: prefix.text, after: paragraph.text.slice(prefix.text.length),
      moreBefore: !previous.isNullObject, moreAfter: !next.isNullObject,
      inAnswer: answer && (isCurrentAnswer(answer.text, entries) ||
        (/[)）]$/u.test(answer.text) && isCurrentAnswer(answer.text.slice(0, -1), entries)))
    };
    let target = findExplanation(input, entries);
    // 先在段内取词。只有需要排除跨段括号时才向相应方向扩展，最多各一次。
    while (target.readBefore || target.readAfter) {
      const before = target.readBefore;
      const edge = paragraph.parentBody.getRange(before ? "Start" : "End");
      const span = edge.expandTo(point);
      span.load("text");
      await context.sync();
      input[before ? "before" : "after"] = span.text;
      input[before ? "moreBefore" : "moreAfter"] = false;
      target = findExplanation(input, entries);
    }
    const { query } = target;
    let { entry } = target;
    if (!entry) {
      if (!query || !entries.length) return message(target.message, true);
      const matches = findExplanationCandidates(entries, query).map(item => item.entry);
      if (matches.length !== 1) {
        // 只有等待服务商或用户选择时才跨 Word.run 跟踪范围。仅保留这一段，不发送跨段查括号的文字。
        const range = selection.track();
        try { await context.sync(); }
        catch (error) { range.untrack(); throw error; }
        pendingExplanation = { range, session, matches, query, missing: target.message,
          paragraph: paragraph.text, offset: prefix.text.length, selection: input.selection };
        return;
      }
      entry = matches[0];
    }
    const last = answerEnd(entries);
    if (last) {
      paragraph = last;
      paragraph.load("style");
      next = paragraph.getNextOrNullObject();
      next.load("text");
      await context.sync();
    }
    await writeExplanation(context, entry, paragraph, next, !!query);
  });

  async function writeExplanation(context, entry, paragraph, next, approximate) {
    if (!next.isNullObject && next.text.startsWith(entry.term + "：")) return message("下面已经有解释了");

    // “后续段落样式”可能不同，逐段沿用原段落的本地样式名。不替换或重选用户的选区。
    let after = paragraph;
    for (const line of explanationParagraphs(entry)) {
      after = after.insertParagraph(line, "After");
      if (paragraph.style) after.style = paragraph.style;
    }
    await context.sync();
    message(approximate ? "已按「" + entry.term + "」解释" : "已在下方写出「" + entry.term + "」的解释。");
  }

  async function completeExplanation(lookup, entry) {
    if (lookup !== pendingExplanation || lookup.done) return;
    lookup.done = true;
    view.explanationResult?.();
    await enqueue(wordStep("写出解释", async context => {
      if (lookup !== pendingExplanation) return;
      try {
        if (!entry) return;
        const original = lookup.range.paragraphs.getFirst();
        const answerEnd = checkAnswerEnd(original.getRange("Start"));
        original.load("style");
        await context.sync();
        const paragraph = answerEnd(view.entries()) ?? original;
        if (paragraph !== original) paragraph.load("style");
        const next = paragraph.getNextOrNullObject();
        next.load("text");
        // 同时核对原位置、选区、整段上下文和默写会话。同文的另一段也不能代写。
        const selection = context.document.getSelection();
        selection.load("text,isEmpty");
        const position = lookup.range.compareLocationWith(selection);
        const current = selection.paragraphs.getFirst();
        current.load("text");
        const revision = editRevision;
        await context.sync();
        if (position.value !== "Equal" || (selection.isEmpty ? null : selection.text) !== lookup.selection ||
            current.text !== lookup.paragraph || session !== lookup.session || revision !== editRevision) {
          view.explanationResult({ line: explanationParagraphs(entry).join("\n"), detail: "光标、选区或段落已变，未写入正文。" });
          return;
        }
        await writeExplanation(context, entry, paragraph, next, true);
      } finally {
        releaseExplanation();
        await context.sync();
      }
    }), "explain");
  }

  async function explain() {
    if (explaining) return;
    explaining = true;
    view.explanationResult?.();
    view.message("");
    try {
      await enqueue(readExplanation, "explain");
      const lookup = pendingExplanation;
      if (!lookup) return;
      const { query, matches, missing, paragraph, offset } = lookup;
      const candidates = matches.length ? matches : [...view.entries()];
      // 服务商请求和等待点击都在 Word 队列之外。
      const result = await view.identifyExplanation?.({ query, paragraph, offset, candidates },
        () => view.explanationResult({ line: "正在查找词条…", busy: true }));
      const entry = result?.term && candidates.find(item => item.term === result.term);
      if (entry && result.confidence === "high") return await completeExplanation(lookup, entry);

      const detail = result?.reason ? "未能使用 AI：" + result.reason : "";
      if (!entry && !matches.length) {
        await completeExplanation(lookup);
        if (detail) view.explanationResult({ line: missing, detail });
        else message(missing, true);
        return;
      }
      const line = entry ? "你是不是要找「" + entry.term + "」？" :
        result?.term === null ? missing + "。也可以选择下方的近似词条。" : "「" + query + "」匹配到多个词条，请选择。";
      const choices = (entry ? [entry] : matches.slice(0, 8)).map(item => ({
        label: entry ? "解释它" : item.term, select: () => completeExplanation(lookup, item)
      }));
      view.explanationResult({ line, detail, choices, cancel: () => completeExplanation(lookup) });
    } finally {
      explaining = false;
    }
  }

  async function identifyTopic() {
    if (identifying) return;
    identifying = true;
    view.topicBusy(true);
    try {
      if (!view.entries().length) return view.topicResult(emptyLibrary, false);
      let question;
      await enqueue(wordStep("读取题目", async context => {
        topicRange = context.document.getSelection().getRange("Whole").track();
        topicRange.load("text,isEmpty");
        const paragraph = topicRange.paragraphs.getFirst();
        paragraph.load("text");
        await context.sync();
        const empty = topicRange.isEmpty;
        const raw = empty ? paragraph.text : topicRange.text;
        try { question = { raw, empty, session, text: validateTopicText(raw) }; }
        catch (error) { message(error.message, true); }
      }), "topic");
      if (!question) return;

      // 请求期间不占用 Word.run 或队列。服务商错误由面板处理，不能进入 Word 的诊断日志。
      const result = await view.identifyTopic(question.text);
      if (!result) return;
      const { topics, confidence } = result;
      if (!topics.length) return view.topicResult("词库里没有对得上的 topic，可能这部分内容还没加进词库", false);
      const line = (confidence === "low" ? "Topic（把握不大）：" : "Topic：") + topics.join("；");
      let moved = false;
      await enqueue(wordStep("写出 topic", async context => {
        const original = topicRange.paragraphs.getLast();
        const answerEnd = checkAnswerEnd(original.getRange("Start"));
        original.load("style");
        await context.sync();
        const paragraph = answerEnd(view.entries()) ?? original;
        if (paragraph !== original) paragraph.load("style");
        const next = paragraph.getNextOrNullObject();
        next.load("text");
        // 写入前重新读取完整选区或光标所在段落，不能只比较文字或段落 ID。
        const selection = context.document.getSelection();
        selection.load("isEmpty");
        const position = topicRange.compareLocationWith(selection);
        const current = question.empty ? selection.paragraphs.getFirst() : selection;
        current.load("text");
        const revision = editRevision;
        await context.sync();
        if (position.value !== "Equal" || selection.isEmpty !== question.empty || current.text !== question.raw ||
            session !== question.session || revision !== editRevision) {
          moved = true;
          return;
        }
        if (!next.isNullObject && /^Topic(?:（把握不大）)?：/u.test(next.text)) return;
        const note = paragraph.insertParagraph(line, "After");
        if (paragraph.style) note.style = paragraph.style;
        await context.sync();
      }), "topic");
      view.topicResult(line, moved);
    } finally {
      if (topicRange) {
        await enqueue(wordStep("释放题目范围", async context => {
          topicRange.untrack();
          topicRange = null;
          await context.sync();
        }), "topic");
        topicRange = null;
      }
      identifying = false;
      view.topicBusy(false);
    }
  }

  const insertHint = wordStep("插入提示", async (context, answer, hint, settings, revision, replacing) => {
    const current = session;
    const check = answer.checkInsertion || checkInsertion(context, current, answer);
    replacing?.load("text,title");
    if (!answer.checkInsertion) await context.sync();
    const active = view.settings();
    if (current !== session || revision !== editRevision || !check() ||
        !isCurrentAnswer(answer.text, view.entries()) || settings.hintMode !== active.hintMode ||
        (hint.mode === "wholeWord" && !active.autoHintAfterSpace)) return null;
    // 合并输入或中文换字时，原控件可能还在。核验后才将撤下和插入排入同一写入批次。
    if (replacing) {
      if (replacing.title !== hintStamp(replacing.text)) return null;
      replacing.delete(false);
    }
    return writeHint(context, current, answer, hint.text, settings.hintColor);
  });

  const begin = wordStep("查找开头", async (context, prefix, entry, index = prefix.text.length - 1, caret) => {
    const bracket = prefix.text[index];
    // 同段可能有多个同形括号。按匹配位置之前的出现次数选取，避免跟踪到答案内的括号。
    const ordinal = prefix.text.slice(0, index).split(bracket).length - 1;
    const hits = prefix.search(bracket, literal);
    hits.load("text");
    await context.sync();
    const found = hits.items.filter(hit => hit.text === bracket)[ordinal];
    if (!found) return false;
    const start = found.getRange("Start");
    const anchor = (caret ? start.expandTo(caret) : start).track();
    await context.sync();
    try {
      if (session?.visibleHint) await clearSessionHints(context);
      await finish(context);
    } catch (error) {
      anchor.untrack();
      await context.sync();
      throw error;
    }
    session = { ...startPractice(entry), anchor, bracket, painted: new Map(),
      features: { ...features, charColors: true, basicColors: true, caretColor: true, inputColor: true } };
    view.practice({ term: entry.term, hintCount: 0 });
    return true;
  });

  async function refreshFollowing(context, controls, revision, answer) {
    const visible = session.visibleHint;
    const control = controls?.items.find(item => item.id === visible.controlId);
    const settings = view.settings();
    const whole = session.following.mode === "wholeWord";
    let next = null;
    if (whole && answer && isCurrentAnswer(answer.text, view.entries())) {
      next = followHint(session, answer.text, settings);
    }
    const inserting = whole ? next?.text && next.index !== visible?.index : !control;
    if (answer) await readColors(context, session, answer, {
      control, sample: inserting && settings.hintColor, repairFor: view.entries(),
      // 整词只在词界插入，等取色完毕再核对。逐字母仍与取色共用同步。
      verifyInsertion: !whole && inserting
    });
    if (visible && !control) {
      // 用户已经删除了灰字，不能在别处重新插入。
      if (answer?.repaired) await context.sync();
      session.visibleHint = session.following = null;
      return;
    }
    const edited = control && (control.text !== visible.text || control.title !== hintStamp(control.text));
    // 读取期间又有输入时，先撤掉落后的灰字。等最新事件确认仍在原处续写后
    // 再提示，不能把上一个批次算出的字母写到新位置。
    const behind = revision !== editRevision;
    if (behind && (!control || whole)) {
      if (answer?.repaired) await context.sync();
      return;
    }
    if (edited || !answer?.atHint) next = null;
    else if (!whole) {
      next = behind ? { index: visible.index, actualIndex: visible.actualIndex, pausedAt: answer.text }
        : followHint(session, answer.text, settings);
    }
    if (!next?.text) {
      control?.delete(edited); // 灰字被改写时只解除控件，不删除里面的正文。
      if (control || answer?.repaired) await context.sync();
      if (edited) {
        kept++;
        session.hintColors = null;
      }
      session.visibleHint = null;
      session.following = next || null;
      return;
    }

    if (whole && !inserting) {
      // 本次变化来自插件自身或用户补上的词间空格，原提示仍然有效。
      session.following = next;
      if (answer.repaired) await context.sync();
      return;
    }
    let controlId = control?.id;
    if (control && !whole) {
      // 在原控件内替换，不重新定位光标。连续两个相同字母无需写回，
      // 插件自己引发的段落变化也不会触发循环更新。
      const replace = control.text !== next.text;
      if (replace) {
        control.insertText(next.text, "Replace");
        control.title = hintStamp(next.text);
        control.font.color = settings.hintColor;
      }
      if (replace || answer.repaired) await context.sync();
      if (replace) session.hintColors.gray = rgb(settings.hintColor);
    } else {
      session.visibleHint = null;
      if (whole) session.following = null;
      try {
        controlId = await insertHint(context, answer, next, settings, revision, control);
      } catch (error) {
        if (!whole) throw error;
        // 自动整词提示失败后不重放写入。若宿主已建立灰字控件，按正常清理规则撤下。
        reportError(error, "插入提示");
        try { await clearSessionHints(context); }
        catch (cleanup) { reportError(cleanup, "清除灰字"); }
        return;
      }
      if (controlId === null) {
        if (!whole) session.following = { index: next.index, actualIndex: next.actualIndex, pausedAt: answer.text };
        if (control) await clearSessionHints(context, false);
        else if (answer.repaired) await context.sync();
        return;
      }
    }
    recordHint(session, { ...next, controlId }, true);
  }

  async function refresh(context, force = false) {
    if (!session || (!force && (!session.hinted.size || view.settings().hintMode === "letterByLetter"))) return;
    const answer = await readAnswer(context, session, { repairFor: view.entries() });
    if (!answer) return;
    const settings = view.settings();
    if (!session.following && hintPassed(session, answer.text, settings.punctuationCounts)) {
      await clearSessionHints(context, false);
      session.visibleHint = null;
      // 清理后重新读取。即使光标曾被移到灰字后，提示文字也不会参与标色。
      const clean = await readAnswer(context, session);
      if (clean) await paint(context, session, clean, settings);
    } else {
      if (answer.repaired) await context.sync();
      if (!session.visibleHint || force) await paint(context, session, answer, settings);
    }
  }

  async function observe(context, source, ids) {
    const revision = editRevision;
    const controls = session?.visibleHint?.follow ? context.document.contentControls.getByTag(tag) : null;
    controls?.load("id,text,title");
    const selection = context.document.getSelection();
    const caret = selection.getRange("Start");
    const paragraph = caret.paragraphs.getFirst();
    paragraph.load(events ? "text,uniqueLocalId" : "text");
    const start = paragraph.getRange("Start");
    const prefix = start.expandTo(caret); // 只读当前段起点至插入点，不扫描整篇文档。
    prefix.load("text");
    // 在空段开头输入时，跟踪点本身可能随文字右移，比较其所在段的起点更可靠。
    const relation = lastStart?.getRange("Start").paragraphs.getFirst().getRange("Start").compareLocationWith(start);
    const answerEnd = session?.anchor.getRange("End").compareLocationWith(start);
    // 跟随时把作答文字、段落和控件合并读取，给单独的取色批次留出时间。
    let answer;
    if (session?.following) answer = await readAnswer(context, session, { selection });
    else {
      selection.load("isEmpty");
      await context.sync();
    }
    const id = events ? paragraph.uniqueLocalId.toLowerCase() : "current";
    if (ids?.length && !ids.some(value => value.toLowerCase() === id)) {
      // 合并的最后一个事件可能来自换行前的段落。只复核已有跟随，不触发新词条。
      if (session?.following) await refreshFollowing(context, controls, revision, answer);
      return;
    }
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
    // 只在换到更后面的作答段落时延伸跟踪范围。提示和评分仍以左括号起点至实时光标为准。
    if (session && selection.isEmpty && (changed || (!events && relation?.value !== "Equal")) &&
        ["Before", "AdjacentBefore"].includes(answerEnd.value)) {
      const anchor = session.anchor.expandTo(start).track();
      session.anchor.untrack();
      session.anchor = anchor;
    }
    if (session?.following) await refreshFollowing(context, controls, revision, answer);
    else if (changed || source === "edit") await refresh(context);
  }

  async function execute(context, action) {
    if (action === "cancel" || action === "clean") {
      const hints = await clearSessionHints(context);
      const currentFeatures = session?.features ?? { ...features };
      await finish(context);
      view.practice(null);
      if (action === "clean") {
        const { text, warning } = await cleanForSharing(context, currentFeatures, hints);
        message(text, warning);
        return;
      }
      message("已取消默写，作答文字保留。");
      return;
    }
    const settings = view.settings();
    // 先清灰字，避免把旧提示算进作答。重复提示仍保留上次的级别。
    if (!session || session.visibleHint || action === "submit") await clearSessionHints(context);
    if (session) {
      session.following = null;
      if (action === "submit") session.visibleHint = null;
    }
    const revision = editRevision;
    const readCurrent = () => readAnswer(context, session, { sample: action === "hint" && settings.hintColor });
    let answer = session && await readCurrent();
    if (!answer || !isCurrentAnswer(answer.text, view.entries())) {
      if (session) session.visibleHint = null;
      const match = await readTrigger(context, view.entries());
      if (match?.selected) {
        message("请取消选区，把光标放在作答末尾。");
        return;
      }
      if (!match || !await begin(context, match.range, match.entry, match.index, match.caret)) {
        message("没找到默写的开头，请在词条后重新输入左括号");
        return;
      }
      answer = await readCurrent();
    }
    if (!answer) {
      session.visibleHint = null;
      message("请取消选区，把光标放在触发括号之后的作答末尾。", true);
      return;
    }
    if (action === "submit" && !settings.compareOnSubmit) {
      if (session.painted.size) await refresh(context, true);
      await finish(context);
      view.practice(null);
      message("默写已结束，未进行整句对照。");
      return;
    }
    if (action === "hint") {
      const hint = nextHint(session, answer.text, settings);
      session.visibleHint = null;
      if (!hint || hint.mismatch) {
        message(hint ? "当前词与释义不符" : "已到释义结尾");
        return;
      }
      const controlId = await insertHint(context, answer, hint, settings, revision);
      if (controlId === null) {
        message("光标已移动，请把光标放回作答末尾后重新按提示键", true);
        return;
      }
      recordHint(session, { ...hint, controlId });
      view.practice({ term: session.term, hintCount: session.hintCount });
    } else if (action === "submit") {
      const result = compare(session.definition, answer.text, settings.punctuationCounts);
      const complete = await paint(context, session, answer, settings, result);
      const { definition, term, hintCount } = session;
      await finish(context);
      view.practice(null, { term, definition, hintCount, result });
      if (!complete) message("部分文字无法准确定位或保留原色，已跳过这些标色。请查看对照结果。", true);
    }
  }

  function command(action) {
    if (shortcuts.recording) return Promise.resolve();
    if (!ready) {
      view.message("请先在支持此加载项的 Word 文档中打开默写助手。", true);
      return Promise.resolve();
    }
    if (action === "topic") return identifyTopic();
    if (action === "explain") return explain();
    return enqueue(context => execute(context, action), action);
  }

  function poll() {
    if (polling) return;
    polling = true;
    enqueue(context => observe(context, "poll")).finally(() => { polling = false; });
  }

  let initializing;
  function connect() {
    return initializing ??= initialize();
  }

  async function initialize() {
    if (!Office?.onReady) return view.connection("offline", "请在 Word 中打开加载项。");
    const info = await Office.onReady();
    Word = host.Word;
    if (info.host !== Office.HostType.Word || !Word) return view.connection("offline", "浏览器中只能试用词库和设置。");
    if (!supports("WordApi", "1.3")) {
      return view.connection("offline", "当前 Word 缺少 WordApi 1.3，请更新 Word 后再练习。");
    }
    features.tracking = supports("WordApi", "1.4");
    features.desktopColors = supports("WordApiDesktop", "1.3");
    features.revisions = supports("WordApi", "1.6");
    let associated = supports("SharedRuntime", "1.1") && supports("KeyboardShortcuts", "1.1")
      && typeof Office.actions?.associate === "function";
    if (associated) {
      try {
        for (const [id, action] of Object.entries(actions)) {
          // 快捷键可在面板关闭时启动共享运行时。先等基线初始化，避免吞掉首次按键。
          Office.actions.associate(id, async () => {
            if (shortcuts.recording) return;
            await initializing;
            return command(action);
          });
        }
      } catch { associated = false; }
    }
    const platform = info.platform ?? Office.context.platform;
    const web = platform === "OfficeOnline";
    const mac = platform === "Mac" || (web && /Mac/.test(host.navigator?.platform));
    const bindings = shortcuts.connect(associated ? Office.actions : null, { mac, web });
    if (associated && Office.VisibilityMode && Office.addin?.onVisibilityModeChanged) {
      // 共享运行时可能在窗格关闭后继续运行。隐藏时结束录制，重开时重新读取漫游键位。
      try {
        await Office.addin.onVisibilityModeChanged(({ visibilityMode }) => {
          if (visibilityMode === Office.VisibilityMode.taskpane) return shortcuts.refresh();
          shortcuts.cancel();
        });
      } catch { /* 仍可由面板失焦事件结束录制，并在设置页手动重新读取。 */ }
    }
    if (features.revisions) {
      try {
        await Word.run(async context => {
          const onChange = event => {
            if (!ready || !events || event.source === "Remote") return;
            const revision = ++editRevision;
            return enqueue(async ctx => {
              if (session?.following && revision !== editRevision) return;
              return observe(ctx, "edit", event.uniqueLocalIds);
            });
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
    await bindings;
    ready = true;
    const warnings = [];
    if (!associated) warnings.push("当前 Word 不支持自定义快捷键，请使用面板按钮。");
    view.connection(events ? "ready" : "poll", warnings.join(""));
  }

  function settingsChanged(key) {
    if (!session) return;
    return enqueue(async context => {
      if (!session) return;
      const disableAuto = key === "autoHintAfterSpace" && !view.settings().autoHintAfterSpace;
      if (key === "hintMode" || (key === "punctuationCounts" && session.following) ||
          (disableAuto && session.following?.mode === "wholeWord")) {
        if (session.visibleHint) await clearSessionHints(context);
        session.visibleHint = session.following = null;
      } else if (disableAuto && session.following?.waitingForSpace) {
        session.following = null;
      }
      await refresh(context, true);
    });
  }

  return { connect, command, settingsChanged, shortcuts, stopPolling: () => host.clearInterval(timer) };
}
