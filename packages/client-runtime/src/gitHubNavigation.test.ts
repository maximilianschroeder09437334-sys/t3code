import { expect, it } from "@effect/vitest";
import { gitHubNextStep } from "./gitHubNavigation.ts";

it("refreshes the selected branch by name and pins commits and files by object ID", () => {
  const repository = "user/repo";
  const sha = "a".repeat(40);
  const open = (kind: string, name: string) =>
    gitHubNextStep({ kind, name, sha }, repository)?.input;
  expect(open("branch", "topic/one")).toEqual({
    view: "commits",
    repository,
    revision: "topic/one",
    page: 1,
  });
  expect(open("commit", "Subject")?.revision).toBe(sha);
  expect(open("tree", "src")?.revision).toBe(sha);
  expect(open("blob", "code.ts")?.revision).toBe(sha);
  expect(open("removed", "deleted.ts")).toBeUndefined();
  expect(open("submodule", "lib")).toBeUndefined();
});
