import OpenXmlOfficeViewer from "./OpenXmlOfficeViewer";
import { FilePasswordPrompt } from "./FilePasswordPrompt";
/* oxlint-disable react/no-array-index-key -- Spreadsheet rows and columns retain their source positions. */
import type { OfficePreviewKind } from "@t3tools/shared/filePreview";
import { ChevronLeftIcon, ChevronRightIcon } from "lucide-react";
import { msg, T, useGT, useMessages } from "gt-react";
import { useEffectEvent, lazy, Suspense, useContext, useEffect, useRef, useState } from "react";

import { useStableCallback } from "~/hooks/useStableCallback";

import { TableToggle } from "./TableHeader";
import { PreviewPositionKey } from "./previewPosition";

import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "~/components/ui/select";

import {
  FILE_PREVIEW_TOOLBAR_CLASS,
  FileSurfaceAction,
  FileSurfaceFailure,
  FileSurfaceLoading,
  FileSurfaceNotice,
} from "./fileSurfaceChrome";
import {
  officePreviewDownloadLimit,
  type OfficeFileSource,
  type OfficeWorkerKind,
  type OfficeWorkerResult,
} from "./officePreviewProtocol";
import { readBoundedDocument } from "./readBoundedDocument";
import {
  documentDownloadLimit,
  LOCAL_DOCUMENT_HARD_MAX_BYTES,
  LOCAL_OFFICE_STRUCTURED_MAX_BYTES,
} from "./previewSizeGuard";
import { previewDownloadFailure, type PreviewFailure } from "./previewFailure";
import { previewErrorText, previewFailureText } from "./previewFailureMessages";

const EpubViewer = lazy(() => import("./EpubViewer"));
const DocumentPages = lazy(() => import("./DocumentPages"));
const NotebookPreview = lazy(() => import("./NotebookPreview"));

type OfficeContent = Exclude<
  OfficeWorkerResult,
  {
    type: "password" | "error" | "sheet-page" | "sheet-copy" | "epub-page";
  }
>;
const LargeTextViewer = lazy(() => import("./LargeTextViewer"));
const VirtualTablePreview = lazy(() => import("./VirtualTablePreview"));

const LegacyOfficeViewer = lazy(() => import("./LegacyOfficeViewer"));

export default function OfficeViewer(
  props: OfficeFileSource & {
    readonly kind: OfficePreviewKind;
  },
) {
  if (props.kind === "doc" || props.kind === "xls" || props.kind === "ppt")
    return <LegacyOfficeViewer {...props} kind={props.kind} />;
  return <OfficeDocument {...props} kind={props.kind} />;
}

