import { ChevronDownIcon } from "lucide-react";
import type { ComponentProps, ReactElement, ReactNode } from "react";

import { cn } from "~/lib/utils";
import { textDirection } from "~/textDirection";
import { ProjectFavicon, type ProjectFaviconProject } from "../ProjectFavicon";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";

export function SidebarProjectLabel({
  project,
  fallbackProjects,
  label,
}: {
  project: ProjectFaviconProject;
  fallbackProjects: ReadonlyArray<ProjectFaviconProject>;
  label: string;
}) {
  return (
    <span data-sidebar-project-label="" className="ms-1.5 flex min-w-0 items-center gap-1.5">
      <ProjectFavicon
        project={project}
        fallbackProjects={fallbackProjects}
        className="pointer-events-none size-4 shrink-0"
      />
      <span className="truncate" dir={textDirection(label)}>
        {label}
      </span>
    </span>
  );
}

export function SidebarTreeHeader({
  expanded,
  currentColor,
  icon,
  label,
  badge,
  status,
  count,
  action,
  ...buttonProps
}: Omit<ComponentProps<"button">, "children" | "className" | "style" | "aria-expanded"> & {
  expanded: boolean;
  currentColor: string | null;
  icon?: ReactNode;
  label: string | ReactElement;
  badge?: ReactNode;
  status?: ReactNode;
  count?: number | undefined;
  action?: ReactNode;
}) {
  return (
    <div className="group/tree-header relative">
      <button
        {...buttonProps}
        type="button"
        aria-expanded={expanded}
        aria-current={!expanded && currentColor ? "location" : undefined}
        className={cn(
          "flex h-8 w-full cursor-pointer items-center gap-1.5 rounded-(--control-radius) px-(--sidebar-row-content-inset) text-left outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring data-thread-move-over:ring-1 data-thread-move-over:ring-inset data-thread-move-over:ring-primary/70",
          currentColor
            ? "bg-sidebar-foreground/5"
            : "hover:bg-sidebar-row-hover data-thread-move-over:bg-sidebar-row-hover",
        )}
      >
        <span
          className={cn(
            "flex min-w-0 flex-1 items-center gap-1.5 sidebar-title",
            currentColor
              ? cn("font-semibold", currentColor)
              : "font-medium text-sidebar-foreground/90",
          )}
        >
          {icon}
          {typeof label === "string" ? (
            <SharedTooltipTrigger
              label={label}
              render={<span className="truncate" dir={textDirection(label)} />}
            >
              {label}
            </SharedTooltipTrigger>
          ) : (
            label
          )}
          {badge}
        </span>
        {status}
        {(count !== undefined || action) && (
          <span
            className={cn(
              "min-w-4 shrink-0 text-center text-xs tabular-nums text-sidebar-muted-foreground",
              action &&
                "group-hover/tree-header:invisible group-has-[[data-sidebar-action-for]:focus]/tree-header:invisible pointer-coarse:invisible",
            )}
          >
            {count}
          </span>
        )}
        <ChevronDownIcon
          aria-hidden
          className={cn(
            "size-3 shrink-0 text-sidebar-muted-foreground transition-transform",
            !expanded && "-rotate-90",
          )}
        />
      </button>
      {action && (
        <span className="absolute inset-y-0 right-6 flex items-center opacity-0 focus-within:opacity-100 group-hover/tree-header:opacity-100 pointer-coarse:opacity-100">
          {action}
        </span>
      )}
    </div>
  );
}
