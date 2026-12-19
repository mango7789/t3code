import { isElementOfAnyWindow } from "~/lib/ownerWindow";
import { isMacPlatform } from "~/lib/utils";

export type DefinitionPosition = { line: number; character: number };

function symbolAt(event: MouseEvent) {
  const row = event
    .composedPath()
    .find((node): node is Element => isElementOfAnyWindow(node) && node.hasAttribute("data-line"));
  if (!row) return;
  const root = row.getRootNode();
  const doc = row.ownerDocument;
  const caret = doc.caretPositionFromPoint?.(event.clientX, event.clientY, {
    shadowRoots: root.nodeType === Node.DOCUMENT_FRAGMENT_NODE ? [root as ShadowRoot] : [],
  });
  if (!caret || !row.contains(caret.offsetNode) || caret.offsetNode.nodeType !== Node.TEXT_NODE)
    return;
  const text = caret.offsetNode.textContent ?? "";
  const range = doc.createRange();
  range.setStart(row, 0);
  range.setEnd(caret.offsetNode, 0);
  const offset = range.toString().length;
  for (const match of text.matchAll(/[\p{ID_Start}_$][\p{ID_Continue}$]*/gu)) {
    if (match.index > caret.offset) break;
    const end = match.index + match[0].length;
    if (end < caret.offset) continue;
    range.setStart(caret.offsetNode, match.index);
    range.setEnd(caret.offsetNode, end);
    if (
      !Array.from(range.getClientRects()).some(
        (r) =>
          event.clientX >= r.left &&
          event.clientX <= r.right &&
          event.clientY >= r.top &&
          event.clientY <= r.bottom,
      )
    )
      return;
    return {
      range,
      position: {
        line: Number(row.getAttribute("data-line")) - 1,
        character: offset + match.index,
      },
    };
  }
}

export function bindDefinitionLinks(
  element: HTMLElement,
  navigate: (position: DefinitionPosition, signal: AbortSignal) => Promise<void>,
) {
  const view = element.ownerDocument.defaultView!;
  const mac = isMacPlatform(view.navigator.platform);
  const modified = (event: MouseEvent) =>
    (mac ? event.metaKey : event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey;
  let pending: AbortController | undefined;
  let hovered: Element | undefined;
  const clear = () => {
    if (!hovered) return;
    hovered.removeAttribute("data-definition-link");
    view.CSS.highlights?.delete("t3-definition");
    hovered = undefined;
  };
  const hover = (event: MouseEvent) => {
    if (!modified(event)) return clear();
    const symbol = symbolAt(event);
    clear();
    if (!symbol) return;
    hovered = symbol.range.startContainer.parentElement ?? undefined;
    hovered?.setAttribute("data-definition-link", "");
    view.CSS.highlights?.set("t3-definition", new view.Highlight(symbol.range));
  };
  const follow = (event: MouseEvent) => {
    if (event.button !== 0 || !modified(event)) return;
    const symbol = symbolAt(event);
    if (!symbol) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.type !== "click") return;
    clear();
    pending?.abort();
    pending = new AbortController();
    void navigate(symbol.position, pending.signal);
  };
  element.addEventListener("mousemove", hover);
  element.addEventListener("mouseleave", clear);
  element.addEventListener("pointerdown", follow, true);
  element.addEventListener("click", follow, true);
  view.addEventListener("keyup", clear);
  view.addEventListener("blur", clear);
  return () => {
    pending?.abort();
    clear();
    element.removeEventListener("mousemove", hover);
    element.removeEventListener("mouseleave", clear);
    element.removeEventListener("pointerdown", follow, true);
    element.removeEventListener("click", follow, true);
    view.removeEventListener("keyup", clear);
    view.removeEventListener("blur", clear);
  };
}
