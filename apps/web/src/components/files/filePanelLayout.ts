import { createContext, type Ref } from "react";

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
  state: FilePanelState;
  update: (patch: Partial<FilePanelState>) => void;
  onOpenFile: (() => void) | undefined;
  explorerRef: Ref<FileExplorerControl>;
} | null>(null);
