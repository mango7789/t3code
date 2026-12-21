import { RefreshIcon } from "~/components/ui/refresh-icon";
import { Spinner } from "~/components/ui/spinner";
import type { EnvironmentId } from "@t3tools/contracts";
import { ArrowLeftIcon, ChevronRightIcon } from "lucide-react";
import { T, useGT, useMessages, Var } from "gt-react";
import { type MouseEvent, useState } from "react";

import { MaterialEntryIcon } from "~/components/files/MaterialEntryIcon";
import {
  Menu,
  MenuGroup,
  MenuItem,
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  MenuTrigger,
} from "~/components/ui/menu";
import { useTheme } from "~/hooks/useTheme";
import { cn } from "~/lib/utils";
import { isHostPath } from "@t3tools/shared/path";

import {
  type FileBreadcrumb,
  fileBreadcrumbChildren,
  fileBreadcrumbParent,
  fileBreadcrumbs,
  isListableHostFolder,
  joinHostPath,
} from "./filePath";
import { FILE_CRUMB_TRIGGER_CLASS } from "./fileSurfaceChrome";
import { useProjectEntriesQuery } from "./projectFilesQueryState";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import { TooltipPath } from "~/components/ui/tooltip";

interface FileBreadcrumbsProps {
  readonly cwd: string;
  readonly environmentId: EnvironmentId;
  readonly onPathContextMenu: (event: MouseEvent<HTMLElement>, crumb: FileBreadcrumb) => void;
  readonly onOpenFile: (relativePath: string) => void;
  readonly projectName: string;
  /** Current path; an empty path is the workspace root. */
  readonly relativePath: string;
  readonly workspaceMutationId: string | null;
}

function pathLabel(path: string, projectName: string): string {
  return path.slice(path.lastIndexOf("/") + 1) || projectName;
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
  readonly onDirectoryChange: (path: string) => void;
  readonly onOpenChange: (open: boolean) => void;
  readonly onOpenFile: (path: string) => void;
  readonly projectName: string;
  readonly rootPath: string;
  readonly workspaceMutationId: string | null;
}) {
  const messages = useMessages();
  const entriesQuery = useProjectEntriesQuery(
    props.environmentId,
    props.cwd,
    props.directoryPath,
    props.workspaceMutationId,
    messages,
  );
  const gt = useGT();
  const { resolvedTheme } = useTheme();
  const entries = entriesQuery.data?.entries ?? [];
  const entriesTruncated = entriesQuery.data?.truncated ?? false;
  const children = fileBreadcrumbChildren(entries, props.directoryPath);
  const directoryAvailable = entriesQuery.data !== null;
  const parentPath = fileBreadcrumbParent(props.directoryPath);
  const canGoBack =
    props.directoryPath !== props.rootPath &&
    parentPath !== null &&
    (props.rootPath === "" ||
      parentPath === props.rootPath ||
      parentPath.startsWith(`${props.rootPath}/`));

  return (
    <MenuPopup
      align="start"
      side="bottom"
      onKeyDown={(event) => {
        if (event.key !== "ArrowLeft" || !canGoBack || parentPath === null) return;
        event.preventDefault();
        event.stopPropagation();
        props.onDirectoryChange(parentPath);
      }}
    >
      {canGoBack && parentPath !== null ? (
        <>
          <MenuItem closeOnClick={false} onClick={() => props.onDirectoryChange(parentPath)}>
            <ArrowLeftIcon />
            <span className="truncate">
              <T>
                Back to <Var>{pathLabel(parentPath, props.projectName)}</Var>
              </T>
            </span>
          </MenuItem>
          <MenuSeparator />
        </>
      ) : null}
      <MenuGroup key={props.directoryPath}>
        {entriesQuery.isPending && entriesQuery.data === null ? (
          <MenuItem disabled>
            <Spinner />
            <T>Loading folder…</T>
          </MenuItem>
        ) : entriesQuery.error && entriesQuery.data === null ? (
          <MenuItem closeOnClick={false} onClick={entriesQuery.refresh}>
            <RefreshIcon refreshing={entriesQuery.isPending} />
            <span className="min-w-0 flex-1 truncate">
              <T>Retry loading folder</T>
            </span>
          </MenuItem>
        ) : !directoryAvailable && !entriesTruncated ? (
          <MenuItem disabled>
            <T>This folder is no longer available.</T>
          </MenuItem>
        ) : children.length === 0 ? (
          <MenuItem disabled>
            {entriesTruncated
              ? gt`No entries from this folder are available in the partial workspace index.`
              : gt`This folder is empty.`}
          </MenuItem>
        ) : (
          <MenuRadioGroup
            value={props.currentFilePath}
            onValueChange={(path) => {
              props.onOpenChange(false);
              props.onOpenFile(path);
            }}
          >
            {children.map((entry) => {
              const isCurrentFile =
                entry.kind === "file" && props.resolvePath(entry.path) === props.currentFilePath;
              const row = (
                <>
                  <MaterialEntryIcon
                    pathValue={entry.path}
                    kind={entry.kind}
                    theme={resolvedTheme}
                  />
                  <SharedTooltipTrigger
                    render={
                      <span
                        className={cn(
                          "min-w-0 flex-1 truncate",
                          entry.ignored && "text-muted-foreground",
                        )}
                      />
                    }
                    label={<TooltipPath>{entry.path}</TooltipPath>}
                    side="right"
                  >
                    {entry.label}
                  </SharedTooltipTrigger>
                </>
              );
              return entry.kind === "directory" ? (
                <MenuItem
                  key={entry.path}
                  closeOnClick={false}
                  onClick={() => props.onDirectoryChange(entry.path)}
                >
                  {row}
                  <ChevronRightIcon />
                </MenuItem>
              ) : (
                <MenuRadioItem
                  key={entry.path}
                  value={props.resolvePath(entry.path)}
                  closeOnClick
                  aria-current={isCurrentFile ? "page" : undefined}
                >
                  <span className="flex min-w-0 items-center gap-2">{row}</span>
                </MenuRadioItem>
              );
            })}
          </MenuRadioGroup>
        )}
      </MenuGroup>
      {entriesQuery.error && entriesQuery.data !== null ? (
        <>
          <MenuSeparator />
          <MenuItem closeOnClick={false} onClick={entriesQuery.refresh}>
            <RefreshIcon refreshing={entriesQuery.isPending} />
            <T>Refresh failed. Retry</T>
          </MenuItem>
        </>
      ) : null}
      {entriesTruncated ? (
        <>
          <MenuSeparator />
          <MenuItem disabled>
            <T>Some workspace entries are not shown.</T>
          </MenuItem>
        </>
      ) : null}
    </MenuPopup>
  );
}

