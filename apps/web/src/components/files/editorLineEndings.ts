import { uniformLineEndings } from "@pierre/diffs";
import type { EditorChange, TextDocument } from "@pierre/diffs/edit";

// One code per logical break so editor line numbers index it directly.
const crlf = "2";
const encode = (text: string) =>
  text.replace(/[^\r\n]+|\r\n/g, (part) => (part === "\r\n" ? crlf : ""));

/** Pierre edits a uniform document, with one offset unit per line break. */
export function mixedLineEndings(original: string) {
  if (!original.includes("\r")) return;
  const uniform = uniformLineEndings(original);
  if (uniform === original) return;
  const initial = encode(original);
  const preferred = initial[0]!;
  const removed = new WeakMap<object, string[]>();
  let lastUndo: { versionBefore: number } | undefined;
  let endings = initial;
  let raw = original;
  let previous = uniform;
  let adjacentBreaks = false;
  let cachedLine = -1;
  let extra = 0;

  return (next: string, changes: readonly EditorChange[], document: TextDocument) => {
    const history = document.history;
    const entry = history.undoStack.at(-1);
    const undo = lastUndo === history.redoStack.at(-1) ? lastUndo : undefined;
    const restore = undo ? removed.get(undo) : undefined;
    // A backspace can extend a preceding deletion into a single undo step.
    if (entry && lastUndo && entry !== lastUndo && entry.versionBefore === lastUndo.versionBefore) {
      const deleted = removed.get(lastUndo);
      if (deleted) removed.set(entry, deleted);
    }
    lastUndo = entry;

    const edit = changes.length === 1 ? changes[0] : undefined;
    if (
      !adjacentBreaks &&
      edit &&
      next !== uniform &&
      edit.range.start.line === edit.range.end.line &&
      !edit.text.includes("\n")
    ) {
      const line = edit.range.start.line;
      const shift = document.eol === "\r\n" ? line : 0;
      // The common case only splices a line. Verify the input against the editor before using it.
      if (
        previous.slice(0, edit.start + shift) + edit.text + previous.slice(edit.end + shift) ===
        next
      ) {
        if (line !== cachedLine) {
          cachedLine = line;
          extra = 0;
          for (let i = 0; i < line; i++) if (endings[i] === crlf) extra++;
        }
        const start = edit.start + extra;
        const end = edit.end + extra;
        if (raw[start - 1] !== "\r" || raw[end] !== "\n") {
          previous = next;
          raw = raw.slice(0, start) + edit.text + raw.slice(end);
          return raw;
        }
      }
    }

    let cursor = 0;
    let result = "";
    const deleted: string[] = [];
    for (const change of changes) {
      const { start, end } = change.range;
      const old = endings.slice(start.line, end.line);
      const count = change.text.split("\n").length - 1;
      const inserted = restore?.[deleted.length] ?? old;
      result +=
        endings.slice(cursor, start.line) + inserted.slice(0, count).padEnd(count, preferred);
      deleted.push(old);
      cursor = end.line;
    }
    if (entry && !undo && deleted.some(Boolean)) removed.set(entry, deleted);
    previous = next;
    cachedLine = -1;
    endings = next === uniform ? initial : result + endings.slice(cursor);
    // Only change the separators, never the editor's text or number of lines.
    let line = 0;
    adjacentBreaks = false;
    let afterCR = -1;
    raw = next.replace(/\r\n?|\n/g, (separator, offset: number) => {
      const code = endings[line++];
      const adjacent = offset === afterCR;
      afterCR = code === "\r" ? offset + separator.length : -1;
      if (adjacent && code === "\n") {
        adjacentBreaks = true;
        return "\r\n";
      }
      return code === crlf ? "\r\n" : (code ?? separator);
    });
    return raw;
  };
}
