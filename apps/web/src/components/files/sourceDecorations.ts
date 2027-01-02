import { MAX_DECORATION_LINE_LENGTH, MAX_DECORATION_MARKS_PER_LINE } from "./previewSizeGuard";

// .inc can also be PHP, Pascal or assembly. Only opt into C++ for recognizable source.
export function includeLanguage(name: string, text: string) {
  return /\.inc$/i.test(name) &&
    /(?:^\s*#\s*(?:include\b|pragma once)|\b(?:std::|template\s*<|constexpr\b|static_cast<|uint\d+_t\b|__builtin_))/m.test(
      text.slice(0, 8192),
    )
    ? { lang: "cpp" as const }
    : {};
}

interface Block {
  start: number;
  indent: number;
  parent: Block | undefined;
  scope: boolean;
}

export interface Fold {
  start: number;
  end: number;
  header: string;
}

function isFunctionHeader(text: string) {
  if (text.length > MAX_DECORATION_LINE_LENGTH) return false;
  return (
    /^(?:(?:export|default|public|private|protected|static|async|override|pub|unsafe|final|inline|abstract)\s+)*(?:function\b|def\s|func\s|fn\s|fun\s|class\s|constructor\s*\()/.test(
      text,
    ) ||
    /=>\s*\{?\s*$/.test(text) ||
    (!/^(?:if|else|for|while|switch|catch|with|return|try)\b/.test(text) &&
      /^[\w$][\w$<>.,\s:*&]*\([^;]*\)[^{;]*\{\s*$/.test(text))
  );
}

const regionMarker = /^(?:\/\/\s*)?#(?:end)?region\b/i;

function sameIndent(before: string, after: string) {
  const left = before.trimStart();
  const right = after.trimStart();
  if (!left || !right || regionMarker.test(left) || regionMarker.test(right)) return false;
  return (
    before.slice(0, before.length - left.length) === after.slice(0, after.length - right.length)
  );
}

export function sourceStructure(
  text: string,
  previous?: ReturnType<typeof parseStructure>,
  hint?: { line: number; start: number; previousText: string },
) {
  if (previous && hint) {
    const { line, start, previousText } = hint;
    const before = previous.lines[line];
    if (before && !previous.ranges.has(line + 1)) {
      const end = start + before.length + text.length - previousText.length;
      const after = text.slice(start, end);
      // Several edits or a reload can precede a single paint. Verify both sides of the line.
      if (
        sameIndent(before, after) &&
        !/[\r\n]/.test(after) &&
        previousText.startsWith(before, start) &&
        text.slice(0, start) === previousText.slice(0, start) &&
        text.slice(end) === previousText.slice(start + before.length)
      ) {
        const lines = previous.lines.slice();
        lines[line] = after;
        return { ...previous, lines, unchanged: line, changedThrough: line + 1 };
      }
    }
  }
  const lines = text.includes("\r") ? text.split(/\r\n?|\n/) : text.split("\n");
  if (lines.length > 1 && lines.at(-1) === "") lines.pop();
  let unchanged = 0;
  if (previous) {
    while (unchanged < lines.length && previous.lines[unchanged] === lines[unchanged]) unchanged++;
    // Ordinary edits inside a line leave the indentation tree and all fold headers intact.
    if (lines.length === previous.lines.length) {
      let index = unchanged;
      let changedThrough = unchanged;
      for (; index < lines.length; index++) {
        const before = previous.lines[index]!;
        const after = lines[index]!;
        if (before === after) continue;
        if (previous.ranges.has(index + 1) || !sameIndent(before, after)) break;
        changedThrough = index + 1;
      }
      if (index === lines.length) return { ...previous, lines, unchanged, changedThrough };
    }
  }
  return { ...parseStructure(lines, text), unchanged, changedThrough: lines.length };
}

// Use the same parent chain for guides, sticky headers and indentation folds.
// A line number here (and in the gutter) always refers to the original file.
function parseStructure(lines: string[], text: string) {
  const ranges = new Map<number, Fold>();
  const parents: (Block | undefined)[] = [];
  if (!/^[^\S\r\n]|#region\b/im.test(text)) return { lines, ranges, parents };
  const regions: number[] = [];
  let parent: Block | undefined;
  let last = 0;
  let previousIndent = 0;
  const close = (indent: number) => {
    while (parent && parent.indent >= indent) {
      const { start } = parent;
      ranges.set(start, { start, end: last, header: lines[start - 1]! });
      parent = parent.parent;
    }
  };
  let line = 0;
  for (const value of lines) {
    line++;
    const content = value.trimStart();
    if (!content) {
      parents[line] = parent;
      continue;
    }
    let indent = 0;
    for (let i = 0; i < value.length - content.length; i++) {
      indent += value[i] === "\t" ? 4 - (indent % 4) : 1;
    }
    close(indent);
    if (last && indent > previousIndent) {
      parent = {
        start: last,
        indent: previousIndent,
        parent,
        scope: isFunctionHeader(lines[last - 1]!.trimStart()),
      };
    }
    parents[line] = parent;
    if (/^(?:\/\/\s*)?#region\b/i.test(content)) regions.push(line);
    if (/^(?:\/\/\s*)?#endregion\b/i.test(content)) {
      const start = regions.pop();
      if (start !== undefined && line > start + 1)
        ranges.set(start, { start, end: line - 1, header: lines[start - 1]! });
    }
    previousIndent = indent;
    last = line;
  }
  close(-1);
  return { lines, ranges, parents };
}

// Paint ranges without wrapping tokens. Pierre uses the original text nodes
// and offsets to map clicks, selections and edits back to the document.
const colors = ["t3-bracket-0", "t3-bracket-1", "t3-bracket-2"];
const opening = "([{";
const closing = ")]}";
const syntax = new Uint8Array(128);
for (const char of opening + closing + "\\`'\"/*#") syntax[char.charCodeAt(0)] = 1;
const checkpointInterval = 128;
type Mark = { column: number; level: number };
type Checkpoint = { line: number; stack: string[]; quote: string };
export class SourceDecorations {
  // Keep sparse lexer state, never a range for every bracket in a long file.
  private checkpoints: Checkpoint[] = [{ line: 0, stack: [], quote: "" }];
  private scanned = 0;
  private hashComments = false;
  private stack: string[] = [];
  private quote = "";
  private mounted = new Map<
    HTMLElement,
    {
      line: number;
      node: ChildNode | null;
      ranges: [Highlight, StaticRange][];
      marks: Mark[];
      rescan: boolean;
    }
  >();

  clear(change?: {
    previous: ReturnType<typeof sourceStructure>;
    next: ReturnType<typeof sourceStructure>;
  }) {
    const unchangedLines = change?.next.unchanged ?? 0;
    for (const [row, entry] of this.mounted) {
      if (entry.line <= unchangedLines) continue;
      if (
        change &&
        change.next.ranges === change.previous.ranges &&
        change.next.lines[entry.line - 1] === change.previous.lines[entry.line - 1]
      ) {
        entry.rescan = true;
        continue;
      }
      for (const [highlight, range] of entry.ranges) highlight.delete(range);
      this.mounted.delete(row);
    }
    const keep = 1 + Math.floor(unchangedLines / checkpointInterval);
    const boundary = this.checkpoints[keep];
    // A mirror can be thousands of lines below the edit. Reuse its later checkpoints
    // only if the changed block leaves the lexer in exactly the same state.
    if (
      change &&
      boundary &&
      boundary.line === keep * checkpointInterval &&
      this.checkpoints[keep - 1]!.line === boundary.line - checkpointInterval &&
      change.next.ranges === change.previous.ranges &&
      change.next.changedThrough <= boundary.line
    ) {
      this.restore(this.checkpoints[keep - 1]!);
      this.scan(change.next.lines, boundary.line, this.hashComments);
      if (
        this.quote === boundary.quote &&
        this.stack.length === boundary.stack.length &&
        this.stack.every((end, index) => end === boundary.stack[index])
      )
        return;
      this.checkpoints.length = keep;
      return;
    }
    this.checkpoints.length = Math.min(this.checkpoints.length, keep);
    this.restore(this.checkpoints.at(-1)!);
  }

  private restore(checkpoint: Checkpoint) {
    this.scanned = checkpoint.line;
    this.stack = checkpoint.stack.slice();
    this.quote = checkpoint.quote;
  }

  // Scan only as far as the viewport. Ignore common string literals and comments.
  private scan(lines: string[], through: number, hashComments: boolean) {
    this.hashComments = hashComments;
    const block = Math.floor((through - 1) / checkpointInterval);
    const checkpoint = this.checkpoints[block] ?? this.checkpoints.at(-1)!;
    if (through <= this.scanned || checkpoint.line > this.scanned) {
      this.restore(checkpoint);
    }
    const marks: Mark[] = [];
    while (this.scanned < through && this.scanned < lines.length) {
      if (this.scanned === this.checkpoints.length * checkpointInterval) {
        // Share the last checkpoint instead of copying a deeply nested stack.
        this.checkpoints.push(
          this.stack.length > 128
            ? this.checkpoints.at(-1)!
            : { line: this.scanned, stack: this.stack.slice(), quote: this.quote },
        );
      }
      const text = lines[this.scanned++]!;
      if (text.length > MAX_DECORATION_LINE_LENGTH) {
        if (this.quote === "'" || this.quote === '"') this.quote = "";
        continue;
      }
      const paint = this.scanned === through;
      for (let i = 0; i < text.length; i++) {
        if (!syntax[text.charCodeAt(i)]) continue;
        const char = text[i]!;
        if (this.quote) {
          if (this.quote === "*/") {
            if (char === "*" && text[i + 1] === "/") {
              this.quote = "";
              i++;
            }
          } else if (char === "\\") i++;
          else if (char === this.quote) this.quote = "";
          continue;
        }
        if (hashComments ? char === "#" : char === "/" && text[i + 1] === "/") break;
        if (!hashComments && char === "/" && text[i + 1] === "*") {
          this.quote = "*/";
          i++;
        } else if (char === '"' || char === "'" || char === "`") this.quote = char;
        else if (opening.includes(char)) {
          if (paint && marks.length < MAX_DECORATION_MARKS_PER_LINE) {
            marks.push({ column: i, level: this.stack.length % colors.length });
          }
          this.stack.push(closing[opening.indexOf(char)]!);
        } else if (this.stack[this.stack.length - 1] === char) {
          this.stack.pop();
          if (paint && marks.length < MAX_DECORATION_MARKS_PER_LINE) {
            marks.push({ column: i, level: this.stack.length % colors.length });
          }
        }
      }
      if (this.quote === "'" || this.quote === '"') this.quote = "";
    }
    return marks;
  }

  paint(rows: HTMLElement[], source: ReturnType<typeof sourceStructure>, name: string) {
    const view = rows[0]?.ownerDocument.defaultView;
    const visible = new Set(rows);
    for (const [row, entry] of this.mounted) {
      if (
        visible.has(row) &&
        row.firstChild === entry.node &&
        Number(row.dataset.line ?? 1) === entry.line
      )
        continue;
      for (const [highlight, range] of entry.ranges) highlight.delete(range);
      this.mounted.delete(row);
    }
    if (!view) return;
    const registry = view.CSS.highlights;
    const brackets = registry && !/\.(?:txt|log|md|csv)$/i.test(name);
    const hashComments = /\.(?:py|pyi|rb|sh|bash|zsh|yaml|yml|toml|r)$/i.test(name);
    for (const row of rows) {
      const entry = this.mounted.get(row);
      if (entry && !entry.rescan) continue;
      const line = Number(row.dataset.line ?? 1);
      const marks = brackets ? this.scan(source.lines, line, hashComments) : [];
      if (entry) {
        // A changed comment or quote above this line can alter its colors without replacing its DOM.
        if (
          entry.marks.length === marks.length &&
          marks.every(
            ({ column, level }, i) =>
              column === entry.marks[i]!.column && level === entry.marks[i]!.level,
          ) &&
          entry.ranges.every(([, range]) => row.contains(range.startContainer))
        ) {
          entry.rescan = false;
          continue;
        }
        for (const [highlight, range] of entry.ranges) highlight.delete(range);
      }
      const ranges: [Highlight, StaticRange][] = [];
      this.mounted.set(row, { line, node: row.firstChild, ranges, marks, rescan: false });
      const guides: string[] = [];
      for (let block = source.parents[line]; block && guides.length < 32; block = block.parent) {
        guides.push(
          `linear-gradient(var(--guide-color) 0 0) ${block.indent}ch 0 / 1px 100% no-repeat`,
        );
      }
      row.style.setProperty("--file-guides", guides.join(","));
      if (!brackets || !marks.length) continue;
      const walker = row.ownerDocument.createTreeWalker(row, NodeFilter.SHOW_TEXT);
      let offset = 0;
      let index = 0;
      for (let node = walker.nextNode(); node && index < marks.length; node = walker.nextNode()) {
        const end = offset + (node.nodeValue?.length ?? 0);
        while (index < marks.length && marks[index]!.column < end) {
          const { column, level } = marks[index++]!;
          const key = colors[level]!;
          let highlight = registry.get(key);
          if (!highlight) {
            highlight = new view.Highlight();
            registry.set(key, highlight);
          }
          const startOffset = column - offset;
          const range = new view.StaticRange({
            startContainer: node,
            startOffset,
            endContainer: node,
            endOffset: startOffset + 1,
          });
          highlight.add(range);
          ranges.push([highlight, range]);
        }
        offset = end;
      }
    }
  }
}
