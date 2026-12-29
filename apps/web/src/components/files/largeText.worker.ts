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
  matchesTableSelection,
  PREVIEW_PAGE_ROWS,
  type TableQuery,
  type TextPreviewRequest,
  type TextPreviewResult,
} from "./largeTextProtocol";
import { PreviewError, previewFailure } from "./previewFailure";

const chunks: { start: number; blob: Blob }[] = [];
// The preview byte limit keeps every offset within 32 bits.
const offsets: Uint32Array[] = [new Uint32Array(65536)];
let entries = 1;
let standaloneCRs = 0;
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
function meta(reader = primary) {
  reader.reply({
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
  offsets[index >>> 16] ??= new Uint32Array(65536);
  offsets[index >>> 16]![index & 65535] = value;
}
function sliceBytes(start: number, end: number) {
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
  return parts.length === 1 ? parts[0]! : new Blob(parts);
}
function recordBlob(row: number) {
  return sliceBytes(at(row), at(row + 1));
}
function decode(bytes: Uint8Array, start: number, as = encoding) {
  try {
    return new TextDecoder(as, { fatal: true, ignoreBOM: start > 0 }).decode(bytes);
  } catch {
    throw new PreviewError({ code: "text-not-utf8" });
  }
}
async function read(start: number, end: number, as = encoding) {
  const bytes = await sliceBytes(start, end).arrayBuffer();
  return decode(new Uint8Array(bytes), start, as);
}
type AscendingGroups = { column: number; ties: Uint8Array; end: number };
// Only completed bytes and row boundaries are shared. Queries and replies belong to one pane.
interface Reader {
  reply: (value: TextPreviewResult) => void;
  revision: number;
  requested: number;
  valuesRequest?: number | undefined;
  order?:
    | {
        rows: Uint32Array;
        filters: string;
        ascending: AscendingGroups | undefined;
      }
    | undefined;
}

const primary: Reader = { reply, revision: 0, requested: 0 };

// Equal keys retain file order and empty values stay last. An in-flight copy may still
// be reading the previous index, so write the reversed groups into a separate array.
function descendingOrder(rows: Uint32Array, { ties, end }: AscendingGroups) {
  const result = rows.slice();
  let write = 1;
  while (end > 1) {
    let start = end - 1;
    while (ties[start >>> 3]! & (1 << (start & 7))) start--;
    for (let i = start; i < end; i++) result[write++] = rows[i]!;
    end = start;
  }
  return result;
}

function records(text: string, rowCount: number, maxColumns = LARGE_TEXT_MAX_COLUMNS) {
  // The index already counts whole records, including interior blank lines. Limit the
  // split so the final line break doesn't manufacture a row at the end of a batch.
  if (text && !text.includes('"')) {
    return text.split(/\r\n?|\n/, rowCount).map((line) => line.split(delimiter!, maxColumns));
  }
  return parseDelimitedPreview(text, delimiter!, {
    maxRows: rowCount,
    maxColumns,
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
      if ("rules" in filter) {
        const toggled = new Set(filter.toggled);
        return (row: string[]) =>
          matchesTableSelection(filter.rules, toggled, filterValue(row[column] ?? ""));
      }
      const selected = new Set(filter);
      return (row: string[]) => selected.has(filterValue(row[column] ?? ""));
    });
}

const TABLE_BATCH_ROWS = 1024;

function isSparse(rows: Uint32Array) {
  return (rows.length - 1) * TABLE_BATCH_ROWS < (entries - 2) * PREVIEW_PAGE_ROWS;
}

function queryWidth(filters: TableQuery["filters"], column = 0) {
  return Math.min(
    LARGE_TEXT_MAX_COLUMNS,
    1 + Math.max(column, ...Object.keys(filters).map(Number)),
  );
}

async function* tableBatches(maxColumns: number, selected?: Uint32Array) {
  // Selected rows arrive in file order. Read each bounded span once instead of
  // building a separate Blob for every scattered hit.
  const count = selected?.length ?? entries - 1;
  const rowId = (index: number) => selected?.[index] ?? index;
  for (let start = 1; start < count;) {
    const first = rowId(start);
    const base = at(first);
    let end = start + 1;
    while (
      end < count &&
      end - start < TABLE_BATCH_ROWS &&
      at(rowId(end) + 1) - base <= MAX_RECORD_BYTES
    )
      end++;
    const last = rowId(end - 1);
    const limit = at(last + 1);
    if (last - first + 1 === end - start) {
      yield { start, rows: records(await read(base, limit), end - start, maxColumns) };
    } else {
      const data = await sliceBytes(base, limit).arrayBuffer();
      const rows: string[][] = [];
      for (let i = start; i < end; i++) {
        const row = rowId(i);
        const pos = at(row);
        const bytes = new Uint8Array(data, pos - base, at(row + 1) - pos);
        rows.push(records(decode(bytes, pos), 1, maxColumns)[0] ?? [""]);
      }
      yield { start, rows };
    }
    start = end;
  }
}

async function columnValues(
  reader: Reader,
  { id, column, search, filters }: Extract<TextPreviewRequest, { type: "values" }>,
) {
  reader.valuesRequest = id;
  // A column's own filter must never hide options. Truncation follows file order.
  const { order } = reader;
  const selected =
    order &&
    filters[column] === undefined &&
    isSparse(order.rows) &&
    order.filters === JSON.stringify(filters)
      ? order.rows.slice().sort()
      : undefined;
  const tests = selected ? [] : tableTests(filters, column);
  const term = search.toLowerCase();
  const includeBlank = term === "";
  const includeNull = "null".includes(term);
  const values = new Set<string>();
  let truncated = false;
  let chars = 0;
  for await (const { rows } of tableBatches(queryWidth(filters, column), selected)) {
    if (reader.valuesRequest !== id) return;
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
    if (truncated && (!includeBlank || values.has("")) && (!includeNull || values.has("NULL")))
      break;
  }
  const collator = new Intl.Collator(undefined, { numeric: true });
  const rank = (value: string) => (value === "" ? 0 : value === "NULL" ? 1 : 2);
  const sorted = [...values].sort((a, b) => rank(a) - rank(b) || collator.compare(a, b));
  reader.reply({ type: "values", id, result: { values: sorted, truncated } });
}

function sortRows(
  rows: Uint32Array,
  keys: readonly (string | number)[],
  sort: NonNullable<TableQuery["sort"]>,
): AscendingGroups | undefined {
  const sign = sort.direction === "ascending" ? 1 : -1;
  const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
  const compare = (a: number, b: number) => {
    const x = keys[a]!,
      y = keys[b]!;
    if (x === y) return 0;
    if (x === "" || y === "") return Number(x === "") - Number(y === "");
    if (typeof x === "number") return sign * (typeof y === "number" ? x - y : -1);
    return sign * (typeof y === "number" ? 1 : collator.compare(x, y));
  };
  rows.subarray(1).sort(compare);
  if (sort.direction !== "ascending") return;
  // Keep one bit per row for the next header click instead of retaining the sort keys.
  let end = rows.length;
  while (end > 1 && keys[rows[end - 1]!] === "") end--;
  const ties = new Uint8Array(Math.ceil(end / 8));
  for (let i = 2; i < end; i++) {
    if (compare(rows[i - 1]!, rows[i]!) === 0) ties[i >>> 3]! |= 1 << (i & 7);
  }
  return { column: sort.column, ties, end };
}

async function queryTable(reader: Reader, id: number, { sort, filters }: TableQuery) {
  if (!complete || !delimiter) return;
  reader.requested = id;
  const { order } = reader;
  const filterKey = JSON.stringify(filters);
  const previous = order?.filters === filterKey ? order : undefined;
  let result: Uint32Array | undefined;
  let groups: AscendingGroups | undefined;
  if (previous && sort?.direction === "descending" && previous.ascending?.column === sort.column) {
    result = descendingOrder(previous.rows, previous.ascending);
  } else if (!sort && !Object.keys(filters).length) {
    result = undefined;
  } else if (previous && (!sort || isSparse(previous.rows))) {
    // Start in file order for ties. Sparse results need fewer page reads than a full scan.
    result = previous.rows.slice().sort();
    if (sort && result.length > 2) {
      const keys: (string | number)[] = [];
      for await (const { start, rows } of tableBatches(sort.column + 1, result)) {
        if (id !== reader.requested) return;
        for (const [index, row] of rows.entries()) {
          keys[result[start + index]!] = sortKey(row[sort.column] ?? "");
        }
      }
      groups = sortRows(result, keys, sort);
    }
  } else {
    const tests = tableTests(filters);
    const matches = new Uint32Array(entries - 1);
    const keys: (string | number)[] = [];
    let count = 1;
    for await (const { start, rows } of tableBatches(queryWidth(filters, sort?.column))) {
      if (id !== reader.requested) return;
      for (const [offset, row] of rows.entries()) {
        if (!tests.every((test) => test(row))) continue;
        matches[count++] = start + offset;
        if (sort) keys[start + offset] = sortKey(row[sort.column] ?? "");
      }
    }
    // A subarray would keep the entire file's row index alive for a handful of hits.
    result = count * 2 < matches.length ? matches.slice(0, count) : matches.subarray(0, count);
    if (sort) groups = sortRows(result, keys, sort);
  }
  reader.order = result ? { rows: result, filters: filterKey, ascending: groups } : undefined;
  reader.revision = id;
  await page(0, reader, true);
}

async function indexedRows(rowIds: number[]) {
  const first = rowIds[0]!;
  const last = rowIds[rowIds.length - 1]!;
  const step = last < first ? -1 : 1;
  if (rowIds.every((row, index) => row === first + index * step)) {
    const text = await read(at(Math.min(first, last)), at(Math.max(first, last) + 1));
    const rows = records(text, rowIds.length);
    return step === 1 ? rows : rows.reverse();
  }
  // Parse at the original boundaries: sorting can move an unterminated row into the
  // middle or put a lone CR next to a blank LF record.
  const parts = rowIds.map(recordBlob);
  const bytes = await new Blob(parts).arrayBuffer();
  let offset = 0;
  return rowIds.map((row, index) => {
    const record = new Uint8Array(bytes, offset, parts[index]!.size);
    offset += record.length;
    return records(decode(record, at(row)), 1)[0] ?? [""];
  });
}

async function page(index: number, reader = primary, changed = false) {
  const { revision: id, order } = reader;
  const start = index * PREVIEW_PAGE_ROWS;
  const count = order?.rows.length ?? entries - 1;
  const end = Math.min(count, start + PREVIEW_PAGE_ROWS);
  if (start >= end) return;
  if (!complete) wantedPages.add(index);
  const as = encoding;
  let rows: string[][];
  const rowIds = order ? Array.from(order.rows.subarray(start, end)) : undefined;
  if (rowIds) {
    rows = await indexedRows(rowIds);
  } else {
    const text = await read(at(start), at(end), as);
    if (as !== encoding) return page(index, reader);
    rows = delimiter
      ? records(text, end - start)
      : text
          .replace(/\r?\n$|\r$/, "")
          .split(/\r\n|\n|\r/)
          .map((line) => [line]);
  }
  reader.reply({
    type: "page",
    index,
    rows,
    ...(rowIds ? { rowIds } : {}),
    revision: id,
    ...(changed ? { viewCount: count } : {}),
  });
}

function selectedRuns(rows: Uint32Array) {
  if (rows.length === entries - 1) return null;
  const starts = [0];
  for (let i = 1; i < rows.length; i++) {
    if (rows[i] === rows[i - 1]! + 1) continue;
    // A scattered sort can have one run per row. Bound the number of Blob slices.
    if (starts.length === PREVIEW_PAGE_ROWS) return null;
    starts.push(i);
  }
  return starts.map((start, index) => {
    const last = (starts[index + 1] ?? rows.length) - 1;
    return sliceBytes(at(rows[start]!), at(rows[last]! + 1));
  });
}

async function copyView(rows: Uint32Array) {
  const compact = selectedRuns(rows);
  const source = new Uint8Array(
    await (compact ? new Blob(compact) : sliceBytes(0, size)).arrayBuffer(),
  );
  // The final record can end in a lone CR or have no separator at all.
  if (compact && !standaloneCRs && !rows.subarray(0, -1).includes(entries - 2))
    return new TextDecoder(encoding).decode(source);
  const buffer = new Uint8Array(source.length + Math.min(rows.length, standaloneCRs + 1));
  let offset = 0;
  let length = 0;
  for (const row of rows) {
    const start = compact ? offset : at(row);
    const end = compact ? offset + at(row + 1) - at(row) : at(row + 1);
    const record = source.subarray(start, end);
    offset = end;
    // A newly adjacent CR and blank LF record would otherwise parse as one CRLF.
    if (record[0] === 10 && buffer[length - 1] === 13) buffer[length++] = 10;
    buffer.set(record, length);
    length += record.length;
    if (row === entries - 2 && record.at(-1) !== 10 && record.at(-1) !== 13 && row !== rows.at(-1))
      buffer[length++] = 10;
  }
  return new TextDecoder(encoding).decode(buffer.subarray(0, length));
}
async function open(input: Extract<TextPreviewRequest, { type: "open" }>) {
  delimiter = input.delimiter;
  const limit = LARGE_TEXT_MAX_BYTES;
  if (input.sizeBytes !== undefined && input.sizeBytes > limit)
    throw new PreviewError({ code: "document-too-large", sizeBytes: input.sizeBytes });
  let response =
    input.sizeBytes === 0
      ? new Response(new Blob([]))
      : input.text !== undefined
        ? new Response(new Blob([input.text]))
        : await fetch(input.src!, {
            headers: { Range: `bytes=0-${limit}` },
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
  let firstPageRows = 0;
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
          standaloneCRs++;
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
      if (!firstPageRows && entries > 1) {
        firstPageRows = Math.min(entries - 1, PREVIEW_PAGE_ROWS);
        await page(0);
        meta();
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
    if (firstPageRows < Math.min(entries - 1, PREVIEW_PAGE_ROWS)) await page(0);
    wantedPages.clear();
    meta();
  } finally {
    void reader.cancel().catch(() => undefined);
  }
}
type ReaderRequest = Exclude<TextPreviewRequest, { type: "open" | "attach" }>;

function handle(reader: Reader, input: ReaderRequest) {
  if (input.type === "release") {
    reader.requested = -1;
    reader.valuesRequest = undefined;
    reader.order = undefined;
    return;
  }
  const { reply, order } = reader;
  if (input.type === "cancelValues") {
    if (reader.valuesRequest === input.id) reader.valuesRequest = undefined;
    return;
  }
  if (input.type === "values") {
    void columnValues(reader, input).catch(() =>
      reply({ type: "values", id: input.id, result: null }),
    );
    return;
  }
  void (
    input.type === "page"
      ? page(input.index, reader)
      : input.type === "query"
        ? queryTable(reader, input.revision, input.query)
        : complete
          ? (input.view && order ? copyView(order.rows) : read(0, size)).then((text) =>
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
}

let indexing: Promise<void>;
async function attach(port: MessagePort) {
  const pane: Reader = { reply: (result) => port.postMessage(result), revision: 0, requested: 0 };
  try {
    // The port queues requests until the final encoding and all row boundaries are known.
    await indexing;
    await page(0, pane);
    meta(pane);
    port.onmessage = (event: MessageEvent<ReaderRequest>) => {
      handle(pane, event.data);
      if (event.data.type === "release") port.close();
    };
  } catch (cause) {
    pane.reply({ type: "error", operation: "open", ...previewFailure(cause, "read-failed") });
    port.close();
  }
}

self.addEventListener("message", ({ data }: MessageEvent<TextPreviewRequest>) => {
  if (data.type === "open") {
    indexing = open(data);
    void indexing.catch((cause: unknown) =>
      reply({ type: "error", operation: "open", ...previewFailure(cause, "read-failed") }),
    );
  } else if (data.type === "attach") void attach(data.port);
  else handle(primary, data);
});
