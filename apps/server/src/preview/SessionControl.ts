// @effect-diagnostics globalTimers:off -- Browser ownership uses cancellable timers outside Effect callbacks.
import type { PreviewAutomationControlReason } from "@t3tools/contracts";

export class BrowserControlInterrupted extends Error {
  readonly reason: PreviewAutomationControlReason;
  constructor(
    message = "Browser control changed. Refresh the snapshot before trying again.",
    reason: PreviewAutomationControlReason = "interrupted",
  ) {
    super(message);
    this.reason = reason;
  }
}

const settle = (work: Promise<unknown>) =>
  work.then(
    () => undefined,
    () => undefined,
  );

/** Reserves control immediately, but drains running work before the new owner can act. */
export class SessionControl {
  readonly agentId: string | null;
  private readonly onGenerationChange: () => void;
  private tail: Promise<unknown> = Promise.resolve();
  private latestHuman: {
    entry: { viewerId: string; key: string; run: () => Promise<void> };
    result: Promise<void>;
  } | null = null;
  private pending: Promise<void> = Promise.resolve();
  private readonly handoff = new Set<Promise<void>>();
  private owner: string | null = null;
  private epoch = 0;
  private closed = false;
  private idleLease: {
    viewerId: string;
    idleMs: number;
    afterDrain: (() => Promise<void>) | undefined;
    timer: ReturnType<typeof setTimeout> | null;
    held: boolean;
    running: number;
  } | null = null;

  private clearIdleLease() {
    if (this.idleLease?.timer != null) clearTimeout(this.idleLease.timer);
    this.idleLease = null;
  }

  private refreshIdleLease() {
    const lease = this.idleLease;
    if (!lease) return;
    if (lease.timer !== null) clearTimeout(lease.timer);
    lease.timer = null;
    if (lease.held || lease.running > 0) return;
    lease.timer = setTimeout(() => {
      lease.timer = null;
      if (this.idleLease !== lease || this.owner !== lease.viewerId) return;
      void this.release(lease.viewerId, lease.afterDrain).catch(() => {});
    }, lease.idleMs);
  }

  setHumanHeld(viewerId: string, held: boolean) {
    const lease = this.idleLease;
    if (!lease || lease.viewerId !== viewerId || this.owner !== viewerId) return;
    lease.held = held;
    this.refreshIdleLease();
  }

  constructor(agentId: string | null, onGenerationChange: () => void = () => {}) {
    this.agentId = agentId;
    this.onGenerationChange = onGenerationChange;
  }

  get controller() {
    return this.owner;
  }

  get generation() {
    return this.epoch;
  }

  private enqueue<A>(run: () => Promise<A>): Promise<A> {
    this.latestHuman = null;
    const result = this.tail.then(run);
    this.tail = result.then(
      () => this.pending,
      () => this.pending,
    );
    return result;
  }

  /** An action can respond before its navigation commits, while later actions still wait. */
  track(work: Promise<unknown>) {
    this.pending = Promise.all([this.pending, settle(work)]).then(() => undefined);
  }

  /** Viewer input stays responsive, but control handoffs still drain its navigations. */
  trackUntilHandoff(work: Promise<unknown>) {
    const settled = settle(work).finally(() => {
      this.handoff.delete(settled);
    });
    this.handoff.add(settled);
  }

  private assertOpen() {
    if (this.closed) throw new BrowserControlInterrupted("This browser tab is closed.", "closed");
  }

  private changeOwner(owner: string | null) {
    this.latestHuman = null;
    this.clearIdleLease();
    this.owner = owner;
    this.epoch++;
    this.onGenerationChange();
  }

