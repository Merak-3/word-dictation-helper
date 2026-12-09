import {
  matchTerm, insertedAt, scanLimit, findTrigger, isCurrentAnswer,
  tokenize, compare, startPractice, nextHint, followHint, recordHint, hintPassed, colorPlan
} from "./practice.js?v=6";
import { decodeColor, hintStamp, makeMark, originalColor, parseMark, rgb } from "./marks.js";
import { createShortcutEditor } from "./shortcut-editor.js";

const tag = "dictation-hint";
const hintMark = "dictation-mark-hint", errorMark = "dictation-mark-error";
const literal = { matchWildcards: false, matchCase: true, matchWholeWord: false,
  ignorePunct: false, ignoreSpace: false };

// 只删除本插件的灰字，绝不按颜色、当前选区或正文中的相同单词删除。
async function clearHints(context, session, entries) {
  const controls = context.document.contentControls.getByTag(tag);
  controls.load("id,title,text");
  // 最后一次键入可能还没有触发段落事件。和读取控件共用一次同步。
  let answer;
  if (session?.hintColors) answer = await readAnswer(context, session, { repairFor: entries });
  else await context.sync();
  const count = controls.items.length;
  let kept = 0;
  for (const control of controls.items) {
    // 旧版控件没有标题。新版若被手工改写，只解除控件，保留其中可能是正文的内容。
    const edited = !!control.title && control.title !== hintStamp(control.text);
    control.delete(edited);
    if (edited) kept++;
  }
  if (count || answer?.repaired) await context.sync();
  return { deleted: count - kept, kept };
}

async function insertHint(context, session, answer, text, color) {
  // 写入批次使用实时插入点，不能复用上一个读取批次里的旧光标。
  const caret = context.document.getSelection().getRange("Start");
  // 先写入文字再包裹，避免空控件的默认占位符进入作答。
  const range = caret.insertText(text, "Start");
  const control = range.insertContentControl();
  control.tag = tag;
  control.title = hintStamp(text);
  control.appearance = "Hidden";
  control.font.color = color;
  control.load("id");
  // Before 在控件的开始标记外。Start 在标记内，会导致用户的输入也被删除。
  control.getRange("Before").select("Start");
  await context.sync();
  session.hintColors = { gray: rgb(color), body: answer.bodyColor };
  return control.id;
}

function fontColor(font, desktopColors) {
  const format = desktopColors ? font.textColor : null;
  return originalColor(font.color, desktopColors ? font.colorIndex : null,
    format?.objectThemeColor, format?.tintAndShade);
}

async function readAnswer(context, session, { control, sample, repairFor } = {}) {
  const selection = context.document.getSelection();
  selection.load("isEmpty");
  const caret = selection.getRange("Start");
  // 以左括号的起点为锚。即使 Word 扩展了跟踪范围的终点，也不会吞掉首个答案字符。
  const start = session.anchor.getRange("Start");
  const relation = start.compareLocationWith(caret);
  const atHint = control?.getRange("Before").compareLocationWith(caret);
  const span = start.expandToOrNullObject(caret);
  span.load("text");
  // 逐字读取仅限括号到光标。跟随时只需 RGB，新插入提示前才读取自动色和主题色。
  const { desktopColors } = session.features;
  let chars;
  if (sample || (repairFor && session.hintColors)) {
    chars = span.search("?", { matchWildcards: true });
    chars.load({ font: sample && desktopColors
      ? { color: true, colorIndex: true, textColor: { objectThemeColor: true, tintAndShade: true } }
      : { color: true }, parentContentControlOrNullObject: { id: true } });
  }
  await context.sync();
  if (!selection.isEmpty || !["Before", "AdjacentBefore"].includes(relation.value) ||
      span.isNullObject || !span.text.startsWith(session.bracket)) return null;
  const answer = { span, text: span.text.slice(1), atHint: !atHint || atHint.value === "Equal" };
  if (sample && chars.items.length) {
    const left = chars.items.at(-1).font, bracket = chars.items[0].font;
    // 正文和括号本来都与灰字同色时，不要反复写回相同颜色、触发段落事件。
    const source = rgb(left.color) === rgb(sample) ? bracket : left;
    if (rgb(source.color) !== rgb(sample)) answer.bodyColor = fontColor(source, desktopColors);
  }
  const colors = session.hintColors;
  if (repairFor && colors?.body && isCurrentAnswer(answer.text, repairFor)) {
    // 第一个命中是锚定的左括号。跳过所有控件，保护灰字本身和已有标色。
    for (const char of chars.items.slice(1)) {
      if (rgb(char.font.color) !== colors.gray || !char.parentContentControlOrNullObject.isNullObject) continue;
      setOriginal(char.font, colors.body);
      answer.repaired = true;
    }
  }
  return answer;
}

