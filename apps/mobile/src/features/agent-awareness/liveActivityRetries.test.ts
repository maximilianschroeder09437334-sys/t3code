import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { expect, it, vi } from "vite-plus/test";
import { installLiveActivityRetries } from "./liveActivityRetries";

it("waits for both a connection and relay write access, then unsubscribes", () => {
  const env = "server" as EnvironmentId;
  const connected = Atom.make<readonly EnvironmentId[]>([]);
  const writable = Atom.make(false);
  const missed = Atom.make<ReadonlySet<EnvironmentId>>(new Set([env]));
  const retry = vi.fn();
  const registry = AtomRegistry.make();
  const dispose = installLiveActivityRetries(registry, {
    connected,
    missed,
    writable: (get) => get(writable),
    retry,
  });
  try {
    registry.set(connected, [env]);
    expect(retry).not.toHaveBeenCalled();
    registry.set(writable, true);
    expect(retry).toHaveBeenCalledTimes(1);
    expect(retry).toHaveBeenCalledWith([env]);
    dispose();
    registry.set(writable, false);
    registry.set(writable, true);
    expect(retry).toHaveBeenCalledTimes(1);
  } finally {
    registry.dispose();
  }
});
