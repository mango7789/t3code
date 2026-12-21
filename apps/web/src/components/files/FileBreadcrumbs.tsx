import { RefreshIcon } from "~/components/ui/refresh-icon";
import { Spinner } from "~/components/ui/spinner";
import type { EnvironmentId } from "@t3tools/contracts";
import { ChevronRightIcon } from "lucide-react";
import { T, useGT, useMessages } from "gt-react";
import type { MouseEvent } from "react";

import { FolderMenu, FolderMenuEntry } from "./FolderMenu";
import { MenuItem, MenuSeparator } from "~/components/ui/menu";
import { useTheme } from "~/hooks/useTheme";
import { cn } from "~/lib/utils";
import { isHostPath } from "@t3tools/shared/path";

import {
  type FileBreadcrumb,
  fileBreadcrumbChildren,
  fileBreadcrumbs,
  isListableHostFolder,
  joinHostPath,
} from "./filePath";
import { useProjectEntriesQuery } from "./projectFilesQueryState";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import { TooltipPath } from "~/components/ui/tooltip";

interface FileBreadcrumbsProps {
  readonly projectName: string;
  readonly cwd: string;
  readonly environmentId: EnvironmentId;
  readonly onPathContextMenu: (event: MouseEvent<HTMLElement>, crumb: FileBreadcrumb) => void;
  readonly onOpenFile: (relativePath: string) => void;
  /** Current path; an empty path is the workspace root. */
  readonly relativePath: string;
  readonly workspaceMutationId: string | null;
}

function BreadcrumbLabel(props: {
  readonly current?: boolean;
  readonly label: string;
  readonly pathLabel: string;
}) {
  return (
    <SharedTooltipTrigger
      render={
        <span
          className={cn(
            "block max-w-40 truncate rounded-sm px-0.5",
            props.current ? "font-medium text-foreground" : "text-muted-foreground",
          )}
        />
      }
      label={<TooltipPath>{props.pathLabel}</TooltipPath>}
    >
      {props.label}
    </SharedTooltipTrigger>
  );
}

function BreadcrumbMenuContent(props: {
  readonly cwd: string;
  readonly currentFilePath: string;
  readonly resolvePath: (path: string) => string;
  readonly directoryPath: string;
  readonly environmentId: EnvironmentId;
  readonly onOpenFile: (path: string) => void;
  readonly workspaceMutationId: string | null;
}) {
  const messages = useMessages();
  const { resolvedTheme } = useTheme();
  const entriesQuery = useProjectEntriesQuery(
    props.environmentId,
    props.cwd,
    props.directoryPath,
    props.workspaceMutationId,
    messages,
  );
  const gt = useGT();
  const entries = entriesQuery.data?.entries ?? [];
  const entriesTruncated = entriesQuery.data?.truncated ?? false;
  const children = fileBreadcrumbChildren(entries, props.directoryPath);
  const directoryAvailable = entriesQuery.data !== null;
  return (
    <>
      {entriesQuery.isPending && entriesQuery.data === null ? (
        <MenuItem density="compact" disabled>
          <Spinner />
          <T>Loading folder…</T>
        </MenuItem>
      ) : entriesQuery.error && entriesQuery.data === null ? (
        <MenuItem density="compact" closeOnClick={false} onClick={entriesQuery.refresh}>
          <RefreshIcon refreshing={entriesQuery.isPending} />
          <span className="min-w-0 flex-1 truncate">
            <T>Retry loading folder</T>
          </span>
        </MenuItem>
      ) : !directoryAvailable && !entriesTruncated ? (
        <MenuItem density="compact" disabled>
          <T>This folder is no longer available.</T>
        </MenuItem>
      ) : children.length === 0 ? (
        <MenuItem density="compact" disabled>
          {entriesTruncated
            ? gt`No entries from this folder are available in the partial workspace index.`
            : gt`This folder is empty.`}
        </MenuItem>
      ) : (
        children.map((entry) => {
          const path = props.resolvePath(entry.path);
          return (
            <FolderMenuEntry
              key={entry.path}
              label={entry.label}
              path={path}
              theme={resolvedTheme}
              muted={!!entry.ignored}
              current={path === props.currentFilePath}
              onOpen={props.onOpenFile}
            >
              {entry.kind === "directory" && (
                <BreadcrumbMenuContent {...props} directoryPath={entry.path} />
              )}
            </FolderMenuEntry>
          );
        })
      )}
      {entriesQuery.error && entriesQuery.data !== null ? (
        <>
          <MenuSeparator />
          <MenuItem density="compact" closeOnClick={false} onClick={entriesQuery.refresh}>
            <RefreshIcon refreshing={entriesQuery.isPending} />
            <T>Refresh failed. Retry</T>
          </MenuItem>
        </>
      ) : null}
      {entriesTruncated ? (
        <>
          <MenuSeparator />
          <MenuItem density="compact" disabled>
            <T>Some workspace entries are not shown.</T>
          </MenuItem>
        </>
      ) : null}
    </>
  );
}

function FolderContentsMenu(props: FileBreadcrumbsProps & { readonly crumb: FileBreadcrumb }) {
  const { path, label } = props.crumb;
  const host = isHostPath(path);
  return (
    <FolderMenu path={path || props.projectName} label={label}>
      <BreadcrumbMenuContent
        cwd={host ? path : props.cwd}
        currentFilePath={props.relativePath}
        resolvePath={(entry) => (host ? joinHostPath(path, entry) : entry)}
        directoryPath={host ? "" : path}
        environmentId={props.environmentId}
        onOpenFile={props.onOpenFile}
        workspaceMutationId={props.workspaceMutationId}
      />
    </FolderMenu>
  );
}

export function FileBreadcrumbs(props: FileBreadcrumbsProps) {
  const hostPath = isHostPath(props.relativePath);
  const breadcrumbs = fileBreadcrumbs(props.projectName, props.relativePath);
  const gt = useGT();

  return (
    <nav aria-label={gt`File path`} className="flex h-full">
      <ol className="flex items-center">
        {breadcrumbs.map((crumb, index) => {
          const current = index === breadcrumbs.length - 1;
          return (
            <li
              key={crumb.path || "project"}
              className="flex min-w-0 shrink-0 items-center"
              data-file-crumb
              onContextMenu={(event) => props.onPathContextMenu(event, crumb)}
              data-current-file-crumb={current}
            >
              {current ? (
                <span aria-current="page">
                  <BreadcrumbLabel
                    current
                    label={crumb.label}
                    pathLabel={crumb.path || props.projectName}
                  />
                </span>
              ) : hostPath && !isListableHostFolder(crumb.path) ? (
                <>
                  <BreadcrumbLabel label={crumb.label} pathLabel={crumb.path} />
                  <ChevronRightIcon
                    aria-hidden
                    className="mx-1 size-3.5 shrink-0 text-muted-foreground/60"
                  />
                </>
              ) : (
                <FolderContentsMenu key={props.relativePath} {...props} crumb={crumb} />
              )}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
