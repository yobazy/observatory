// Copying, for every Copy button. The webview refuses clipboard.writeText
// now and then (the click that brought the window forward, a page that isn't
// secure), so a refusal falls back to the old way, a selected box and
// execCommand, before anyone is told it couldn't.

function copyTheOldWay(text: string): boolean {
  const had = document.activeElement;
  const box = document.createElement("textarea");
  box.value = text;
  box.setAttribute("readonly", "");
  box.style.position = "fixed";
  box.style.opacity = "0";
  document.body.append(box);
  box.select();
  let ok = false;
  try {
    ok = document.execCommand("copy");
  } finally {
    box.remove();
    if (had instanceof HTMLElement) had.focus({ preventScroll: true });
  }
  return ok;
}

/** Put `text` on the clipboard; rejects only when neither way works. */
export async function writeClipboard(text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
  } catch (e) {
    if (!copyTheOldWay(text)) throw e;
  }
}
