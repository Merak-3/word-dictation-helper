// Small, in-memory Word model for exercising the bridge without Office.
// Ranges use character offsets. This cannot reproduce native Word formatting or IME behavior.
export function wordHost({ events = true, initial = "", shortcuts = true, failEvents = false,
  tracking = true, desktopColors = true, inheritHintColor = false, platform = "Mac",
  failWildcardSearch = false, failTextColor = false, failCollectionParent = false,
  bindings = {}, inUse = [] } = {}) {
  let nextId = 0, pendingError;
  const keys = { DictationHint: "Ctrl+Alt+H", DictationSubmit: "Ctrl+Alt+J", DictationCancel: "Ctrl+Alt+X",
    DictationExplain: "Ctrl+Alt+Shift+E", DictationTopic: "Ctrl+Alt+Shift+T" };
  const state = {
    text: initial, caret: initial.length, controls: [], tracked: new Set(), colors: Array(initial.length).fill("#000000"),
    commands: {}, handlers: {}, selection: null, selections: 0, replacements: 0, previousReads: [], syncCount: 0,
    bookmarks: new Map(), tracking: "Off", revisions: [], colorFailures: [], inputColor: null,
    bindings: { ...keys, ...bindings }, inUse: new Set(inUse), shortcutReads: 0, checks: [], writes: [],
    attributes: Array.from(initial.split(""), () => ({})), insertedParagraphs: []
  };
  // search 可以在调用时失败，load 的错误由下一次 sync 报告。
  function rejectColor(location) {
    state.colorFailures.push(location);
    return Object.assign(Error("Unsupported " + location), {
      code: "GeneralException", debugInfo: { errorLocation: location }
    });
  }
  function loadRanges(options) {
    const fields = JSON.stringify(options) ?? "";
    if (failTextColor && fields.includes("textColor")) pendingError = rejectColor("textColor");
    if (failCollectionParent && fields.includes("parentContentControlOrNullObject")) {
      pendingError = rejectColor("parentContentControlOrNullObject");
    }
  }
  function replace(start, end, text) {
    const offset = text.length - (end - start);
    const besideHint = state.controls.some(c => c.tag === "dictation-hint" && c.start === start);
    const source = inheritHintColor ? (besideHint ? start : start - 1) : -1;
    const input = state.inputColor?.at === start && start === end ? state.inputColor : null;
    state.inputColor = null; // 模拟下一次编辑后 Word 又可能继承相邻控件的颜色。
    const color = input?.color ?? state.colors[source] ?? "#000000", attributes = state.attributes[source];
    for (const obj of [...state.controls, ...state.tracked, ...state.bookmarks.values()]) {
      if (obj.start >= start) {
        obj.start += offset;
        obj.end += offset;
      } else if (start < obj.end) {
        obj.end += offset;
      }
    }
    state.text = state.text.slice(0, start) + text + state.text.slice(end);
    if (state.caret >= end) state.caret += offset;
    state.colors.splice(start, end - start, ...Array(text.length).fill(color));
    state.attributes.splice(start, end - start, ...Array.from(text.split(""), () => ({ ...attributes })));
  }
  class Range {
    constructor(start, end = start) { this.start = start; this.end = end; }
    get text() { return this.loadedText ?? state.text.slice(this.start, this.end); }
    get isEmpty() { return this.start === this.end; }
    load(fields) {
      // onSync 可以在返回结果前模拟另一次编辑。已读取的文字是该批次的快照。
      if (fields?.split(",").includes("text")) this.loadedText = state.text.slice(this.start, this.end);
      return this;
    }
    track() { state.tracked.add(this); return this; }
    untrack() { state.tracked.delete(this); }
    getRange(location) {
      if (location === "Whole") return new Range(this.start, this.end);
      return new Range(location === "End" ? this.end : this.start);
    }
    get parentBody() { return document.body; }
    get parentContentControlOrNullObject() {
      const parent = state.controls.find(c => c.start <= this.start && c.end >= this.end);
      return { load() {}, isNullObject: !parent, id: parent?.id };
    }
    get contentControls() {
      return { load() {}, items: state.controls.filter(c => c.start >= this.start && c.end <= this.end) };
    }
    expandTo(other) { return new Range(Math.min(this.start, other.start), Math.max(this.end, other.end)); }
    expandToOrNullObject(other) { return this.expandTo(other); }
    compareLocationWith(other) {
      if (this.start === other.start) {
        return { value: this.end === other.end ? "Equal" : this.end < other.end ? "InsideStart" : "ContainsStart" };
      }
      return { value: this.start < other.start ? "Before" : "After" };
    }
    get paragraphs() {
      const paragraphAt = position => {
        const start = state.text.slice(0, position).lastIndexOf("\r") + 1;
        const end = state.text.indexOf("\r", position);
        const range = new Range(start, end < 0 ? state.text.length : end);
        range.uniqueLocalId = "p" + start;
        range.style = state.paragraphStyle;
        return range;
      };
      return {
        getFirst: () => paragraphAt(this.start),
        getLast: () => paragraphAt(this.isEmpty ? this.start : this.end - 1)
      };
    }
    getPreviousOrNullObject() {
      state.previousReads.push(state.syncCount);
      if (this.isNullObject || this.start === 0) {
        const empty = new Range(0);
        empty.isNullObject = true;
        return empty;
      }
      return new Range(this.start - 1).paragraphs.getFirst();
    }
    getNextOrNullObject() {
      if (this.isNullObject || this.end === state.text.length) {
        const empty = new Range(state.text.length);
        empty.isNullObject = true;
        return empty;
      }
      return new Range(this.end + 1).paragraphs.getFirst();
    }
    insertParagraph(text, location) {
      if (location !== "After" || /[\r\n]/u.test(text)) throw Error("Unexpected paragraph insertion");
      if (state.paragraphError) throw state.paragraphError;
      // 插在整段之后，不挪动恰好位于段尾的插入点或选区。
      const atEnd = state.caret === this.end;
      replace(this.end, this.end, "\r" + text);
      if (atEnd) state.caret = this.end;
      const paragraph = new Range(this.end + 1, this.end + 1 + text.length);
      state.insertedParagraphs.push(paragraph);
      return paragraph;
    }
    get font() {
      const range = this;
      const first = () => state.attributes[range.start] ?? {};
      const set = attributes => {
        for (let i = range.start; i < range.end; i++) Object.assign(state.attributes[i], attributes);
      };
      return { load() {},
        get color() {
          if (range.isEmpty) return state.colors[range.start - 1] ?? "#000000";
          const colors = state.colors.slice(range.start, range.end);
          return colors.every(color => color === colors[0]) ? colors[0] : "";
        },
        set color(value) {
          if (state.failColor) throw Error("Protected");
          if (range.isEmpty) state.inputColor = { at: range.start, color: value };
          state.colors.fill(value, range.start, range.end);
          set({ auto: false, theme: null, tint: 0 });
        },
        get colorIndex() { return first().auto ? "Auto" : "Black"; },
        set colorIndex(value) { set({ auto: value === "Auto" }); state.colors.fill("#000000", range.start, range.end); },
        get textColor() {
          if (!desktopColors) throw Error("No theme API");
          return { load() { if (failTextColor) pendingError = rejectColor("textColor"); },
            get objectThemeColor() { return first().theme ?? "NotThemeColor"; },
            set objectThemeColor(value) { set({ theme: value }); state.colors.fill("#4080bc", range.start, range.end); },
            get tintAndShade() { return first().tint ?? 0; },
            set tintAndShade(value) { set({ tint: value }); } };
        }
      };
    }
    search(query, options) {
      if (options?.matchWildcards && query === "?") {
        if (failWildcardSearch) throw rejectColor("search");
        return { load: loadRanges, items: this.text.split("").map((_, i) => new Range(this.start + i, this.start + i + 1)) };
      }
      const text = query.replaceAll("^^", "^");
      const items = [];
      for (let i = this.text.indexOf(text); i >= 0; i = this.text.indexOf(text, i + text.length)) {
        items.push(new Range(this.start + i, this.start + i + text.length));
      }
      return { items, load: loadRanges };
    }
    insertText(text) {
      replace(this.start, this.start, text);
      return new Range(this.start, this.start + text.length);
    }
    insertContentControl() {
      const range = this;
      const control = {
        id: ++nextId, start: range.start, end: range.end, load() {},
        get font() { return new Range(this.start, this.end).font; },
        get text() { return state.text.slice(this.start, this.end); },
        insertText(text, location) {
          if (location !== "Replace") throw Error("Unexpected control insertion");
          const start = this.start;
          replace(start, this.end, text);
          this.start = start;
          this.end = start + text.length;
          state.replacements++;
          return new Range(this.start, this.end);
        },
        getRange(location) {
          if (location === "Content") return new Range(this.start, this.end);
          if (location === "Before") return new Range(this.start);
          if (location === "After") return new Range(this.end);
          throw Error("Unexpected control location");
        },
        delete(keep) {
          state.controls.splice(state.controls.indexOf(this), 1);
          if (!keep) replace(this.start, this.end, "");
        }
      };
      state.controls.push(control);
      return control;
    }
    select() { state.selections++; state.caret = this.start; }
  }
  const register = key => ({ add(handler) {
    if (failEvents) throw Error("events unavailable");
    state.handlers[key] = handler;
  } });
  const document = {
    load() {},
    get changeTrackingMode() { return state.tracking; },
    body: {
      getRange: location => new Range(0, state.text.length).getRange(location ?? "Whole"),
      getTrackedChanges: () => ({ load() {}, items: state.revisions })
    },
    getSelection: () => state.selection !== null && state.selection < state.caret
      ? new Range(state.selection, state.caret) : new Range(state.caret, state.selection ?? state.caret),
    onParagraphChanged: register("changed"), onParagraphAdded: register("added"),
    contentControls: { getByTag: tag => ({ items: state.controls.filter(control => control.tag === tag), load() {} }) }
  };
  const context = { document, sync: async () => {
    state.syncCount++;
    const error = pendingError;
    pendingError = null;
    if (error) throw error;
    await state.onSync?.();
  } };
  const host = {
    Word: { run: async (...args) => args.at(-1)(context) },
    Office: {
      onReady: async () => ({ host: "Word", platform }), HostType: { Word: "Word" },
      VisibilityMode: { taskpane: "Taskpane", hidden: "Hidden" },
      addin: { async onVisibilityModeChanged(handler) { state.handlers.visibility = handler; } },
      actions: {
        associate(id, callback) { state.commands[id] = callback; },
        async getShortcuts() {
          state.shortcutReads++;
          if (state.readError) throw state.readError;
          return { ...state.bindings };
        },
        async areShortcutsInUse(combos) {
          state.checks.push(combos);
          if (state.checkError) throw state.checkError;
          return combos.map(shortcut => ({ shortcut, inUse: state.inUse.has(shortcut) }));
        },
        async replaceShortcuts(changes) {
          state.writes.push(changes);
          if (state.writeError) throw state.writeError;
          for (const [id, combo] of Object.entries(changes)) state.bindings[id] = combo ?? keys[id];
        }
      },
      context: {
        platform,
        requirements: { isSetSupported: (name, version) => {
          if (name === "WordApiDesktop") return desktopColors;
          if (name === "WordApi") return version === "1.3" || (version === "1.4" ? tracking : events);
          return shortcuts;
        } },
        document: { addHandlerAsync(type, handler) { state.handlers.selected = handler; } }
      },
      EventType: { DocumentSelectionChanged: "selection" }
    },
    setInterval(fn, ms) { state.interval = ms; state.poll = fn; return 1; },
    clearInterval() { state.poll = null; }
  };
  async function change(source = "Local", ids) {
    const para = document.getSelection().paragraphs.getFirst();
    if (state.poll) {
      state.poll();
      await new Promise(resolve => setTimeout(resolve, 0));
    } else await state.handlers.changed?.({ source, uniqueLocalIds: ids || [para.uniqueLocalId] });
  }
  async function type(text) {
    replace(state.caret, state.caret, text);
    await change();
  }
  async function press(combo) {
    const id = Object.keys(state.bindings).find(id => state.bindings[id] === combo);
    return state.commands[id]?.();
  }
  // 旧版提示没有校验标题。模拟用户在其内部打字，段落事件尚未到达。
  function editLegacyHint(text) {
    const control = state.controls.find(item => item.tag === "dictation-hint");
    delete control.title;
    replace(control.start + 1, control.start + 1, text);
    state.caret = control.end;
    return control;
  }
  return { host, state, type, change, replace, press, editLegacyHint };
}
