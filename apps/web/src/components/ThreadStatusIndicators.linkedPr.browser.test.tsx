import { EnvironmentId, type ThreadPullRequestLink } from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";

import { render } from "../../test/render";
import { AppAtomRegistryProvider } from "../rpc/atomRegistry";
import { makeThreadFixture } from "../test-fixtures";
import { ThreadRowLeadingStatus, ThreadSearchPullRequestNumber } from "./ThreadStatusIndicators";

const environmentId = EnvironmentId.make("environment-test");

vi.mock(import("../state/entities"), async (original) => ({
  ...(await original()),
  useProject: () => null,
  useServerConfigs: (() =>
    new Map([
      [environmentId, { environment: { capabilities: { threadPullRequests: true } } }],
    ])) as never,
}));

const link: ThreadPullRequestLink = {
  host: "github.com",
  repository: "example/repo",
  number: 7,
  url: "https://github.com/example/repo/pull/7",
  source: "manual",
  linkedAt: "2026-01-01T00:00:00Z",
  stack: null,
  snapshot: {
    state: "merged",
    title: "Linked change",
    headBranch: "deleted-branch",
    baseBranch: "main",
    isDraft: false,
    updatedAt: null,
    syncedAt: "2026-01-03T00:00:00Z",
  },
};

it("updates palette PR status from linked snapshots without a legacy link or branch PR", async () => {
  const row = (pullRequest: ThreadPullRequestLink) => (
    <AppAtomRegistryProvider>
      <ThreadRowLeadingStatus
        thread={makeThreadFixture({
          environmentId,
          linkedPullRequest: null,
          branchPullRequest: null,
          pullRequests: [pullRequest],
        })}
      />
    </AppAtomRegistryProvider>
  );
  await using screen = await render(row(link));
  await expect.element(screen.getByLabelText("PR #7 - Merged: Linked change")).toBeVisible();
  await expect.element(screen.getByLabelText("PR #7, status pending")).not.toBeInTheDocument();

  await screen.rerender(row({ ...link, snapshot: null }));
  await expect.element(screen.getByLabelText("PR #7, status pending")).toBeVisible();
  await expect
    .element(screen.getByLabelText("PR #7 - Merged: Linked change"))
    .not.toBeInTheDocument();

  await screen.rerender(
    row({ ...link, snapshot: { ...link.snapshot!, state: "open", isDraft: true } }),
  );
  await expect.element(screen.getByLabelText("PR #7 - Draft: Linked change")).toBeVisible();
  await expect.element(screen.getByLabelText("PR #7, status pending")).not.toBeInTheDocument();
});

it("shows the number of the pull request whose title matched the search", async () => {
  const other = {
    ...link,
    number: 12,
    url: "https://github.com/example/repo/pull/12",
    snapshot: { ...link.snapshot!, title: "Preserve drafts" },
  };
  const thread = makeThreadFixture({ environmentId, pullRequests: [link, other] });
  const row = (query: string) => (
    <AppAtomRegistryProvider>
      <ThreadSearchPullRequestNumber thread={thread} query={query} />
    </AppAtomRegistryProvider>
  );
  await using screen = await render(row("preserve drafts"));
  await expect.element(screen.getByText("#12", { exact: true })).toBeVisible();
  await screen.rerender(row("linked change"));
  await expect.element(screen.getByText("#7", { exact: true })).toBeVisible();
  await screen.rerender(row("linked drafts"));
  await expect.element(screen.getByRole("img")).not.toBeInTheDocument();
});
