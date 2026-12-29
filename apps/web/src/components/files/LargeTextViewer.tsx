import { msg, T, useGT, useMessages, plural, part } from "gt-react";
import {
  useEffectEvent,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
  type RefObject,
} from "react";
import { PinIcon, RotateCcwIcon } from "lucide-react";
import { filePreviewResponseSize } from "@t3tools/client-runtime/file-preview";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import { toastManager } from "~/components/ui/toast";

import { useFormattingLocale } from "~/i18n/I18nProvider";
import { Spinner } from "~/components/ui/spinner";
import { useSharedTooltip } from "~/components/ui/shared-tooltip";
import { parseDelimitedPreview } from "@t3tools/shared/delimitedPreview";
import { formatAttachmentSize } from "@t3tools/client-runtime/state/attachments";
import { useOwnerWindow } from "~/lib/ownerWindow";
import { useStableCallback } from "~/hooks/useStableCallback";
import { useClientSettings } from "~/hooks/useSettings";
import {
  FILE_PREVIEW_TOOLBAR_CLASS,
  FileSurfaceAction,
  FileSizeNotice,
  FileSurfaceFailure,
  FileSurfaceLoading,
  FileSurfaceNotice,
} from "./fileSurfaceChrome";
import {
  LARGE_TEXT_MAX_BYTES,
  LARGE_TEXT_MAX_COLUMNS,
  PREVIEW_PAGE_ROWS,
  emptyTableQuery,
  type TableQuery,
  type ColumnValues,
  type TextPreviewRequest,
  type TextPreviewResult,
} from "./largeTextProtocol";
import { previewFailureText } from "./previewFailureMessages";
import { emptyTableLayout, type TableControls } from "./TableHeader";
import VirtualTablePreview from "./VirtualTablePreview";

const FIRST_SCREEN_BYTES = 16 * 1024;
const PREFIX_WAIT_MS = 1_000;

function firstScreen(text: string, delimiter: "," | "\t" | null, complete: boolean) {
  if (!text || text.includes("\0")) return [];
  const limit = PREVIEW_PAGE_ROWS * 2;
  if (!delimiter) {
    const lines = text.split(/\r\n|\n|\r/, limit + 1);
    if (!complete || lines.at(-1) === "") lines.pop();
    return lines.slice(0, limit).map((line) => [line]);
  }
  const { rows, truncated } = parseDelimitedPreview(text, delimiter, {
    maxRows: limit + 1,
    maxColumns: LARGE_TEXT_MAX_COLUMNS + 1,
    maxCellLength: FIRST_SCREEN_BYTES,
    inputComplete: complete,
  });
  // The parser consumes record terminators, but a trailing newline inside an open quote
  // still belongs to an incomplete field.
  if (!complete && (truncated || !/[\r\n]$/.test(text))) rows.pop();
  return rows.slice(0, limit);
}

type TablePage = Pick<Extract<TextPreviewResult, { type: "page" }>, "rows" | "rowIds">;
type Meta = Extract<TextPreviewResult, { type: "meta" }>;

function firstScreenState(text: string, delimiter: "," | "\t" | null, complete: boolean) {
  const rows = firstScreen(text, delimiter, complete);
  if (!rows.length) return null;
  const widest = rows.reduce((max, row) => Math.max(max, row.length), 1);
  return {
    pages: new Map<number, TablePage>(
      [0, PREVIEW_PAGE_ROWS]
        .filter((start) => start < rows.length)
        .map((start) => [
          start / PREVIEW_PAGE_ROWS,
          { rows: rows.slice(start, start + PREVIEW_PAGE_ROWS) },
        ]),
    ),
    meta: {
      type: "meta",
      count: rows.length,
      columns: Math.min(LARGE_TEXT_MAX_COLUMNS, widest),
      columnsTruncated: widest > LARGE_TEXT_MAX_COLUMNS,
      complete: false,
    } satisfies Meta as Meta,
  };
}

// Reopening a recent file paints its first screen at once while the worker indexes it again.
const recentFirstScreens = new Map<string, { text: string; complete: boolean }>();

