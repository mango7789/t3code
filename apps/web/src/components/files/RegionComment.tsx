import { isDraftCommentEnter } from "../diffs/commentSubmitShortcut";
import { T, useGT } from "gt-react";
import { MessageSquarePlusIcon } from "lucide-react";
import { createContext, use, useState, useRef, type PointerEvent } from "react";
import { useComposerDraftStore, type ComposerThreadTarget } from "~/composerDraftStore";
import type { ReviewCommentContext } from "~/reviewCommentContext";
import { Popover, PopoverPopup } from "../ui/popover";
import { Button } from "../ui/button";
import { Textarea } from "../ui/textarea";
import type { AttachPreviewFile } from "../media/mediaContent";
import { nextFileCommentId } from "./fileCommentAnnotations";
import { FileSurfaceAction } from "./fileSurfaceChrome";

export const FileCommentTarget = createContext<{
  path: string;
  draft: ComposerThreadTarget;
  attach: AttachPreviewFile | undefined;
} | null>(null);

type Box = { left: number; top: number; width: number; height: number };
type Selection = {
  index: number;
  label: string;
  excerpt: string;
  box?: Box;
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
  editor,
  onEdit,
  onDismiss,
}: {
  index: number;
  selection: Selection | null;
  onSelect: (selection: Selection) => void;
  label: string;
  capture: boolean;
  marks: readonly ReviewCommentContext[];
  active: boolean;
  editor: React.ReactNode;
  onEdit: (comment: ReviewCommentContext, boundary: Element | undefined) => void;
  onDismiss: () => void;
}) {
  const anchor = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<{ id: number; x: number; y: number; box?: Box } | null>(null);
  const box = drag?.box ?? (selection?.index === index ? selection.box : undefined);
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
      className={
        active
          ? "absolute inset-0 z-10 cursor-crosshair touch-none select-none"
          : "pointer-events-none absolute inset-0 z-10"
      }
      onPointerDown={(event) => {
        if (!active || selection || event.target !== event.currentTarget) return;
        if (!event.isPrimary || event.button !== 0) return;
        event.preventDefault();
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
      {box && selection?.box && selection.index === index ? (
        <Popover
          open
          onOpenChange={(open, details) => {
            if (!open && details.reason === "escape-key") onDismiss();
          }}
        >
          <PopoverPopup
            anchor={anchor}
            collisionBoundary={selection.boundary}
            align="start"
            sideOffset={8}
            padding="none"
            width="sm"
            finalFocus={false}
          >
            {editor}
          </PopoverPopup>
        </Popover>
      ) : null}
    </div>
  );
}

export function useRegionComment(kind: "image" | "slide" | "page" | "cell") {
  const target = use(FileCommentTarget);
  const gt = useGT();
  const comments = useComposerDraftStore((store) =>
    target ? store.getComposerDraft(target.draft)?.reviewComments : undefined,
  );
  const marks =
    comments?.filter((comment) => comment.filePath === target?.path && comment.region) ?? [];
  const nextNumber = marks.reduce((max, item) => Math.max(max, item.region?.number ?? 0), 0) + 1;
  const [passage, setPassage] = useState<Selection | null>(null);
  const [active, setActive] = useState(false);
  const [selection, setSelection] = useState<Selection | null>(null);
  const [text, setText] = useState("");
  function cancel() {
    setPassage(null);
    setActive(false);
    setSelection(null);
    setText("");
  }
  function submit() {
    if (!target || !selection || !text.trim()) return;
    if (selection.editing && !marks.some((mark) => mark.id === selection.editing)) {
      cancel();
      return;
    }
    const { index, label, excerpt, crop } = selection;
    const id = selection.editing ?? nextFileCommentId();
    useComposerDraftStore.getState().addReviewComment(target.draft, {
      id,
      sectionId: "file:" + target.path,
      sectionTitle: label,
      filePath: target.path,
      startIndex: index,
      endIndex: index,
      rangeLabel: label,
      ...(selection.box
        ? { region: { ...selection.box, number: selection.number ?? nextNumber } }
        : {}),
      text: text.trim(),
      diff: excerpt,
      fenceLanguage: "text",
    });
    if (crop && target.attach) {
      void target.attach(
        () =>
          new Promise<File>((resolve, reject) =>
            crop.toBlob((blob) => {
              if (blob) resolve(new File([blob], label + ".png", { type: "image/png" }));
              else reject(new Error(gt`Unable to add to chat`));
            }, "image/png"),
          ),
      );
    }
    setSelection(null);
    setText("");
    setActive(!!selection.box);
  }
  function label(index: number) {
    const number = String(index + 1);
    if (kind === "slide") return gt`Slide ${{ number }}`;
    if (kind === "page") return gt`Page ${{ number }}`;
    if (kind === "cell") return gt`Cell ${{ number }}`;
    return gt`Preview annotation`;
  }
  const action = target ? (
    <FileSurfaceAction
      label={active ? gt`Cancel annotation` : passage ? gt`Add a comment…` : gt`Annotate preview`}
      pressed={active}
      onPress={() => {
        if (active) cancel();
        else {
          setActive(true);
          setSelection(passage);
          setPassage(null);
        }
      }}
    >
      <MessageSquarePlusIcon className="size-3.5" />
    </FileSurfaceAction>
  ) : null;
  const editor =
    target && selection ? (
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
            {selection.editing ? gt`Save` : gt`Add to chat`}
          </Button>
        </div>
      </div>
    ) : null;
  return {
    action,
    editor: selection?.box ? null : editor,
    readPassage: (container: HTMLElement) => {
      if (!target || active) return;
      const selected = window.getSelection();
      const page = selected?.anchorNode?.parentElement?.closest<HTMLElement>("[data-comment-page]");
      const last = selected?.focusNode?.parentElement?.closest<HTMLElement>("[data-comment-page]");
      const excerpt =
        page && last === page && container.contains(page)
          ? selected?.toString().trim().slice(0, 4000)
          : null;
      const index = Number(page?.dataset.commentPage);
      setPassage(excerpt ? { index, label: label(index), excerpt } : null);
    },
    onKeyDown: (event: React.KeyboardEvent) => {
      if (
        !target ||
        event.nativeEvent.isComposing ||
        event.keyCode === 229 ||
        event.defaultPrevented
      )
        return;
      if (active && event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        cancel();
      } else if (
        !active &&
        passage &&
        event.key === "c" &&
        !event.metaKey &&
        !event.ctrlKey &&
        !event.altKey
      ) {
        event.preventDefault();
        event.stopPropagation();
        setActive(true);
        setSelection(passage);
        setPassage(null);
      }
    },
    overlay: (index: number) =>
      target && (active || marks.length > 0) ? (
        <RegionLayer
          index={index}
          label={label(index)}
          capture={!!target.attach}
          selection={selection}
          active={active}
          marks={marks}
          editor={editor}
          onDismiss={() => {
            setSelection(null);
            setText("");
          }}
          onEdit={(mark, boundary) => {
            if (!mark.region || selection) return;
            setActive(true);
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
