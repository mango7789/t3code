import type { DesktopLegacyOfficePreview } from "@t3tools/contracts";
import { toTsv } from "@betteroffice/xlsx/headless";
import { isSignedNumberDisplay } from "./office/sheet-cells";
import { TableToggle } from "./TableHeader";
import LargeTextViewer from "./LargeTextViewer";
import DOMPurify from "dompurify";
import { msg, useGT, useMessages } from "gt-react";
import { MinusIcon, PlusIcon, RotateCcwIcon } from "lucide-react";
import { useEffect, useState } from "react";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "~/components/ui/select";
import { observeResize } from "~/lib/observeResize";
import {
  FILE_PREVIEW_TOOLBAR_CLASS,
  FileSurfaceAction,
  FileSurfaceFailure,
  FileSurfaceLoading,
} from "./fileSurfaceChrome";
import { OFFICE_PREVIEW_MAX_BYTES, type OfficeFileSource } from "./officePreviewProtocol";
import { previewFailureText } from "./previewFailureMessages";
import { isPreviewError, previewDownloadFailure, type PreviewFailure } from "./previewFailure";
import { documentDownloadLimit, LOCAL_DOCUMENT_HARD_MAX_BYTES } from "./previewSizeGuard";
import { readBoundedDocument } from "./readBoundedDocument";

function sheets(files: DesktopLegacyOfficePreview) {
  // Quick Look uses a script to navigate an iframe. Read just its tab index instead.
  if (!files["Preview.html"]?.includes("TabViewItem")) return [];
  const index = DOMPurify.sanitize(files["Preview.html"] ?? "", {
    RETURN_DOM_FRAGMENT: true,
    ALLOWED_TAGS: ["div", "a"],
    ALLOWED_ATTR: ["class", "href"],
  });
  return Array.from(index.querySelectorAll(".TabViewItem"), (tab) => ({
    file: tab.querySelector("a")?.getAttribute("href") ?? "",
    title: tab.querySelector(".TabHeader")?.textContent ?? "",
  })).filter(({ file }) => /^Attachment\d+\.html$/.test(file) && files[file]);
}

// Quick Look emits unitless pixel lengths. A srcdoc frame always uses standards mode.
function pageCss(css: string) {
  return css
    .replaceAll("&nbsp;", " ")
    .replace(
      /\b((?:(?:min-|max-)?(?:width|height)|top|left|right|bottom|font-size|text-indent|(?:padding|margin)(?:-(?:left|right|top|bottom))?)\s*:\s*-?\d+(?:\.\d+)?)(?=\s*(?:[;}]|$))/gi,
      "$1px",
    );
}

