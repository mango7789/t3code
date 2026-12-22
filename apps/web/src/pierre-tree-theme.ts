import type { CSSProperties, PointerEvent } from "react";

export const PIERRE_TREE_UNSAFE_CSS = `
  :host {
    --trees-bg-override: transparent;
    --trees-item-row-gap-override: 6px;
    --trees-selected-bg-override: color-mix(in srgb, currentColor 12%, transparent);
    --trees-hover-bg-override: color-mix(in srgb, currentColor 7%, transparent);
    --trees-border-color-override: color-mix(in srgb, currentColor 14%, transparent);
    --trees-font-family-override: var(--font-sans);
    --trees-font-size-override: 0.75rem;
  }
  /* Pierre reserves the folder icon slot for its chevron. Use the decoration slot instead. */
  [data-item-type='folder'] > [data-item-section='icon'],
  [data-item-type='file'] > [data-item-section='decoration'] { display: none; }
  /* Keep each indent at half an icon, independent of Pierre's row gap. */
  [data-item-section='spacing'] {
    order: -2;
    padding-left: 0;
    margin-right: calc(-1 * var(--trees-item-row-gap));
  }
  [data-item-section='spacing'] > [data-item-section='spacing-item'] {
    box-sizing: border-box;
    width: calc(var(--trees-icon-width) / 2);
    margin: 0;
    transform: translateX(4px);
  }
  [data-item-type='folder'] > [data-item-section='decoration'] {
    order: -1;
    flex: 0 0 var(--trees-icon-width);
    align-items: center;
  }
  [data-item-section='content'] { flex: 1 1 auto; }
  [data-truncate-content='visible'] { overflow: hidden; text-overflow: ellipsis; }
  [data-truncate-marker] { display: none; }
  button[data-type='item'], button[data-type='item']::before { border-radius: var(--radius-md); }
  svg[data-icon-name='t3-tree-icon-loading'] { opacity: 0.6; }
  @media (forced-colors: active) {
    :host {
      --trees-selected-bg-override: Highlight;
      --trees-selected-fg-override: HighlightText;
      --trees-selected-focused-border-color-override: HighlightText;
    }
    button[data-item-selected='true'] { forced-color-adjust: none; }
    button[data-item-selected='true'] * { color: HighlightText; }
  }
  @media (prefers-reduced-motion: no-preference) {
    svg[data-icon-name='t3-tree-icon-loading'] { animation: t3-tree-spin 1s linear infinite; }
  }
  @keyframes t3-tree-spin { to { transform: rotate(360deg); } }
`;

export function pierreTreeStyle(colorScheme: "light" | "dark"): CSSProperties {
  return {
    colorScheme,
    ["--trees-fg-override" as string]: "var(--contrast-foreground)",
    ["--trees-fg-muted-override" as string]: "var(--contrast-muted-foreground)",
    ["--trees-status-ignored-override" as string]: "var(--contrast-muted-foreground)",
  };
}

// Clipped labels are unreadable and the tree cannot scroll sideways, so a clipped row gets its full name as a native tooltip.
export function titleClippedPierreTreeRow(event: PointerEvent<HTMLElement>) {
  // Moves between rows never cross the shadow boundary. Register once per tree on entry.
  event.currentTarget.shadowRoot?.addEventListener("pointerover", updateTreeRowTitle);
  updateTreeRowTitle(event.nativeEvent);
}

function updateTreeRowTitle(event: Event) {
  const row = event
    .composedPath()
    .find(
      (node): node is HTMLElement =>
        node instanceof HTMLElement && node.matches("button[data-type='item']"),
    );
  if (!row) return;
  const label = row.getAttribute("aria-label");
  const clipped = Array.from(
    row.querySelectorAll<HTMLElement>(
      "[data-item-section='content'], [data-truncate-content='visible']",
    ),
  ).some((element) => element.scrollWidth > element.clientWidth);
  if (label && clipped) row.title = label;
  else row.removeAttribute("title");
}
