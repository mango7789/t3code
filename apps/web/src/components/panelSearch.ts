import { createContext, type Ref } from "react";

export interface PageFindControl {
  visible: boolean;
  toggle: () => void;
}

export const PageFindContext = createContext<Ref<PageFindControl>>(null);
export const SubagentFilterContext = createContext("");
