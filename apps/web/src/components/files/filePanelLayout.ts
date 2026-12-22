import { createContext, type ReactNode, type Ref } from "react";

export const PANEL_TAB_ROW_CLASS =
  "relative flex h-7 min-w-0 shrink-0 items-center bg-muted/40 after:pointer-events-none after:absolute after:inset-x-0 after:bottom-0 after:h-px after:bg-border/60";

export const FILE_EXPLORER_ROW_CLASS =
  "flex h-7 min-h-7 min-w-0 shrink-0 items-center bg-background";

export interface FilePanelState {
  folder: string | null;
  search: boolean;
  query: string;
  compareFrom: string | null;
  comparison: readonly [string, string] | null;
}

export const initialFilePanelState: FilePanelState = {
  folder: null,
  search: false,
  query: "",
  compareFrom: null,
  comparison: null,
};

export interface FileExplorerControl {
  visible: boolean;
  toggle: () => void;
}

export const FilePanelLayoutContext = createContext<{
  tabs: ReactNode;
  directory: { folderPath?: string } | undefined;
  state: FilePanelState;
  update: (patch: Partial<FilePanelState>) => void;
  onOpenFile: (() => void) | undefined;
  explorerRef: Ref<FileExplorerControl>;
} | null>(null);
