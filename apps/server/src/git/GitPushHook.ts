import { GitCommandError, type ProjectId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as HookRegistry from "../hooks/HookRegistry.ts";
import type * as GitVcsDriver from "../vcs/GitVcsDriver.ts";

type Authorizer = NonNullable<
  NonNullable<
    Parameters<GitVcsDriver.GitVcsDriver["Service"]["pushCurrentBranch"]>[2]
  >["authorizePush"]
>;

export function authorizeResolvedPush(input: {
  readonly registry: HookRegistry.HookRegistry["Service"];
  readonly projectId: ProjectId;
  readonly cwd: string;
}): Authorizer {
  return Effect.fn("GitPushHook.authorizeResolvedPush")(function* (
    target: Parameters<Authorizer>[0],
  ) {
    const branches =
      target.branch === target.targetBranch
        ? [target.branch]
        : [target.branch, target.targetBranch];
    for (const branch of branches) {
      const decision = yield* input.registry
        .runEvent({
          projectId: input.projectId,
          event: "before_github_push",
          payload: {
            cwd: input.cwd,
            branch,
            commitSha: target.commitSha,
            remoteName: target.remoteName,
            targetBranch: target.targetBranch,
          },
        })
        .pipe(
          Effect.mapError(
            (cause) =>
              new GitCommandError({
                operation: "before-github-push",
                command: "git push",
                cwd: input.cwd,
                detail: "The pre-push hook could not run; the push was blocked.",
                cause,
              }),
          ),
        );
      if (!decision.allowed)
        return yield* new GitCommandError({
          operation: "before-github-push",
          command: "git push",
          cwd: input.cwd,
          detail: HookRegistry.hookDenialInstruction(
            decision.messages,
            "Blocked by an active pre-push hook.",
          ),
        });
    }
  });
}
