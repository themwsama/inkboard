import { core } from './commands'
import { isAppError } from './types'

/** A readable message for any rejected core call or thrown value. */
export function errorMessage(error: unknown): string {
  if (isAppError(error)) return error.message
  if (error instanceof Error) return error.message
  return typeof error === 'string' ? error : 'Something went wrong'
}

export function errorCode(error: unknown): string | null {
  return isAppError(error) ? error.code : null
}

/** Forwards a UI error to the core log (08 §8). Never throws. */
export function logError(context: string, error: unknown): void {
  const detail = isAppError(error) && error.detail ? ` (${error.detail})` : ''
  core.logWrite('error', `${context}: ${errorMessage(error)}${detail}`).catch(() => undefined)
}
