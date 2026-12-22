import { MultiFileDiff } from "@pierre/diffs/react";
import type { EnvironmentId } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { ArrowLeftRight, X } from "lucide-react";

import { useRenderedAppearance } from "~/hooks/useTheme";
import { DIFF_SURFACE_THEME_UNSAFE_CSS, useDiffThemeName } from "~/lib/diffRendering";
import { PREFERRED_HIGHLIGHTER } from "~/lib/syntaxHighlighting";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { DiffWorkerPoolProvider } from "../DiffWorkerPoolProvider";
import { FileSurfaceAction } from "./fileSurfaceChrome";
import { useProjectFileQuery } from "./projectFilesQueryState";

export function FileComparison(props: {
  environmentId: EnvironmentId;
  cwd: string;
  paths: readonly [string, string];
  onClose: () => void;
  onSwap: () => void;
}) {
  const gt = useGT();
  const [left, right] = props.paths;
  const before = useProjectFileQuery(props.environmentId, props.cwd, left);
  const after = useProjectFileQuery(props.environmentId, props.cwd, right);
  const appearance = useRenderedAppearance();
  const theme = useDiffThemeName(appearance);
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
        <div className="min-h-0 flex-1 overflow-auto">
          <DiffWorkerPoolProvider>
            <MultiFileDiff
              oldFile={{ name: left, contents: before.data.contents }}
              newFile={{ name: right, contents: after.data.contents }}
              options={{
                disableFileHeader: true,
                diffStyle: "split",
                overflow: "scroll",
                theme,
                themeType: appearance,
                preferredHighlighter: PREFERRED_HIGHLIGHTER,
                unsafeCSS: DIFF_SURFACE_THEME_UNSAFE_CSS,
              }}
            />
          </DiffWorkerPoolProvider>
        </div>
      )}
    </>
  );
}
