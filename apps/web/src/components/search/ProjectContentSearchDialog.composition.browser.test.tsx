import "~/index.css";

import { EnvironmentId, ThreadId, type ProjectContentMatch } from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { act, render } from "../../../test/render";
import { useRightPanelStore } from "../../rightPanelStore";
import { CommandDialog, CommandDialogPopup } from "../ui/command";
import { ProjectContentSearchDialog } from "./ProjectContentSearchDialog";

const threadRef = {
  environmentId: EnvironmentId.make("local"),
  threadId: ThreadId.make("thread"),
};

const { search } = vi.hoisted(() => ({
  search: {
    canReadFiles: true,
    isCheckingAccess: false,
    hasQuery: true,
    isPending: false,
    error: null,
    invalidRegex: false,
    truncated: false,
    matches: [
      { path: "a.ts", lineNumber: 1, lineContent: "計画", matchRanges: [] },
      { path: "b.ts", lineNumber: 2, lineContent: "計画", matchRanges: [] },
      { path: "c.ts", lineNumber: 3, lineContent: "計画", matchRanges: [] },
    ] as readonly ProjectContentMatch[],
  },
}));

vi.mock("~/hooks/useActiveProjectTarget", () => ({
  useActiveProjectTarget: () => ({
    environmentId: threadRef.environmentId,
    cwd: "/workspace",
    projectName: "workspace",
    threadRef,
  }),
}));
vi.mock("~/hooks/useTheme", () => ({
  useRenderedAppearance: () => "light",
  useTheme: () => ({ theme: "t3-chat", resolvedTheme: "light", appearanceMode: "light" }),
}));
vi.mock("~/state/session", async (original) => ({
  ...(await original<typeof import("~/state/session")>()),
  readEnvironmentScope: () => true,
}));
vi.mock("~/state/queries", async (original) => ({
  ...(await original<typeof import("~/state/queries")>()),
  useProjectContentSearch: () => search,
}));

it("ignores composing keys in the search", async () => {
  using openFile = vi.spyOn(useRightPanelStore.getState(), "openFile").mockImplementation(() => {});
  const onOpenChange = vi.fn();
  await using _screen = await render(<ProjectContentSearchDialog onOpenChange={onOpenChange} />);
  const input = page.getByRole("combobox");
  await input.fill("計画");

  for (const composition of [
    { key: "ArrowDown", isComposing: true, keyCode: 40 },
    { key: "ArrowDown", isComposing: false, keyCode: 229 },
    { key: "Enter", isComposing: true, keyCode: 13 },
    { key: "Enter", isComposing: false, keyCode: 229 },
  ]) {
    const event = new KeyboardEvent("keydown", { ...composition, bubbles: true, cancelable: true });
    await act(() => input.element().dispatchEvent(event));
  }
  expect(onOpenChange).not.toHaveBeenCalled();
  expect(openFile).not.toHaveBeenCalled();

  await userEvent.keyboard("{Enter}");
  expect(onOpenChange).toHaveBeenCalledExactlyOnceWith(false);
  expect(openFile).toHaveBeenCalledExactlyOnceWith(threadRef, "a.ts", 1);
});

it("counts the full file and scrolls from the first match to the unmounted last one and back", async () => {
  const matches = search.matches;
  search.matches = Array.from({ length: 150 }, (_, index) => ({
    path: "big.ts",
    lineNumber: index + 1,
    lineContent: "計画",
    matchRanges: [],
  }));
  try {
    await using _screen = await render(
      <CommandDialog open>
        <CommandDialogPopup aria-label="Search project contents" className="h-105 overflow-hidden">
          <ProjectContentSearchDialog onOpenChange={vi.fn()} />
        </CommandDialogPopup>
      </CommandDialog>,
    );
    await page.getByRole("combobox").fill("計画");
    const first = page.getByRole("option", { name: /^1\s*計画/ });
    const last = page.getByRole("option", { name: /^150\s*計画/ });
    await expect.element(first).toBeInViewport();
    await expect.element(last).not.toBeInTheDocument();
    await expect.element(page.getByText("150", { exact: true })).toBeVisible();
    await userEvent.keyboard("{ArrowUp}");
    await expect.element(last).toHaveAttribute("aria-selected", "true");
    await expect.element(last).toBeInViewport();
    await userEvent.keyboard("{ArrowDown}");
    await expect.element(first).toBeInViewport();
    await expect.element(first).toHaveAttribute("aria-selected", "true");
  } finally {
    search.matches = matches;
  }
});

it("follows displayed file groups and opens the first matched column in the original line", async () => {
  const matches = search.matches;
  search.matches = [
    matches[0]!,
    matches[1]!,
    {
      path: "a.ts",
      lineNumber: 8,
      lineContent: "\t中文  計画",
      matchRanges: [{ start: 5, end: 7 }],
    },
  ];
  using openFile = vi.spyOn(useRightPanelStore.getState(), "openFile").mockImplementation(() => {});
  try {
    await using _screen = await render(<ProjectContentSearchDialog onOpenChange={vi.fn()} />);
    await page.getByRole("combobox").fill("計画");
    await userEvent.keyboard("{ArrowDown}{Enter}");
    expect(openFile).toHaveBeenCalledExactlyOnceWith(threadRef, "a.ts", { line: 8, column: 6 });
  } finally {
    search.matches = matches;
  }
});
