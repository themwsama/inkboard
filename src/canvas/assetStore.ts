// Image bytes for one inkboard's boards (02 §7.5, 04 §7). Asset records keep `asset://link/<id>` for
// a linked image (tldraw accepts only http, https, data and asset sources) and `asset://assets/…` for a
// generated one; the store turns them into the core's `inklink://` URL or an asset-protocol URL.
import type { TLAssetStore } from 'tldraw'
import { core } from '../ipc/commands'
import { logError } from '../ipc/errors'
import { useLinkStatus } from '../files/linkStatusStore'
import { refOfSrc, srcOfRef } from '../files/refs'
import { useSettings } from '../state/settingsStore'

export function createAssetStore(workspaceId: string): TLAssetStore {
  return {
    // tldraw uploads image data it is given directly (a data: image in pasted tldraw content). It
    // becomes a generated file inside the inkboard, like a pasted screenshot (07 §1).
    async upload(_asset, file) {
      if (!useSettings.getState().features.fileImport) throw new Error('File import is turned off')
      const saved = await core.assetSave(
        workspaceId,
        new Uint8Array(await file.arrayBuffer()),
        file.name || 'image.png',
      )
      return { src: srcOfRef({ type: 'asset', path: saved.path }) }
    },
    async resolve(asset) {
      const src = asset.props.src
      const ref = refOfSrc(src)
      if (!ref) return src
      if (ref.type === 'link') return core.linkUrl(ref.linkId, useLinkStatus.getState().links[ref.linkId]?.version ?? 0)
      try {
        return await core.assetUrl(workspaceId, ref.path)
      } catch (e) {
        logError(`show ${ref.path}`, e)
        return null
      }
    },
  }
}
