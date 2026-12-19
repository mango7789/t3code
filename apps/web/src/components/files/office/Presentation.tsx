/* oxlint-disable react/no-unstable-nested-components -- These callbacks return overlays, and are invoked as render functions. */
import { useRegionComment } from "../RegionComment";
import { useMessages, msg, T, useGT } from "gt-react";
import { useEffectEvent, useEffect, useRef, useState } from "react";
import { ChevronLeftIcon, ChevronRightIcon } from "lucide-react";
import {
  PageJump,
  FileSurfaceAction,
  FileSurfaceLoading,
  FILE_PREVIEW_TOOLBAR_CLASS,
  selectRenderedContentOnSelectAll,
} from "../fileSurfaceChrome";
import { OfficePages, type PaintPage } from "./OfficePages";
import { createWorkerClient } from "./worker-rpc";
import type { SlideMethods, SlideSummary } from "./slide-protocol";
import { rasterize } from "./vector-pictures";

type Opened = { slides: readonly SlideSummary[]; paint: PaintPage };
export default function Presentation(props: {
  bytes: ArrayBuffer;
  onError: (cause: unknown) => void;
}) {
  const comment = useRegionComment("slide");
  const m = useMessages();
  const readMessages = useEffectEvent(() => m);
  const { onError, bytes: source } = props;
  const gt = useGT();
  const [opened, setOpened] = useState<Opened>();
  const [page, setPage] = useState(0);
  const [failed, setFailed] = useState<Record<number, boolean>>({});
  const view = useRef<HTMLDivElement>(null);
  const scroll = useRef<((index: number, y?: number) => void) | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Open and paint slides through a worker whose requests and lifetime belong to this presentation.
  useEffect(() => {
    const controller = new AbortController();
    const worker = new Worker(new URL("./presentation.worker.ts", import.meta.url), {
      type: "module",
    });
    const engine = createWorkerClient<SlideMethods>(worker);
    const fail = (cause: unknown) => {
      if (!controller.signal.aborted) onError(cause);
    };
    worker.addEventListener("error", fail);
    worker.addEventListener("messageerror", fail);
    const paint = async (
      index: number,
      canvas: HTMLCanvasElement,
      scale: number,
      signal: AbortSignal,
      again = false,
    ): Promise<void> => {
      const result = await engine.call(
        "paint",
        { index, density: (window.devicePixelRatio || 1) * scale },
        { key: `slide:${index}`, signal },
      );
      if (signal.aborted || result.kind === "cancelled") {
        if (result.kind === "painted") result.bitmap.close();
        return;
      }
      setFailed((previous) => ({ ...previous, [index]: result.kind === "failed" }));
      if (result.kind === "failed") return;
      const context = canvas.getContext("bitmaprenderer");
      if (!context) {
        result.bitmap.close();
        throw new Error(readMessages()(msg("This browser cannot draw slides.")));
      }
      canvas.width = result.bitmap.width;
      canvas.height = result.bitmap.height;
      context.transferFromImageBitmap(result.bitmap);
      if (again || !result.vectors.length) return;
      const bitmaps = await Promise.all(result.vectors.map(rasterize));
      if (signal.aborted) {
        bitmaps.forEach((value) => value.bitmap?.close());
        return;
      }
      await engine.call("vectors", bitmaps, {
        transfer: bitmaps.flatMap((value) => (value.bitmap ? [value.bitmap] : [])),
        signal,
      });
      if (!signal.aborted) await paint(index, canvas, scale, signal, true);
    };
    const bytes = source.slice(0);
    void engine
      .call("open", { bytes }, { transfer: [bytes], signal: controller.signal })
      .then((slides) => {
        if (slides.length === 0 || slides.length > 500)
          throw new Error(
            readMessages()(msg("Preview limited to presentations with 1 to 500 slides.")),
          );
        setOpened({ slides, paint });
      })
      .catch(fail);
    return () => {
      controller.abort();
      engine.close();
    };
  }, [source, onError]);
  if (!opened) return <FileSurfaceLoading />;
  const focusPages = () =>
    view.current?.querySelector<HTMLElement>("[data-office-pages]")?.focus({ preventScroll: true });
  const select = (index: number) => {
    if (index < 0 || index >= opened.slides.length) return;
    setPage(index);
    scroll.current?.(index);
  };
  return (
    <div onKeyDown={comment.onKeyDown} className="flex min-h-0 flex-1 flex-col">
      <div className={FILE_PREVIEW_TOOLBAR_CLASS}>
        <PageJump
          current={page}
          count={opened.slides.length}
          showPage={select}
          onFinish={focusPages}
        />
        <FileSurfaceAction
          label={gt`Previous slide`}
          disabled={page === 0}
          onPress={() => {
            select(page - 1);
            focusPages();
          }}
        >
          <ChevronLeftIcon className="size-3.5" />
        </FileSurfaceAction>
        <FileSurfaceAction
          label={gt`Next slide`}
          disabled={page + 1 === opened.slides.length}
          onPress={() => {
            select(page + 1);
            focusPages();
          }}
        >
          <ChevronRightIcon className="size-3.5" />
        </FileSurfaceAction>
      </div>
      {comment.editor}
      <div
        ref={view}
        data-region-boundary=""
        tabIndex={-1}
        className="flex min-h-0 flex-1 flex-col outline-none"
        onPointerDownCapture={(event) => {
          if (
            event.button === 0 &&
            event.target instanceof Element &&
            event.target.matches("[data-auto-region]")
          )
            focusPages();
        }}
        onKeyDown={(event) => {
          selectRenderedContentOnSelectAll(event);
          if (
            event.defaultPrevented ||
            event.nativeEvent.isComposing ||
            event.keyCode === 229 ||
            event.metaKey ||
            event.altKey ||
            event.ctrlKey ||
            event.shiftKey ||
            !(event.target instanceof Element) ||
            !event.target.matches("[data-office-pages]") ||
            (event.key !== "ArrowLeft" && event.key !== "ArrowRight")
          )
            return;
          const selection = event.currentTarget.ownerDocument.getSelection();
          if (
            selection &&
            !selection.isCollapsed &&
            event.currentTarget.contains(selection.anchorNode)
          )
            return;
          event.preventDefault();
          event.stopPropagation();
          select(page + (event.key === "ArrowLeft" ? -1 : 1));
        }}
      >
        <OfficePages
          pages={opened.slides}
          paint={opened.paint}
          kind="slide"
          scrollRef={scroll}
          onPageChange={setPage}
          onError={onError}
          overlay={(index) => (
            <>
              {opened.slides[index]?.hidden ? (
                <div className="pointer-events-none absolute inset-0 bg-white/50" />
              ) : null}
              {!failed[index] ? comment.overlay(index) : null}
              {failed[index] ? (
                <p
                  role="status"
                  className="absolute inset-0 flex items-center justify-center bg-background/80 p-4 text-xs text-foreground"
                >
                  <T>This slide could not be drawn.</T>
                </p>
              ) : null}
            </>
          )}
          footer={(index) => {
            const slide = opened.slides[index];
            return slide?.notes || slide?.hidden ? (
              <div className="space-y-1 text-xs text-muted-foreground">
                {slide.hidden ? (
                  <p>
                    <T>Hidden slide</T>
                  </p>
                ) : null}
                {slide.notes ? (
                  <p
                    role="note"
                    aria-label={gt`Speaker notes`}
                    className="select-text whitespace-pre-wrap break-words"
                  >
                    {slide.notes}
                  </p>
                ) : null}
              </div>
            ) : null;
          }}
        />
      </div>
    </div>
  );
}
