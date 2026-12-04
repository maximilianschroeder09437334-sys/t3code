import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";
import { threadSearchMatchKey } from "@t3tools/client-runtime/state/thread-search";

import { makeThreadShellFixture } from "../../test-fixtures";
import { filterHomeThreads } from "./filterHomeThreads";

const localEnv = EnvironmentId.make("local");
const remoteEnv = EnvironmentId.make("remote");
const projectA = ProjectId.make("project-a");
const projectB = ProjectId.make("project-b");

function thread(id: string, title: string, environmentId: EnvironmentId, projectId: ProjectId) {
  return makeThreadShellFixture({ id: ThreadId.make(id), title, environmentId, projectId });
}

const threads = [
  thread("t1", "Fix login redirect", localEnv, projectA),
  thread("t2", "Add billing page", localEnv, projectB),
  thread("t3", "Fix login redirect on remote", remoteEnv, projectA),
];
const base = { threads, searchQuery: "", nowMs: Date.parse("2026-12-05T00:00:00.000Z") };

describe("filterHomeThreads", () => {
  it("returns every thread without a scope or query", () => {
    expect(
      filterHomeThreads({ ...base, environmentId: null, projectRefs: null }).map((t) => t.id),
    ).toEqual(["t1", "t2", "t3"]);
  });

  it("scopes to an environment and to project refs", () => {
    expect(
      filterHomeThreads({ ...base, environmentId: remoteEnv, projectRefs: null }).map((t) => t.id),
    ).toEqual(["t3"]);
    expect(
      filterHomeThreads({
        ...base,
        environmentId: null,
        projectRefs: [{ environmentId: localEnv, projectId: projectB }],
      }).map((t) => t.id),
    ).toEqual(["t2"]);
  });

  it("keeps title matches, applying the scope first", () => {
    expect(
      filterHomeThreads({
        ...base,
        environmentId: localEnv,
        projectRefs: null,
        searchQuery: "login",
      }).map((t) => t.id),
    ).toEqual(["t1"]);
  });

  it("also keeps threads whose messages match", () => {
    const contentMatchKeys = new Set([
      threadSearchMatchKey({ environmentId: localEnv, threadId: ThreadId.make("t2") }),
    ]);
    expect(
      filterHomeThreads({
        ...base,
        environmentId: null,
        projectRefs: null,
        searchQuery: "login",
        contentMatchKeys,
      })
        .map((t) => t.id)
        .toSorted(),
    ).toEqual(["t1", "t2", "t3"]);
  });

  it("returns nothing when nothing matches", () => {
    expect(
      filterHomeThreads({
        ...base,
        environmentId: null,
        projectRefs: null,
        searchQuery: "zzzzqqq",
      }),
    ).toEqual([]);
  });
});
