import { InkArrowShapeUtil, InkDrawShapeUtil, InkGeoShapeUtil, InkTextShapeUtil } from './builtins'
import { DocumentShapeUtil } from './document/DocumentShapeUtil'
import { FileCardShapeUtil } from './filecard/FileCardShapeUtil'
import { InkImageShapeUtil } from './image/InkImageShapeUtil'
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
  FileCardShapeUtil,
  DocumentShapeUtil,
]

export const TOOLS = [InkSelectTool, SheetTool]
