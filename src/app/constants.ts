// Functional constants the spec requires (01 §7.1, §8; 04 §3, §10). Visual values live in tokens.css.

/** US Letter at 96 dpi. */
export const PAGE_W = 816
export const PAGE_H = 1056
export const MARGIN_X = 96
export const MARGIN_TOP = 96
export const MARGIN_BOTTOM = 64
export const WRITING_W = PAGE_W - 2 * MARGIN_X // 624
export const WRITING_H = PAGE_H - MARGIN_TOP - MARGIN_BOTTOM // 896
export const LINE_PITCH = 16
export const BODY_FONT_PX = 13
export const H1_FONT_PX = 26
export const H2_FONT_PX = 17
export const CHAIN_GAP = 40

export const FONT_PX_MIN = 6
export const FONT_PX_MAX = 96

/** Default item sizes (01 §5). */
export const DEFAULT_GEO_W = 120
export const DEFAULT_GEO_H = 80
export const DEFAULT_ARROW_LEN = 120
export const DUPLICATE_OFFSET = 24
export const CASCADE_OFFSET = 28
/** Files placed on the board (01 §12.1): images 240 wide, file cards 240 × 64. */
export const DROPPED_IMAGE_W = 240
export const FILECARD_W = 240
export const FILECARD_H = 64
/** Linked files over this size get no extraction or preview (07 §1). */
export const MAX_LINKED_BYTES = 200_000_000

/** Resize minimums (01 §7.1). */
export const MIN_SHEET_W = 240
export const MIN_TEXT_W = 32
export const MIN_GEO = 24
export const MIN_ARROW_LEN = 24
export const MIN_DRAW_SIDE = 8
export const MIN_IMAGE = 24
export const MIN_FILECARD_W = 160
export const MIN_FILECARD_H = 48
/** Below these sizes a file card hides its details, and a missing-file placeholder its actions. */
export const FILECARD_COMPACT_W = 200
export const FILECARD_COMPACT_H = 56
export const MISSING_COMPACT_W = 160
export const MISSING_COMPACT_H = 64

/** Zoom (01 §6). */
export const ZOOM_STEPS = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4]
export const ZOOM_MIN = 0.25
export const ZOOM_MAX = 4

/** Space around the first sheet when a tab opens at 100 %. */
export const OPEN_INSET = 48

/** Behavior timings (not motion): typing bursts, save indicator, toasts. */
export const TYPING_IDLE_MS = 1000
export const TOAST_MS = 3200
export const STORE_CACHE_SIZE = 5
export const MAX_TABS_WITH_SHORTCUT = 9
