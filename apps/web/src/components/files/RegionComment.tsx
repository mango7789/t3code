import {
  ASSISTANT_CITATION_MAX_TEXT_LENGTH,
  type EnvironmentId,
  type ProjectId,
} from "@t3tools/contracts";
import { FileSelectionToolbar, resolveVisibleSelectionPlacement } from "./FileSelectionToolbar";
import { isDraftCommentEnter } from "../diffs/commentSubmitShortcut";
import { T, useGT } from "gt-react";
import { MessageSquarePlusIcon } from "lucide-react";
import { createContext, use, useState, useRef, type PointerEvent } from "react";
import {
  composerTargetKey,
  useComposerDraftStore,
  type ComposerThreadTarget,
} from "~/composerDraftStore";
import type { ReviewCommentContext } from "~/reviewCommentContext";
import { CitationCommentPopover } from "../chat/AssistantCitationCommentEditor";
import { flushSync } from "react-dom";
import { Button } from "../ui/button";
import { Textarea } from "../ui/textarea";
import type { AttachPreviewFile } from "../media/mediaContent";
import { nextFileCommentId } from "./fileCommentAnnotations";
import { FileSurfaceAction } from "./fileSurfaceChrome";

export const FileCommentTarget = createContext<{
  path: string;
  draft: ComposerThreadTarget;
  environmentId: EnvironmentId;
  projectId?: ProjectId | undefined;
  attach: AttachPreviewFile | undefined;
  send?: ((id: string) => void) | undefined;
} | null>(null);

type Box = { left: number; top: number; width: number; height: number };
type Selection = {
  index: number;
  label: string;
  excerpt: string;
  box?: Box;
  anchorBox?: Box;
  number?: number;
  boundary?: Element | undefined;
  editing?: string;
  crop?: HTMLCanvasElement | undefined;
};

function point(event: PointerEvent<HTMLDivElement>) {
  const bounds = event.currentTarget.getBoundingClientRect();
  return {
    x: Math.min(1, Math.max(0, (event.clientX - bounds.left) / bounds.width)),
    y: Math.min(1, Math.max(0, (event.clientY - bounds.top) / bounds.height)),
  };
}

