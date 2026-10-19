/**
 * Pure geometry for "which Home cards are really on screen". A card is seen when at least `minFraction` of it is inside the
 * horizontal strip AND the strip is at least `minFraction` inside the Home viewport. Nothing here knows React Native.
 */
export const MIN_VISIBLE_FRACTION = 0.5;

const overlap = (start: number, size: number, viewStart: number, viewSize: number): number => Math.max(0, Math.min(start + size, viewStart + viewSize) - Math.max(start, viewStart));

/** Share (0..1) of an element that lies inside a viewport on one axis. */
export function visibleFraction(start: number, size: number, viewStart: number, viewSize: number): number {
  if (!(size > 0) || !(viewSize > 0)) return 0;
  return overlap(start, size, viewStart, viewSize) / size;
}

export interface StripGeometry {
  scrollX: number;
  viewportWidth: number;
  cardWidth: number;
  gap: number;
  paddingLeft: number;
  count: number;
}

/** Indexes of the cards at least `minFraction` visible in a horizontal strip. */
export function visibleCardIndexes(strip: StripGeometry, minFraction = MIN_VISIBLE_FRACTION): number[] {
  const { scrollX, viewportWidth, cardWidth, gap, paddingLeft, count } = strip;
  const out: number[] = [];
  for (let i = 0; i < count; i++) {
    const left = paddingLeft + i * (cardWidth + gap);
    if (visibleFraction(left, cardWidth, scrollX, viewportWidth) >= minFraction) out.push(i);
  }
  return out;
}

export interface RowGeometry {
  /** Top of the strip in the Home scroll content. */
  top: number;
  height: number;
  scrollY: number;
  viewportHeight: number;
}

export const isRowVisible = (row: RowGeometry, minFraction = MIN_VISIBLE_FRACTION): boolean => visibleFraction(row.top, row.height, row.scrollY, row.viewportHeight) >= minFraction;

/** The Home scroll position, shared with the panel without re-rendering Home on every scroll event. */
export interface ViewportState {
  scrollY: number;
  height: number;
}

export function createViewport() {
  let state: ViewportState = { scrollY: 0, height: 0 };
  const listeners = new Set<() => void>();
  return {
    get: () => state,
    set(next: Partial<ViewportState>) {
      const merged = { ...state, ...next };
      if (merged.scrollY === state.scrollY && merged.height === state.height) return;
      state = merged;
      listeners.forEach((l) => l());
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
export type Viewport = ReturnType<typeof createViewport>;