function OfficeDocument(props: OfficeFileSource & { readonly kind: OfficeWorkerKind }) {
  const gt = useGT();
  const messages = useMessages();
  const readMessages = useEffectEvent(() => messages);
  const [table, setTable] = useState(false);
  const [content, setContent] = useState<OfficeContent>();
  const [epubPage, setEpubPage] = useState<Extract<
    OfficeWorkerResult,
    { type: "epub-page" }
  > | null>(null);
  const [incorrectPassword, setIncorrectPassword] = useState<boolean | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [downloadTooLarge, setDownloadTooLarge] = useState<PreviewFailure | null>(null);
  const [sheetPages, setSheetPages] = useState(new Map<string, string[][]>());
  const pendingPages = useRef(new Set<string>());
  const [sheetCopy, setSheetCopy] = useState<Extract<
    OfficeWorkerResult,
    { type: "sheet-copy" }
  > | null>(null);
  const workbook = content?.type === "ods" ? content : null;
  const previewDocument = content?.type === "document" ? content : null;
  const count = workbook?.sheets.length ?? previewDocument?.pages.length ?? 0;
  const renderFailed = useStableCallback((cause: unknown) =>
    setError(
      previewErrorText(cause, messages(msg("Could not render this Office document.")), messages),
    ),
  );
  const [fileSize, setFileSize] = useState(props.sizeBytes);
  const [page, setPage] = useState(0);
  const filePositionKey = useContext(PreviewPositionKey);
  const workerRef = useRef<Worker | null>(null);
  const selectedSheet = useRef(0);
  const submitPassword = useRef<((password: string) => void) | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Own the Office fetch, preparation worker, and timeout for this source and release them on cleanup.
  useEffect(() => {
    const controller = new AbortController();
    const worker = new Worker(new URL("./officePreview.worker.ts", import.meta.url), {
      type: "module",
    });
    workerRef.current = worker;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const dispose = () => {
      clearTimeout(timer);
      submitPassword.current = null;
      workerRef.current = null;
      controller.abort();
      worker.terminate();
    };
    const fail = (message: string) => {
      if (controller.signal.aborted) return;
      setError(message);
      dispose();
    };
    const startTimeout = () =>
      setTimeout(
        () =>
          fail(
            readMessages()(msg("This document took too long to preview. Open it in another app.")),
          ),
        30_000,
      );
    const localOrLarge = props.allowLargeFile || props.isLocalFile === true;
    if (!localOrLarge) timer = startTimeout();
    submitPassword.current = (password) => {
      timer = startTimeout();
      worker.postMessage({ type: "unlock", password }, []);
    };
    const openXml = props.kind === "docx" || props.kind === "pptx" || props.kind === "xlsx";
    worker.addEventListener("error", () =>
      fail(
        readMessages()(
          openXml
            ? msg("Could not load the Office viewer.")
            : msg("Could not load the Office viewer. Close the file and try again."),
        ),
      ),
    );
    worker.addEventListener("messageerror", () =>
      fail(readMessages()(msg("Could not read the Office viewer response."))),
    );
    worker.addEventListener("message", ({ data: result }: MessageEvent<OfficeWorkerResult>) => {
      if (controller.signal.aborted) return;
      clearTimeout(timer);
      if (result.type === "password") setIncorrectPassword(result.incorrect);
      else if (result.type === "error") fail(previewFailureText(result, readMessages()));
      else if (result.type === "epub-page") setEpubPage(result);
      else if (result.type === "sheet-copy") {
        setSheetCopy(result);
      } else if (result.type === "sheet-page") {
        const key = `${result.sheet}:${result.index}`;
        pendingPages.current.delete(key);
        setSheetPages((old) => {
          const next = new Map(old);
          next.set(key, result.rows);
          if (next.size > 12) next.delete(next.keys().next().value!);
          return next;
        });
      } else {
        setContent(result);
        if (result.type === "ods")
          worker.postMessage({ type: "sheet-copy", sheet: selectedSheet.current }, []);
        // Only workbooks and e-books fetch more pages from the preparation worker.
        else if (result.type !== "epub") dispose();
      }
    });
    const downloadLimit = documentDownloadLimit(officePreviewDownloadLimit(props.kind), {
      isLocalFile: props.isLocalFile,
      loadAnyway: props.allowLargeFile,
      localLimit:
        props.kind === "ipynb" || props.kind === "rtf"
          ? LOCAL_OFFICE_STRUCTURED_MAX_BYTES
          : LOCAL_DOCUMENT_HARD_MAX_BYTES,
    });
    void readBoundedDocument(props.src, controller.signal, downloadLimit, {
      sizeBytes: props.sizeBytes,
    })
      .then((bytes) => {
        if (!controller.signal.aborted) {
          if (localOrLarge) timer = startTimeout();
          if (props.kind === "epub") setFileSize(bytes.byteLength);
          worker.postMessage({ type: "open", kind: props.kind, bytes }, [bytes]);
        }
      })
      .catch((cause: unknown) => {
        if (controller.signal.aborted) return;
        setDownloadTooLarge(previewDownloadFailure(cause));
        fail(
          previewErrorText(
            cause,
            readMessages()(
              openXml
                ? msg("Could not render this Office document.")
                : msg("Could not read this file."),
            ),
            readMessages(),
          ),
        );
      });
    return dispose;
  }, [props.src, props.kind, props.sizeBytes, props.isLocalFile, props.allowLargeFile]);
  const selectPage = (index: number) => {
    if (workbook && index !== selectedSheet.current) {
      selectedSheet.current = index;
      workerRef.current?.postMessage({ type: "sheet-copy", sheet: index });
    }
    setPage(index);
  };
  const loadEpubPage = useStableCallback((index: number) =>
    workerRef.current?.postMessage({ type: "epub-page", index }),
  );
  if (error && downloadTooLarge)
    return (
      <FileSurfaceFailure
        message={error}
        downloadSize={{ src: props.src, sizeBytes: downloadTooLarge?.sizeBytes }}
        onLoadAnyway={props.allowLargeFile ? undefined : props.onLoadAnyway}
      />
    );
  if (error)
    return (
      <div
        role="alert"
        className="flex min-h-0 flex-1 flex-col items-center justify-center gap-1 px-6 text-center"
      >
        <p className="text-sm font-medium">
          <T>No preview for this file</T>
        </p>
        <p className="max-w-sm text-xs leading-relaxed text-muted-foreground">
          {gt`${{ error }} Save it or open it in another app.`}
        </p>
      </div>
    );
  if (incorrectPassword !== null)
    return (
      <FilePasswordPrompt
        incorrect={incorrectPassword}
        onSubmit={(password) => {
          setIncorrectPassword(null);
          submitPassword.current?.(password);
        }}
      />
    );
  if (!content) return <FileSurfaceLoading />;
  if ("bytes" in content) return <OpenXmlOfficeViewer prepared={content} onError={renderFailed} />;
  if (content.type === "notebook")
    return (
      <Suspense fallback={<FileSurfaceLoading />}>
        <NotebookPreview notebook={content} />
      </Suspense>
    );
  if (content.type === "epub")
    return (
      <Suspense fallback={<FileSurfaceLoading />}>
        <EpubViewer
          name={props.name}
          book={content}
          response={epubPage}
          sizeBytes={fileSize}
          loadPage={loadEpubPage}
        />
      </Suspense>
    );
  const sheet = workbook?.sheets[page];
  const copyText = sheetCopy?.sheet === page ? sheetCopy.text : undefined;
  const documentPage = previewDocument?.pages[page];
  const navigation = workbook ? "sheet" : (previewDocument?.navigation ?? "slide");
  const sheetName = (index: number) =>
    workbook?.sheets[index]?.name ?? gt`Sheet ${{ number: String(index + 1) }}`;
  const pageTitle = (index: number) =>
    previewDocument?.pages[index]?.title ?? gt`Page ${{ number: String(index + 1) }}`;
  const previousLabel = {
    sheet: gt`Previous sheet`,
    page: gt`Previous page`,
    slide: gt`Previous slide`,
  }[navigation];
  const nextLabel = {
    sheet: gt`Next sheet`,
    page: gt`Next page`,
    slide: gt`Next slide`,
  }[navigation];
  const pageButtons =
    count > 1 ? (
      <>
        <FileSurfaceAction
          label={previousLabel}
          disabled={page === 0}
          onPress={() => selectPage(page - 1)}
        >
          <ChevronLeftIcon className="size-3.5" />
        </FileSurfaceAction>
        <FileSurfaceAction
          label={nextLabel}
          disabled={page + 1 === count}
          onPress={() => selectPage(page + 1)}
        >
          <ChevronRightIcon className="size-3.5" />
        </FileSurfaceAction>
      </>
    ) : null;
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {workbook ? (
        <div className={FILE_PREVIEW_TOOLBAR_CLASS}>
          <div className="min-w-0 flex-1">
            <Select
              value={page}
              onValueChange={(value) => {
                if (value !== null) selectPage(value);
              }}
            >
              <SelectTrigger
                aria-label={gt({ context: "noun, spreadsheet sheet picker" })`Sheet`}
                size="xs"
              >
                <SelectValue>{sheet ? sheetName(page) : undefined}</SelectValue>
              </SelectTrigger>
              <SelectPopup>
                {workbook.sheets.map((item, index) => (
                  <SelectItem key={index} value={index}>
                    {item.name ?? sheetName(index)}
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
          </div>
          {pageButtons}
          {sheet && !sheet.truncated && sheet.rowCount > 0 && (
            <TableToggle active={table} onChange={setTable} />
          )}
        </div>
      ) : null}
      {documentPage ? (
        <>
          <Suspense fallback={<FileSurfaceLoading />}>
            <DocumentPages
              html={documentPage.html}
              name={`${props.name}: ${pageTitle(page)}`}
              details={
                navigation === "slide"
                  ? gt`Slide ${{ page: String(page + 1) }} of ${{ count: String(count) }}`
                  : gt`Page ${{ page: String(page + 1) }} of ${{ count: String(count) }}`
              }
              navigation={pageButtons}
            />
          </Suspense>
        </>
      ) : sheet && table && !sheet.truncated && sheet.rowCount > 0 ? (
        copyText === undefined ? (
          <FileSurfaceLoading />
        ) : (
          <LargeTextViewer
            sheet
            key={page}
            name={sheetName(page)}
            delimiter={"\t"}
            text={copyText}
          />
        )
      ) : sheet ? (
        <>
          {sheet.truncated ? (
            <FileSurfaceNotice>
              {props.kind === "ods"
                ? gt`Cell values only. Charts, images, and formatting are not shown. Limited to 500 rows and 50 columns.`
                : gt`Cell values only. Charts, images, and formatting are not shown. Preview limited to 250,000 rows, 1,024 columns, and bounded cell text.`}
            </FileSurfaceNotice>
          ) : null}
          {sheet.rowCount === 0 ? (
            <p className="p-6 text-xs text-muted-foreground">
              {sheet.truncated ? (
                <T>This sheet has values beyond the previewed columns.</T>
              ) : (
                <T>This sheet is empty.</T>
              )}
            </p>
          ) : (
            <PreviewPositionKey
              value={filePositionKey === null ? null : `${filePositionKey}:${page}`}
            >
              <VirtualTablePreview
                key={page}
                name={`${props.name}: ${sheetName(page)}`}
                count={sheet.rowCount}
                columns={sheet.columns}
                rowIndexes={sheet.rowIndexes}
                columnIndexes={sheet.columnIndexes}
                {...(copyText === undefined
                  ? {}
                  : { onCopyAll: (clipboard) => clipboard.setData("text/plain", copyText) })}
                getRows={(index) => (index === 0 ? sheet.rows : sheetPages.get(`${page}:${index}`))}
                loadPage={(index) => {
                  const key = `${page}:${index}`;
                  if (pendingPages.current.has(key)) return;
                  pendingPages.current.add(key);
                  workerRef.current?.postMessage({ type: "sheet-page", sheet: page, index });
                }}
              />
            </PreviewPositionKey>
          )}
        </>
      ) : (
        <FileSurfaceLoading />
      )}
    </div>
  );
}