function cropPreview(parent: HTMLElement | null, box: Box) {
  const source = parent?.querySelector("img, canvas");
  if (!(source instanceof HTMLImageElement || source instanceof HTMLCanvasElement)) return;
  const w = source instanceof HTMLImageElement ? source.naturalWidth : source.width;
  const h = source instanceof HTMLImageElement ? source.naturalHeight : source.height;
  if (!w || !h) return;
  const width = box.width * w,
    height = box.height * h;
  const scale = Math.min(1, 1280 / Math.max(width, height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  try {
    ctx.drawImage(
      source,
      box.left * w,
      box.top * h,
      width,
      height,
      0,
      0,
      canvas.width,
      canvas.height,
    );
    ctx.getImageData(0, 0, 1, 1);
    return canvas;
  } catch {
    // Cross-origin images may be visible but unreadable. Keep their coordinates.
    return;
  }
}

function percent(n: number) {
  return Number((n * 100).toFixed(2)) + "%";
}

function RegionLayer({
  index,
  selection,
  onSelect,
  label,
  capture,
  marks,
  active,
  automatic,
  editor,
  onEdit,
}: {
  index: number;
  selection: Selection | null;
  onSelect: (selection: Selection) => void;
  label: string;
  capture: boolean;
  marks: readonly ReviewCommentContext[];
  active: boolean;
  automatic: boolean;
  editor: React.ComponentProps<typeof CitationCommentPopover> | null;
  onEdit: (comment: ReviewCommentContext, boundary: Element | undefined) => void;
}) {
  const anchor = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<{ id: number; x: number; y: number; box?: Box } | null>(null);
  const box =
    drag?.box ?? (selection?.index === index ? (selection.box ?? selection.anchorBox) : undefined);
  function bounds(event: PointerEvent<HTMLDivElement>) {
    if (!drag || drag.id !== event.pointerId) return;
    const { x, y } = point(event);
    return {
      left: Math.min(x, drag.x),
      top: Math.min(y, drag.y),
      width: Math.abs(x - drag.x),
      height: Math.abs(y - drag.y),
    };
  }
  return (
    <div
      data-region-layer={index}
      data-auto-region={automatic && !drag ? "" : undefined}
      className={
        active
          ? "absolute inset-0 z-10 cursor-crosshair touch-none select-none"
          : "pointer-events-none absolute inset-0 z-10"
      }
      onPointerDown={(event) => {
        if (!active || selection || event.target !== event.currentTarget) return;
        if (automatic && event.pointerType === "touch") return;
        if (!event.isPrimary || event.button !== 0) return;
        event.preventDefault();
        if (automatic) event.currentTarget.ownerDocument.getSelection()?.removeAllRanges();
        event.currentTarget.setPointerCapture(event.pointerId);
        setDrag({ id: event.pointerId, ...point(event) });
      }}
      onPointerMove={(event) => {
        const next = bounds(event);
        if (next && drag) setDrag({ ...drag, box: next });
      }}
      onLostPointerCapture={() => setDrag(null)}
      onPointerUp={(event) => {
        const next = bounds(event);
        if (!next) return;
        setDrag(null);
        const el = event.currentTarget;
        if (next.width * el.clientWidth < 4 || next.height * el.clientHeight < 4) return;
        const excerpt = JSON.stringify({
          origin: "top-left",
          x: percent(next.left),
          y: percent(next.top),
          width: percent(next.width),
          height: percent(next.height),
        });
        onSelect({
          index,
          label,
          excerpt,
          box: next,
          boundary: el.closest("[data-region-boundary]") ?? undefined,
          crop: capture ? cropPreview(el.parentElement, next) : undefined,
        });
      }}
    >
      {marks.map((mark) => {
        const region = mark.region;
        if (!region || mark.startIndex !== index || selection?.editing === mark.id) return null;
        return (
          <div
            key={mark.id}
            className="pointer-events-none absolute border border-info bg-info/5"
            style={{
              left: percent(region.left),
              top: percent(region.top),
              width: percent(region.width),
              height: percent(region.height),
            }}
          >
            <button
              type="button"
              aria-description={mark.text}
              aria-label={mark.rangeLabel}
              className="pointer-events-auto absolute start-0 top-0 grid size-5 cursor-pointer place-items-center rounded-br-md bg-info text-xs font-semibold text-white"
              onClick={(event) =>
                onEdit(mark, event.currentTarget.closest("[data-region-boundary]") ?? undefined)
              }
            >
              {region.number}
            </button>
          </div>
        );
      })}
      {box ? (
        <div
          ref={anchor}
          className="pointer-events-none absolute border-2 border-info bg-info/10 shadow-md"
          style={{
            left: percent(box.left),
            top: percent(box.top),
            width: percent(box.width),
            height: percent(box.height),
          }}
        />
      ) : null}
      {box && editor ? <CitationCommentPopover {...editor} anchor={anchor} /> : null}
    </div>
  );
}

export function useRegionComment(kind: "image" | "slide" | "page" | "cell" | "pdf") {
  const target = use(FileCommentTarget);
  const gt = useGT();
  const comments = useComposerDraftStore((store) =>
    target ? store.getComposerDraft(target.draft)?.reviewComments : undefined,
  );
  const marks =
    comments?.filter((comment) => comment.filePath === target?.path && comment.region) ?? [];
  const nextNumber = marks.reduce((max, item) => Math.max(max, item.region?.number ?? 0), 0) + 1;
  const pdf = kind === "pdf";
  const [active, setActive] = useState(false);
  const [selection, setSelection] = useState<Selection | null>(null);
  const [text, setText] = useState("");
  function cancel() {
    setActive(false);
    setSelection(null);
    setText("");
  }
  function add(item: Selection, body: string, send?: (id: string) => void) {
    if (!target) return false;
    if (item.editing && !marks.some((mark) => mark.id === item.editing)) {
      cancel();
      return false;
    }
    const { index, label, excerpt, crop } = item;
    const id = item.editing ?? nextFileCommentId();
    const save = () =>
      useComposerDraftStore.getState().addReviewComment(target.draft, {
        id,
        sectionId: "file:" + target.path,
        sectionTitle: label,
        filePath: target.path,
        startIndex: index,
        endIndex: index,
        rangeLabel: label,
        ...(item.box ? { region: { ...item.box, number: item.number ?? nextNumber } } : {}),
        text: body,
        diff: excerpt,
        fenceLanguage: "text",
      });
    // The composer reads its committed draft synchronously when sending a text-only quote.
    if (send) flushSync(save);
    else save();
    if (crop && target.attach) {
      const attached = target.attach(
        () =>
          new Promise<File>((resolve, reject) =>
            crop.toBlob((blob) => {
              if (blob) resolve(new File([blob], label + ".png", { type: "image/png" }));
              else reject(new Error(gt`Unable to add to chat`));
            }, "image/png"),
          ),
      );
      if (send)
        void attached.then((ok) => {
          if (ok) send(id);
        });
    } else if (!item.box || item.editing || !target.attach) {
      send?.(id);
    }
    setSelection(null);
    setText("");
    if (!pdf) setActive(!!item.box);
    return true;
  }
  function submit() {
    if (selection && text.trim()) add(selection, text.trim());
  }
  function label(index: number) {
    const number = String(index + 1);
    if (kind === "slide") return gt`Slide ${{ number }}`;
    if (kind === "page" || pdf) return gt`Page ${{ number }}`;
    if (kind === "cell") return gt`Cell ${{ number }}`;
    return gt`Preview annotation`;
  }
  const action = target ? (
    <FileSurfaceAction
      label={active ? gt`Cancel annotation` : gt`Annotate preview`}
      pressed={active}
      onPress={() => {
        if (active || selection) cancel();
        else setActive(true);
      }}
    >
      <MessageSquarePlusIcon className="size-3.5" />
    </FileSurfaceAction>
  ) : null;
  const editor =
    target && selection && !selection.box && !selection.anchorBox ? (
      <div className="flex shrink-0 flex-col gap-1.5 border-b bg-background p-2">
        <Textarea
          autoFocus
          size="sm"
          rows={2}
          placeholder={gt`Add a comment…`}
          aria-label={gt`Add a comment…`}
          value={text}
          onChange={(e) => setText(e.currentTarget.value)}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.nativeEvent.isComposing || e.keyCode === 229) return;
            if (e.key === "Escape") {
              cancel();
            }
            if (isDraftCommentEnter(e)) {
              e.preventDefault();
              if (!e.repeat) submit();
            }
          }}
        />
        <div className="flex items-center gap-1">
          <span className="me-auto text-xs text-muted-foreground">{selection.label}</span>
          <Button size="xs" variant="ghost-muted" onClick={cancel}>
            <T>Cancel</T>
          </Button>
          <Button size="xs" disabled={!text.trim()} onClick={submit}>
            {gt`Add to chat`}
          </Button>
        </div>
      </div>
    ) : null;
  function readPassage(container: HTMLElement) {
    if (!target || active || selection) return null;
    const selected = container.ownerDocument.getSelection();
    if (!selected || selected.isCollapsed || selected.rangeCount !== 1) return null;
    const range = selected.getRangeAt(0);
    const page = range.startContainer.parentElement?.closest<HTMLElement>("[data-comment-page]");
    if (!page || !container.contains(page) || !page.contains(range.endContainer)) return null;
    const excerpt = selected.toString().trim();
    if (!excerpt) return null;
    const placement = resolveVisibleSelectionPlacement(
      container.getBoundingClientRect(),
      Array.from(range.getClientRects()),
    );
    if (!placement) return null;
    const rect = range.getBoundingClientRect();
    const bounds = page.getBoundingClientRect();
    const index = Number(page.dataset.commentPage);
    const passage: Selection = {
      index,
      label: label(index),
      excerpt,
      boundary: container,
      anchorBox: {
        left: (rect.left - bounds.left) / bounds.width,
        top: (rect.top - bounds.top) / bounds.height,
        width: rect.width / bounds.width,
        height: rect.height / bounds.height,
      },
    };
    return {
      range: passage,
      placement,
      tooLong: excerpt.length > ASSISTANT_CITATION_MAX_TEXT_LENGTH,
    };
  }
  return {
    action,
    editor,
    textToolbar: (container: HTMLElement | null) =>
      target && container && !selection && !active ? (
        <FileSelectionToolbar<Selection>
          container={container}
          resetKey={target.path}
          resolveSelection={() => readPassage(container)}
          onQuote={(item) => {
            container.ownerDocument.getSelection()?.removeAllRanges();
            add(item, "");
          }}
          onComment={(item) => {
            container.ownerDocument.getSelection()?.removeAllRanges();
            setSelection(item);
          }}
        />
      ) : null,
    onKeyDown: (event: React.KeyboardEvent) => {
      if (
        !target ||
        event.nativeEvent.isComposing ||
        event.keyCode === 229 ||
        event.defaultPrevented
      )
        return;
      if ((active || selection) && event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        cancel();
      } else if (pdf && event.key === "c" && !event.metaKey && !event.ctrlKey && !event.altKey) {
        const container = event.currentTarget.querySelector<HTMLElement>("[data-region-boundary]");
        if (!container || !container.contains(event.target as Node)) return;
        const passage = readPassage(container);
        if (!passage || passage.tooLong) return;
        event.preventDefault();
        event.stopPropagation();
        container.ownerDocument.getSelection()?.removeAllRanges();
        setSelection(passage.range);
      }
    },
    overlay: (index: number) =>
      target && (pdf || active || marks.length > 0) ? (
        <RegionLayer
          index={index}
          label={label(index)}
          capture={!!target.attach}
          selection={selection}
          active={active || pdf}
          automatic={pdf && !active}
          marks={marks}
          editor={
            selection?.index === index
              ? {
                  environmentId: target.environmentId,
                  projectId: target.projectId,
                  editorKey: JSON.stringify([
                    "region",
                    composerTargetKey(target.draft),
                    target.path,
                    index,
                    selection.editing ?? selection.box ?? selection.anchorBox,
                  ]),
                  savedComment: text,
                  collisionBoundary: selection.boundary,
                  align: "start",
                  side: "bottom",
                  commentEditor: {
                    open: true,
                    onOpenChange: (open) => {
                      if (!open) {
                        setSelection(null);
                        setText("");
                      }
                    },
                    onCancel: cancel,
                    onSave: (comment) => add(selection, comment.trim()),
                    ...(target.send
                      ? {
                          onSaveAndSend: (comment: string) =>
                            add(selection, comment.trim(), target.send),
                        }
                      : {}),
                  },
                }
              : null
          }
          onEdit={(mark, boundary) => {
            if (!mark.region || selection) return;
            if (!pdf) setActive(true);
            setText(mark.text);
            setSelection({
              index,
              label: mark.rangeLabel,
              excerpt: mark.diff,
              box: mark.region,
              editing: mark.id,
              number: mark.region.number,
              boundary,
            });
          }}
          onSelect={(selected) =>
            setSelection({
              ...selected,
              number: nextNumber,
              label: selected.label + " #" + nextNumber,
            })
          }
        />
      ) : null,
    cell: (index: number, source: string) =>
      target ? (
        <FileSurfaceAction
          label={gt`Add a comment…`}
          onPress={() =>
            setSelection({ index, label: label(index), excerpt: source.slice(0, 4000) })
          }
        >
          <MessageSquarePlusIcon className="size-3.5" />
        </FileSurfaceAction>
      ) : null,
  };
}
