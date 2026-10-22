// Asset records keep `asset://link/<id>` (tldraw accepts only http, https, data and asset sources);
// the store resolves them to the core's `inklink://` protocol when an image is drawn (04 §7, S4).
import type { TLAssetStore } from 'tldraw'

const LINK_PREFIX = 'asset://link/'

export function resolveAssetSrc(src: string | null | undefined): string | null {
  if (!src) return null
  if (src.startsWith(LINK_PREFIX)) return `inklink://localhost/${encodeURIComponent(src.slice(LINK_PREFIX.length))}`
  return src
}

export const inkAssetStore: TLAssetStore = {
  // File import arrives with the fileImport feature (Phase 3); until then nothing uploads.
  upload: async () => {
    throw new Error('Adding files to a board is not available yet')
  },
  resolve: (asset) => resolveAssetSrc(asset.props.src),
}
