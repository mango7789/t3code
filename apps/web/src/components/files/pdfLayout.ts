const PDF_PAGE_GAP = 16;
export const PDF_MIN_ZOOM = 0.25;
export const PDF_MAX_ZOOM = 3;
const PDF_ZOOM_STEP = 0.25;

export function pdfPageWidth(viewportWidth: number, pageWidth: number, zoom: number | null) {
  const fitWidth = Math.max(1, viewportWidth - 2 * PDF_PAGE_GAP);
  return {
    scale: zoom ?? fitWidth / pageWidth,
    width: zoom === null ? fitWidth : pageWidth * zoom,
  };
}

export function stepPdfZoom(scale: number, direction: 1 | -1) {
  return direction > 0
    ? Math.min(PDF_MAX_ZOOM, scale + PDF_ZOOM_STEP)
    : Math.max(PDF_MIN_ZOOM, scale - PDF_ZOOM_STEP);
}

/** Top offset of each page plus the end of the last one; ratios are height / width. */
export function pdfPageOffsets(ratios: readonly number[], width: number) {
  const result = [PDF_PAGE_GAP];
  for (const ratio of ratios)
    result.push(result[result.length - 1]! + width * ratio + PDF_PAGE_GAP);
  return result;
}

export function currentPdfPage(offsets: readonly number[], pageCount: number, scrollTop: number) {
  let low = 0;
  let high = pageCount - 1;
  const top = scrollTop + PDF_PAGE_GAP + 1;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if (offsets[mid + 1]! <= top) low = mid + 1;
    else high = mid;
  }
  return low;
}

/** Pages within one viewport above and two below the visible area stay mounted. */
export function visiblePdfPages(
  ratios: readonly number[],
  offsets: readonly number[],
  scrollTop: number,
  viewportHeight: number,
) {
  // Find the first page whose bottom touches the overscan area, then visit only that window.
  let start = 0;
  let end = ratios.length;
  while (start < end) {
    const mid = Math.floor((start + end) / 2);
    if (offsets[mid + 1]! < scrollTop - viewportHeight) start = mid + 1;
    else end = mid;
  }
  const pages: { index: number; ratio: number }[] = [];
  for (
    let index = start;
    index < ratios.length && offsets[index]! <= scrollTop + viewportHeight * 3;
    index++
  ) {
    pages.push({ index, ratio: ratios[index]! });
  }
  return pages;
}

export function pdfPageScrollTop(offsets: readonly number[], index: number) {
  return Math.max(0, (offsets[index] ?? PDF_PAGE_GAP) - PDF_PAGE_GAP);
}

/** A saved offset was taken at `savedWidth`; a reloaded document can have fewer or shorter pages. */
export function pdfRestoredScrollTop(
  ratios: readonly number[],
  width: number,
  view: { page: number; offset: number },
  savedWidth = width,
) {
  const page = Math.min(view.page, ratios.length - 1);
  const offsets = pdfPageOffsets(ratios, width);
  return (
    offsets[page]! -
    PDF_PAGE_GAP +
    Math.min((view.offset * width) / savedWidth, Math.max(0, width * ratios[page]! - 1))
  );
}

/** Locate the old page before applying new measurements or a new fit width. */
export function pdfReflowedScrollTop(
  ratios: readonly number[],
  from: { top: number; width: number; ratios: readonly number[] },
  width: number,
) {
  const offsets = pdfPageOffsets(from.ratios, from.width);
  const page = currentPdfPage(offsets, from.ratios.length, from.top);
  const offset = from.top - (offsets[page]! - PDF_PAGE_GAP);
  return pdfRestoredScrollTop(ratios, width, { page, offset }, from.width);
}

export function pdfPageText(
  items: readonly ({ str: string; hasEOL: boolean } | { type: string })[],
) {
  return items.map((item) => ("str" in item ? item.str + (item.hasEOL ? "\n" : "") : "")).join("");
}

// A typed straight quote finds a typeset curly one, as pdf.js's own find does. Final sigma folds
// to σ because lowercasing a whole page turns a word-final Σ into ς, but a lone run's into σ.
// Lowercasing İ adds a combining dot; dropping it lets a typed "i" find Turkish İ, as Find in
// thread does.
function foldPdfFindCharacters(text: string) {
  return text
    .toLowerCase()
    .replace(/i\u0307/g, "i")
    .replace(/ς/g, "σ")
    .replace(/[\u2018-\u201b]/g, "'")
    .replace(/[\u201c-\u201f]/g, '"');
}

/**
 * Lowercased search text with each whitespace run, line ends included, read as one space, and a
 * hyphen that ends a line between letters dropped, as pdf.js's own find does. `owner` maps each
 * character back to the run it came from.
 */
export function pdfFindText(runs: readonly string[]) {
  const folded = runs.map(foldPdfFindCharacters);
  const source = folded.join("");
  const owner = new Uint32Array(source.length);
  let run = 0;
  let end = folded[0]?.length ?? 0;
  let text = "";
  let last = "";
  for (let index = 0; index < source.length;) {
    while (index >= end) end += folded[++run]!.length;
    const char = String.fromCodePoint(source.codePointAt(index)!);
    index += char.length;
    if (/\s/.test(char)) {
      if (last !== " ") {
        owner[text.length] = run;
        text += " ";
        last = " ";
      }
    } else if (
      char === "-" &&
      source[index] === "\n" &&
      /\p{L}/u.test(last) &&
      /^\p{L}/u.test(source.slice(index + 1, index + 3))
    ) {
      index++;
    } else if (char === "\u0307" && last === "i") {
      // A PDF can put İ's base letter and its dot in separate runs, so the fold misses the pair.
      continue;
    } else {
      owner[text.length] = run;
      if (char.length === 2) owner[text.length + 1] = run;
      text += char;
      last = char;
    }
  }
  return { text, owner, count: runs.length };
}

export function pdfFindPageText(text: string) {
  return foldPdfFindCharacters(text)
    .replace(/(\p{L})-\n(?=\p{L})/gu, "$1")
    .replace(/\s+/g, " ");
}

export function pdfFindNeedle(query: string) {
  return query.trim() ? foldPdfFindCharacters(query).replace(/\s+/g, " ") : null;
}

/** Which text runs hold part of a case-insensitive match, when pdf.js splits words across spans. */
export function pdfFindMatchRuns(
  { text, owner, count }: ReturnType<typeof pdfFindText>,
  query: string,
) {
  const hits = Array<boolean>(count).fill(false);
  const needle = pdfFindNeedle(query);
  if (!needle) return hits;
  for (
    let match = text.indexOf(needle);
    match !== -1;
    match = text.indexOf(needle, match + needle.length)
  )
    for (let index = match; index < match + needle.length; index++) hits[owner[index]!] = true;
  return hits;
}
