// @effect-diagnostics globalDate:off -- Note times use the device's local calendar and locale.
import type { ThreadNote, ThreadNotesListResult } from "@t3tools/contracts";

/** What the notes sheet shows, from the notes query's data and error. */
export type ThreadNotesPresentation =
  | { readonly kind: "error"; readonly message: string }
  | { readonly kind: "loading" }
  | { readonly kind: "empty" }
  | {
      readonly kind: "notes";
      readonly notes: ReadonlyArray<ThreadNote>;
      /** Older notes were cut off by the server. */
      readonly truncated: boolean;
    };

export function presentThreadNotes(input: {
  readonly data: ThreadNotesListResult | null;
  readonly error: string | null;
}): ThreadNotesPresentation {
  if (input.error !== null) return { kind: "error", message: input.error };
  if (input.data === null) return { kind: "loading" };
  if (input.data.notes.length === 0) return { kind: "empty" };
  return { kind: "notes", notes: input.data.notes, truncated: input.data.truncated === true };
}

export function formatThreadNoteTime(createdAt: string): string {
  const date = new Date(createdAt);
  if (Number.isNaN(date.getTime())) return createdAt;
  return date.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}
