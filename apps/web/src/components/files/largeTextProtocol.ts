import type { PreviewFailure } from "./previewFailure";
import type { FilePreviewKind } from "@t3tools/shared/filePreview";
export const LARGE_TEXT_MAX_BYTES = 10 * 1024 * 1024;
export function previewLimitBytes(kind: FilePreviewKind) {
  switch (kind) {
    case "text":
    case "unsupported":
    case "markdown":
    case "html":
    case "mermaid":
    case "ipynb":
      return LARGE_TEXT_MAX_BYTES;
    default:
      return 50 * 1024 * 1024;
  }
}
export const LARGE_TEXT_MAX_ROWS = 5_000_000;
export const LARGE_TEXT_MAX_COLUMNS = 1024;
export const PREVIEW_PAGE_ROWS = 32;
// Browsers stop laying out an element near 33.5M px. Rendered Markdown measured about 22 px per
// source line, so files taller than this stay in the scaled plain viewer.
export const RENDERED_MAX_LINES = 1_200_000;
// Rendered Markdown and highlighted source hold the whole file on the main thread; larger files
// use the worker-backed plain viewer.
export const FULL_TEXT_MAX_BYTES = 2 * 1024 * 1024;
// Keep bulk selections independent of the bounded list of values sent to the menu.
export type TableSelection = {
  rules: readonly { term: string; checked: boolean }[];
  toggled: readonly string[];
};
export function matchesTableSelection(
  rules: TableSelection["rules"],
  toggled: ReadonlySet<string>,
  value: string,
) {
  if (!rules.length) return toggled.has(value);
  if (rules[0]?.term === "") return rules[0].checked !== toggled.has(value);
  const normalized = value.toLowerCase();
  for (const rule of rules) {
    if (normalized.includes(rule.term)) return rule.checked !== toggled.has(value);
  }
  return toggled.has(value);
}
export type TableQuery = {
  sort: { column: number; direction: "ascending" | "descending" } | null;
  filters: Record<number, string | readonly string[] | TableSelection>;
};
export const emptyTableQuery: TableQuery = { sort: null, filters: {} };
export type ColumnValues = {
  values: string[];
  truncated: boolean;
};
export type TextPreviewRequest =
  | {
      type: "open";
      src?: string | undefined;
      text?: string | Blob | undefined;
      truncated?: boolean | undefined;
      sizeBytes?: number | undefined;
      delimiter: "," | "\t" | null;
    }
  | { type: "attach"; port: MessagePort }
  | { type: "release" }
  | { type: "page"; index: number }
  | { type: "query"; revision: number; query: TableQuery }
  | { type: "values"; id: number; column: number; search: string; filters: TableQuery["filters"] }
  | { type: "cancelValues"; id: number }
  | { type: "copy"; view?: boolean };
export type TextPreviewResult =
  | {
      type: "meta";
      count: number;
      columns: number;
      columnsTruncated: boolean;
      complete: boolean;
      sizeBytes?: number;
    }
  | {
      type: "page";
      index: number;
      rows: string[][];
      rowIds?: number[];
      revision: number;
      viewCount?: number;
    }
  | { type: "values"; id: number; result: ColumnValues | null }
  | { type: "copy"; text: string }
  | ({ type: "error"; operation: TextPreviewRequest["type"] } & PreviewFailure);
