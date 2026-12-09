// Small, in-memory Word model for exercising the bridge without Office.
// Ranges use character offsets. This cannot reproduce native Word formatting or IME behavior.
export function wordHost({ events = true, initial = "", shortcuts = true, failEvents = false } = {}) {
  const state = {
    text: initial, caret: initial.length, controls: [], tracked: new Set(), colors: Array(initial.length).fill("#000000"),
    commands: {}, handlers: {}, selection: null
  };
  function replace(start, end, text) {
    const offset = text.length - (end - start);
    for (const obj of [...state.controls, ...state.tracked]) {
      if (obj.start >= start) {
        obj.start += offset;
        obj.end += offset;
      }
    }
    state.text = state.text.slice(0, start) + text + state.text.slice(end);
    if (state.caret >= end) state.caret += offset;
    state.colors.splice(start, end - start, ...Array(text.length).fill("#000000"));
  }
  class Range {
    constructor(start, end = start) { this.start = start; this.end = end; }
    get text() { return state.text.slice(this.start, this.end); }
    get isEmpty() { return this.start === this.end; }
    load() { return this; }
    track() { state.tracked.add(this); return this; }
    untrack() { state.tracked.delete(this); }
    getRange(location) { return new Range(location === "End" ? this.end : this.start); }
    expandTo(other) { return new Range(Math.min(this.start, other.start), Math.max(this.end, other.end)); }
    expandToOrNullObject(other) { return this.expandTo(other); }
    compareLocationWith(other) {
      return { value: this.start === other.start ? "Equal" : this.start < other.start ? "Before" : "After" };
    }
    get paragraphs() {
      return { getFirst: () => {
        const start = state.text.slice(0, this.start).lastIndexOf("\r") + 1;
        const end = state.text.indexOf("\r", this.start);
        const range = new Range(start, end < 0 ? state.text.length : end);
        range.uniqueLocalId = "p" + start;
        return range;
      } };
    }
    get font() {
      const range = this;
      return { load() {}, get color() { return state.colors[range.start] ?? "#000000"; },
        set color(value) { state.colors.fill(value, range.start, range.end); } };
    }
    search(query) {
      const text = query.replaceAll("^^", "^");
      const items = [];
      for (let i = this.text.indexOf(text); i >= 0; i = this.text.indexOf(text, i + text.length)) {
        items.push(new Range(this.start + i, this.start + i + text.length));
      }
      return { items, load() {} };
    }
    insertText(text) {
      replace(this.start, this.start, text);
      return new Range(this.start, this.start + text.length);
    }
    insertContentControl() {
      const range = this;
      const control = {
        start: range.start, end: range.end, font: range.font,
        getRange(location) {
          if (location !== "Before") throw Error("Caret must be outside the content control");
          return new Range(this.start);
        },
        delete(keep) {
          state.controls.splice(state.controls.indexOf(this), 1);
          if (!keep) replace(this.start, this.end, "");
        }
      };
      state.controls.push(control);
      return control;
    }
    select() { state.caret = this.start; }
  }
  const register = key => ({ add(handler) {
    if (failEvents) throw Error("events unavailable");
    state.handlers[key] = handler;
  } });
  const document = {
    getSelection: () => new Range(state.caret, state.selection ?? state.caret),
    onParagraphChanged: register("changed"), onParagraphAdded: register("added"),
    contentControls: { getByTag: tag => ({ items: state.controls.filter(control => control.tag === tag), load() {} }) }
  };
  const context = { document, sync: async () => {} };
  const host = {
    Word: { run: async (...args) => args.at(-1)(context) },
    Office: {
      onReady: async () => ({ host: "Word" }), HostType: { Word: "Word" },
      actions: { associate(id, callback) { state.commands[id] = callback; } },
      context: {
        requirements: { isSetSupported: (name, version) =>
          name === "WordApi" ? (version === "1.3" || events) : shortcuts },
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
  return { host, state, type, change, replace };
}
