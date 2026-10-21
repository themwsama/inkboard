import { Tldraw, createShapeId, type Editor } from 'tldraw'
import { InkSelectTool } from '../sheet/SheetAwareSelect'
import { SheetShapeUtil } from '../sheet/SheetShapeUtil'

const shapeUtils = [SheetShapeUtil]
const tools = [InkSelectTool]

const SAMPLE = {
  type: 'doc',
  content: [
    { type: 'heading', attrs: { level: 1 }, content: [{ type: 'text', text: 'Entropy lecture' }] },
    { type: 'paragraph', content: [{ type: 'text', text: 'alpha bravo charlie delta echo foxtrot golf hotel india juliet' }] },
    { type: 'paragraph', content: [{ type: 'text', text: 'kilo lima mike november oscar papa quebec romeo sierra tango' }] },
  ],
}

function onMount(editor: Editor) {
  const id = createShapeId('sheet1')
  editor.createShape({ id, type: 'sheet', x: 0, y: 0, props: { doc: SAMPLE } })
  editor.zoomToFit({ animation: { duration: 0 } })
  editor.resetZoom(undefined, { animation: { duration: 0 } })
  editor.setCamera({ x: 40, y: 20, z: 1 })
  ;(window as any).editor = editor
}

export function SpikeS1S2() {
  return (
    <div style={{ position: 'fixed', inset: 0 }}>
      <Tldraw shapeUtils={shapeUtils} tools={tools} onMount={onMount} hideUi />
    </div>
  )
}
