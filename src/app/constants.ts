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
/** Gap between pages in scroll mode, and around the page in paged mode. */
export const DOC_PAGE_GAP = 8
/** PDF and Word items show their pages (07 §1): 320 wide, a Letter page with its gap, plus the page bar. */
export const DOCUMENT_W = 320
export const DOC_BAR_H = 40
export const DOCUMENT_H = Math.round(((DOCUMENT_W - 2 * DOC_PAGE_GAP) * 11) / 8.5 + 2 * DOC_PAGE_GAP) + DOC_BAR_H
/** Below these sizes the page bar hides the name, then the mode switch. */
export const DOC_BAR_NAME_W = 400
export const DOC_BAR_MODES_W = 240
/** A drawn page is at most this many device pixels wide, however far the board is zoomed in. */
export const DOC_MAX_RENDER_PX = 2400
/** Open PDF documents kept in memory, shared by items that show the same file. */
export const DOC_CACHE_SIZE = 6
/** Word body text is 11 pt; sheet body text (13 px) maps to it (07 §7). */
export const DOCX_BODY_HALF_POINTS = 22

/** Resize minimums (01 §7.1). */
export const MIN_SHEET_W = 240
export const MIN_TEXT_W = 32
export const MIN_GEO = 24
export const MIN_ARROW_LEN = 24
export const MIN_DRAW_SIDE = 8
export const MIN_IMAGE = 24
export const MIN_FILECARD_W = 160
export const MIN_FILECARD_H = 48
/** After scrolling stops for this long, the page in view is saved, so the item reopens there. */
export const DOC_SCROLL_SAVE_MS = 400
export const MIN_DOCUMENT_W = 160
export const MIN_DOCUMENT_H = 120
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

/** Diagram layout geometry (05 §6). */
export const DIAGRAM_NODE_MIN_W = 120
export const DIAGRAM_NODE_MIN_H = 44
export const DIAGRAM_NODE_PAD = 24
export const DIAGRAM_WRAP_CHARS = 18
export const DIAGRAM_NODE_GAP = 40
export const DIAGRAM_LAYER_GAP = 60
export const DIAGRAM_GRID_COLS = 4
/** Time for a requested tab's canvas editor to mount before an MCP edit fails. */
export const MCP_EDITOR_READY_MS = 10_000
/** Leave time to save and answer the 30 second MCP relay after the canvas edit begins. */
export const MCP_COMMIT_MARGIN_MS = 5_000
export const MCP_PREVIEW_MARGIN_MS = 1_000

/** The core ends an agent run after this long (agents/run.rs `RunConfig::timeout`). */
export const CHAT_RUN_TIMEOUT_MIN = 15
/** Silence from the core for the run timeout plus this long means its end event was lost. */
export const CHAT_STALL_MARGIN_MS = 60_000

/**
 * Agent pen strokes (`add_drawing`): points are resampled this close together, so tldraw's
 * freehand smoothing follows the path instead of cutting corners, and a stroke stops at this many.
 */
export const PEN_POINT_SPACING = 3
export const PEN_MAX_POINTS = 4000
