import { filePreviewResponseSize } from "@t3tools/client-runtime/file-preview";
import { createCsvPreviewDetector, parseDelimitedPreview } from "@t3tools/shared/delimitedPreview";
import {
  createLegacyTextEncodingDetector,
  type LegacyTextEncoding,
} from "@t3tools/shared/filePreview";
import {
  LARGE_TEXT_MAX_BYTES,
  LARGE_TEXT_MAX_ROWS,
  LARGE_TEXT_MAX_COLUMNS,
  PREVIEW_PAGE_ROWS,
  type TableQuery,
  type TextPreviewRequest,
  type TextPreviewResult,
} from "./largeTextProtocol";
import { PreviewError, previewFailure } from "./previewFailure";

const chunks: { start: number; blob: Blob }[] = [];
const offsets: Float64Array[] = [new Float64Array(65536)];
let entries = 1;
let size = 0;
let delimiter: "," | ";" | "\t" | null = null;
let complete = false;
let columns = 1;
// Row and field boundary bytes (\n, \r, \t, ",", ";", '"') never occur inside a GB18030 or
// CP949 character (trail bytes are 0x30-0x39 or 0x40-0xFE), so each page decodes alone.
let encoding: "utf-8" | LegacyTextEncoding = "utf-8";
// Sent or asked for so far; they are sent again when more bytes change the encoding.
const wantedPages = new Set<number>();
const MAX_RECORD_BYTES = 1024 * 1024;
function reply(value: TextPreviewResult) {
  self.postMessage(value, { transfer: [] });
}
function meta() {
  reply({
    type: "meta",
    count: entries - 1,
    columns: Math.min(LARGE_TEXT_MAX_COLUMNS, columns),
    columnsTruncated: columns > LARGE_TEXT_MAX_COLUMNS,
    complete,
    sizeBytes: size,
  });
}
function at(index: number) {
  return offsets[index >>> 16]![index & 65535]!;
}
function set(index: number, value: number) {
  offsets[index >>> 16] ??= new Float64Array(65536);
  offsets[index >>> 16]![index & 65535] = value;
}
async function read(start: number, end: number, as = encoding) {
  let low = 0;
  let high = chunks.length;
  while (low + 1 < high) {
    const mid = (low + high) >>> 1;
    if (chunks[mid]!.start <= start) low = mid;
    else high = mid;
  }
  const parts: Blob[] = [];
  for (let i = low; i < chunks.length; i++) {
    const part = chunks[i]!;
    if (part.start >= end) break;
    parts.push(part.blob.slice(Math.max(0, start - part.start), end - part.start));
  }
  const bytes = await new Blob(parts).arrayBuffer();
  try {
    return new TextDecoder(as, { fatal: true, ignoreBOM: start > 0 }).decode(bytes);
  } catch {
    throw new PreviewError({ code: "text-not-utf8" });
  }
}
let revision = 0;
let requested = 0;
let order: Uint32Array | undefined;

function records(text: string, maxRows: number) {
  return parseDelimitedPreview(text, delimiter!, {
    maxRows,
    maxColumns: LARGE_TEXT_MAX_COLUMNS,
    maxCellLength: MAX_RECORD_BYTES,
    detectCsv: false,
    stripBom: false,
  }).rows;
}

