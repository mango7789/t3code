import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { useRef, useState } from "react";
import { expect, it, vi } from "vite-plus/test";

import { act, fakeTimers, render } from "../../../test/render";
import { useActiveThreadRef } from "../../hooks/useActiveThreadRef";
import { useFocusComposerOnThreadOpen } from "./useFocusComposerOnThreadOpen";

function ThreadProbe(props: { threadId: string; coarse?: boolean }) {
  const composerRef = useRef<HTMLTextAreaElement>(null);
  const [root, setRoot] = useState<HTMLDivElement | null>(null);
  useFocusComposerOnThreadOpen(
    useActiveThreadRef({
      environmentId: EnvironmentId.make("rename"),
      id: ThreadId.make(props.threadId),
    }),
    root,
    true,
    false,
    () => {
      if (!props.coarse) composerRef.current?.focus();
    },
  );
  return (
    <div ref={setRoot}>
      <button type="button">Recent threads</button>
      <div data-sidebar-row="thread:beta">
        <input aria-label="Thread title" />
      </div>
      <input aria-label="Search threads" aria-controls="sidebar-thread-search-results" />
      <div data-thread-find-bar>
        <input aria-label="Find in thread" />
      </div>
      <textarea aria-label="Message" ref={composerRef} />
    </div>
  );
}

// A double-click can begin renaming during navigation. A search result can also
// focus its find bar before the new thread's composer mounts.
it.each(["Thread title", "Search threads", "Find in thread"])(
  "keeps focus in %s on thread entry",
  async (name) => {
    // Focus lands immediately on mount and must not steal a rename input on the next frame either.
    using _frames = fakeTimers();
    await using screen = await render(<ThreadProbe threadId="alpha" />, {
      // A bare hook probe; nothing here navigates.
      router: false,
    });
    expect(document.activeElement).toBe(screen.getByRole("textbox", { name: "Message" }).element());

    const input = screen.getByRole("textbox", { name });
    input.element().focus();
    await screen.rerender(<ThreadProbe threadId="beta" />);
    await act(() => vi.advanceTimersToNextFrame());
    expect(document.activeElement).toBe(input.element());
  },
);

it("leaves focus on the picker trigger when switching from touch to mouse in the same thread", async () => {
  await using screen = await render(<ThreadProbe threadId="alpha" coarse />, {
    // The probe supplies the thread directly.
    router: false,
  });
  const trigger = screen.getByRole("button", { name: "Recent threads" });
  trigger.element().focus();
  await screen.rerender(<ThreadProbe threadId="alpha" />);
  await expect.element(trigger).toHaveFocus();

  await screen.rerender(<ThreadProbe threadId="beta" />);
  await expect.element(screen.getByRole("textbox", { name: "Message" })).toHaveFocus();
});
