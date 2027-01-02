/**
 * Shared safety thresholds for workspace and attachment file previews.
 * Keeps single-line minified files and oversized local documents from freezing
 * the renderer main thread while preserving explicit "Load anyway" overrides.
 */

export const MAX_EDITABLE_LINE_LENGTH = 16_384;
export const MAX_DECORATION_LINE_LENGTH = 8_192;
export const MAX_DECORATION_MARKS_PER_LINE = 256;
export const ATTACHMENT_CHUNKED_MARKDOWN_MIN_BYTES = 64 * 1024;
export const NOTEBOOK_OUTPUT_PREVIEW_MAX_CHARS = 64 * 1024;

/**
 * Local files allow higher automatic caps than remote downloads, but never
 * Infinity unless the user explicitly opts in via "Load anyway".
 */
export const LOCAL_DOCUMENT_HARD_MAX_BYTES = 150 * 1024 * 1024;
export const LOCAL_OFFICE_STRUCTURED_MAX_BYTES = 32 * 1024 * 1024;

/** Fast O(n) check without splitting the whole text into line arrays. */
export function hasOverlongLine(text: string, maxLength: number): boolean {
  if (text.length <= maxLength) return false;
  let offset = 0;
  while (offset < text.length) {
    let next = text.indexOf("\n", offset);
    if (next === -1) next = text.length;
    const lineEnd = next > offset && text.charCodeAt(next - 1) === 13 ? next - 1 : next;
    if (lineEnd - offset > maxLength) return true;
    offset = next + 1;
  }
  return false;
}

export function documentDownloadLimit(
  baseLimit: number,
  options: {
    readonly isLocalFile?: boolean | undefined;
    readonly loadAnyway?: boolean | undefined;
    readonly localLimit?: number | undefined;
  } = {},
): number {
  if (options.loadAnyway) return Number.POSITIVE_INFINITY;
  if (options.isLocalFile) {
    return Math.max(baseLimit, options.localLimit ?? LOCAL_DOCUMENT_HARD_MAX_BYTES);
  }
  return baseLimit;
}
