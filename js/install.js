document.getElementById("copy").onclick = async event => {
  const copy = event.currentTarget;
  const folder = document.getElementById("folder");
  try {
    await navigator.clipboard.writeText(folder.textContent);
    copy.textContent = "已复制";
  } catch {
    window.getSelection().selectAllChildren(folder);
    copy.textContent = "请按 ⌘ C";
  }
};
