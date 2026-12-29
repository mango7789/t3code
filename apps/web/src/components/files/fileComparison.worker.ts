import type { FileContents } from "@pierre/diffs";
import { processFile } from "@pierre/diffs/utils/parsePatchFiles";
import { createTwoFilesPatch, diffArrays, formatPatch } from "diff";

// Rewritten files can have thousands of changes but very few shared lines.
// Removing lines that cannot match leaves the longest common subsequence intact.
function compareRewrittenFiles(before: FileContents, after: FileContents) {
  const original = before.contents ? before.contents.split(/(?<=\n)/) : [];
  const revised = after.contents ? after.contents.split(/(?<=\n)/) : [];
  const oldSet = new Set(original);
  const newSet = new Set(revised);
  const shared = diffArrays(
    original.filter((line) => newSet.has(line)),
    revised.filter((line) => oldSet.has(line)),
    { maxEditLength: 2_000, timeout: 200 },
  );
  if (!shared) return;

  let left = 0;
  let right = 0;
  const lines: string[] = [];
  const add = (prefix: string, line: string) => {
    if (line.endsWith("\n")) lines.push(prefix + line.slice(0, -1));
    else lines.push(prefix + line, "\\ No newline at end of file");
  };
  for (const part of shared) {
    if (part.added || part.removed) continue;
    for (const line of part.value) {
      while (original[left] !== line) add("-", original[left++]!);
      while (revised[right] !== line) add("+", revised[right++]!);
      add(" ", line);
      left++;
      right++;
    }
  }
  while (left < original.length) add("-", original[left++]!);
  while (right < revised.length) add("+", revised[right++]!);
  return formatPatch({
    oldFileName: before.name,
    newFileName: after.name,
    oldHeader: undefined,
    newHeader: undefined,
    hunks: [
      { oldStart: 1, newStart: 1, oldLines: original.length, newLines: revised.length, lines },
    ],
  });
}

// The renderer splits on LF. Leave the original files and save buffers untouched.
function displayFile(file: FileContents) {
  if (!file.contents.includes("\r")) return file;
  return { ...file, contents: file.contents.replace(/\r\n?/g, "\n") };
}

self.onmessage = ({ data }: MessageEvent<[FileContents, FileContents]>) => {
  const before = displayFile(data[0]);
  const after = displayFile(data[1]);
  if (before.contents === after.contents) {
    self.postMessage("line-endings", { transfer: [] });
    return;
  }
  const patch =
    createTwoFilesPatch(
      before.name,
      after.name,
      before.contents,
      after.contents,
      undefined,
      undefined,
      { maxEditLength: 800, timeout: 60 },
    ) ?? compareRewrittenFiles(before, after);
  const result = patch && processFile(patch, { oldFile: before, newFile: after });
  self.postMessage(result ?? null, { transfer: [] });
};
