import * as Atom from "effect/reactivity/Atom";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ServerConfig } from "@t3tools/contracts/server";
import { expect, it, vi } from "vite-plus/test";
import { serverEnvironment } from "../state/server";
import { resolveSnoozePresets } from "./Sidebar.snooze";

it("offers Auto only for a server that supports it", () => {
  const capabilities = new Map([
    [EnvironmentId.make("current"), { threadAutoSnooze: true }],
    [EnvironmentId.make("older"), { threadSnooze: true }],
  ]);
  using _config = vi
    .spyOn(serverEnvironment, "configValueAtom")
    .mockImplementation((environmentId) => {
      const known = environmentId === null ? undefined : capabilities.get(environmentId);
      return Atom.make(
        known ? ({ environment: { capabilities: known } } as unknown as ServerConfig) : null,
      );
    });
  const lastItem = (environment: string) =>
    resolveSnoozePresets(
      new Date("2026-04-10T12:00:00.000Z"),
      "12-hour",
      EnvironmentId.make(environment),
    ).at(-1)?.id;

  expect(lastItem("current")).toBe("auto");
  expect(lastItem("older")).toBe("indefinite");
  expect(lastItem("not-loaded")).toBe("indefinite");
});
