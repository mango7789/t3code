import { EnvironmentId } from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";

import { render } from "../../../test/render";
import { ProposedPlanCard } from "./ProposedPlanCard";

const writeFile = vi.hoisted(() =>
  vi.fn<(request: unknown) => Promise<{ _tag: "Success"; value: { relativePath: string } }>>(),
);

vi.mock(import("~/state/session"), async (original) => ({
  ...(await original()),
  readEnvironmentScope: (() => true) as never,
  useEnvironmentScope: (() => true) as never,
}));
vi.mock(import("~/state/use-atom-command"), () => ({
  useAtomCommand: (() => writeFile) as never,
}));

it("collapses a long plan whose lines end in bare carriage returns", async () => {
  const plan = ["# Plan", ...Array.from({ length: 21 }, (_, i) => `- Step ${i + 1}`)].join("\r");

  await using screen = await render(
    <ProposedPlanCard
      planMarkdown={plan}
      environmentId={EnvironmentId.make("environment-local")}
      cwd="/workspace"
      workspaceRoot="/workspace"
    />,
  );

  await expect.element(screen.getByRole("button", { name: "Expand plan" })).toBeVisible();
  await expect.element(screen.getByText("Step 21")).not.toBeInTheDocument();
  await screen.getByRole("button", { name: "Expand plan" }).click();
  await expect.element(screen.getByText("Step 21")).toBeVisible();
});

it("copies the full code when the collapsed plan preview ends inside a code block", async () => {
  const code = Array.from({ length: 80 }, (_, i) => `  echo line-${i}`).join("\n");
  const plan = [
    "# Plan",
    "",
    "```bash",
    "  echo line-0",
    "```",
    "",
    "- Example",
    "  ~~~bash",
    ...code.split("\n").map((line) => "  " + line),
    "  ~~~",
    "",
    "Next step",
  ].join("\n");
  await using screen = await render(
    <ProposedPlanCard
      planMarkdown={plan}
      environmentId={EnvironmentId.make("environment-local")}
      cwd="/workspace"
      workspaceRoot="/workspace"
    />,
  );
  using write = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue(undefined);
  await expect.element(screen.getByRole("button", { name: "Expand plan" })).toBeVisible();
  expect(screen.container.textContent).not.toContain("echo line-79");
  const copy = screen.getByRole("button", { name: "Copy code", exact: true });
  await copy.nth(1).click();
  expect(write).toHaveBeenLastCalledWith(code);
  await copy.first().click();
  expect(write).toHaveBeenLastCalledWith("  echo line-0");
});
