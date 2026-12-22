import type { ContextMenuItem } from "@t3tools/contracts";
import { isMacPlatform } from "~/lib/utils";

export function supportsNativeMenu() {
  return (
    typeof window !== "undefined" &&
    !!window.desktopBridge?.showContextMenu &&
    isMacPlatform(navigator.platform)
  );
}

// Keep the mounted items as the source of truth for labels, disabled states and action handlers.
function readActions(root: HTMLElement, actions: HTMLElement[]): ContextMenuItem[] | null {
  if (
    root.querySelector(
      "input, textarea, [contenteditable=true], [role=combobox], [role=slider], button:not([role^=menuitem])",
    )
  )
    return null;
  const items: ContextMenuItem[] = [];
  let separator = false;
  for (const row of root.querySelectorAll<HTMLElement>(
    "[role^=menuitem], [data-slot=menu-label], [data-slot=menu-separator]",
  )) {
    if (row.dataset.slot === "menu-separator") {
      separator = true;
      continue;
    }
    const label =
      Array.from(row.childNodes, (child) => child.textContent?.trim())
        .filter(Boolean)
        .join(" ") || row.getAttribute("aria-label");
    if (!label) return null;
    const item: ContextMenuItem = {
      id: String(actions.length),
      label,
      separatorBefore: separator,
      disabled:
        row.dataset.slot === "menu-label" ||
        row.hasAttribute("data-disabled") ||
        row.getAttribute("aria-disabled") === "true",
    };
    actions.push(row);
    separator = false;
    if (row.dataset.variant === "destructive") item.destructive = true;
    if (row.hasAttribute("aria-checked"))
      item.checked = row.getAttribute("aria-checked") === "true";
    else if (row.getAttribute("aria-current") === "page") item.checked = true;
    if (row.dataset.slot === "menu-sub-trigger") {
      const sub = row.ownerDocument.getElementById(row.dataset.nativeSubmenu ?? "");
      const children = sub && readActions(sub, actions);
      if (!children?.length) return null;
      item.children = children;
    }
    items.push(item);
  }
  return items;
}

export function presentNativeMenu(root: HTMLElement, close: () => void) {
  const popup = root.parentElement;
  const bridge = window.desktopBridge;
  if (
    !popup ||
    !bridge ||
    !popup.hasAttribute("data-open") ||
    root.querySelector("input, textarea, [contenteditable=true]")
  )
    return;
  const actions: HTMLElement[] = [];
  popup.style.opacity = "0";
  let active = true;
  const frame = requestAnimationFrame(() => {
    if (!popup.hasAttribute("data-open")) return;
    const items = readActions(root, actions);
    if (!items?.length) {
      popup.style.removeProperty("opacity");
      return;
    }
    const { left: x, top: y } = popup.getBoundingClientRect();
    void bridge
      .showContextMenu(
        items,
        { x, y },
        popup.matches(":focus-visible, :has(:focus-visible)") ? "keyboard" : "mouse",
      )
      .then(
        (id) => {
          if (!active || !popup.hasAttribute("data-open")) return;
          const action = id === null ? undefined : actions[Number(id)];
          if (action?.isConnected && !action.hasAttribute("data-disabled")) action.click();
          if (active) close();
        },
        () => {
          if (active) popup.style.removeProperty("opacity");
        },
      );
  });
  return () => {
    active = false;
    cancelAnimationFrame(frame);
    popup.style.removeProperty("opacity");
  };
}