function sortKey(value: string): string | number {
  const text = value.trim();
  if (!/^[+-]?(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?(?:e[+-]?\d+)?%?$/i.test(text)) return text;
  const number = Number(text.replace(/[,%]/g, ""));
  return text.endsWith("%") ? number / 100 : number;
}

function filterValue(value: string) {
  const trimmed = value.trim();
  if (!trimmed) return "";
  return trimmed.toLowerCase() === "null" ? "NULL" : value;
}

function tableTests(filters: TableQuery["filters"], except?: number) {
  return Object.entries(filters)
    .filter(([key]) => Number(key) !== except)
    .map(([key, filter]) => {
      const column = Number(key);
      if (typeof filter === "string") {
        const text = filter.toLowerCase();
        return (row: string[]) => (row[column] ?? "").toLowerCase().includes(text);
      }
      const selected = new Set(filter);
      return (row: string[]) => selected.has(filterValue(row[column] ?? ""));
    });
}

async function* tableBatches() {
  for (let start = 1; start < entries - 1;) {
    let end = start + 1;
    while (end < entries - 1 && end - start < 1024 && at(end + 1) - at(start) <= MAX_RECORD_BYTES)
      end++;
    const text = await read(at(start), at(end));
    yield { start, rows: records(text, end - start) };
    start = end;
  }
}

let valuesRequest: number | undefined;
async function columnValues({
  id,
  column,
  search,
  filters,
}: Extract<TextPreviewRequest, { type: "values" }>) {
  valuesRequest = id;
  const tests = tableTests(filters, column);
  const term = search.toLowerCase();
  const values = new Set<string>();
  let truncated = false;
  let chars = 0;
  for await (const { rows } of tableBatches()) {
    if (valuesRequest !== id) return;
    for (const row of rows) {
      if (!tests.every((test) => test(row))) continue;
      const value = filterValue(row[column] ?? "");
      if (values.has(value) || (term && !value.toLowerCase().includes(term))) continue;
      // Keep scanning for blanks and NULL even when the regular value list is full.
      if (value && value !== "NULL" && (values.size >= 200 || chars >= 256_000)) {
        truncated = true;
        continue;
      }
      values.add(value);
      chars += value.length;
    }
  }
  const collator = new Intl.Collator(undefined, { numeric: true });
  const rank = (value: string) => (value === "" ? 0 : value === "NULL" ? 1 : 2);
  const sorted = [...values].sort((a, b) => rank(a) - rank(b) || collator.compare(a, b));
  reply({ type: "values", id, result: { values: sorted, truncated } });
}

async function queryTable(id: number, { sort, filters }: TableQuery) {
  if (!complete || !delimiter) return;
  requested = id;
  const tests = tableTests(filters);
  let result: Uint32Array | undefined;
  if (sort || tests.length) {
    const matches = new Uint32Array(entries - 1);
    const keys: (string | number)[] = [];
    let count = 1;
    for await (const { start, rows } of tableBatches()) {
      if (id !== requested) return;
      for (const [offset, row] of rows.entries()) {
        if (!tests.every((test) => test(row))) continue;
        matches[count++] = start + offset;
        if (sort) keys[start + offset] = sortKey(row[sort.column] ?? "");
      }
    }
    result = matches.subarray(0, count);
    if (sort) {
      const sign = sort.direction === "ascending" ? 1 : -1;
      const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
      result.subarray(1).sort((a, b) => {
        const x = keys[a]!,
          y = keys[b]!;
        if (x === "" || y === "") return Number(x === "") - Number(y === "");
        if (typeof x === "number") return sign * (typeof y === "number" ? x - y : -1);
        return sign * (typeof y === "number" ? 1 : collator.compare(x, y));
      });
    }
  }
  order = result;
  revision = id;
  await page(0, true);
}

async function page(index: number, changed = false) {
  const id = revision;
  const start = index * PREVIEW_PAGE_ROWS;
  const count = order?.length ?? entries - 1;
  const end = Math.min(count, start + PREVIEW_PAGE_ROWS);
  if (start >= end) return;
  if (!complete) wantedPages.add(index);
  const as = encoding;
  let rows: string[][];
  const rowIds = order ? Array.from(order.subarray(start, end)) : undefined;
  if (rowIds) {
    rows = await Promise.all(
      Array.from(rowIds, async (row) => records(await read(at(row), at(row + 1)), 1)[0] ?? [""]),
    );
  } else {
    const text = await read(at(start), at(end), as);
    if (as !== encoding) return page(index);
    rows = delimiter
      ? records(text, PREVIEW_PAGE_ROWS)
      : text
          .replace(/\r?\n$|\r$/, "")
          .split(/\r\n|\n|\r/)
          .map((line) => [line]);
  }
  reply({
    type: "page",
    index,
    rows,
    ...(rowIds ? { rowIds } : {}),
    revision: id,
    ...(changed ? { viewCount: count } : {}),
  });
}

async function copyView(rows: Uint32Array) {
  const source = new Uint8Array(await new Blob(chunks.map((chunk) => chunk.blob)).arrayBuffer());
  const buffer = new Uint8Array(size + 1);
  let length = 0;
  for (const row of rows) {
    const record = source.subarray(at(row), at(row + 1));
    buffer.set(record, length);
    length += record.length;
    if (row === entries - 2 && record.at(-1) !== 10 && record.at(-1) !== 13 && row !== rows.at(-1))
      buffer[length++] = 10;
  }
  return new TextDecoder(encoding).decode(buffer.subarray(0, length));
}
async function open(input: Extract<TextPreviewRequest, { type: "open" }>) {
  delimiter = input.delimiter;
  const limit = input.allowLargeFile ? Infinity : LARGE_TEXT_MAX_BYTES;
  if (input.sizeBytes !== undefined && input.sizeBytes > limit)
    throw new PreviewError({ code: "document-too-large", sizeBytes: input.sizeBytes });
  let response =
    input.sizeBytes === 0
      ? new Response(new Blob([]))
      : input.text !== undefined
        ? new Response(new Blob([input.text]))
        : await fetch(input.src!, {
            headers: input.allowLargeFile ? {} : { Range: `bytes=0-${limit}` },
            cache: "no-store",
          });
  if (!response.ok) void response.body?.cancel().catch(() => undefined);
  if (response.status === 416 && response.headers.get("content-range") === "bytes */0") {
    response = new Response(new Blob([]));
  }
  if (response.status === 413) throw new PreviewError({ code: "document-too-large" });
  if (!response.ok || !response.body) throw new PreviewError({ code: "document-unavailable" });
  const total = filePreviewResponseSize(response);
  if (total !== undefined && total > limit) {
    void response.body.cancel().catch(() => undefined);
    throw new PreviewError({ code: "document-too-large", sizeBytes: total });
  }
  const reader = response.body.getReader();
  let state = 0;
  let fieldStart = true;
  let cr = false;
  let rowColumns = 1;
  let first = false;
  const utf8 = new TextDecoder("utf-8", { fatal: true });
  let legacy: ReturnType<typeof createLegacyTextEncodingDetector> | undefined;
  const checkEncoding = async (value?: Uint8Array) => {
    if (legacy) {
      if (value) legacy.push(value);
    } else {
      try {
        utf8.decode(value, { stream: value !== undefined });
        return;
      } catch {
        legacy = createLegacyTextEncodingDetector();
        for (const chunk of chunks) legacy.push(new Uint8Array(await chunk.blob.arrayBuffer()));
      }
    }
    const next = legacy.encoding();
    if (next === encoding) return;
    encoding = next;
    for (const index of wantedPages) await page(index);
  };
  let bom = 0;
  try {
    let prefix: Uint8Array<ArrayBuffer> | undefined;
    if (delimiter === ",") {
      const parts: Uint8Array<ArrayBuffer>[] = [];
      const detector = createCsvPreviewDetector({ stripBom: false });
      const decoder = new TextDecoder();
      let length = 0;
      let detected: "," | ";" | undefined;
      while (length <= 1024 * 1024 && detected === undefined) {
        const next = await reader.read();
        if (next.done) {
          detected = detector.push(decoder.decode()) ?? detector.finish(!input.truncated);
          break;
        }
        parts.push(next.value);
        length += next.value.length;
        detected = detector.push(decoder.decode(next.value, { stream: true }));
      }
      prefix = new Uint8Array(await new Blob(parts).arrayBuffer());
      delimiter = detected ?? detector.finish(false);
    }
    const separator = delimiter?.charCodeAt(0);
    while (true) {
      const next = prefix ? { value: prefix, done: false as const } : await reader.read();
      prefix = undefined;
      if (next.done) break;
      const value = next.value;
      if (size + value.length > limit) throw new PreviewError({ code: "document-too-large" });
      chunks.push({ start: size, blob: new Blob([value]) });
      await checkEncoding(value);
      for (let i = 0; i < value.length; i++) {
        // Past the BOM, check the record limit once per run of ordinary bytes.
        if (!cr && state === 0 && size + i >= 3 && value[i]! > 13) {
          const lastAllowed = at(entries - 1) + MAX_RECORD_BYTES - size;
          if (separator === undefined) {
            while (i < value.length && value[i]! > 13) i++;
          } else {
            const start = i;
            while (i < value.length && value[i]! > 13 && value[i] !== separator && value[i] !== 34)
              i++;
            if (i > start) fieldStart = false;
          }
          if (i - 1 > lastAllowed) throw new PreviewError({ code: "text-line-too-long" });
          if (i === value.length) break;
        }
        const byte = value[i]!;
        const pos = size + i;
        if (pos === bom && byte === [239, 187, 191][pos]) {
          bom++;
          continue;
        }
        // EF or EF BB without the rest of the UTF-8 BOM is the start of the first field's text.
        if (bom > 0 && bom < 3) {
          bom = 3;
          fieldStart = false;
        }
        if (byte === 0) throw new PreviewError({ code: "text-binary" });
        if (pos - at(entries - 1) > MAX_RECORD_BYTES)
          throw new PreviewError({ code: "text-line-too-long" });
        if (cr) {
          cr = false;
          if (byte === 10) {
            set(entries - 1, pos + 1);
            continue;
          }
        }
        if (delimiter) {
          if (state === 1) {
            if (byte === 34) state = 2;
            continue;
          }
          if (state === 2) {
            if (byte === 34) {
              state = 1;
              continue;
            }
            state = 0;
          }
          if (byte === 34 && fieldStart) {
            state = 1;
            fieldStart = false;
            continue;
          }
          if (byte === separator) {
            rowColumns++;
            fieldStart = true;
            continue;
          }
        }
        if (byte === 10 || byte === 13) {
          if (delimiter && entries === 1 && fieldStart && rowColumns === 1) {
            // Move the table's start offset while retaining the original bytes for Copy.
            set(0, pos + 1);
          } else {
            if (entries > LARGE_TEXT_MAX_ROWS)
              throw new PreviewError({ code: "text-too-many-rows" });
            set(entries++, pos + 1);
            columns = Math.max(columns, rowColumns);
          }
          rowColumns = 1;
          fieldStart = true;
          cr = byte === 13;
        } else fieldStart = false;
      }
      size += value.length;
      if (!first && entries > 1) {
        meta();
        await page(0);
        first = true;
      }
    }
    await checkEncoding();
    if (total !== undefined && size !== total)
      throw new PreviewError({ code: "text-download-incomplete" });
    if (size > at(entries - 1)) {
      if (size - at(entries - 1) > MAX_RECORD_BYTES)
        throw new PreviewError({ code: "text-line-too-long" });
      if (entries > LARGE_TEXT_MAX_ROWS) throw new PreviewError({ code: "text-too-many-rows" });
      set(entries++, size);
      columns = Math.max(columns, rowColumns);
    }
    complete = true;
    meta();
    await page(0);
  } finally {
    void reader.cancel().catch(() => undefined);
  }
}
self.addEventListener("message", (event: MessageEvent<TextPreviewRequest>) => {
  const input = event.data;
  if (input.type === "cancelValues") {
    if (valuesRequest === input.id) valuesRequest = undefined;
    return;
  }
  if (input.type === "values") {
    void columnValues(input).catch(() => reply({ type: "values", id: input.id, result: null }));
    return;
  }
  void (
    input.type === "open"
      ? open(input)
      : input.type === "page"
        ? page(input.index)
        : input.type === "query"
          ? queryTable(input.revision, input.query)
          : complete
            ? (input.view && order ? copyView(order) : read(0, size)).then((text) =>
                reply({ type: "copy", text }),
              )
            : Promise.reject(new PreviewError({ code: "text-copy-before-loaded" }))
  ).catch((cause: unknown) =>
    reply({
      type: "error",
      operation: input.type,
      ...previewFailure(cause, "read-failed"),
    }),
  );
});