function rememberFirstScreen(src: string, text: string, complete: boolean) {
  recentFirstScreens.delete(src);
  recentFirstScreens.set(src, { text, complete });
  if (recentFirstScreens.size > 32)
    recentFirstScreens.delete(recentFirstScreens.keys().next().value!);
}

// Workspace URLs include the environment, file revision and explicit refresh. Keep the
// in-flight read and its index only while a pane still owns them.
const indexedFiles = new Map<string, { worker: Worker; readers: number }>();
type PreviewChannel = Pick<MessagePort, "postMessage" | "addEventListener" | "removeEventListener">;

function openPreviewChannel(
  input: Extract<TextPreviewRequest, { type: "open" }>,
  workspace: boolean,
  signal: AbortSignal,
  receive: (result: TextPreviewResult, engine: PreviewChannel) => void,
  fail: () => void,
) {
  const key =
    workspace && input.src && input.text === undefined
      ? JSON.stringify([input.src, input.delimiter, input.sizeBytes])
      : null;
  const existing = key ? indexedFiles.get(key) : undefined;
  const source = existing ?? {
    worker: new Worker(new URL("./largeText.worker.ts", import.meta.url), { type: "module" }),
    readers: 0,
  };
  if (key && !existing) indexedFiles.set(key, source);
  source.readers++;
  const channel = existing ? new MessageChannel() : null;
  const engine: PreviewChannel = channel?.port1 ?? source.worker;
  const forget = () => {
    if (key && indexedFiles.get(key) === source) indexedFiles.delete(key);
  };
  signal.addEventListener("abort", () => {
    if (--source.readers === 0) {
      forget();
      source.worker.terminate();
    } else engine.postMessage({ type: "release" }, []);
    channel?.port1.close();
  });
  engine.addEventListener(
    "message",
    (event: MessageEvent<TextPreviewResult>) => {
      const result = event.data;
      if (result.type === "error" && result.operation === "open") forget();
      receive(result, engine);
    },
    { signal },
  );
  source.worker.addEventListener(
    "error",
    () => {
      forget();
      fail();
    },
    { signal },
  );
  if (channel) {
    channel.port1.start();
    source.worker.postMessage({ type: "attach", port: channel.port2 }, [channel.port2]);
  } else engine.postMessage(input, []);
  return engine;
}

function PreviewCounts({
  meta,
  shown,
  table,
  showSize,
}: {
  readonly meta: Meta;
  readonly shown: number;
  readonly table: boolean;
  readonly showSize: boolean;
}) {
  const gt = useGT();
  const locale = useFormattingLocale();
  const messages = useMessages();
  const countFormat = new Intl.NumberFormat(locale);
  const rowCount = Math.max(0, meta.count - 1);
  const columnCount = meta.count ? meta.columns : 0;
  const formatted = countFormat.format(table ? rowCount : meta.count);
  const columns = table ? countFormat.format(columnCount) : "";
  const total = table
    ? `${gt`${plural(
        { count: rowCount },
        {
          one: part`${{ formatted }} row`,
          other: part`${{ formatted }} rows`,
        },
      )}`} · ${gt`${plural(
        { count: columnCount },
        {
          one: part`${{ formatted: columns }} column`,
          other: part`${{ formatted: columns }} columns`,
        },
      )}`}`
    : gt`${plural(
        { count: meta.count },
        {
          one: part`${{ formatted }} line`,
          other: part`${{ formatted }} lines`,
        },
      )}`;
  const visible = shown < meta.count ? countFormat.format(shown - 1) + " / " : "";
  const size =
    showSize && meta.sizeBytes !== undefined
      ? ` · ${meta.sizeBytes === 0 ? gt`0 bytes` : formatAttachmentSize(meta.sizeBytes, messages, locale)}`
      : "";
  const label = visible + total + size;
  const tooltip = useSharedTooltip({ render: () => label, contentKey: label });
  return (
    <span
      className="min-w-0 flex-1 truncate tabular-nums"
      {...tooltip}
      onPointerEnter={(event) => {
        const node = event.currentTarget;
        if (node.scrollWidth > node.clientWidth) tooltip?.onPointerEnter(event);
      }}
    >
      {label}
    </span>
  );
}

