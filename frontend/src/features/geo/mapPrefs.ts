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

export interface MapViewport {
  lat: number
  lng: number
  zoom: number
}

export interface GeoPageMemory {
  tab: 'heatmap' | 'climbs' | 'annual'
  yearFilter: string
  yearFilterExplicit?: boolean
  routeSort: 'date' | 'distance' | 'elevation'
  climbSort: string
  reportYear: number
  controlsOpen: boolean
  drawerOpen: boolean
  selectedRouteId: number | null
  viewport: MapViewport | null
}

const GEO_MEMORY_KEY = 'labolab_geo_memory_v1'

export function loadGeoMemory(): GeoPageMemory {
  const currentYear = String(new Date().getFullYear())
  const defaults: GeoPageMemory = {
    tab: 'heatmap',
    yearFilter: currentYear,
    yearFilterExplicit: false,
    routeSort: 'date',
    climbSort: 'vam',
    reportYear: new Date().getFullYear(),
    controlsOpen: false,
    drawerOpen: true,
    selectedRouteId: null,
    viewport: null,
  }
  if (typeof window === 'undefined') return defaults
  try {
    const raw = window.localStorage.getItem(GEO_MEMORY_KEY)
    if (!raw) return defaults
    const p = JSON.parse(raw) as Partial<GeoPageMemory>
    let viewport: MapViewport | null = null
    if (
      p.viewport &&
      typeof p.viewport.lat === 'number' &&
      typeof p.viewport.lng === 'number' &&
      typeof p.viewport.zoom === 'number' &&
      Number.isFinite(p.viewport.lat) &&
      Number.isFinite(p.viewport.lng) &&
      p.viewport.lat >= -85 &&
      p.viewport.lat <= 85 &&
      p.viewport.lng >= -180 &&
      p.viewport.lng <= 180 &&
      p.viewport.zoom >= 2 &&
      p.viewport.zoom <= 19
    ) {
      viewport = {
        lat: Number(p.viewport.lat.toFixed(6)),
        lng: Number(p.viewport.lng.toFixed(6)),
        zoom: p.viewport.zoom,
      }
    }
    const yearFilterExplicit = p.yearFilterExplicit === true
    return {
      tab: p.tab === 'heatmap' || p.tab === 'climbs' || p.tab === 'annual' ? p.tab : defaults.tab,
      yearFilter:
        yearFilterExplicit && typeof p.yearFilter === 'string' && p.yearFilter.length > 0
          ? p.yearFilter
          : defaults.yearFilter,
      yearFilterExplicit,
      routeSort:
        p.routeSort === 'date' || p.routeSort === 'distance' || p.routeSort === 'elevation'
          ? p.routeSort
          : defaults.routeSort,
      climbSort: typeof p.climbSort === 'string' && p.climbSort.length > 0 ? p.climbSort : defaults.climbSort,
      reportYear:
        typeof p.reportYear === 'number' && p.reportYear >= 2000 && p.reportYear <= 2100
          ? p.reportYear
          : defaults.reportYear,
      controlsOpen: typeof p.controlsOpen === 'boolean' ? p.controlsOpen : defaults.controlsOpen,
      drawerOpen: typeof p.drawerOpen === 'boolean' ? p.drawerOpen : defaults.drawerOpen,
      selectedRouteId: typeof p.selectedRouteId === 'number' ? p.selectedRouteId : null,
      viewport,
    }
  } catch {
    return defaults
  }
}

export function saveGeoMemory(patch: Partial<GeoPageMemory>): void {
  if (typeof window === 'undefined') return
  try {
    const current = loadGeoMemory()
    window.localStorage.setItem(GEO_MEMORY_KEY, JSON.stringify({ ...current, ...patch }))
  } catch {
    // ignore
  }
}