async function readTrigger(context, entries, limit = scanLimit) {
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
  return match && { ...match, range: parts[match.paragraph] };
}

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

// 只使用文档中的记录。无需当前会话、词库、颜色设置或上次保存时的光标位置。
async function restoreMarks(context, controls, desktopColors) {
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
    range.load("isEmpty");
    range.font.load("color");
    ranges.push({ control, mark, range });
  }
  await context.sync();

  // 若用户只重涂了一个词的一部分，逐字检查这一小段，保留之后手工调整的颜色。
  const mixed = ranges.filter(({ range }) => !range.isEmpty && !rgb(range.font.color));
  for (const item of mixed) {
    item.parts = item.range.search("?", { matchWildcards: true });
    item.parts.load("items/font/color");
  }
  if (mixed.length) await context.sync();

  const remove = [];
  for (const { control, mark, range, parts } of ranges) {
    if (!range.isEmpty) {
      const targets = parts ? parts.items : [range];
      const ours = targets.filter(part => rgb(part.font.color) === mark.applied);
      if (ours.length !== targets.length || !targets.length) stats.edited.add(control.id);
      if (ours.length) {
        if (!desktopColors && !decodeColor(mark.original).color) {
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
  const stats = await restoreMarks(context, marks, features.desktopColors);

  // 复查实际剩余的控件。只检查修订，不替用户接受、拒绝或关闭它们。
  if (features.tracking) doc.load("changeTrackingMode");
  const controls = doc.contentControls.getByTag(tag);
  controls.load("id");
  const revisions = features.revisions ? doc.body.getTrackedChanges() : null;
  revisions?.load("type");
  const remaining = await readMarks(context);
  const warnings = [];
  if (hints.kept) warnings.push("有 " + hints.kept + " 处提示被手动编辑，已保留其中的文字，请核对。");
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
  if (!text && !warnings.length) text = "没有需要清理的内容。旧版标色请手动检查。";
  if (stats.edited.size) text += "已保留手动改动的颜色。";
  if (warnings.length) text += warnings.join("");
  else if (counts.length) text += "请保存文档后再发送。";
  return { text, warning: warnings.length > 0 };
}

// WordApi 1.3 没有按 JS 字符下标构造 Range 的接口。仅在本次作答范围内查找
// 待着色的原文，再用从括号到命中位置的实际文本核对偏移，避免误染重复词和子串。
async function paint(context, session, answer, settings, result) {
  const { desktopColors } = session.features;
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
    const stats = await restoreMarks(context, controls, desktopColors);
    for (const [id, index] of outdated) {
      session.painted.delete(index);
      if (stats.edited.has(id)) plan.delete(index);
    }
  }
  // 跟随期间不在插入点旁建立标色控件，也不为标色移动光标。交卷时再统一标记。
  if (!result && settings.hintMode === "letterByLetter") return true;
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
  // 检查 Word 中的实时插入点，避免用户已继续输入时又把光标拉回刚标色的词尾。
  const selection = context.document.getSelection();
  selection.load("isEmpty");
  const caret = selection.getRange("Start");
  for (const [text, hits] of groups) {
    for (const hit of hits.items) {
      if (hit.text !== text) continue;
      const prefix = answer.span.getRange("Start").expandTo(hit.getRange("Start"));
      prefix.load("text");
      hit.font.load(desktopColors ? "color,colorIndex" : "color");
      if (desktopColors) hit.font.textColor.load("objectThemeColor,tintAndShade");
      const parent = hit.parentContentControlOrNullObject;
      parent.load("id");
      const children = hit.contentControls;
      children.load("id");
      const atCaret = hit.getRange("End").compareLocationWith(caret);
      candidates.push({ prefix, hit, parent, children, atCaret });
    }
  }
  await context.sync();
  const applied = [];
  for (const { prefix, hit, parent, children, atCaret } of candidates) {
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
      ? session.hintColors.body : fontColor(hit.font, desktopColors);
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

export const actions = { DictationHint: "hint", DictationSubmit: "submit", DictationCancel: "clean" };

export function createWordBridge(view, host = globalThis) {
  const { Office } = host;
  const shortcuts = createShortcutEditor(state => view.shortcuts?.(state));
  let Word;
  let session = null, ready = false, events = false, lastStart = null;
  let queue = Promise.resolve(), polling = false, timer, editRevision = 0;
  const snapshots = new Map();
  const features = {};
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
      view.message("操作未完成。请把光标放在可编辑正文的作答末尾再试，必要时点击「一键清理」。", true);
    });
    return queue;
  }

  function finish(context) {
    if (session) session.anchor.untrack(); // 释放原会话范围，无需向文档写入书签。
    session = null;
    return context.sync();
  }

  function clearSessionHints(context) {
    return clearHints(context, session, session?.hintColors && view.entries());
  }

  async function begin(context, prefix, entry, index = prefix.text.length - 1) {
    const bracket = prefix.text[index];
    // 同段可能有多个同形括号。按匹配位置之前的出现次数选取，避免跟踪到答案内的括号。
    const ordinal = prefix.text.slice(0, index).split(bracket).length - 1;
    const hits = prefix.search(bracket, literal);
    hits.load("text");
    await context.sync();
    const found = hits.items.filter(hit => hit.text === bracket)[ordinal];
    if (!found) return false;
    const anchor = found.getRange("Start").track();
    await context.sync();
    try {
      if (session?.visibleHint) await clearSessionHints(context);
      await finish(context);
    } catch (error) {
      anchor.untrack();
      await context.sync();
      throw error;
    }
    session = { ...startPractice(entry), anchor, bracket, painted: new Map(), features };
    view.practice({ term: entry.term, hintCount: 0 });
    return true;
  }

  async function refreshLetters(context, controls, revision) {
    const visible = session.visibleHint;
    const control = controls?.items.find(item => item.id === visible.controlId);
    control?.load("text,title");
    const settings = view.settings();
    const answer = await readAnswer(context, session, {
      control, sample: !control && settings.hintColor, repairFor: view.entries()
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
    if (behind && !control) {
      if (answer?.repaired) await context.sync();
      return;
    }
    const next = !edited && answer?.atHint && (behind
      ? { index: visible.index, actualIndex: visible.actualIndex, pausedAt: answer.text }
      : followHint(session, answer.text, settings));
    if (!next?.text) {
      control?.delete(edited); // 灰字被改写时只解除控件，不删除里面的正文。
      if (control || answer?.repaired) await context.sync();
      if (edited) view.message("已保留手动编辑过的提示内容，请核对。", true);
      session.visibleHint = null;
      session.following = next || null;
      return;
    }

    let controlId = control?.id;
    if (control) {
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
      // 上一词已结束或快速输入时暂停过显示，现在从最新的插入点继续。
      controlId = await insertHint(context, session, answer, next.text, settings.hintColor);
    }
    recordHint(session, { ...next, controlId }, true);
  }

  async function refresh(context, force = false) {
    if (!session || (!force && (!session.hinted.size || view.settings().hintMode === "letterByLetter"))) return;
    const answer = await readAnswer(context, session, { repairFor: view.entries() });
    if (!answer) return;
    const settings = view.settings();
    if (!session.following && hintPassed(session, answer.text, settings.punctuationCounts)) {
      await clearHints(context);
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
    controls?.load("id");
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
    if (ids?.length && !ids.some(value => value.toLowerCase() === id)) {
      // 合并的最后一个事件可能来自换行前的段落。只复核已有跟随，不触发新词条。
      if (session?.following) await refreshLetters(context, controls, revision);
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
    if (session?.following) await refreshLetters(context, controls, revision);
    else if (changed || source === "edit") await refresh(context);
  }

  async function execute(context, action) {
    if (action === "cancel" || action === "clean") {
      const hints = await clearSessionHints(context);
      await finish(context);
      view.practice(null);
      if (action === "clean") {
        const { text, warning } = await cleanForSharing(context, features, hints);
        view.message(text, warning);
        return;
      }
      const summary = "已取消默写，作答文字保留。";
      view.message(summary + (hints.kept ? "已保留手动编辑过的提示内容，请核对。" : ""), !!hints.kept);
      return;
    }
    const settings = view.settings();
    // 先清灰字，避免把旧提示算进作答。重复提示仍保留上次的级别。
    if (!session || session.visibleHint || action === "submit") await clearSessionHints(context);
    if (session) {
      session.following = null;
      if (action === "submit") session.visibleHint = null;
    }
    let revision = editRevision;
    const readCurrent = () => readAnswer(context, session, { sample: action === "hint" && settings.hintColor });
    let answer = session && await readCurrent();
    if (!answer || !isCurrentAnswer(answer.text, view.entries())) {
      if (session) session.visibleHint = null;
      const match = await readTrigger(context, view.entries());
      if (match?.selected) {
        view.message("请取消选区，把光标放在作答末尾。");
        return;
      }
      if (!match || !await begin(context, match.range, match.entry, match.index)) {
        view.message("没找到默写的开头，请在词条后重新输入左括号");
        return;
      }
      answer = await readCurrent();
    }
    if (action === "hint" && revision !== editRevision) {
      revision = editRevision;
      answer = await readCurrent();
      if (revision !== editRevision) {
        session.visibleHint = null;
        view.message("正在输入，请稍停一下再按提示键。");
        return;
      }
    }
    if (!answer) {
      session.visibleHint = null;
      view.message("请取消选区，把光标放在触发括号之后的作答末尾。", true);
      return;
    }
    if (action === "submit" && !settings.compareOnSubmit) {
      if (session.painted.size) await refresh(context, true);
      await finish(context);
      view.practice(null);
      view.message("默写已结束，未进行整句对照。");
      return;
    }
    if (action === "hint") {
      const hint = nextHint(session, answer.text, settings);
      session.visibleHint = null;
      if (!hint || hint.mismatch) {
        view.message(hint ? "当前词与释义不符" : "已到释义结尾");
        return;
      }
      const controlId = await insertHint(context, session, answer, hint.text, settings.hintColor);
      recordHint(session, { ...hint, controlId });
      view.practice({ term: session.term, hintCount: session.hintCount });
    } else if (action === "submit") {
      const result = compare(session.definition, answer.text, settings.punctuationCounts);
      const complete = await paint(context, session, answer, settings, result);
      const { definition, term, hintCount } = session;
      await finish(context);
      view.practice(null, { term, definition, hintCount, result });
      if (!complete) view.message("部分文字无法准确定位或保留原色，已跳过这些标色。请查看对照结果。", true);
    }
  }

  function command(action) {
    if (shortcuts.recording) return Promise.resolve();
    if (!ready) {
      view.message("请先在支持此加载项的 Word 文档中打开默写助手。", true);
      return Promise.resolve();
    }
    return enqueue(async context => {
      if (action !== "clean") return execute(context, action);
      try {
        await execute(context, action);
      } catch (error) {
        console.warn("发送前清理未完成", error?.code ?? error?.name);
        view.message("清理未完成。请检查文档是否只读、控件是否锁定，然后重试一键清理。", true);
      }
    });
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
      if (key === "hintMode" || (key === "punctuationCounts" && session.following)) {
        if (session.visibleHint) await clearSessionHints(context);
        session.visibleHint = session.following = null;
      } else if (key === "autoHintAfterSpace" && !view.settings().autoHintAfterSpace &&
                 session.following?.waitingForSpace) {
        session.following = null;
      }
      await refresh(context, true);
    });
  }

  return { connect, command, settingsChanged, shortcuts, stopPolling: () => host.clearInterval(timer) };
}