  private async action<A>(allowed: () => boolean, run: () => Promise<A>, deadlineMs?: number) {
    this.assertOpen();
    if (!allowed()) throw new BrowserControlInterrupted("You do not control this browser tab.");
    const epoch = this.epoch;
    return this.enqueue(async () => {
      this.assertOpen();
      if (epoch !== this.epoch || !allowed()) throw new BrowserControlInterrupted();
      if (deadlineMs !== undefined && performance.now() >= deadlineMs) {
        throw new DOMException(
          "This browser request expired before it could start.",
          "TimeoutError",
        );
      }
      return run();
    });
  }

  agentMayAct(agentId: string) {
    return this.agentId === null || this.agentId === agentId;
  }

  agent<A>(agentId: string, run: () => Promise<A>, deadlineMs?: number) {
    if (!this.agentMayAct(agentId))
      return Promise.reject(
        new BrowserControlInterrupted("This tab belongs to another agent.", "agentMismatch"),
      );
    if (this.owner !== null)
      return Promise.reject(
        new BrowserControlInterrupted("A human controls this tab.", "humanControl"),
      );
    return this.action(() => this.agentMayAct(agentId) && this.owner === null, run, deadlineMs);
  }

  agentCanActNow(agentId: string) {
    return this.agentMayAct(agentId) && this.owner === null;
  }

  /** Read without control or queueing so agents can observe without delaying human input. */
  observe<A>(run: () => Promise<A>) {
    this.assertOpen();
    return run();
  }

  system<A>(run: () => Promise<A>) {
    this.assertOpen();
    return this.enqueue(async () => {
      this.assertOpen();
      return run();
    });
  }

  human<A>(viewerId: string, run: () => Promise<A>) {
    const lease = this.idleLease?.viewerId === viewerId ? this.idleLease : null;
    if (lease) {
      lease.running++;
      this.refreshIdleLease();
    }
    return this.action(() => this.owner === viewerId, run).finally(() => {
      if (lease && this.idleLease === lease) {
        lease.running--;
        this.refreshIdleLease();
      }
    });
  }

  /** Replace only adjacent waiting work; the running action and intervening actions keep their order. */
  humanLatest(viewerId: string, key: string, run: () => Promise<void>): Promise<void> {
    if (this.closed || this.owner !== viewerId) return this.human(viewerId, run);
    const latest = this.latestHuman;
    if (latest?.entry.viewerId === viewerId && latest.entry.key === key) {
      latest.entry.run = run;
      return latest.result;
    }
    const entry = { viewerId, key, run };
    const result = this.human(viewerId, async () => {
      if (this.latestHuman?.entry === entry) this.latestHuman = null;
      await entry.run();
    });
    this.latestHuman = { entry, result };
    return result;
  }

  async take(
    viewerId: string,
    idle?: { readonly idleMs: number; readonly afterDrain?: () => Promise<void> },
  ) {
    this.assertOpen();
    if (this.owner !== null && this.owner !== viewerId) {
      throw new BrowserControlInterrupted("Another viewer controls this browser tab.");
    }
    if (this.owner !== viewerId) this.changeOwner(viewerId);
    if (idle && this.idleLease === null) {
      this.idleLease = {
        viewerId,
        idleMs: idle.idleMs,
        afterDrain: idle.afterDrain,
        timer: null,
        held: false,
        running: 0,
      };
    }
    return this.human(viewerId, async () => {});
  }

  async release(viewerId: string, afterDrain: () => Promise<void> = async () => {}) {
    this.assertOpen();
    if (this.owner !== viewerId) {
      throw new BrowserControlInterrupted(
        "Only the controlling viewer can release this browser tab.",
      );
    }
    this.changeOwner(null);
    await this.enqueue(async () => {
      await Promise.all(this.handoff);
      await afterDrain();
    });
  }

  async disconnect(viewerId: string, afterDrain?: () => Promise<void>) {
    if (!this.closed && this.owner === viewerId) await this.release(viewerId, afterDrain);
  }

  async close() {
    if (!this.closed) {
      this.closed = true;
      this.changeOwner(null);
    }
    await this.tail;
  }
}