export default function LargeTextViewer(props: {
  readonly name: string;
  readonly sheet?: boolean;
  readonly src?: string;
  /** A workspace read can supply the first screen, but never the full file for Copy. */
  readonly preview?: string;
  readonly text?: string;
  readonly truncated?: boolean;
  readonly sizeBytes?: number;
  readonly onRetry?: () => void;
  readonly copyContents?: RefObject<(() => Promise<string>) | null>;
  readonly delimiter: "," | "\t" | null;
  readonly revealLine?: number | null;
  readonly revealRequestId?: number;
  /** A preview's own wrap toggle; omitted follows the word wrap setting. */
  readonly wordWrap?: boolean;
}) {
  const gt = useGT();
  const owner = useOwnerWindow();
  const messages = useMessages();
  const readMessages = useEffectEvent(() => messages);
  const [initial] = useState(() => {
    if (!props.src || props.sizeBytes === 0 || (props.sizeBytes ?? 0) > LARGE_TEXT_MAX_BYTES)
      return null;
    const prefix = props.preview
      ? { text: props.preview.slice(0, FIRST_SCREEN_BYTES), complete: false }
      : recentFirstScreens.get(props.src);
    return prefix
      ? {
          src: props.src,
          delimiter: props.delimiter,
          screen: firstScreenState(prefix.text, props.delimiter, prefix.complete),
        }
      : null;
  });
  const [meta, setMeta] = useState<Meta | null>(initial?.screen?.meta ?? null);
  const [query, setQuery] = useState(emptyTableQuery);
  const [view, setView] = useState<{ revision: number; count: number }>();
  const [busy, setBusy] = useState(false);
  const [pinned, setPinned] = useState(false);
  const [layout, setLayout] = useState(emptyTableLayout);
  const valueRequest = useRef(0);
  const revision = useRef(0);
  const [pages, setPages] = useState(initial?.screen?.pages ?? new Map<number, TablePage>());
  const [error, setError] = useState<Extract<TextPreviewResult, { type: "error" }> | null>(null);
  const workspace = props.preview !== undefined;
  const worker = useRef<PreviewChannel | null>(null);
  const workerReady = useRef(false);
  const clipboardSession = useRef<{ writing: boolean; staged?: string }>({ writing: false });
  const copyPending = useRef<{
    waitingForIndex: boolean;
    resolve: (text: string) => void;
    reject: (cause: Error) => void;
  } | null>(null);
  const pending = useRef(new Map<number, "prefix" | "visible" | "hidden">());
  const defaultWordWrap = useClientSettings((settings) => settings.wordWrap);
  const wordWrap = props.wordWrap ?? defaultWordWrap;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Own the prefix fetch and indexing worker, cancelling requests and pending copies when the source changes or unmounts.
  useEffect(() => {
    // oxlint-disable-next-line react/set-state-in-effect -- A replacement source must discard the previous worker's error and pages.
    setError(null);
    const cached = props.src === undefined ? undefined : recentFirstScreens.get(props.src);
    const sameSource =
      initial &&
      props.sizeBytes !== 0 &&
      initial.src === props.src &&
      initial.delimiter === props.delimiter;
    const restored = sameSource
      ? initial.screen
      : cached && props.sizeBytes !== 0
        ? firstScreenState(cached.text, props.delimiter, cached.complete)
        : null;
    setMeta(restored?.meta ?? null);
    revision.current = 0;
    setQuery(emptyTableQuery);
    setBusy(false);
    setView(undefined);
    setPinned(false);
    setLayout(emptyTableLayout);
    setPages(restored?.pages ?? new Map());
    if ((props.sizeBytes ?? 0) > LARGE_TEXT_MAX_BYTES) return;
    const controller = new AbortController();
    let indexed = false;
    let prefetched = !!restored;
    const paintFirstScreen = (text: string, complete: boolean) => {
      if (indexed || controller.signal.aborted) return;
      const screen = firstScreenState(text, props.delimiter, complete);
      if (!screen) return;
      prefetched = true;
      setPages(screen.pages);
      setMeta(screen.meta);
    };
    let workerStarted = false;
    let completeFile: Blob | undefined;
    let frame: number | undefined;
    let prefixTimer: ReturnType<typeof setTimeout> | undefined;
    const startWorker = () => {
      clearTimeout(prefixTimer);
      if (workerStarted || controller.signal.aborted) return;
      workerStarted = true;
      worker.current = openPreviewChannel(
        {
          type: "open",
          src: props.src,
          text: props.text ?? completeFile,
          truncated: props.truncated,
          sizeBytes: props.sizeBytes,
          delimiter: props.delimiter,
        },
        workspace,
        controller.signal,
        (result, engine) => {
          if (result.type === "copy") {
            copyPending.current?.resolve(result.text);
            copyPending.current = null;
          } else if (result.type === "error") {
            copyPending.current?.reject(new Error(previewFailureText(result, readMessages())));
            copyPending.current = null;
            if (result.operation !== "copy") setError(result);
          } else if (result.type === "meta") {
            indexed = true;
            if (result.complete && !workerReady.current) {
              workerReady.current = true;
              if (copyPending.current?.waitingForIndex) engine.postMessage({ type: "copy" }, []);
            }
            if (prefetched && result.count > PREVIEW_PAGE_ROWS) {
              // The worker publishes page zero before metadata. Refresh only the second prefix page.
              prefetched = false;
              pending.current.set(1, "prefix");
              engine.postMessage({ type: "page", index: 1 }, []);
            }
            setMeta(result);
          } else if (result.type === "page") {
            if (result.revision !== revision.current) return;
            if (result.viewCount !== undefined) {
              pending.current.clear();
              setView({ revision: result.revision, count: result.viewCount });
              setPages(new Map([[0, result]]));
              setBusy(false);
              return;
            }
            const status = pending.current.get(result.index);
            pending.current.delete(result.index);
            // Late replies from a scrollbar drag must not evict the current viewport.
            if (status === "hidden") return;
            setPages((old) => {
              const previous = old.get(result.index)?.rows;
              if (
                previous?.length === result.rows.length &&
                previous.every(
                  (row, index) =>
                    row.length === result.rows[index]!.length &&
                    row.every((cell, column) => cell === result.rows[index]![column]),
                )
              )
                return old;
              const next = new Map(old);
              next.delete(result.index);
              next.set(result.index, result);
              if (next.size > 12) next.delete([...next.keys()].find((key) => key !== 0)!);
              return next;
            });
          }
        },
        () => {
          copyPending.current?.reject(new Error(readMessages()(msg("The text viewer stopped."))));
          copyPending.current = null;
          setError({
            type: "error",
            operation: "open",
            message: readMessages()(
              msg("Could not load the text viewer. Close the file and try again."),
            ),
          });
        },
      );
    };
    const scheduleWorker = () => {
      if (controller.signal.aborted || workerStarted) return;
      if (!prefetched) return startWorker();
      frame = owner.requestAnimationFrame(() => {
        frame = owner.requestAnimationFrame(startWorker);
      });
    };
    // Only this bounded prefix is parsed on the main thread. Indexing the full
    // file and fetching later pages remain in the worker.
    if (props.sizeBytes === 0) {
      startWorker();
    } else if (sameSource || cached) {
      scheduleWorker();
    } else if (props.text !== undefined) {
      paintFirstScreen(
        props.text.slice(0, FIRST_SCREEN_BYTES),
        !props.truncated && props.text.length <= FIRST_SCREEN_BYTES,
      );
      scheduleWorker();
    } else if (props.src) {
      const src = props.src;
      // A stalled prefix must neither hold back the worker nor keep its connection busy.
      const prefix = new AbortController();
      controller.signal.addEventListener("abort", () => prefix.abort(), { once: true });
      prefixTimer = setTimeout(() => {
        prefix.abort();
        startWorker();
      }, PREFIX_WAIT_MS);
      void fetch(src, {
        headers: { Range: `bytes=0-${FIRST_SCREEN_BYTES - 1}` },
        cache: "no-store",
        signal: prefix.signal,
      })
        .then(async (response) => {
          const total = filePreviewResponseSize(response);
          const range = /^bytes 0-(\d+)\/(?:\d+|\*)$/i.exec(
            response.headers.get("content-range") ?? "",
          );
          if (
            response.status !== 206 ||
            !range ||
            Number(range[1]) >= FIRST_SCREEN_BYTES ||
            Number(response.headers.get("content-length")) > FIRST_SCREEN_BYTES
          ) {
            await response.body?.cancel();
            return;
          }
          const blob = await response.blob();
          if (prefix.signal.aborted || blob.size !== Number(range[1]) + 1) return;
          const complete = total === blob.size;
          // A complete range needs no second download. Keep original bytes for legacy encodings.
          if (complete) completeFile = blob;
          const text = await blob.text();
          if (prefix.signal.aborted) return;
          rememberFirstScreen(src, text, complete);
          paintFirstScreen(text, complete);
        })
        .catch(() => {
          // The worker reports authorization, network and format failures.
        })
        .finally(scheduleWorker);
    } else startWorker();
    return () => {
      controller.abort();
      if (frame !== undefined) owner.cancelAnimationFrame(frame);
      clearTimeout(prefixTimer);
      copyPending.current?.reject(new Error(readMessages()(msg("Preview closed."))));
      copyPending.current = null;
      worker.current = null;
      workerReady.current = false;
      clipboardSession.current = { writing: false };
      pending.current.clear();
    };
  }, [
    initial,
    owner,
    props.src,
    props.text,
    workspace,
    props.truncated,
    props.delimiter,
    props.sizeBytes,
  ]);
  const loadPage = useStableCallback((page: number) => {
    const requests = pending.current;
    if (page === 0 || requests.get(page) === "prefix" || !worker.current) return;
    if (!requests.has(page)) worker.current.postMessage({ type: "page", index: page }, []);
    requests.set(page, "visible");
    return () => {
      if (requests.get(page) === "visible") requests.set(page, "hidden");
    };
  });
  const loadValues: TableControls["loadValues"] = useStableCallback(
    (column: number, search: string, receive: (result: ColumnValues | null) => void) => {
      const engine = worker.current;
      if (!engine) return;
      const id = ++valueRequest.current;
      const handle = (event: MessageEvent<TextPreviewResult>) => {
        const reply = event.data;
        if (reply.type === "values" && reply.id === id) receive(reply.result);
      };
      engine.addEventListener("message", handle);
      engine.postMessage({ type: "values", id, column, search, filters: query.filters }, []);
      return () => {
        engine.removeEventListener("message", handle);
        engine.postMessage({ type: "cancelValues", id }, []);
      };
    },
  );
  const onQuery = (query: TableQuery) => {
    if (!workerReady.current) return;
    clipboardSession.current = { writing: false };
    setQuery(query);
    setBusy(true);
    worker.current?.postMessage({ type: "query", revision: ++revision.current, query });
  };
  const active = !!query.sort || Object.keys(query.filters).length > 0;
  const layoutChanged =
    layout.order?.some((source, position) => source !== position) ||
    Object.keys(layout.widths).length > 0 ||
    Object.keys(layout.heights).length > 0;
  const readContents = (copyView: boolean) =>
    new Promise<string>((resolve, reject) => {
      if (error || (props.sizeBytes ?? 0) > LARGE_TEXT_MAX_BYTES) {
        reject(new Error(messages(msg("The file is unavailable."))));
        return;
      }
      if (copyPending.current) {
        reject(new Error(messages(msg("Another copy is in progress."))));
        return;
      }
      const waitingForIndex = !workerReady.current;
      copyPending.current = { resolve, reject, waitingForIndex };
      if (!waitingForIndex)
        worker.current?.postMessage({ type: "copy", view: copyView && active }, []);
    });
  useImperativeHandle(props.copyContents, () => () => readContents(false), [readContents]);
  const copyAll = async (clipboard: DataTransfer) => {
    if (busy) return;
    const session = clipboardSession.current;
    const available = (active ? undefined : props.text) ?? session.staged;
    if (available !== undefined) {
      clipboard.setData("text/plain", available);
      delete session.staged;
      return;
    }
    if (session.writing || copyPending.current) {
      toastManager.add({ type: "info", title: messages(msg("Another copy is in progress.")) });
      return;
    }

    session.writing = true;
    try {
      const text = readContents(true);
      const target = owner.navigator.clipboard;
      if (target?.write && typeof ClipboardItem !== "undefined") {
        // Start the write within the copy gesture while the worker reads the full file.
        const data = text.then((value) => new Blob([value], { type: "text/plain" }));
        void data.catch(() => undefined);
        try {
          await target.write([new ClipboardItem({ "text/plain": data })]);
          session.writing = false;
          return;
        } catch {
          // A fresh native copy gesture can write the text if this async write is rejected.
        }
      }
      const staged = await text;
      if (clipboardSession.current === session) {
        session.staged = staged;
        toastManager.add({ type: "info", title: gt`File ready to copy. Press Copy again.` });
      }
    } catch (cause) {
      if (clipboardSession.current === session) {
        toastManager.add({
          type: "error",
          title: gt`Could not copy file`,
          description: thrownErrorMessage(cause, messages) ?? gt`Try again.`,
        });
      }
    }
    session.writing = false;
  };
  if (props.sizeBytes !== undefined && props.sizeBytes > LARGE_TEXT_MAX_BYTES)
    return <FileSizeNotice bytes={props.sizeBytes} limit={LARGE_TEXT_MAX_BYTES} />;
  if (error?.code === "document-too-large")
    return <FileSizeNotice bytes={error.sizeBytes} limit={LARGE_TEXT_MAX_BYTES} />;
  if (error)
    return (
      <FileSurfaceFailure message={previewFailureText(error, messages)} onRetry={props.onRetry} />
    );
  if (!meta || (meta.count > 0 && !pages.has(0))) return <FileSurfaceLoading />;
  const header = props.delimiter ? pages.get(0)?.rows[0] : undefined;
  const count = view?.count ?? meta.count;
  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <div className={FILE_PREVIEW_TOOLBAR_CLASS} role="status">
        {/* A prefix count would understate the size of a file still being indexed. */}
        {meta.complete && (
          <PreviewCounts
            meta={meta}
            shown={count}
            table={!!props.delimiter}
            showSize={!props.sheet}
          />
        )}
        {props.delimiter && meta.complete && meta.count > 0 && meta.columns > 1 && (
          <FileSurfaceAction
            label={gt`Pin first column`}
            pressed={pinned}
            onPress={() => setPinned(!pinned)}
          >
            <PinIcon className="size-3.5" />
          </FileSurfaceAction>
        )}
        {(active || layoutChanged) && (
          <FileSurfaceAction
            label={gt`Reset`}
            onPress={() => {
              setLayout(emptyTableLayout);
              if (active) onQuery(emptyTableQuery);
            }}
          >
            <RotateCcwIcon className="size-3.5" />
          </FileSurfaceAction>
        )}
        {busy && <Spinner size="sm" tone="muted" />}
      </div>
      {!meta.complete ? (
        <div className="pointer-events-none absolute right-4 bottom-3 z-20">
          <Spinner size="md" tone="muted" />
        </div>
      ) : null}
      {meta.columnsTruncated ? (
        <FileSurfaceNotice>
          <T>Showing the first 1,024 columns. Source and Save retain every column.</T>
        </FileSurfaceNotice>
      ) : null}
      {!busy && count === 1 && count < meta.count && (
        <div className="pointer-events-none absolute inset-x-0 top-24 text-center text-xs text-muted-foreground">{gt`No matches found.`}</div>
      )}
      {meta.count > 0 ? (
        <VirtualTablePreview
          name={props.name}
          count={count}
          revision={view?.revision ?? 0}
          controls={
            header && meta.complete
              ? { query, onQuery, pinned, loadValues, layout, setLayout }
              : undefined
          }
          indexing={!meta.complete}
          onCopyAll={copyAll}
          columns={meta.columns}
          header={header}
          source={!props.delimiter}
          singleLineCells={!!props.delimiter && !props.sheet}
          wrap={wordWrap}
          revealLine={meta.complete && !active ? (props.revealLine ?? null) : null}
          revealRequestId={props.revealRequestId ?? 0}
          getRows={(page) => pages.get(page)?.rows}
          getRowId={(index) =>
            pages.get(Math.floor(index / PREVIEW_PAGE_ROWS))?.rowIds?.[index % PREVIEW_PAGE_ROWS] ??
            index
          }
          loadPage={loadPage}
        />
      ) : (
        <div className="flex flex-1 items-center justify-center p-6 text-xs text-muted-foreground">
          <T>This file is empty.</T>
        </div>
      )}
    </div>
  );
}
