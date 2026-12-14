// The window losing the focus: like a Mac window, its chrome (the rail and
// the title band) recedes a little until it's back (styles.css
// :root[data-blurred]). An iframe or the preview taking the focus blurs the
// page too, but the document still has it; only a move to another window
// counts.

export function watchWindowFocus() {
  const root = document.documentElement;
  const check = () => {
    if (document.hasFocus()) delete root.dataset.blurred;
    else root.dataset.blurred = "";
  };
  window.addEventListener("blur", () => setTimeout(check));
  window.addEventListener("focus", check);
  check();
}
