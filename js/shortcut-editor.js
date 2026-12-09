import { defaultShortcuts, duplicateShortcut, shortcutError, shortcutFromEvent, shortcutNames } from "./shortcuts.js?v=13";

const unsupported = "当前 Word 不支持修改快捷键。请更新 Word，或使用练习页按钮。";
const isUnsupported = error => /NotSupported|NotImplemented|ApiNotFound/i.test(error?.code ?? error?.name);

function failure(error) {
  const code = error?.code ?? error?.name;
  if (["InvalidArgument", "InvalidOperation"].includes(code)) return "Word 不接受这个组合或操作，请换一个组合再试。";
  if (isUnsupported(error)) return unsupported;
  if (/Sign(ed)?In|LoggedIn|LogIn|Auth|Anonymous|AccessDenied|Permission/i.test(code)) {
    return "请先在 Word 登录有权限的 Microsoft 365 账号，再重试。";
  }
  return "请确认 Word 已登录 Microsoft 365，检查网络连接后重试。";
}

// 只有 getShortcuts 的结果才是当前键位。草稿、占用检查和确认都不写入本机词库。
export function createShortcutEditor(render) {
  let api;
  let state = { values: defaultShortcuts, platform: { mac: true }, fallback: true,
    reason: "请在 Word 中打开加载项以修改快捷键。", edit: null };
  const pressed = new Set();
  function update(changes) {
    state = { ...state, ...changes };
    render(state);
  }

  async function refresh(saved) {
    if (!api?.getShortcuts || state.edit || state.loading) return;
    update({ loading: true, message: "", error: false });
    try {
      const values = await api.getShortcuts();
      if (!Object.keys(shortcutNames).every(id => values[id] === null || (typeof values[id] === "string" && values[id].trim()))) {
        throw new Error("Incomplete shortcuts");
      }
      const reason = typeof api.replaceShortcuts === "function" && typeof api.areShortcutsInUse === "function"
        ? "" : unsupported;
      let message = "";
      if (saved) {
        message = "「" + shortcutNames[saved.id] + "」" + (saved.reset ? "已恢复默认。" : "已保存。");
        if (values[saved.id] === null) message += "该组合有冲突，未生效。";
      }
      update({ values, fallback: false, loading: false, reason, message });
    } catch (error) {
      // 写入已成功但回读失败时，不能声称旧组合仍然生效。
      update({ loading: false, reason: (saved ? "Word 已接受更改，但无法确认新键位。" : "无法读取当前快捷键。") +
        failure(error), error: true });
    }
  }

  async function connect(actions, platform) {
    api = actions;
    const canRead = typeof api?.getShortcuts === "function";
    update({ platform, reason: unsupported, canRead });
    if (canRead) await refresh();
  }

  function problem(id, combo) {
    const error = shortcutError(combo, state.platform);
    if (error) return error;
    const duplicate = duplicateShortcut(state.values, id, combo);
    return duplicate ? "这个组合已用于「" + shortcutNames[duplicate] + "」，请换一个组合。" : "";
  }

  function canEdit(id) {
    return !state.reason && !state.loading && !state.edit && Object.hasOwn(shortcutNames, id);
  }
  function start(id) {
    if (!canEdit(id)) return;
    pressed.clear();
    update({ edit: { id, phase: "record" }, message: "", error: false });
  }
  function keyDown(event) {
    if (state.edit?.phase !== "record" || event.repeat) return;
    const combo = shortcutFromEvent(event);
    if (combo !== null) pressed.add(event.code);
    let error = "";
    if (pressed.size > 1) error = "只能同时按一个主键，请松开后重新录制。";
    else if (combo !== null) error = problem(state.edit.id, combo);
    update({ edit: { ...state.edit, combo: error ? null : combo, error } });
  }
  function keyUp(event) {
    pressed.delete(event.code);
    // Mac 按着 ⌘ 时可能收不到主键的 keyup。
    if (/^Meta(Left|Right)$/.test(event.code)) pressed.clear();
  }
  function cancel() {
    if (state.edit && state.edit.phase !== "saving") update({ edit: null });
  }

  function failed(message, error) {
    // 部分旧版宿主虽然暴露了方法，调用时才会报告不支持。
    update({ edit: null, error: true, message: message + failure(error), reason: isUnsupported(error) ? unsupported : "" });
  }

  async function save() {
    const edit = state.edit;
    if (!edit?.combo || !["record", "confirm"].includes(edit.phase)) return;
    const { id, combo, reset } = edit;
    if (edit.phase !== "confirm") {
      const pending = { ...edit, phase: "checking" };
      update({ edit: pending });
      try {
        const [result] = await api.areShortcutsInUse([combo]);
        if (state.edit !== pending) return; // 检查期间已取消或离开面板。
        if (typeof result?.inUse !== "boolean") throw new Error("Missing conflict status");
        if (result.inUse) {
          update({ edit: { ...edit, phase: "confirm" } });
          return;
        }
      } catch (error) {
        if (state.edit === pending) failed("未能检查快捷键冲突，原组合未变。", error);
        return;
      }
    }
    update({ edit: { ...edit, phase: "saving" } });
    try {
      // null 让 Office 清除该动作的漫游覆盖，恢复清单中的平台默认值。
      await api.replaceShortcuts({ [id]: reset ? null : combo });
    } catch (error) {
      failed("保存失败，原组合未变。", error);
      return;
    }
    update({ edit: null });
    await refresh(edit);
  }

  function reset(id) {
    if (!canEdit(id)) return;
    const combo = defaultShortcuts[id];
    const error = problem(id, combo);
    if (error) return update({ message: error, error: true });
    update({ edit: { id, combo, reset: true, phase: "record" }, message: "", error: false });
    return save();
  }

  return { connect, refresh, start, keyDown, keyUp, cancel, save, reset,
    get state() { return state; }, get recording() { return state.edit?.phase === "record"; } };
}
