export interface SeedHistoryEntry {
  readonly url: string;
  readonly title: string;
  readonly pageState?: string;
}

/**
 * The history a cloned tab restores from its source. Page state carries scroll and form values and
 * can be large, so it is kept for the entries nearest the current page until the budget runs out.
 */
export function selectSeedHistory(
  entries: ReadonlyArray<SeedHistoryEntry>,
  activeIndex: number,
  maxPageStateChars: number,
): { readonly entries: ReadonlyArray<SeedHistoryEntry>; readonly index: number } | null {
  if (!Number.isInteger(activeIndex) || activeIndex < 0 || activeIndex >= entries.length)
    return null;
  const byDistance = entries
    .map((_, index) => index)
    .toSorted((a, b) => Math.abs(a - activeIndex) - Math.abs(b - activeIndex) || a - b);
  let remaining = maxPageStateChars;
  const kept = new Set<number>();
  for (const index of byDistance) {
    const size = entries[index]!.pageState?.length ?? 0;
    if (size === 0 || size > remaining) continue;
    remaining -= size;
    kept.add(index);
  }
  return {
    index: activeIndex,
    entries: entries.map((entry, index) => ({
      url: entry.url,
      title: entry.title,
      ...(kept.has(index) && entry.pageState !== undefined ? { pageState: entry.pageState } : {}),
    })),
  };
}
