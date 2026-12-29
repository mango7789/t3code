import type { ProjectContentMatch } from "@t3tools/contracts";
import { characterWidth } from "@t3tools/shared/characterWidth";

interface LineGeometry {
  readonly top: number;
  readonly height: number;
}

export function searchMatchPosition(match: ProjectContentMatch) {
  const first = match.matchRanges[0];
  // A truncated line can still be located even when the hit lies beyond the snippet.
  return first ? { line: match.lineNumber, column: first.start + 1 } : match.lineNumber;
}

interface FileLineScrollInput {
  readonly scrollTop: number;
  readonly scrollHeight: number;
  readonly viewportTop: number;
  readonly viewportHeight: number;
  readonly fileTop: number;
  readonly estimatedLine: LineGeometry;
  readonly renderedLine?: LineGeometry;
}

export function fileLineInset(viewportHeight: number, lineHeight: number) {
  return Math.max(0, (viewportHeight - lineHeight) / 4);
}

export function resolveFileLineScrollTop(input: FileLineScrollInput): number {
  const lineTop =
    input.renderedLine === undefined
      ? input.fileTop + input.estimatedLine.top
      : input.scrollTop + input.renderedLine.top - input.viewportTop;
  const lineHeight = input.renderedLine?.height ?? input.estimatedLine.height;
  const targetTop = Math.max(0, lineTop - fileLineInset(input.viewportHeight, lineHeight));
  return Math.min(targetTop, Math.max(0, input.scrollHeight - input.viewportHeight));
}

const plainText = /^[\x20-\x7e]*$/;
let segmenter: Intl.Segmenter | undefined;
function graphemes(text: string) {
  segmenter ??= new Intl.Segmenter(undefined, { granularity: "grapheme" });
  return segmenter.segment(text);
}

// Compiler diagnostics and file links use UTF-16 offsets. Never place the caret inside a grapheme.
export function sourceCharacter(text: string, offset: number): number {
  if (offset <= 0) return 0;
  if (offset >= text.length) return text.length;
  if (plainText.test(text)) return offset;
  return graphemes(text).containing(offset)?.index ?? offset;
}

function displayedCharacter(text: string, column: number): number {
  if (column === 1) return 0;
  if (plainText.test(text)) {
    const offset = column < 0 ? text.length + column : column - 1;
    return Math.max(0, Math.min(text.length, offset));
  }
  const clusters = graphemes(text);
  const width = (cluster: string, left: number) => {
    // Pierre renders source tabs at two-column stops.
    if (cluster === "\t") return 2 - (left % 2);
    if (/\p{Emoji_Presentation}|\ufe0f/u.test(cluster)) return 2;
    return characterWidth(String.fromCodePoint(cluster.codePointAt(0)!));
  };
  let target = column - 1;
  if (column < 0) {
    let end = 0;
    for (const { segment } of clusters) end += width(segment, end);
    target = end + column;
  }
  let left = 0;
  for (const { segment, index } of clusters) {
    const right = left + width(segment, left);
    if (target <= right) return target - left <= right - target ? index : index + segment.length;
    left = right;
  }
  return text.length;
}

/** Lines are one-based. The editor uses zero-based offsets within the source line. */
export function parseLineJump(text: string, count: number, lines?: readonly string[]) {
  const match = /^(-?\d+)(?:\s*[:,#]\s*(-?\d+))?$/.exec(text.trim());
  if (!match || (match[2] && !lines)) return null;
  const input = Number(match[1]);
  const line = input < 0 ? count + 1 + input : input;
  if (line < 1 || line > count) return null;
  if (!match[2]) return { line, character: 0 };
  const column = Number(match[2]);
  if (!Number.isSafeInteger(column) || column === 0) return null;
  return { line, character: displayedCharacter(lines?.[line - 1] ?? "", column) };
}
