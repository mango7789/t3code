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
    return { row, range };
  }
}

function nativeCaret(element: HTMLElement) {
  const root = element.querySelector("diffs-container")?.shadowRoot;
  const selection = element.ownerDocument.getSelection();
  if (!root || !selection?.getComposedRanges) return;
  const point = selection.getComposedRanges({ shadowRoots: [root] })[0];
  if (!point || !root.contains(point.startContainer)) return;
  const row = point.startContainer.parentElement?.closest("[data-line]");
  if (!row) return;
  const prefix = element.ownerDocument.createRange();
  prefix.setStart(row, 0);
  prefix.setEnd(point.startContainer, point.startOffset);
  return { line: Number(row.getAttribute("data-line")) - 1, character: prefix.toString().length };
}

export function bindDefinitionLinks(
  element: HTMLElement,
  navigate: (position: DefinitionPosition, signal: AbortSignal) => Promise<void>,
  caret?: () => DefinitionPosition | undefined,
  prepare?: () => void,
) {
  const view = element.ownerDocument.defaultView!;
  const mac = isMacPlatform(view.navigator.platform);
  const modified = (event: MouseEvent) =>
    (mac ? event.metaKey : event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey;
  let pending: AbortController | undefined;
  let hovered: Range | undefined;
  let onIntent = prepare;
  const clear = () => {
    if (!hovered) return;
    hovered.startContainer.parentElement?.removeAttribute("data-definition-link");
    view.CSS.highlights?.delete("t3-definition");
    hovered = undefined;
  };
  const hover = (event: MouseEvent) => {
    if (!modified(event)) return clear();
    const symbol = symbolAt(event);
    if (!symbol) return clear();
    const { range } = symbol;
    if (
      hovered?.startContainer === range.startContainer &&
      hovered.startOffset === range.startOffset &&
      hovered.endOffset === range.endOffset
    )
      return;
    clear();
    hovered = range;
    hovered.startContainer.parentElement?.setAttribute("data-definition-link", "");
    view.CSS.highlights?.set("t3-definition", new view.Highlight(range));
    onIntent?.();
    onIntent = undefined;
  };
  const follow = (event: MouseEvent) => {
    if (event.button !== 0 || !modified(event)) return;
    const symbol = symbolAt(event);
    if (!symbol) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.type !== "click") return;
    clear();
    const { row, range } = symbol;
    const prefix = row.ownerDocument.createRange();
    prefix.setStart(row, 0);
    prefix.setEnd(range.startContainer, range.startOffset);
    jump({ line: Number(row.getAttribute("data-line")) - 1, character: prefix.toString().length });
  };
  const jump = (position: DefinitionPosition) => {
    onIntent = undefined;
    pending?.abort();
    pending = new AbortController();
    void navigate(position, pending.signal);
  };
  const keydown = (event: KeyboardEvent) => {
    if (
      event.key !== "F12" ||
      event.isComposing ||
      event.altKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.metaKey
    )
      return;
    const position = caret?.() ?? nativeCaret(element);
    if (!position) return;
    event.preventDefault();
    event.stopPropagation();
    if (!event.repeat) jump(position);
  };
  element.addEventListener("keydown", keydown, true);
  element.addEventListener("mousemove", hover);
  element.addEventListener("mouseleave", clear);
  element.addEventListener("pointerdown", follow, true);
  element.addEventListener("click", follow, true);
  view.addEventListener("keyup", clear);
  view.addEventListener("blur", clear);
  return () => {
    pending?.abort();
    clear();
    element.removeEventListener("keydown", keydown, true);
    element.removeEventListener("mousemove", hover);
    element.removeEventListener("mouseleave", clear);
    element.removeEventListener("pointerdown", follow, true);
    element.removeEventListener("click", follow, true);
    view.removeEventListener("keyup", clear);
    view.removeEventListener("blur", clear);
  };
}
