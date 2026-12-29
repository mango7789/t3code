import { VirtualizedFile, type File as FileInstance } from "@pierre/diffs";
import type { TextDocument } from "@pierre/diffs/edit";
import { useGT } from "gt-react";
import { useEffect, useState } from "react";

import { fileLineInset } from "./fileLineReveal";
import { type Fold, SourceDecorations, sourceStructure } from "./sourceDecorations";

// Only outer folds hide rows. Nested folds stay collapsed when their parent reopens.
class HiddenLines {
  readonly blocks: Fold[] = [];
  readonly size: number = 0;

  constructor(collapsed: Set<number>, ranges: Map<number, Fold>) {
    for (const start of [...collapsed].sort((a, b) => a - b)) {
      if (start <= (this.blocks.at(-1)?.end ?? 0)) continue;
      const fold = ranges.get(start)!;
      this.blocks.push(fold);
      this.size += fold.end - start;
    }
  }

  get(line: number) {
    let low = 0;
    let high = this.blocks.length - 1;
    while (low <= high) {
      const mid = (low + high) >>> 1;
      const fold = this.blocks[mid]!;
      if (line <= fold.start) high = mid - 1;
      else if (line > fold.end) low = mid + 1;
      else return fold;
    }
    return undefined;
  }

  has(line: number) {
    return this.get(line) !== undefined;
  }
}

export class FileFolding {
  private text = "";
  private name = "";
  private edit: { text: string; line: number; start: number } | undefined;
  noteLineEdit(text: string, document: Pick<TextDocument, "offsetAt" | "eol">, line: number) {
    // Editor offsets use LF even when the file is written with CRLF.
    const start = document.offsetAt({ line, character: 0 }) + line * (document.eol.length - 1);
    this.edit = { text, line, start };
  }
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
  scrollTo?: (line: number, container: HTMLElement) => void;
  onJump: (() => void) | undefined;
  linePosition?: (line: number) => { top: number; height: number } | undefined;
  target: number | null = null;
  decorations = new SourceDecorations();

  private get ranges() {
    return this.source.ranges;
  }
  private collapsed = new Set<number>();
  hidden = new HiddenLines(this.collapsed, this.ranges);

  private refresh() {
    this.hidden = new HiddenLines(this.collapsed, this.ranges);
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
    const name = instance.file?.name ?? "";
    if (this.text !== text || this.name !== name) {
      const source = sourceStructure(
        text,
        this.name === name ? this.source : undefined,
        this.edit?.text === text ? { ...this.edit, previousText: this.text } : undefined,
      );
      this.edit = undefined;
      const { lines, ranges } = source;
      this.decorations.clear({ previous: this.source, next: source });
      if (this.hidden.size && ranges !== this.ranges) {
        for (const start of this.collapsed) {
          const old = this.ranges.get(start)!;
          if (ranges.get(start)?.end !== old.end || old.header !== lines[start - 1]) {
            this.collapsed.delete(start);
          }
        }
        this.hidden = new HiddenLines(this.collapsed, ranges);
      }
      this.source = source;
      this.text = text;
      this.name = name;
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
    this.linePosition = (line) => instance.getLinePosition(line);
    this.scrollTo = (line, container) => {
      this.onJump?.();
      this.target = line;
      instance.scrollToLine(line, "center", (result) => {
        if (result !== "settled" || this.target !== line || !container.isConnected) return;
        const row = shadow.querySelector(`[data-line="${line}"]`)?.getBoundingClientRect();
        if (row)
          container.scrollTop +=
            row.top -
            container.getBoundingClientRect().top -
            fileLineInset(container.clientHeight, row.height);
      });
      this.highlight();
    };
    this.rows = Array.from(shadow.querySelectorAll<HTMLElement>("[data-line]"));
    this.decorations.paint(this.rows, this.source, name);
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
      const line = Number(row.dataset.line);
      row.toggleAttribute("data-folded", this.collapsed.has(line));
      row.toggleAttribute("data-jump-line", this.target === line);
    }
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
