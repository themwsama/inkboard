// Pure helpers for reordering the tab list (01 §4).

/** `ids` with the item at `from` moved so it ends up at index `to`. */
export function moveId<T>(ids: readonly T[], from: number, to: number): T[] {
  const next = ids.slice()
  if (from < 0 || from >= ids.length) return next
  const [item] = next.splice(from, 1)
  next.splice(Math.max(0, Math.min(to, next.length)), 0, item)
  return next
}

/**
 * Where a tab dragged from `from` ends up when dropped in the gap `gap` (0 = before the first tab,
 * n = after the last). Returns null when the drop would leave the order as it is.
 */
export function dropTarget(from: number, gap: number): number | null {
  const to = gap > from ? gap - 1 : gap
  return to === from ? null : to
}

/** The gap (0..rects.length) nearest to `y`, given each tab's vertical extent in list order. */
export function gapAt(rects: readonly { top: number; bottom: number }[], y: number): number {
  for (let i = 0; i < rects.length; i++) if (y < (rects[i].top + rects[i].bottom) / 2) return i
  return rects.length
}
