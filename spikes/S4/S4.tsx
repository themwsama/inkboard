import { useMemo, useState } from 'react'
import { AssetRecordType, Tldraw, createShapeId, createTLStore, defaultShapeUtils, defaultBindingUtils, type Editor, type TLAssetStore } from 'tldraw'

;(window as any).tl = { AssetRecordType, createShapeId }

const RED =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAQAAAAECAIAAAAmkwkpAAAAEklEQVR4nGP4z8CAB+GTG8HSALfKY52fTcuYAAAAAElFTkSuQmCC'

/** Stand-in for the app's store: asset://link/<id> resolves (in the app: inklink://localhost/<id>). */
const assets: TLAssetStore = {
  upload: async () => ({ src: RED }),
  resolve: (asset) => (asset.props.src?.startsWith('asset://link/') ? RED : asset.props.src),
}

/** Two tabs, each with its own store; only one <Tldraw> is mounted at a time (02 §7.4). */
export function SpikeS4() {
  const stores = useMemo(
    () => ({
      a: createTLStore({ shapeUtils: defaultShapeUtils, bindingUtils: defaultBindingUtils, assets }),
      b: createTLStore({ shapeUtils: defaultShapeUtils, bindingUtils: defaultBindingUtils, assets }),
    }),
    [],
  )
  const [tab, setTab] = useState<'a' | 'b'>('a')
  ;(window as any).stores = stores
  ;(window as any).setTab = setTab
  return (
    <div style={{ position: 'fixed', inset: 0 }}>
      <div style={{ position: 'absolute', zIndex: 1000, left: 300, top: 4 }}>
        <button data-testid="tab-a" onClick={() => setTab('a')}>Tab A</button>
        <button data-testid="tab-b" onClick={() => setTab('b')}>Tab B</button>
        <span data-testid="current-tab">{tab}</span>
      </div>
      <Tldraw
        key={tab}
        store={stores[tab]}
        onMount={(editor: Editor) => {
          ;(window as any).editor = editor
          // Copy inlines resolvable assets as data: URLs; restore linked ones from meta.linkId
          // (in the app: link_add in the target inkboard first, 07 §4).
          editor.registerExternalContentHandler('tldraw', ({ content, point }) => {
            const restored = {
              ...content,
              assets: content.assets.map((a) =>
                typeof a.meta.linkId === 'string' && a.type === 'image'
                  ? { ...a, props: { ...a.props, src: `asset://link/${a.meta.linkId}` } }
                  : a,
              ),
            }
            editor.putContentOntoCurrentPage(restored, { point, select: true })
          })
        }}
      />
    </div>
  )
}
