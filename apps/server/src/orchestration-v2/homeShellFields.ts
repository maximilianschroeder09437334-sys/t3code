// The server-derived home* shell fields (Home, sidebar, notifications and the phone read them).
// One derivation shared by the in-memory shell builder and the SQL one, so a snapshot and an
// incremental shell read give the same values.
import {
  firstHomeNextStepText,
  parseHomeActionableMaxiStep,
  parseHomeNextStep,
  type HomeNextStep,
} from "@t3tools/shared/homeNextStep";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type {
  OrchestrationV2PendingRuntimeRequestSummary,
  OrchestrationV2ThreadShell,
} from "@t3tools/contracts/orchestrationV2";
import type { ThreadGuestShare } from "@t3tools/contracts/guestShare";
import * as DateTime from "effect/DateTime";

const HOME_TEXT_LIMIT = 280;
/** A markdown heading, or a line that is only bold text. */
const HEADING_LINE = /^(?:#{1,6}\s|\*\*[^*]+\*\*:?$)/u;
const HOME_PLAN_STEP_LIMIT = 12;
const HOME_PLAN_STEP_TEXT_LIMIT = 80;
// Home labels tokens in whole k; finer values would push a shell update on every token of drift.
const HOME_CONTEXT_TOKEN_STEP = 1_000;

export interface HomeShellInput {
  /** Final answers of the current report run, newest first; empty when no report is current. */
  readonly reportTexts: ReadonlyArray<string>;
  readonly pendingRuntimeRequest: OrchestrationV2PendingRuntimeRequestSummary | null;
  readonly pendingRequestIds?: ReadonlyArray<string> | undefined;
  /** The pending request card's question or approval prompt, untrimmed. */
  readonly pendingRequestAskText: string | null | undefined;
  /** Newest pending message first. */
  readonly pendingGuests?: ReadonlyArray<{ id: string; text: string; submittedAt: string }>;
  readonly reportCompletedAt?: DateTime.Utc | null;
  readonly pendingGuestMessageCount: number;
  readonly hasActivityRun: boolean;
  readonly blockedOnThreadWait: boolean;
  readonly pendingBackgroundTasks: OrchestrationV2ThreadShell["pendingBackgroundTasks"];
  /** The latest run's handoff to a successor was released or started. */
  readonly handedOff: boolean;
  /** The newest todo list of the running run, oldest step first; null when it has none. */
  readonly planSteps?: ReadonlyArray<{
    readonly text: string;
    readonly status: "pending" | "running" | "completed";
  }> | null;
  /** Context tokens the active provider thread last reported; null when unknown. */
  readonly contextTokens?: number | null;
  /** Id of the run that wrote the current report; part of the ask key so a repeated ask resets "read". */
  readonly reportRunId?: string | null;
}

export type HomeShellFields = Pick<
  OrchestrationV2ThreadShell,
  | "homeFirstNextStep"
  | "homeNeedsYou"
  | "homeAskText"
  | "homeAskKey"
  | "homeOtherAskKeys"
  | "homeDoneText"
  | "homeHandedOff"
  | "homeDashboardSection"
  | "homeAutoWaitActive"
  | "homeWaitingOn"
  | "homePlanSteps"
  | "homeContextTokens"
> & {
  /** First report step that parses; the wait state reads it, clients do not. */
  readonly parsedNextStep: HomeNextStep;
};

/** Stable key of a report's ask: its run id plus a short FNV-1a hash of the ask text. */
function homeAskKeyOf(runId: string | null, askText: string): string {
  let hash = 0x811c9dc5;
  for (let index = 0; index < askText.length; index += 1) {
    hash ^= askText.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return `${runId ?? "none"}:${hash.toString(16)}`;
}

const WAIT_STEP_LINK = /^T3:\s+\[[^\]]+\]\(https:\/\/app\.t3\.codes\/threads\/[^)]+\):/iu;

