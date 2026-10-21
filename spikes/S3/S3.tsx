import { Tldraw, toRichText, createShapeId, type Editor, type TLTextOptions } from 'tldraw'
import { inkboardExtensions } from '../richtext/extensions'

const textOptions: TLTextOptions = { tipTapConfig: { extensions: inkboardExtensions } }

function onMount(editor: Editor) {
  editor.createShape({ id: createShapeId('t1'), type: 'text', x: 100, y: 100, props: { richText: toRichText('start'), autoSize: false, w: 400 } })
  ;(window as any).editor = editor
}

export function SpikeS3() {
  return (
    <div style={{ position: 'fixed', inset: 0 }}>
      <Tldraw textOptions={textOptions} onMount={onMount} />
    </div>
  )
}
