import type { ProjectEntry } from "@t3tools/contracts";
import { isHostPath } from "@t3tools/shared/path";
import { normalizeSearchQuery, PATH_QUERY_PREFIX_PATTERN } from "@t3tools/shared/searchRanking";
import type { ThreadRightPanelState } from "~/rightPanelStore";

export const PROJECT_FILE_PICKER_RESULT_LIMIT = 200;

/** An empty picker can switch tabs before the workspace index answers. */
export function filePickerEntries(
  panel: ThreadRightPanelState | null,
  inCurrentFile: boolean,
  results: readonly ProjectEntry[],
  pending: boolean,
): { entries: readonly ProjectEntry[]; openCount: number } {
  if (!panel) return { entries: results, openCount: 0 };
  if (inCurrentFile) {
    const tab = panel.surfaces.find((entry) => entry.id === panel.activeSurfaceId);
    const path = tab?.kind === "file" && !tab.attachment ? tab.relativePath : null;
    return {
      entries: path && !path.startsWith("ssh://") ? [{ kind: "file", path }] : [],
      openCount: 0,
    };
  }

  const paths = new Map<string, string>();
  for (const tab of panel.surfaces) {
    if (tab.kind !== "file" || tab.attachment) continue;
    const path = tab.relativePath;
    if (isHostPath(path) || path.startsWith("ssh://") || path.split("/").includes("..")) continue;
    paths.set(tab.id, path);
  }
  if (!paths.size) return { entries: results, openCount: 0 };
  const recent = new Set<string>();
  const active = panel.activeSurfaceId && paths.get(panel.activeSurfaceId);
  // Offer the previous file first when already looking at an editor.
  if (active && !panel.isOpen) recent.add(active);
  for (const id of panel.groupHistory ?? []) {
    const path = paths.get(id);
    if (path) recent.add(path);
  }
  if (active) recent.add(active);
  for (const path of paths.values()) recent.add(path);
  const entries: ProjectEntry[] = Array.from(recent, (path) => ({ kind: "file", path }));
  // Pending results can still belong to a previous query.
  if (!pending) {
    for (const entry of results) if (!recent.has(entry.path)) entries.push(entry);
  }
  return { entries, openCount: recent.size };
}

