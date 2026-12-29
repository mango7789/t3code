import type { ProjectReadFileResult } from "@t3tools/contracts";
import { EnvironmentId } from "@t3tools/contracts";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

const registryTasks = vi.hoisted(() => new Set<() => void>());

vi.mock("~/rpc/atomRegistry", async () => {
  const { AtomRegistry } = await import("effect/reactivity");
  return {
    appAtomRegistry: AtomRegistry.make({
      scheduleTask: (task) => {
        registryTasks.add(task);
        return () => {
          registryTasks.delete(task);
        };
      },
    }),
  };
});
import {
  clearProjectFileQueryData,
  confirmProjectFileQueryData,
  getOptimisticProjectFileQueryData,
  getUnsavedProjectFile,
  resolveProjectFileQueryData,
  setProjectFileQueryData,
  updateProjectFileVersion,
} from "./projectFilesQueryState";

const environmentId = EnvironmentId.make("environment-project-files-query-test");

function drainRegistryTasks(): void {
  while (registryTasks.size > 0) {
    const tasks = [...registryTasks];
    registryTasks.clear();
    for (const task of tasks) task();
  }
}

describe("project files queries", () => {
  afterEach(() => {
    clearProjectFileQueryData(environmentId, "/repo", "convex.json");
    drainRegistryTasks();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("keeps the latest optimistic draft when an older write finishes", () => {
    vi.stubGlobal("window", {});
    const initial = {
      relativePath: "convex.json",
      contents: '{"nodeVersion":"20"}',
      byteLength: 20,
      truncated: false,
    } satisfies ProjectReadFileResult;
    setProjectFileQueryData(environmentId, "/repo", "convex.json", '{"nodeVersion":"220"}', "base");
    setProjectFileQueryData(environmentId, "/repo", "convex.json", '{"nodeVersion":"22"}');
    expect(getUnsavedProjectFile(environmentId, "/repo", "convex.json")?.data.contentVersion).toBe(
      "base",
    );
    updateProjectFileVersion(environmentId, "/repo", "convex.json", "first-save");

    expect(getOptimisticProjectFileQueryData(environmentId, "/repo", "convex.json")?.contents).toBe(
      '{"nodeVersion":"22"}',
    );

    expect(
      confirmProjectFileQueryData(environmentId, "/repo", "convex.json", '{"nodeVersion":"220"}'),
    ).toBe(false);

    expect(resolveProjectFileQueryData(environmentId, "/repo", "convex.json", initial)).toEqual({
      relativePath: "convex.json",
      contents: '{"nodeVersion":"22"}',
      byteLength: 20,
      contentVersion: "first-save",
      truncated: false,
    });

    expect(
      confirmProjectFileQueryData(environmentId, "/repo", "convex.json", '{"nodeVersion":"22"}'),
    ).toBe(true);
    drainRegistryTasks();
    // With no preview open, the saved overlay stays after its unsaved mount is released.
    expect(getOptimisticProjectFileQueryData(environmentId, "/repo", "convex.json")?.contents).toBe(
      '{"nodeVersion":"22"}',
    );
  });

  it("keeps a conflict paused across new edits and accepts only the reviewed disk version", () => {
    vi.stubGlobal("window", {});
    const file = [environmentId, "/repo", "convex.json"] as const;
    setProjectFileQueryData(...file, "draft", "base");
    updateProjectFileVersion(...file, null);
    const reviewed = getUnsavedProjectFile(...file);
    setProjectFileQueryData(...file, "new draft", "other");
    expect(getUnsavedProjectFile(...file)).toMatchObject({
      conflict: true,
      data: { contents: "new draft", contentVersion: "base" },
    });
    expect(getUnsavedProjectFile(...file)?.data).not.toBe(reviewed?.data);
    updateProjectFileVersion(...file, "reviewed");
    setProjectFileQueryData(...file, "typing again", "base");
    const resumed = getUnsavedProjectFile(...file);
    expect(resumed?.conflict).toBeUndefined();
    expect(resumed?.data.contentVersion).toBe("reviewed");
  });
});
