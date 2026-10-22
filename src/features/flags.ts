import defaults from '../../config/features.json'
import { FEATURES, type Feature, type FeatureSet } from '../ipc/types'

export const DEFAULT_FEATURES: FeatureSet = FEATURES.reduce(
  (set, f) => ({ ...set, [f]: (defaults as Record<string, unknown>)[f] === true }),
  {} as FeatureSet,
)

/** Children forced off when their parent is off (09 §4.1). */
export const FEATURE_PARENT: Partial<Record<Feature, Feature>> = {
  mcpCanvasTools: 'chat',
  whisperFallback: 'youtubeImport',
}

/** Defaults, then overrides (booleans only, known keys only), then dependency rules. Mirrors features.rs. */
export function effectiveFeatures(base: FeatureSet, overrides: Record<string, unknown>): FeatureSet {
  const merged = FEATURES.reduce((set, f) => {
    const v = overrides[f]
    return { ...set, [f]: typeof v === 'boolean' ? v : base[f] }
  }, {} as FeatureSet)
  return FEATURES.reduce((set, f) => {
    const parent = FEATURE_PARENT[f]
    return parent && !merged[parent] ? { ...set, [f]: false } : set
  }, merged)
}

export interface FlagState {
  name: string
  features: FeatureSet
}

const allOn = FEATURES.reduce((s, f) => ({ ...s, [f]: true }), {} as FeatureSet)
const allOff = FEATURES.reduce((s, f) => ({ ...s, [f]: false }), {} as FeatureSet)

/** The nine states under test: all on, all off, each flag off alone (09 §4.2). */
export const FLAG_STATES: FlagState[] = [
  { name: 'all-on', features: allOn },
  { name: 'all-off', features: allOff },
  ...FEATURES.map((f) => ({ name: `no-${f}`, features: effectiveFeatures(allOn, { [f]: false }) })),
]

export function flagState(name: string | null | undefined): FlagState {
  return FLAG_STATES.find((s) => s.name === name) ?? FLAG_STATES[0]
}
