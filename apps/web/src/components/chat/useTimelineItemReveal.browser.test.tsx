import type { LegendListRef } from "@legendapp/list/react";
import { expect, it, vi } from "vite-plus/test";

import { render } from "../../../test/render";
import type { MessagesTimelineRow } from "./MessagesTimeline.logic";
import { useTimelineItemReveal } from "./useTimelineItemReveal";

const entries = [{ id: "item-x" }, { id: "item-y" }];
const rows = entries.map(({ id }) => ({ kind: "event", id })) as unknown as MessagesTimelineRow[];

function setup() {
  const scrollToIndex = vi.fn<(target: { index: number }) => void>();
  const onLoadEarlier = vi.fn<(throughEntryId?: string) => void>();
  const listRef = { current: { scrollToIndex } as unknown as LegendListRef };
  const historyControls = { hasMoreHistory: true, loading: false, error: null, onLoadEarlier };
  function Probe({ itemId, listKey }: { itemId: string | null; listKey: string }) {
    useTimelineItemReveal({
      itemId,
      listKey,
      rows,
      entries,
      listReady: true,
      listRef,
      historyControls,
    });
    return null;
  }
  return {
    timeline: (itemId: string | null, listKey = "thread-a") => (
      <Probe itemId={itemId} listKey={listKey} />
    ),
    revealedIndexes: () => scrollToIndex.mock.calls.map(([target]) => target.index),
    onLoadEarlier,
  };
}

it("keeps the reading position when a revealed link leaves the address and returns", async () => {
  const { timeline, revealedIndexes } = setup();
  await using screen = await render(timeline("item-x"));
  expect(revealedIndexes()).toEqual([0]);

  // Settings and Usage open over the chat, which stays mounted without its ?item=.
  await screen.rerender(timeline(null));
  await screen.rerender(timeline("item-x"));
  expect(revealedIndexes()).toEqual([0]);

  await screen.rerender(timeline("item-y"));
  expect(revealedIndexes()).toEqual([0, 1]);
  await screen.rerender(timeline(null, "thread-b"));
  await screen.rerender(timeline("item-y", "thread-b"));
  expect(revealedIndexes()).toEqual([0, 1, 1]);
});

it("tries an unrevealed link again when it is reopened", async () => {
  const { timeline, revealedIndexes, onLoadEarlier } = setup();
  await using screen = await render(timeline("older"));
  expect(onLoadEarlier.mock.calls).toEqual([["older"]]);

  await screen.rerender(timeline(null));
  await screen.rerender(timeline("older"));
  expect(onLoadEarlier.mock.calls).toEqual([["older"], ["older"]]);
  expect(revealedIndexes()).toEqual([]);
});
