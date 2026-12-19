export type MapStyleId =
  | 'city-black-gold'
  | 'city-noir'
  | 'city-nordic'
  | 'city-river'
  | 'city-parchment'
  | 'gaode-sat'
  | 'art-void'

export type HeatmapSchemeId = 'moss' | 'hot' | 'gold' | 'blue' | 'purple' | 'orange' | 'gray'
export type RenderMode = 'heatmap' | 'lines'

export interface MapStylePrefs {
  mapStyle: MapStyleId
  showLabels: boolean
  renderMode: RenderMode
  heatScheme: HeatmapSchemeId
  heatIntensity: number
  lineOpacity: number
}

const STORAGE_KEY = 'labolab_citymap_prefs_v1'

export const DEFAULT_MAP_PREFS: MapStylePrefs = {
  mapStyle: 'city-black-gold',
  showLabels: false,
  renderMode: 'heatmap',
  heatScheme: 'hot',
  heatIntensity: 1.0,
  lineOpacity: 0.55,
}

const VALID_MAP_STYLES = new Set<string>([
  'city-black-gold',
  'city-noir',
  'city-nordic',
  'city-river',
  'city-parchment',
  'gaode-sat',
  'art-void',
])

const VALID_HEAT_SCHEMES = new Set<string>(['moss', 'hot', 'gold', 'blue', 'purple', 'orange', 'gray'])

export function loadMapPrefs(fallback?: Partial<MapStylePrefs>): MapStylePrefs {
  const base: MapStylePrefs = { ...DEFAULT_MAP_PREFS, ...fallback }
  if (typeof window === 'undefined') return base
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)
    if (!raw) return base
    const parsed = JSON.parse(raw) as Partial<MapStylePrefs>
    return {
      mapStyle:
        typeof parsed.mapStyle === 'string' && VALID_MAP_STYLES.has(parsed.mapStyle)
          ? (parsed.mapStyle as MapStyleId)
          : base.mapStyle,
      showLabels: typeof parsed.showLabels === 'boolean' ? parsed.showLabels : base.showLabels,
      renderMode: parsed.renderMode === 'heatmap' || parsed.renderMode === 'lines' ? parsed.renderMode : base.renderMode,
      heatScheme:
        typeof parsed.heatScheme === 'string' && VALID_HEAT_SCHEMES.has(parsed.heatScheme)
          ? (parsed.heatScheme as HeatmapSchemeId)
          : base.heatScheme,
      heatIntensity:
        typeof parsed.heatIntensity === 'number' && parsed.heatIntensity >= 0.4 && parsed.heatIntensity <= 1.6
          ? parsed.heatIntensity
          : base.heatIntensity,
      lineOpacity:
        typeof parsed.lineOpacity === 'number' && parsed.lineOpacity >= 0.15 && parsed.lineOpacity <= 0.95
          ? parsed.lineOpacity
          : base.lineOpacity,
    }
  } catch {
    return base
  }
}

export function saveMapPrefs(patch: Partial<MapStylePrefs>): void {
  if (typeof window === 'undefined') return
  try {
    const current = loadMapPrefs()
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...current, ...patch }))
  } catch {
    // ignore
  }
}
