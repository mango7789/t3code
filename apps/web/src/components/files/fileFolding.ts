import { VirtualizedFile, type File as FileInstance } from "@pierre/diffs";
import { useGT } from "gt-react";
import { useEffect, useState } from "react";

import { type Fold, SourceDecorations, sourceStructure } from "./sourceDecorations";

export class FileFolding {
  private text = "";
  source = sourceStructure("");
  rows: HTMLElement[] = [];
  private onLayout?: () => void;
  subscribe(listener: () => void) {
    this.onLayout = listener;
    return () => {
      delete this.onLayout;
    };
  }
  clearTarget() {
    if (this.target === null) return;
    this.target = null;
    this.highlight();
  }
  scrollTo?: (line: number) => void;
  target: number | null = null;
  decorations = new SourceDecorations();

  private get ranges() {
    return this.source.ranges;
  }
  private collapsed = new Set<number>();
  hidden = new Map<number, Fold>();
  hiddenBlocks: Fold[] = [];

  private refresh() {
    const hidden = new Map<number, Fold>();
    this.hiddenBlocks = [];
    for (const start of [...this.collapsed].sort((a, b) => a - b)) {
      if (hidden.has(start)) continue;
      const fold = this.ranges.get(start)!;
      this.hiddenBlocks.push(fold);
      for (let line = start + 1; line <= fold.end; line++) hidden.set(line, fold);
    }
    this.hidden = hidden;
  }

  render<L>(
    host: HTMLElement,
    instance: FileInstance<L, undefined>,
    draftLine: number | undefined,
    label: (name: string, collapsed: boolean) => string,
  ) {
    const shadow = host.shadowRoot;
    if (!shadow || !(instance instanceof VirtualizedFile)) return;
    const text = instance.getFoldSource();
    if (this.text !== text) {
      const source = sourceStructure(text);
      const { lines, ranges } = source;
      this.decorations.clear();
      this.decorations = new SourceDecorations();
      const before = this.collapsed.size;
      for (const start of this.collapsed) {
        const old = this.ranges.get(start)!;
        if (ranges.get(start)?.end !== old.end || old.header !== lines[start - 1]) {
          this.collapsed.delete(start);
        }
      }
      this.source = source;
      if (this.collapsed.size !== before) this.refresh();
      this.text = text;
    }

    host.toggleAttribute("data-file-folds", this.ranges.size > 0);
    const update = () =>
      instance.setLineFolds(this.hidden, (line) => {
        for (const start of this.collapsed) {
          if (start < line && line <= this.ranges.get(start)!.end) this.collapsed.delete(start);
        }
        this.refresh();
        update();
      });
    update();
    if (draftLine && this.hidden.has(draftLine)) instance.revealLine(draftLine);
    this.scrollTo = (line) => {
      this.target = line;
      instance.scrollToLine(line, "center", () => {});
      this.highlight();
    };
    this.rows = Array.from(shadow.querySelectorAll<HTMLElement>("[data-line]"));
    this.decorations.paint(this.rows, this.source, instance.file?.name ?? "");
    this.onLayout?.();
    for (const cell of shadow.querySelectorAll<HTMLElement>("[data-column-number]")) {
      const start = Number(cell.dataset.columnNumber);
      const end = this.ranges.get(start)?.end;
      const old = cell.querySelector<HTMLButtonElement>("[data-fold-line]");
      if (end === undefined) {
        old?.remove();
        continue;
      }
      const collapsed = this.collapsed.has(start);
      const blocked = draftLine !== undefined && draftLine > start && draftLine <= end;
      const name = label(`L${start}–${end}`, collapsed);
      if (
        old &&
        old.disabled === blocked &&
        old.getAttribute("aria-label") === name &&
        old.getAttribute("aria-expanded") === String(!collapsed)
      )
        continue;
      const button = old ?? cell.ownerDocument.createElement("button");
      button.type = "button";
      button.disabled = blocked;
      button.dataset.foldLine = String(start);
      button.setAttribute("aria-expanded", String(!collapsed));
      button.setAttribute("aria-label", name);
      button.onpointerdown = button.onmousedown = (event) => {
        event.stopPropagation();
        event.preventDefault();
      };
      button.onclick = (event) => {
        event.stopPropagation();
        if (this.collapsed.has(start)) this.collapsed.delete(start);
        else this.collapsed.add(start);
        this.refresh();
        update();
      };
      if (!old) cell.append(button);
    }
    for (const row of this.rows) {
      row.toggleAttribute("data-folded", this.collapsed.has(Number(row.dataset.line)));
    }
    this.highlight();
  }

  highlight() {
    for (const row of this.rows)
      row.toggleAttribute("data-jump-line", this.target === Number(row.dataset.line));
  }
}

export function useFileFolding(draftLine?: number) {
  const gt = useGT();
  const [folding] = useState(() => new FileFolding());
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- release shadow DOM text ranges from the document highlight registry on unmount
  useEffect(() => () => folding.decorations.clear(), [folding]);
  const renderFolds = <L>(host: HTMLElement, instance: FileInstance<L, undefined>) => {
    folding.render(host, instance, draftLine, (name, collapsed) =>
      collapsed ? gt`Expand ${{ name }}` : gt`Collapse ${{ name }}`,
    );
  };
  return { folding, renderFolds };
}