function FolderContentsMenu(props: FileBreadcrumbsProps & { readonly crumb: FileBreadcrumb }) {
  const gt = useGT();
  const [open, setOpen] = useState(false);
  const host = isHostPath(props.crumb.path);
  const rootPath = host ? "" : props.crumb.path;
  const [directoryPath, setDirectoryPath] = useState(rootPath);
  const label = props.crumb.label;
  const resolvePath = (path: string) => (host ? joinHostPath(props.crumb.path, path) : path);

  const handleOpenChange = (nextOpen: boolean) => {
    setOpen(nextOpen);
    if (nextOpen) setDirectoryPath(rootPath);
  };

  return (
    <Menu open={open} onOpenChange={handleOpenChange}>
      <SharedTooltipTrigger
        disabled={open}
        label={<TooltipPath>{props.crumb.path || props.projectName}</TooltipPath>}
        render={
          <MenuTrigger
            aria-label={gt`Browse ${{ folder: label }}`}
            render={<button type="button" className={FILE_CRUMB_TRIGGER_CLASS} />}
          />
        }
      >
        <span className="max-w-40 truncate">{label}</span>
        <ChevronRightIcon className="size-3.5 shrink-0 text-muted-foreground/60" />
      </SharedTooltipTrigger>
      {open ? (
        <BreadcrumbMenuContent
          cwd={host ? props.crumb.path : props.cwd}
          currentFilePath={props.relativePath}
          resolvePath={resolvePath}
          directoryPath={directoryPath}
          environmentId={props.environmentId}
          onDirectoryChange={setDirectoryPath}
          onOpenChange={handleOpenChange}
          onOpenFile={props.onOpenFile}
          projectName={host ? label : props.projectName}
          rootPath={rootPath}
          workspaceMutationId={props.workspaceMutationId}
        />
      ) : null}
    </Menu>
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
