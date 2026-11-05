// "Clean up unused files…" (07 §8): save, scan, confirm, apply.
import { flushAll } from '../canvas/storeCache'
import { core } from '../ipc/commands'
import { errorMessage, logError } from '../ipc/errors'
import type { CleanupScan } from '../ipc/types'
import { formatSize } from '../shapes/filecard/FileCardShapeUtil'
import { useUi } from '../state/uiStore'

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

export function confirmText(scan: CleanupScan): string {
  const files = `Move ${plural(scan.files.length, 'unused file', 'unused files')} (${formatSize(scan.bytes)}) to the Trash`
  const links = `${plural(scan.unusedLinks, 'link', 'links')} no item uses`
  if (scan.files.length === 0) return `Forget ${links}?`
  return scan.unusedLinks === 0 ? `${files}?` : `${files} and forget ${links}?`
}

function doneText(done: CleanupScan): string {
  if (done.files.length === 0) return `Forgot ${plural(done.unusedLinks, 'link', 'links')}`
  return `Moved ${plural(done.files.length, 'file', 'files')} to the Trash`
}

/** Saves open tabs, looks for unused files, and asks before moving anything. */
export async function cleanUpUnusedFiles(workspaceId: string): Promise<void> {
  const ui = useUi.getState()
  try {
    await flushAll()
    const scan = await core.assetsCleanupScan(workspaceId)
    if (scan.files.length === 0 && scan.unusedLinks === 0) return ui.toast('Nothing to clean up')
    ui.askConfirm({
      title: 'Clean up unused files',
      message: confirmText(scan),
      okLabel: 'Move to Trash',
      onOk: () => void apply(workspaceId, scan),
    })
  } catch (e) {
    logError('scan unused files', e)
    ui.toast(errorMessage(e), 'close')
  }
}

async function apply(workspaceId: string, scan: CleanupScan): Promise<void> {
  const ui = useUi.getState()
  try {
    await flushAll()
    ui.toast(doneText(await core.assetsCleanupApply(workspaceId, scan)))
  } catch (e) {
    if ((e as { code?: string }).code === 'conflict') return cleanUpUnusedFiles(workspaceId)
    logError('clean up unused files', e)
    ui.toast(errorMessage(e), 'close')
  }
}
