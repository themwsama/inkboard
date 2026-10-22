import { InkArrowShapeUtil, InkDrawShapeUtil, InkGeoShapeUtil, InkImageShapeUtil, InkTextShapeUtil } from './builtins'
import { InkSelectTool } from './sheet/InkSelectTool'
import { SheetShapeUtil } from './sheet/SheetShapeUtil'
import { SheetTool } from './sheet/SheetTool'

/** Shape utils Inkboard adds or replaces; tldraw's defaults fill in the rest. */
export const SHAPE_UTILS = [
  SheetShapeUtil,
  InkTextShapeUtil,
  InkGeoShapeUtil,
  InkArrowShapeUtil,
  InkDrawShapeUtil,
  InkImageShapeUtil,
]

export const TOOLS = [InkSelectTool, SheetTool]
