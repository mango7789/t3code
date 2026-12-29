import { RegistryContext } from "@effect/atom-react";
import { EnvironmentId, ThreadId, type ProjectSearchEntriesResult } from "@t3tools/contracts";
import { AsyncResult, Atom, AtomRegistry } from "effect/reactivity";
import { describe, expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

const searches = vi.hoisted(() => ({
  atoms: new Map<string, unknown>(),
  requested: [] as string[],
}));

const primaryEnvironmentId = EnvironmentId.make("primary");
const activeThreadRef = {
  environmentId: primaryEnvironmentId,
  threadId: ThreadId.make("thread-1"),
} as const;

vi.mock(import("../../hooks/useActiveProjectTarget"), () => ({
  useActiveProjectTarget: () => ({
    environmentId: primaryEnvironmentId,
    cwd: "/repo",
    projectName: "demo-app",
    threadRef: activeThreadRef,
  }),
}));
vi.mock(import("../../state/filesystem"), async (original) => ({
  ...(await original()),
  useFilesystemReadAccess: () => ({ canReadFiles: true, isPending: false, error: null }),
}));
vi.mock(import("../../state/projects"), async (original) => {
  const actual = await original();
  return {
    ...actual,
    projectEnvironment: {
      ...actual.projectEnvironment,
      searchEntries: ((target: { input: { query: string } }) => {
        searches.requested.push(target.input.query);
        return searches.atoms.get(target.input.query);
      }) as unknown as typeof actual.projectEnvironment.searchEntries,
    },
  };
});

import { fakeTimers, render } from "../../../test/render";
import { selectActiveRightPanelSurface, useRightPanelStore } from "../../rightPanelStore";
import { ProjectFilePicker } from "./ProjectFilePicker";

function searchAtom(query: string) {
  const atom = Atom.make<AsyncResult.AsyncResult<ProjectSearchEntriesResult, Error>>(
    AsyncResult.initial(true),
  ).pipe(Atom.keepAlive);
  searches.atoms.set(query, atom);
  return atom;
}

function fileResults(...paths: ReadonlyArray<string>) {
  return AsyncResult.success({
    entries: paths.map((path) => ({ path, kind: "file" as const })),
    truncated: false,
  });
}

function resetSearches() {
  searches.atoms.clear();
  searches.requested.length = 0;
  return AtomRegistry.make();
}

describe("useProjectFilePickerQuery", () => {
  it("switches to the previous project file while indexing, without replaying its reveal", async () => {
    const registry = resetSearches();
    searchAtom("");
    const store = useRightPanelStore.getState();
    using _restore = { [Symbol.dispose]: () => useRightPanelStore.setState(store) };
    const active = () =>
      selectActiveRightPanelSurface(useRightPanelStore.getState().byThreadKey, activeThreadRef);
    store.openFile(activeThreadRef, "src/one.ts", { line: 12, column: 3 });
    const original = active();
    store.openFile(activeThreadRef, "ssh://test/home/outside.ts", 1, "kept", "remote");
    store.openFile(activeThreadRef, "/outside/other.ts");
    store.openFile(activeThreadRef, "src/two.ts");
    const setOpen = vi.fn();
    await using screen = await render(
      <RegistryContext.Provider value={registry}>
        <ProjectFilePicker setOpen={setOpen} />
      </RegistryContext.Provider>,
      { router: false },
    );
    await expect
      .element(screen.getByRole("option", { name: /one\.ts/ }))
      .toHaveAttribute("data-active", "true");
    expect(screen.container.querySelectorAll('[role="option"]')).toHaveLength(2);
    await userEvent.keyboard("{Enter}");
    expect(active()).toBe(original);
    expect(setOpen).toHaveBeenCalledWith(false);
  });

  it("opens the highlighted file on Enter after navigating while a narrower search loads", async () => {
    const registry = resetSearches();
    const initial = searchAtom("");
    const narrowedMulti = searchAtom("d");
    const narrowedSingle = searchAtom("de");
    const reordered = searchAtom("delta-next");
    const setOpen = vi.fn();

    // Isolated picker test; no router navigation is exercised.
    await using screen = await render(
      <RegistryContext.Provider value={registry}>
        <ProjectFilePicker setOpen={setOpen} />
      </RegistryContext.Provider>,
      { router: false },
    );
    using openFile = vi
      .spyOn(useRightPanelStore.getState(), "openFile")
      .mockImplementation(() => {});

    await vi.waitFor(() => expect(searches.requested).toContain(""));
    registry.set(initial, fileResults("src/alpha.ts", "src/beta.ts", "src/gamma.ts"));
    await expect.element(screen.getByRole("option", { name: /beta\.ts/ })).toBeVisible();

    const search = screen.getByPlaceholder("Search files…");
    await userEvent.type(search, "d");
    await userEvent.keyboard("{ArrowDown}");
    await vi.waitFor(() => expect(searches.requested).toContain("d"));

    registry.set(narrowedMulti, fileResults("src/alpha.ts", "src/delta.ts"));
    await expect
      .element(screen.getByRole("option", { name: /delta\.ts/ }))
      .toHaveAttribute("data-active", "true");

    // A position refines the destination without resetting the selected file.
    await userEvent.keyboard(":42:7");
    await expect
      .element(screen.getByRole("option", { name: /delta\.ts/ }))
      .toHaveAttribute("data-active", "true");
    await userEvent.keyboard("{Enter}");
    expect(openFile).toHaveBeenCalledWith(activeThreadRef, "src/delta.ts", { line: 42, column: 7 });
    openFile.mockClear();
    setOpen.mockClear();

    await userEvent.fill(search, "de");
    await userEvent.keyboard("{ArrowDown}");
    await vi.waitFor(() => expect(searches.requested).toContain("de"));
    await userEvent.keyboard("{Enter}");
    expect(openFile).not.toHaveBeenCalled();
    expect(setOpen).not.toHaveBeenCalled();

    registry.set(narrowedSingle, fileResults("src/delta.ts"));
    await expect
      .element(screen.getByRole("option", { name: /delta\.ts/ }))
      .toHaveAttribute("data-active", "true");

    await vi.waitFor(() => expect(openFile).toHaveBeenCalledTimes(1));
    expect(openFile).toHaveBeenCalledWith(activeThreadRef, "src/delta.ts");
    expect(setOpen).toHaveBeenCalledWith(false);

    // The previous default is still a fuzzy match but now ranks below the exact match.
    openFile.mockClear();
    registry.set(narrowedSingle, fileResults("src/delta.ts", "src/denmark.ts"));
    await expect.element(screen.getByRole("option", { name: /denmark\.ts/ })).toBeVisible();
    await userEvent.keyboard("{ArrowDown}");
    {
      // Confirming a query should start its lookup without waiting for the typing timer.
      using _typing = fakeTimers();
      await userEvent.fill(search, "delta-next:19:3");
      expect(searches.requested).not.toContain("delta-next");
      await userEvent.keyboard("{Enter}");
      expect(searches.requested).toContain("delta-next");
    }
    expect(openFile).not.toHaveBeenCalled();
    registry.set(reordered, fileResults("src/delta-next.ts", "src/delta.ts"));
    await vi.waitFor(() => expect(openFile).toHaveBeenCalledTimes(1));
    expect(openFile).toHaveBeenCalledWith(activeThreadRef, "src/delta-next.ts", {
      line: 19,
      column: 3,
    });
  });
});
