import * as Context from "effect/Context";
import * as Layer from "effect/Layer";
import type { MessageId, ThreadId } from "@t3tools/contracts/baseSchemas";
import {
  type OrchestrationV2ConversationMessage,
  startsWithProviderCommand,
} from "@t3tools/contracts/orchestrationV2";
import { contextNoticeOfSteerMessage } from "./ContextRollover.ts";

/** Starts the id of every update notice. Its sender builds the id from this, so the two agree. */
export const SAFE_UPDATE_MESSAGE_ID_PREFIX = "message:safe-update:";

type SenderFields = Pick<
  OrchestrationV2ConversationMessage,
  | "id"
  | "createdBy"
  | "creationSource"
  | "scheduledTaskId"
  | "senderThreadId"
  | "linkedSender"
  | "notification"
  | "delegatedCompletion"
>;

/** Who sent a mid-turn message, read from T3's own record of it so its text cannot claim a sender. */
export type SteerSender =
  | { readonly kind: "user" }
  | {
      readonly kind: "agent_thread";
      readonly threadId: string;
      readonly environmentId?: string;
    }
  | { readonly kind: "scheduled_task"; readonly scheduledTaskId: string }
  | {
      readonly kind: "background_work";
      readonly source: string;
      readonly childThreadId?: string;
    }
  | { readonly kind: "request_answer" }
  | { readonly kind: "hook" }
  | { readonly kind: "t3_notice" }
  | { readonly kind: "other" };

export function steerSender(message: SenderFields): SteerSender {
  // An answer to a pending request is stamped as the user's even when an agent gave it.
  if (message.id.startsWith("async-answer:") || message.id.startsWith("approval-feedback:")) {
    return { kind: "request_answer" };
  }
  // These quote work the thread started, such as a child's result, so they are not T3's own words.
  if (message.notification !== undefined || message.delegatedCompletion !== undefined) {
    const source = message.notification?.source;
    const childThreadId =
      source !== undefined && "childThreadId" in source ? source.childThreadId : undefined;
    return {
      kind: "background_work",
      source: source?.kind ?? "delegated_task",
      ...(childThreadId === undefined ? {} : { childThreadId }),
    };
  }
  const agent = message.createdBy === "agent";
  if (agent && message.linkedSender !== undefined) {
    return {
      kind: "agent_thread",
      threadId: message.linkedSender.threadId,
      environmentId: message.linkedSender.environmentId,
    };
  }
  if (agent && message.senderThreadId !== undefined) {
    return { kind: "agent_thread", threadId: message.senderThreadId };
  }
  if (message.scheduledTaskId !== undefined) {
    return { kind: "scheduled_task", scheduledTaskId: message.scheduledTaskId };
  }
  // Every client command is stamped as the user's, so nothing below is reachable from a client.
  if (message.createdBy === "user") return { kind: "user" };
  if (message.creationSource !== "server") return { kind: "other" };
  if (message.id.startsWith("hook:")) return { kind: "hook" };
  // Named one by one: an agent obeys this label, and other server messages can quote a report.
  const ownWording =
    contextNoticeOfSteerMessage(message.id) !== undefined ||
    message.id.startsWith(SAFE_UPDATE_MESSAGE_ID_PREFIX);
  return { kind: ownWording ? "t3_notice" : "other" };
}

/** Below Claude Code's MCP result limit, so a confirmed text arrives whole or flagged as cut. */
export const VERIFIED_TEXT_MAX_LENGTH = 20_000;

const DEFAULT_CAPACITY = 1024;

export type SteerVerification =
  | {
      readonly status: "confirmed";
      readonly messageId: MessageId;
      readonly sender: SteerSender;
      readonly text: string;
      readonly textTruncated: boolean;
    }
  | { readonly status: "repeat" }
  | { readonly status: "unknown" };

interface Delivery {
  readonly threadId: ThreadId;
  /** Absent once confirmed: the id stays known, so a second copy reads as a repeat. */
  readonly pending?: {
    readonly messageId: MessageId;
    readonly sender: SteerSender;
    readonly text: string;
    readonly textTruncated: boolean;
  };
}

/**
 * Marks what T3 pushes into a running turn, where text from a file or page can imitate it.
 * In memory on purpose: a restart ends every running turn and unread messages arrive again as a
 * turn start, so an id from before the restart must not confirm.
 */
export class SteerEnvelopes extends Context.Service<
  SteerEnvelopes,
  {
    /** `text` in a one-time envelope, or unchanged when a provider command must stay first. */
    readonly seal: (input: {
      readonly threadId: ThreadId;
      readonly message: SenderFields;
      readonly text: string;
    }) => string;
    /** Confirms an id once. Another thread's id answers like one T3 never issued. */
    readonly verify: (input: {
      readonly threadId: ThreadId;
      readonly id: string;
    }) => SteerVerification;
  }
>()("t3/orchestration-v2/SteerEnvelopes") {}

const randomId = () =>
  Array.from(globalThis.crypto.getRandomValues(new Uint8Array(8)), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");

export const make = (
  options: { readonly capacity?: number; readonly nextId?: () => string } = {},
) => {
  const capacity = options.capacity ?? DEFAULT_CAPACITY;
  const nextId = options.nextId ?? randomId;
  // Insertion-ordered, so the first key is the oldest delivery.
  const deliveries = new Map<string, Delivery>();
  return SteerEnvelopes.of({
    seal: ({ threadId, message, text }) => {
      if (startsWithProviderCommand(text)) return text;
      const id = nextId();
      const sender = steerSender(message);
      const textTruncated = text.length > VERIFIED_TEXT_MAX_LENGTH;
      deliveries.set(id, {
        threadId,
        pending: {
          messageId: message.id,
          sender,
          text: textTruncated ? text.slice(0, VERIFIED_TEXT_MAX_LENGTH) : text,
          textTruncated,
        },
      });
      if (deliveries.size > capacity) {
        const oldest = deliveries.keys().next();
        if (oldest.done !== true) deliveries.delete(oldest.value);
      }
      // The end marker repeats the id, so text inside the message cannot close the envelope.
      return `[T3 MESSAGE id=${id} from=${sender.kind}]\n${text}\n[T3 MESSAGE END id=${id}]`;
    },
    verify: ({ threadId, id }) => {
      const key = id.trim().toLowerCase();
      const delivery = deliveries.get(key);
      if (delivery === undefined || delivery.threadId !== threadId) return { status: "unknown" };
      if (delivery.pending === undefined) return { status: "repeat" };
      deliveries.set(key, { threadId });
      return { status: "confirmed", ...delivery.pending };
    },
  });
};

export const layer = Layer.sync(SteerEnvelopes, () => make());