/** Keep the file search stable while typing a line and column, including the separators. */
export function parseProjectFileQuery(input: string) {
  const value = input.trim();
  // Locations can come from a diagnostic, a GitHub link or a partially typed position.
  // A range opens at its start. Keep earlier colons (including a drive letter) in the path.
  const suffix =
    /(?::(?:line )?|#L?|\()(\d+)(?:[:,#C] *(\d*))?(?:-L?\d+(?:[:,#C]\d+)?)?\)?:?$/i.exec(value);
  if (suffix) {
    const line = Number(suffix[1]);
    const column = Number(suffix[2] || 1);
    if (line > 0 && column > 0 && Number.isSafeInteger(line) && Number.isSafeInteger(column)) {
      return { path: value.slice(0, suffix.index).trimEnd(), position: { line, column } };
    }
  }
  return { path: value.replace(/(?::|#L?)$/i, "").trimEnd(), position: undefined };
}

export interface ProjectFilePickerMatch {
  readonly name: string;
  readonly nameMatchIndices: ReadonlyArray<number>;
  readonly path: string;
  readonly pathMatchIndices: ReadonlyArray<number>;
}

const ASCII = /^[\x00-\x7f]*$/;
// Accents only: Indic and Thai vowel signs are letters and still have to match.
const COMBINING_ACCENTS = /[\u0300-\u036f\u1ab0-\u1aff\u1dc0-\u1dff\ufe20-\ufe2f]/g;

function foldCharacter(char: string) {
  return char.normalize("NFD").replace(COMBINING_ACCENTS, "").replace("ς", "σ");
}

// A letter and the marks or jamo that compose onto it (NFD が, 한) are one character.
// Nothing below U+0300 composes onto the character before it.
function composedCharacters(text: string): string[] {
  const chars: string[] = [];
  for (const char of text) {
    const previous = chars.at(-1);
    if (
      previous !== undefined &&
      char >= "\u0300" &&
      (previous + char).normalize("NFC") !== previous.normalize("NFC") + char.normalize("NFC")
    ) {
      chars[chars.length - 1] = previous + char;
    } else {
      chars.push(char);
    }
  }
  return chars;
}

function fileName(path: string): string {
  return path.slice(path.lastIndexOf("/") + 1);
}

/** Return null for unmatched subsequences; server-matched entries still render without highlights. */
function findMatchIndices(value: string, queryChars: ReadonlyArray<string>): number[] | null {
  if (queryChars.length === 0) return [];

  // Whole-string lowercasing preserves context-sensitive rules like Greek final sigma (Σ → ς).
  const normalizedValue = value.toLowerCase();
  const indices: number[] = [];
  let offset = 0;
  if (ASCII.test(value)) {
    // Each folded query character must match exactly one ASCII character.
    for (const char of queryChars) {
      if (char.length !== 1) return null;
      const index = normalizedValue.indexOf(char, offset);
      if (index === -1) return null;
      indices.push(index);
      offset = index + 1;
    }
    return indices;
  }

  // Lowercasing lengthens İ (to i̇) and shortens nothing, so only a length change needs mapping back.
  const sourceSpans: Array<readonly [number, number]> = [];
  if (normalizedValue.length !== value.length) {
    let sourceOffset = 0;
    for (const char of value) {
      const span = [sourceOffset, sourceOffset + char.length] as const;
      for (let n = char.toLowerCase().length; n > 0; n -= 1) sourceSpans.push(span);
      sourceOffset = span[1];
    }
  }

  let queryIndex = 0;
  let highlighting = false;

  for (const char of composedCharacters(normalizedValue)) {
    const folded = foldCharacter(char);
    const start = sourceSpans[offset]?.[0] ?? offset;
    const end = sourceSpans[offset + char.length - 1]?.[1] ?? offset + char.length;
    offset += char.length;

    // An accent has no match of its own; it joins the highlight of the letter before it.
    if (folded.length > 0 && queryIndex === queryChars.length) break;
    if (folded.length === 0 ? highlighting : folded === queryChars[queryIndex]) {
      for (let i = Math.max(start, (indices.at(-1) ?? -1) + 1); i < end; i += 1) indices.push(i);
      if (folded.length > 0) queryIndex += 1;
      highlighting = true;
    } else if (folded.length > 0) {
      highlighting = false;
    }
  }

  return queryIndex === queryChars.length ? indices : null;
}

export function groupMatchRanges(
  indices: ReadonlyArray<number>,
): Array<readonly [start: number, end: number]> {
  const ranges: Array<[number, number]> = [];
  for (const index of indices) {
    const previous = ranges.at(-1);
    if (previous && previous[1] === index) {
      previous[1] = index + 1;
    } else {
      ranges.push([index, index + 1]);
    }
  }
  return ranges;
}

/** Preserve server ranking and query normalization while filtering files and computing highlights. */
export function getProjectFilePickerMatches(
  entries: ReadonlyArray<ProjectEntry>,
  rawQuery: string,
  limit = PROJECT_FILE_PICKER_RESULT_LIMIT,
): ProjectFilePickerMatch[] {
  if (limit <= 0) return [];

  const queryChars = composedCharacters(
    normalizeSearchQuery(rawQuery, {
      trimLeadingPattern: PATH_QUERY_PREFIX_PATTERN,
    }).replaceAll(/\s/g, ""),
  )
    .map(foldCharacter)
    .filter((char) => char.length > 0);
  const matches: ProjectFilePickerMatch[] = [];

  for (const entry of entries) {
    if (entry.kind !== "file") continue;

    const name = fileName(entry.path);
    const nameMatchIndices = findMatchIndices(name, queryChars);
    const pathMatchIndices = findMatchIndices(entry.path, queryChars);
    matches.push({
      name,
      nameMatchIndices: nameMatchIndices ?? [],
      path: entry.path,
      pathMatchIndices: pathMatchIndices ?? [],
    });
    if (matches.length >= limit) break;
  }

  return matches;
}
