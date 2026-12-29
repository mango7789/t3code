import { FileDiff, Virtualizer } from "@pierre/diffs/react";
import type { FileContents, FileDiffMetadata } from "@pierre/diffs";
import type { EnvironmentId } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { ArrowLeftRight, X } from "lucide-react";
import { useEffect, useState } from "react";

import { useRenderedAppearance } from "~/hooks/useTheme";
import { DIFF_SURFACE_THEME_UNSAFE_CSS, useDiffThemeName } from "~/lib/diffRendering";
import { PREFERRED_HIGHLIGHTER } from "~/lib/syntaxHighlighting";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { DiffWorkerPoolProvider } from "../DiffWorkerPoolProvider";
import { FileSurfaceAction } from "./fileSurfaceChrome";
import { useComparisonFileQuery } from "./projectFilesQueryState";

export function FileComparison(props: {
  environmentId: EnvironmentId;
  cwd: string;
  paths: readonly [string, string];
  onClose: () => void;
  onSwap: () => void;
}) {
  const gt = useGT();
  const [left, right] = props.paths;
  const before = useComparisonFileQuery(props.environmentId, props.cwd, left);
  const after = useComparisonFileQuery(props.environmentId, props.cwd, right);
  const notice =
    before.error ??
    after.error ??
    (before.data?.truncated || after.data?.truncated
      ? gt`File too large to compare`
      : !before.data || !after.data
        ? gt`Loading…`
        : before.data.contents === after.data.contents
          ? gt`Files are identical`
          : null);
  return (
    <>
      <div className="flex h-10 shrink-0 items-center gap-2 border-b px-2 text-xs">
        <SharedTooltipTrigger
          label={left}
          render={<span className="min-w-0 flex-1 truncate text-right" />}
        >
          {left}
        </SharedTooltipTrigger>
        <FileSurfaceAction label={gt`Swap sides`} onPress={props.onSwap}>
          <ArrowLeftRight className="size-3.5" />
        </FileSurfaceAction>
        <SharedTooltipTrigger label={right} render={<span className="min-w-0 flex-1 truncate" />}>
          {right}
        </SharedTooltipTrigger>
        <FileSurfaceAction label={gt`Close`} onPress={props.onClose}>
          <X className="size-3.5" />
        </FileSurfaceAction>
      </div>
      {notice || !before.data || !after.data ? (
        <div role="status" className="m-auto px-3 text-sm text-muted-foreground">
          {notice}
        </div>
      ) : (
        <FileComparisonContents
          before={{ name: left, contents: before.data.contents }}
          after={{ name: right, contents: after.data.contents }}
        />
      )}
    </>
  );
}

type Comparison = FileDiffMetadata | null | "line-endings" | "error";

export function FileComparisonContents(props: {
  before: FileContents;
  after: FileContents;
  unified?: boolean;
}) {
  const appearance = useRenderedAppearance();
  const theme = useDiffThemeName(appearance);
  const gt = useGT();
  const { name: left, contents: original } = props.before;
  const { name: right, contents: revised } = props.after;
  const [result, setResult] = useState<{
    left: string;
    right: string;
    original: string;
    revised: string;
    diff: Comparison;
  }>();
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Own and cancel the worker for this exact pair, including on dialog close and swap.
  useEffect(() => {
    const worker = new Worker(new URL("./fileComparison.worker.ts", import.meta.url), {
      type: "module",
    });
    const finish = (diff: Comparison) => {
      worker.terminate();
      setResult({ left, right, original, revised, diff });
    };
    worker.onmessage = (event: MessageEvent<Comparison>) => finish(event.data);
    worker.onerror = () => finish("error");
    worker.postMessage(
      [
        { name: left, contents: original },
        { name: right, contents: revised },
      ],
      { transfer: [] },
    );
    return () => worker.terminate();
  }, [left, right, original, revised]);
  const diff =
    result?.left === left &&
    result.right === right &&
    result.original === original &&
    result.revised === revised
      ? result.diff
      : undefined;
  if (!diff || typeof diff === "string") {
    return (
      <div role="status" className="m-auto px-3 text-sm text-muted-foreground">
        {diff === undefined
          ? gt`Loading…`
          : diff === null
            ? gt`File too large to compare`
            : diff === "line-endings"
              ? gt`Only line endings differ`
              : gt`Could not open preview`}
      </div>
    );
  }
  return (
    <DiffWorkerPoolProvider>
      <Virtualizer className="min-h-0 flex-1 overflow-auto">
        <FileDiff
          fileDiff={diff}
          options={{
            disableFileHeader: true,
            diffStyle: props.unified ? "unified" : "split",
            overflow: "scroll",
            theme,
            themeType: appearance,
            preferredHighlighter: PREFERRED_HIGHLIGHTER,
            unsafeCSS: DIFF_SURFACE_THEME_UNSAFE_CSS,
          }}
        />
      </Virtualizer>
    </DiffWorkerPoolProvider>
  );
}