function preparePage(files: DesktopLegacyOfficePreview, file: string) {
  const source = files[file] ?? "";
  const doc = DOMPurify.sanitize(source, {
    WHOLE_DOCUMENT: true,
    RETURN_DOM: true,
    ALLOWED_TAGS: [
      "html",
      "head",
      "body",
      "style",
      "link",
      "p",
      "span",
      "b",
      "strong",
      "u",
      "s",
      "div",
      "br",
      "hr",
      "table",
      "col",
      "colgroup",
      "thead",
      "tbody",
      "tfoot",
      "tr",
      "th",
      "td",
      "ol",
      "ul",
      "li",
      "img",
      "sub",
      "sup",
    ],
    ALLOWED_ATTR: [
      "style",
      "class",
      "src",
      "href",
      "alt",
      "colspan",
      "rowspan",
      "width",
      "height",
      "align",
      "valign",
      "dir",
    ],
  });
  if (!(doc instanceof Element)) return null;
  for (const link of doc.querySelectorAll("link")) {
    const name = link.getAttribute("href") ?? "";
    const style = link.ownerDocument.createElement("style");
    style.textContent = /^Attachment\d+\.css$/.test(name)
      ? (files[name] ?? "").replaceAll("<", "")
      : "";
    link.replaceWith(style);
  }
  let remaining = 48 * 1024 * 1024;
  for (const img of doc.querySelectorAll("img")) {
    const data = files[img.getAttribute("src") ?? ""];
    if (
      typeof data !== "string" ||
      !data.startsWith("data:image/") ||
      (remaining -= data.length) < 0
    )
      img.remove();
    else img.setAttribute("src", data);
  }
  for (const style of doc.querySelectorAll("style"))
    style.textContent = pageCss(style.textContent ?? "");
  for (const node of doc.querySelectorAll("[style]"))
    node.setAttribute("style", pageCss(node.getAttribute("style") ?? ""));
  const width = Number(/<meta name="viewport" content="width=(\d+)/i.exec(source)?.[1]);
  const body = doc.querySelector("body");
  if (!body || (!body.querySelector("img,table,.slide") && !body.innerText.trim())) return null;
  const html =
    "<!doctype html><meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; img-src data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'\">" +
    (doc.querySelector("head")?.innerHTML ?? "") +
    "<style>html{background:white;color:black;color-scheme:light}body{margin:0 auto;width:fit-content}div.slide{margin:8px auto;box-shadow:0 0 0 1px #bbb}table.worksheet{margin:10px}*{scrollbar-width:thin}</style>" +
    body.outerHTML;
  return { html, width, worksheet: body.querySelector<HTMLTableElement>("table.worksheet") };
}

function legacyTable(table: HTMLTableElement) {
  const rows: { input: string; isFormula: boolean }[][] = [];
  const occupied: number[] = [];
  let total = 0;
  for (const source of table.rows) {
    const row: { input: string; isFormula: boolean }[] = [];
    const empty = { input: "", isFormula: false };
    for (const cell of source.cells) {
      while ((occupied[row.length] ?? 0) > rows.length) row.push(empty);
      if (row.length + cell.colSpan > 1024) return null;
      const input = cell.textContent?.trim() ?? "";
      for (let i = 0; i < cell.colSpan; i++) {
        occupied[row.length] = rows.length + (cell.rowSpan || table.rows.length);
        row.push(i === 0 ? { input, isFormula: isSignedNumberDisplay(input) } : empty);
      }
    }
    total += Math.max(1, row.length);
    if (total > 200_000) return null;
    rows.push(row);
  }
  return toTsv(rows);
}

function watchWidth(host: HTMLDivElement, update: (width: number) => void) {
  const measure = () => update(host.clientWidth);
  measure();
  return observeResize(host, measure);
}

function QuickLookPages({
  files,
  name,
  workbook,
}: {
  files: DesktopLegacyOfficePreview;
  name: string;
  workbook: boolean;
}) {
  const gt = useGT();
  const tabs = workbook ? sheets(files) : [];
  const [selected, setSelected] = useState("Preview.html");
  const current = tabs.find((tab) => tab.file === selected) ?? tabs[0];
  const page = preparePage(files, current?.file ?? "Preview.html");
  const [width, setWidth] = useState(0);
  const [zoom, setZoom] = useState(1);
  const [table, setTable] = useState(false);
  if (!page) return <OfficeFailure />;
  const text = table && workbook && page.worksheet ? legacyTable(page.worksheet) : undefined;
  const scale =
    zoom * (workbook ? 1.4 : width && page.width ? Math.min(1.5, width / page.width) : 1);
  return (
    <>
      <div className={FILE_PREVIEW_TOOLBAR_CLASS}>
        <div className="min-w-0 flex-1">
          {current && (
            <Select
              value={current.file}
              onValueChange={(value) => {
                if (value) setSelected(value);
              }}
            >
              <SelectTrigger
                size="xs"
                aria-label={gt({ context: "noun, spreadsheet sheet picker" })`Sheet`}
              >
                <SelectValue>{current.title}</SelectValue>
              </SelectTrigger>
              <SelectPopup>
                {tabs.map((tab) => (
                  <SelectItem key={tab.file} value={tab.file}>
                    {tab.title}
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
          )}
        </div>
        {workbook && page.worksheet && <TableToggle active={table} onChange={setTable} />}
        {text === undefined && (
          <>
            <FileSurfaceAction
              label={gt`Decrease reading size`}
              disabled={zoom <= 0.5}
              onPress={() => setZoom((z) => z - 0.25)}
            >
              <MinusIcon className="size-3.5" />
            </FileSurfaceAction>
            <span className="min-w-10 text-center text-xs text-muted-foreground tabular-nums">
              {Math.round(zoom * 100)}%
            </span>
            <FileSurfaceAction
              label={gt`Increase reading size`}
              disabled={zoom >= 3}
              onPress={() => setZoom((z) => z + 0.25)}
            >
              <PlusIcon className="size-3.5" />
            </FileSurfaceAction>
            <FileSurfaceAction
              label={gt`Reset reading size`}
              disabled={zoom === 1}
              onPress={() => setZoom(1)}
            >
              <RotateCcwIcon className="size-3.5" />
            </FileSurfaceAction>
          </>
        )}
      </div>
      {text === null ? (
        <div className="p-4 text-xs text-muted-foreground">{gt`This file is too large to preview.`}</div>
      ) : text !== undefined ? (
        <LargeTextViewer
          sheet
          key={current?.file ?? name}
          name={current?.title ?? name}
          delimiter={"\t"}
          text={text}
        />
      ) : (
        <div
          className="relative min-h-0 flex-1 overflow-hidden bg-white"
          ref={(host) => (host ? watchWidth(host, setWidth) : undefined)}
        >
          <iframe
            title={name}
            sandbox=""
            srcDoc={page.html}
            className="absolute top-0 left-0 origin-top-left border-0"
            style={{
              width: 100 / scale + "%",
              height: 100 / scale + "%",
              transform: "scale(" + scale + ")",
            }}
          />
        </div>
      )}
    </>
  );
}

function OfficeFailure() {
  const gt = useGT();
  const messages = useMessages();
  const error = messages(msg("Could not render this Office document."));
  return <FileSurfaceFailure message={gt`${{ error }} Save it or open it in another app.`} />;
}

export default function LegacyOfficeViewer(
  props: OfficeFileSource & { kind: "doc" | "xls" | "ppt" },
) {
  const messages = useMessages();
  const [files, setFiles] = useState<DesktopLegacyOfficePreview>();
  const [failure, setFailure] = useState<PreviewFailure>();
  const [downloadTooLarge, setDownloadTooLarge] = useState<PreviewFailure | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Abort the authorized file download and discard late Quick Look results when the source closes.
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const timeout = setTimeout(() => {
      controller.abort();
      setFailure({ code: "office-timeout", message: "" });
    }, 30000);
    const downloadLimit = documentDownloadLimit(OFFICE_PREVIEW_MAX_BYTES, {
      isLocalFile: props.isLocalFile,
      loadAnyway: props.allowLargeFile,
      localLimit: LOCAL_DOCUMENT_HARD_MAX_BYTES,
    });
    void readBoundedDocument(props.src, signal, downloadLimit, {
      sizeBytes: props.sizeBytes,
    })
      .then((bytes) => {
        signal.throwIfAborted();
        return window.desktopBridge?.previewLegacyOffice?.({
          kind: props.kind,
          data: new Uint8Array(bytes),
        });
      })
      .then((result) => {
        if (signal.aborted) return;
        if (result) setFiles(result);
        else setFailure({ code: "preview-failed", message: "" });
      })
      .catch((cause: unknown) => {
        if (signal.aborted) return;
        setDownloadTooLarge(previewDownloadFailure(cause));
        setFailure(isPreviewError(cause) ? cause : { code: "preview-failed", message: "" });
      })
      .finally(() => clearTimeout(timeout));
    return () => {
      controller.abort();
      clearTimeout(timeout);
    };
  }, [props.kind, props.src, props.sizeBytes, props.isLocalFile, props.allowLargeFile]);
  if (failure && downloadTooLarge)
    return (
      <FileSurfaceFailure
        message={previewFailureText(failure, messages)}
        downloadSize={{ src: props.src, sizeBytes: downloadTooLarge.sizeBytes }}
        onLoadAnyway={props.allowLargeFile ? undefined : props.onLoadAnyway}
      />
    );
  if (failure?.code === "preview-failed") return <OfficeFailure />;
  if (failure) return <FileSurfaceFailure message={previewFailureText(failure, messages)} />;
  if (!files) return <FileSurfaceLoading />;
  return <QuickLookPages name={props.name} files={files} workbook={props.kind === "xls"} />;
}
