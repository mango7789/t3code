import * as AzureDevOps from "./legacy/azure-devops/definition.ts";
import * as Bitbucket from "./legacy/bitbucket/definition.ts";
import { makeSourceControlDefinitionRegistry } from "@t3tools/source-control-core/shared/definition";
import * as CursorOrigin from "./legacy/cursor-origin/definition.ts";
import * as Forgejo from "./legacy/forgejo/definition.ts";
import * as GitCafe from "./legacy/gitcafe/definition.ts";
import * as GitHub from "@t3tools/source-control-github/shared/definition";
import * as GitLab from "./legacy/gitlab/definition.ts";
import * as TanStackSource from "./legacy/tanstack-source/definition.ts";

export { canonicalizePullRequestUrl as canonicalizeGitCafePullRequestUrl } from "./legacy/gitcafe/definition.ts";

/**
 * GitHub comes first as the client default for unknown hosts. GitCafe, TanStack Source and Origin
 * claim URLs first: GitHub and Forgejo accept the same routes on any hostname. GitLab's `/-/` routes
 * claim before GitHub's, which a nested project path can also match. Legacy definitions recognize historical links only.
 */
export const builtInSourceControlDefinitions = makeSourceControlDefinitionRegistry(
  [
    GitHub.definition,
    CursorOrigin.definition,
    GitLab.definition,
    GitCafe.definition,
    TanStackSource.definition,
    Forgejo.definition,
    Bitbucket.definition,
    AzureDevOps.definition,
  ],
  {
    claimChangeRequestUrlsFirst: [
      GitCafe.definition.kind,
      TanStackSource.definition.kind,
      CursorOrigin.definition.kind,
      AzureDevOps.definition.kind,
      GitLab.definition.kind,
    ],
    recognizeRemotesIn: [
      GitCafe.definition.kind,
      TanStackSource.definition.kind,
      CursorOrigin.definition.kind,
      Forgejo.definition.kind,
      GitHub.definition.kind,
      GitLab.definition.kind,
      AzureDevOps.definition.kind,
      Bitbucket.definition.kind,
    ],
  },
);
