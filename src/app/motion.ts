// Reduced motion (01 §1, Phase 6): the macOS "Reduce motion" setting, read when a motion starts so a
// change applies without a restart.
export function reducedMotion(): boolean {
  return typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
}
