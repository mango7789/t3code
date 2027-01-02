import { useState } from "react";
import { usePreviewPanelInlineSize } from "../../hooks/usePreviewPanelInlineSize";
import { useOwnerWindow } from "../../lib/ownerWindow";
import { requestWorkspaceFocus } from "../../lib/workspaceFocus";
import { RightPanelSheet } from "../RightPanelSheet";
import { RightPanelTabs, type RightPanelTabsProps } from "../RightPanelTabs";

type ChatRightPanelProps = Omit<RightPanelTabsProps, "mode" | "inlineSize" | "maximized"> & {
  readonly sheet: boolean;
  readonly maximized: boolean;
  readonly workspaceLayoutElement: HTMLElement | null;
  readonly widthStorageKey: string;
  readonly sheetAnimationDurationMs: number;
  readonly onCloseSheet: () => void;
};

const PANEL_TERMINAL_INPUT = '[data-terminal-owner="right-panel"] [data-active-terminal] textarea';

/**
 * The right panel, inline beside the chat column or as a sheet on narrow
 * layouts. Its width follows a resize drag every frame, so the width state
 * lives here rather than in ChatView.
 */
export function ChatRightPanel(props: ChatRightPanelProps) {
  const {
    sheet,
    workspaceLayoutElement,
    widthStorageKey,
    sheetAnimationDurationMs,
    onCloseSheet,
    maximized,
    layoutControls,
    ...tabs
  } = props;
  const inlineSize = usePreviewPanelInlineSize({
    container: workspaceLayoutElement,
    widthStorageKey,
  });
  const { document } = useOwnerWindow();
  // Read while rendering the switch to the sheet: by the time this component's effects clean up,
  // React has removed the inline panel and its terminal has lost focus.
  const [layout, setLayout] = useState({ sheet, terminalHadFocus: false });
  if (layout.sheet !== sheet) {
    const terminalHadFocus =
      sheet && Boolean(document.activeElement?.matches(PANEL_TERMINAL_INPUT));
    setLayout({ sheet, terminalHadFocus });
  }
  // The sheet would focus its first control, Close Terminal.
  const returnFocusToTerminal = () => {
    setLayout({ sheet, terminalHadFocus: false });
    requestWorkspaceFocus({ area: "panel", selector: PANEL_TERMINAL_INPUT }, document);
    return false;
  };
  if (!sheet) {
    return <RightPanelTabs {...tabs} mode="inline" maximized={maximized} inlineSize={inlineSize} />;
  }
  return (
    <RightPanelSheet
      animationDurationMs={sheetAnimationDurationMs}
      initialFocus={layout.terminalHadFocus ? returnFocusToTerminal : undefined}
      open={tabs.open === true}
      onClose={onCloseSheet}
    >
      <RightPanelTabs
        {...tabs}
        mode="sheet"
        inlineSize={inlineSize}
        layoutControls={layoutControls}
      />
    </RightPanelSheet>
  );
}
