import { ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ThreadNotesListResult } from "@t3tools/contracts/threadNotes";
import { describe, expect, it } from "vite-plus/test";
import { formatThreadNoteTime, presentThreadNotes } from "./threadNotesPresentation";

const result = (
  notes: ThreadNotesListResult["notes"],
  truncated = false,
): ThreadNotesListResult => ({ threadId: ThreadId.make("thread-1"), notes, truncated });
const note = {
  requestId: "r1",
  createdAt: "2026-12-05T10:00:00.000Z",
  content: "hi",
  attachments: [],
};

describe("presentThreadNotes", () => {
  it("shows an error when there are no notes to keep", () => {
    expect(presentThreadNotes({ data: null, error: "offline" })).toEqual({
      kind: "error",
      message: "offline",
    });
    expect(presentThreadNotes({ data: result([]), error: "offline" })).toEqual({
      kind: "error",
      message: "offline",
    });
  });

  it("keeps loaded notes on screen when a refresh fails", () => {
    expect(presentThreadNotes({ data: result([note]), error: "offline" })).toEqual({
      kind: "notes",
      notes: [note],
      truncated: false,
      refreshError: "offline",
    });
  });

  it("loads until data arrives, then distinguishes empty from notes", () => {
    expect(presentThreadNotes({ data: null, error: null })).toEqual({ kind: "loading" });
    expect(presentThreadNotes({ data: result([]), error: null })).toEqual({ kind: "empty" });
    expect(presentThreadNotes({ data: result([note], true), error: null })).toEqual({
      kind: "notes",
      notes: [note],
      truncated: true,
      refreshError: null,
    });
  });
});

describe("formatThreadNoteTime", () => {
  it("keeps an unparseable time as written", () => {
    expect(formatThreadNoteTime("not a date")).toBe("not a date");
    expect(formatThreadNoteTime("2026-12-05T10:00:00.000Z")).not.toBe("2026-12-05T10:00:00.000Z");
  });
});