export function deriveHomeShellFields(input: HomeShellInput): HomeShellFields {
  const report = input.reportTexts[0] ?? null;
  let parsed: HomeNextStep = null;
  for (const text of input.reportTexts) {
    parsed = parseHomeNextStep(text);
    if (parsed !== null) break;
  }
  const reportAsk = report === null ? null : parseHomeActionableMaxiStep(report);
  const rawFirstStep = report === null ? null : firstHomeNextStepText(report);
  const reportLines =
    report
      ?.split(/\r?\n/u)
      .map((line) => line.trim())
      .filter(Boolean) ?? [];
  // A report's section title says nothing on a card; clients strip the other markdown.
  const doneText =
    (reportLines.find((line) => !HEADING_LINE.test(line)) ?? reportLines[0])?.slice(
      0,
      HOME_TEXT_LIMIT,
    ) ?? null;
  const request =
    input.pendingRuntimeRequest?.kind === "auth_refresh" ? null : input.pendingRuntimeRequest;
  const guest = input.pendingGuests?.[0];
  const reportAt =
    input.reportCompletedAt == null ? Infinity : DateTime.toEpochMillis(input.reportCompletedAt);
  const requestAt =
    request?.createdAt == null ? -Infinity : DateTime.toEpochMillis(request.createdAt);
  const guestAt = guest ? Date.parse(guest.submittedAt) : -Infinity;
  // A report covers older cards. A later request gets both the text and the key.
  const showReport = reportAsk !== null && requestAt <= reportAt && guestAt <= reportAt;
  const showGuest =
    !showReport &&
    (guest !== undefined || input.pendingGuestMessageCount > 0) &&
    (request === null ||
      (request.kind === "user_input" && guestAt > requestAt) ||
      (reportAsk !== null && requestAt <= reportAt));
  const askText = showReport
    ? reportAsk
    : showGuest
      ? guest?.text.trim().slice(0, HOME_TEXT_LIMIT) || "Guest request"
      : request !== null
        ? input.pendingRequestAskText?.trim().slice(0, HOME_TEXT_LIMIT) ||
          (request.kind === "user_input" ? "Answer a question" : "Approval needed")
        : null;
  const needsYou = askText !== null;
  const askScope = showGuest
    ? `guest-${guest?.id ?? input.pendingGuestMessageCount}`
    : !showReport && request !== null
      ? `request-${request.id}`
      : (input.reportRunId ?? null);
  const otherAskKeys = (input.pendingRequestIds ?? [])
    .map((id) => `request-${id}`)
    .filter((scope) => scope !== askScope)
    .toSorted();
  if (reportAsk !== null && !showReport) {
    otherAskKeys.push(homeAskKeyOf(input.reportRunId ?? null, reportAsk));
  }
  for (const message of input.pendingGuests ?? []) {
    const scope = `guest-${message.id}`;
    if (scope !== askScope)
      otherAskKeys.push(
        homeAskKeyOf(scope, message.text.trim().slice(0, HOME_TEXT_LIMIT) || "Guest request"),
      );
  }
  const waitingOnChild = (input.pendingBackgroundTasks ?? []).some(
    (task) => task.kind === "subagent" && task.awaited === true && task.childThreadId != null,
  );
  const section: HomeShellFields["homeDashboardSection"] = needsYou
    ? "needs"
    : (parsed?.kind === "wait" && !input.hasActivityRun) ||
        input.blockedOnThreadWait ||
        waitingOnChild
      ? "waiting"
      : input.hasActivityRun
        ? "running"
        : "done";
  const planSteps =
    input.hasActivityRun && input.planSteps != null && input.planSteps.length > 0
      ? input.planSteps.slice(0, HOME_PLAN_STEP_LIMIT).map((step) => ({
          text: step.text.slice(0, HOME_PLAN_STEP_TEXT_LIMIT),
          status: step.status,
        }))
      : null;
  return {
    parsedNextStep: parsed,
    homePlanSteps: planSteps,
    homeContextTokens:
      input.hasActivityRun && input.contextTokens != null
        ? Math.round(input.contextTokens / HOME_CONTEXT_TOKEN_STEP) * HOME_CONTEXT_TOKEN_STEP
        : null,
    homeFirstNextStep:
      parsed?.kind === "needs"
        ? `Maxi: ${parsed.text}`
        : parsed?.kind === "wait"
          ? `T3: WAIT on [${parsed.title}](https://app.t3.codes/threads/${encodeURIComponent(parsed.environmentId)}/${encodeURIComponent(parsed.threadId)})`
          : parsed?.kind === "none"
            ? "Maxi: nothing needed right now."
            : rawFirstStep != null && WAIT_STEP_LINK.test(rawFirstStep)
              ? rawFirstStep
              : null,
    homeNeedsYou: needsYou,
    homeAskText: askText,
    homeAskKey: askText === null ? null : homeAskKeyOf(askScope, askText),
    ...(otherAskKeys.length > 0 ? { homeOtherAskKeys: otherAskKeys } : {}),
    homeDoneText: doneText,
    homeHandedOff: input.handedOff,
    homeDashboardSection: section,
    homeAutoWaitActive:
      parsed?.kind === "wait" && !input.blockedOnThreadWait && !input.hasActivityRun,
    homeWaitingOn:
      parsed?.kind === "wait"
        ? {
            title: parsed.title,
            environmentId: EnvironmentId.make(parsed.environmentId),
            threadId: ThreadId.make(parsed.threadId),
          }
        : null,
  };
}

/** The fields a shell carries: everything except the parsed step the wait state reads. */
export function homeShellFieldsOf({
  parsedNextStep: _parsedNextStep,
  ...fields
}: HomeShellFields): Omit<HomeShellFields, "parsedNextStep"> {
  return fields;
}

export function pendingGuestsOf(guestShare: ThreadGuestShare | null | undefined) {
  return (guestShare?.messages ?? [])
    .filter((message) => message.status === "pending")
    .toSorted((left, right) => Date.parse(right.submittedAt) - Date.parse(left.submittedAt));
}
