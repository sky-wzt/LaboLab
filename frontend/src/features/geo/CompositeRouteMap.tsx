import { useEffect, useMemo, useRef } from 'react'
import L from 'leaflet'
import 'leaflet/dist/leaflet.css'
import type { HeatmapSchemeId, MapStyleId, MapViewport, RenderMode } from './mapPrefs'

export interface CompositeRouteItem {
  id: number
  title: string
  date: string
  sport_type?: string
  activity_type?: string
  distance_m: number
  elevation_gain_m: number
  coord_mode?: string
  /** [lat, lng] pairs */
  points: Array<[number, number]>
}

interface CompositeRouteMapProps {
  routes: CompositeRouteItem[]
  mapStyle: MapStyleId
  showLabels?: boolean
  strokeColor?: string
  opacity?: number
  renderMode?: RenderMode
  heatScheme?: HeatmapSchemeId
  heatIntensity?: number
  selectedId: number | null
  hoveredId?: number | null
  onSelectRoute?: (route: CompositeRouteItem) => void
  resetViewSignal?: number
  zoomInSignal?: number
  zoomOutSignal?: number
  hideDefaultZoom?: boolean
  fitAllRoutes?: boolean
  compact?: boolean
  fullHeight?: boolean
  height?: number
  initialView?: MapViewport | null
  onViewportChange?: (view: MapViewport) => void
  cursorPoint?: [number, number] | null
}

const PI = Math.PI
const A = 6378245.0
const EE = 0.00669342162296594323

function outOfChina(lat: number, lng: number): boolean {
  return lng < 72.004 || lng > 137.8347 || lat < 0.8293 || lat > 55.8271
}

function transformLat(x: number, y: number): number {
  let ret = -100.0 + 2.0 * x + 3.0 * y + 0.2 * y * y + 0.1 * x * y + 0.2 * Math.sqrt(Math.abs(x))
  ret += ((20.0 * Math.sin(6.0 * x * PI) + 20.0 * Math.sin(2.0 * x * PI)) * 2.0) / 3.0
  ret += ((20.0 * Math.sin(y * PI) + 40.0 * Math.sin((y / 3.0) * PI)) * 2.0) / 3.0
  ret += ((160.0 * Math.sin((y / 12.0) * PI) + 320 * Math.sin((y * PI) / 30.0)) * 2.0) / 3.0
  return ret
}

function transformLng(x: number, y: number): number {
  let ret = 300.0 + x + 2.0 * y + 0.1 * x * x + 0.1 * x * y + 0.1 * Math.sqrt(Math.abs(x))
  ret += ((20.0 * Math.sin(6.0 * x * PI) + 20.0 * Math.sin(2.0 * x * PI)) * 2.0) / 3.0
  ret += ((20.0 * Math.sin(x * PI) + 40.0 * Math.sin((x / 3.0) * PI)) * 2.0) / 3.0
  ret += ((150.0 * Math.sin((x / 12.0) * PI) + 300.0 * Math.sin((x / 30.0) * PI)) * 2.0) / 3.0
  return ret
}

function wgs84ToGcj02(lat: number, lng: number): [number, number] {
  if (outOfChina(lat, lng)) return [lat, lng]
  let dLat = transformLat(lng - 105.0, lat - 35.0)
  let dLng = transformLng(lng - 105.0, lat - 35.0)
  const radLat = (lat / 180.0) * PI
  let magic = Math.sin(radLat)
  magic = 1 - EE * magic * magic
  const sqrtMagic = Math.sqrt(magic)
  dLat = (dLat * 180.0) / (((A * (1 - EE)) / (magic * sqrtMagic)) * PI)
  dLng = (dLng * 180.0) / ((A / sqrtMagic) * Math.cos(radLat) * PI)
  return [lat + dLat, lng + dLng]
}

function isGcjStyle(style: MapStyleId): boolean {
  return style !== 'art-void'
}

export function isLightMapStyle(style: MapStyleId): boolean {
  return style === 'city-nordic' || style === 'city-parchment'
}

function getCanvasBgColor(style: MapStyleId): string {
  switch (style) {
    case 'city-nordic':
      return '#eceef0'
    case 'city-parchment':
      return '#f2ebe0'
    case 'city-river':
      return '#09131f'
    case 'city-black-gold':
      return '#0a0907'
    case 'city-noir':
      return '#080809'
    default:
      return '#070709'
  }
}

type ColorStop = [number, number, number, number]

const HEATMAP_STOPS_DARK: Record<HeatmapSchemeId, ColorStop[]> = {
  moss: [
    [0.0, 32, 62, 10],
    [0.25, 79, 133, 13],
    [0.58, 132, 204, 22],
    [0.85, 190, 242, 100],
    [1.0, 244, 255, 224],
  ],
  hot: [
    [0.0, 110, 20, 0],
    [0.2, 195, 42, 0],
    [0.48, 252, 76, 2],
    [0.76, 255, 174, 25],
    [0.93, 255, 232, 145],
    [1.0, 255, 252, 235],
  ],
  gold: [
    [0.0, 92, 58, 22],
    [0.25, 168, 118, 56],
    [0.55, 212, 163, 115],
    [0.82, 245, 206, 134],
    [1.0, 255, 248, 228],
  ],
  blue: [
    [0.0, 12, 42, 107],
    [0.25, 29, 78, 216],
    [0.55, 14, 165, 233],
    [0.82, 125, 211, 252],
    [1.0, 240, 249, 255],
  ],
  purple: [
    [0.0, 59, 7, 100],
    [0.25, 126, 34, 206],
    [0.55, 219, 39, 119],
    [0.82, 244, 114, 182],
    [1.0, 253, 242, 248],
  ],
  orange: [
    [0.0, 154, 43, 0],
    [0.35, 252, 76, 2],
    [0.72, 255, 118, 56],
    [1.0, 255, 218, 196],
  ],
  gray: [
    [0.0, 96, 96, 106],
    [0.38, 168, 168, 178],
    [0.75, 228, 228, 234],
    [1.0, 255, 255, 255],
  ],
}

const HEATMAP_STOPS_LIGHT: Record<HeatmapSchemeId, ColorStop[]> = {
  moss: [
    [0.0, 62, 128, 18],
    [0.35, 42, 102, 10],
    [0.72, 26, 74, 6],
    [1.0, 14, 46, 4],
  ],
  hot: [
    [0.0, 234, 88, 12],
    [0.32, 220, 38, 38],
    [0.65, 185, 28, 28],
    [0.9, 127, 29, 29],
    [1.0, 69, 10, 10],
  ],
  gold: [
    [0.0, 161, 98, 7],
    [0.38, 133, 77, 14],
    [0.72, 92, 52, 12],
    [1.0, 56, 30, 8],
  ],
  blue: [
    [0.0, 2, 132, 199],
    [0.4, 3, 105, 161],
    [0.75, 29, 78, 216],
    [1.0, 15, 23, 66],
  ],
  purple: [
    [0.0, 192, 38, 211],
    [0.4, 147, 51, 234],
    [0.75, 107, 33, 168],
    [1.0, 59, 7, 100],
  ],
  orange: [
    [0.0, 234, 88, 12],
    [0.45, 194, 65, 12],
    [0.85, 154, 52, 18],
    [1.0, 96, 26, 8],
  ],
  gray: [
    [0.0, 51, 65, 85],
    [0.4, 30, 41, 59],
    [0.78, 15, 23, 42],
    [1.0, 2, 6, 23],
  ],
}

function buildHeatmapLut(scheme: HeatmapSchemeId, isLightBasemap: boolean): Uint8ClampedArray {
  const stops = isLightBasemap ? HEATMAP_STOPS_LIGHT[scheme] : HEATMAP_STOPS_DARK[scheme]
  const lut = new Uint8ClampedArray(256 * 4)
  const alphaExp = isLightBasemap ? 0.38 : 0.48
  for (let i = 0; i < 256; i++) {
    const t = i / 255
    let s0 = stops[0]
    let s1 = stops[stops.length - 1]
    for (let k = 0; k < stops.length - 1; k++) {
      if (t >= stops[k][0] && t <= stops[k + 1][0]) {
        s0 = stops[k]
        s1 = stops[k + 1]
        break
      }
    }
    const span = Math.max(0.0001, s1[0] - s0[0])
    const localT = Math.min(1, Math.max(0, (t - s0[0]) / span))
    lut[i * 4] = Math.round(s0[1] + (s1[1] - s0[1]) * localT)
    lut[i * 4 + 1] = Math.round(s0[2] + (s1[2] - s0[2]) * localT)
    lut[i * 4 + 2] = Math.round(s0[3] + (s1[3] - s0[3]) * localT)
    lut[i * 4 + 3] = i === 0 ? 0 : Math.min(255, Math.round(Math.pow(t, alphaExp) * 255))
  }
  return lut
}

export const SCHEME_PRIMARY_HEX: Record<HeatmapSchemeId, string> = {
  moss: '#7CC225',
  hot: '#FC4C02',
  gold: '#D4A373',
  blue: '#38BDF8',
  purple: '#EC4899',
  orange: '#FC4C02',
  gray: '#E4E4E7',
}

export const SCHEME_PRIMARY_HEX_LIGHT: Record<HeatmapSchemeId, string> = {
  moss: '#367A10',
  hot: '#D93800',
  gold: '#9A5B13',
  blue: '#0369A1',
  purple: '#9D174D',
  orange: '#C2410C',
  gray: '#1E293B',
}

function getRouteBounds(
  routes: Array<{ date?: string; points: Array<[number, number]> }>,
  fitAll = false
): L.LatLngBoundsExpression | null {
  const valid = routes.filter((r) => r.points.length >= 2)
  if (valid.length === 0) return null

  let target = valid
  if (!fitAll) {
    // Anchor on the user's most recent ride ("last place ridden") rather than historical median
    const latest = [...valid].sort((a, b) => (b.date || '').localeCompare(a.date || ''))[0]
    const anchor = latest.points[Math.floor(latest.points.length / 2)]
    const nearby = valid.filter((r) => {
      const mid = r.points[Math.floor(r.points.length / 2)]
      return Math.abs(mid[0] - anchor[0]) < 0.8 && Math.abs(mid[1] - anchor[1]) < 0.8
    })
    target = nearby.length > 0 ? nearby : [latest]
  }

  let minLat = Infinity
  let maxLat = -Infinity
  let minLng = Infinity
  let maxLng = -Infinity
  for (const r of target) {
    for (const [lat, lng] of r.points) {
      if (lat < minLat) minLat = lat
      if (lat > maxLat) maxLat = lat
      if (lng < minLng) minLng = lng
      if (lng > maxLng) maxLng = lng
    }
  }
  return [
    [minLat, minLng],
    [maxLat, maxLng],
  ]
}

export function CompositeRouteMap({
  routes,
  mapStyle,
  showLabels = false,
  strokeColor = '#FC4C02',
  opacity = 0.55,
  renderMode = 'heatmap',
  heatScheme = 'hot',
  heatIntensity = 1.0,
  selectedId,
  hoveredId = null,
  onSelectRoute,
  resetViewSignal = 0,
  zoomInSignal = 0,
  zoomOutSignal = 0,
  hideDefaultZoom = false,
  fitAllRoutes = false,
  compact = false,
  fullHeight = false,
  height = 580,
  initialView = null,
  onViewportChange,
  cursorPoint = null,
}: CompositeRouteMapProps) {
  const containerRef = useRef<HTMLDivElement | null>(null)
  const mapRef = useRef<L.Map | null>(null)
  const tileGroupRef = useRef<L.LayerGroup | null>(null)
  const layerGroupRef = useRef<L.LayerGroup | null>(null)
  const hoverGroupRef = useRef<L.LayerGroup | null>(null)
  const highlightGroupRef = useRef<L.LayerGroup | null>(null)
  const canvasRendererRef = useRef<L.Canvas | null>(null)
  const heatCanvasRef = useRef<HTMLCanvasElement | null>(null)
  const hasFittedRef = useRef(false)
  const initialViewRef = useRef<MapViewport | null>(initialView)
  const onViewportChangeRef = useRef(onViewportChange)
  onViewportChangeRef.current = onViewportChange
  const onSelectRouteRef = useRef(onSelectRoute)
  onSelectRouteRef.current = onSelectRoute
  const prevSelectedIdRef = useRef<number | null>(selectedId)
  const skipFirstFlyRef = useRef<boolean>(Boolean(initialView && selectedId !== null))
  const lastResetSignalRef = useRef<number>(resetViewSignal)

  // Convert normalized WGS-84 routes to GCJ-02 for Gaode basemaps (exact road alignment)
  const useGcj = isGcjStyle(mapStyle)
  const alignedRoutes = useMemo(() => {
    if (!useGcj) return routes
    return routes.map((r) => ({
      ...r,
      points: r.points.map(([lat, lng]) => wgs84ToGcj02(lat, lng)),
    }))
  }, [routes, useGcj])
  const alignedRoutesRef = useRef(alignedRoutes)
  alignedRoutesRef.current = alignedRoutes

  const heatParamsRef = useRef({
    routes: alignedRoutes,
    renderMode,
    heatScheme,
    heatIntensity,
    mapStyle,
  })
  heatParamsRef.current = { routes: alignedRoutes, renderMode, heatScheme, heatIntensity, mapStyle }

  const drawHeatmapCanvas = useRef(() => {
    const map = mapRef.current
    const canvas = heatCanvasRef.current
    if (!map || !canvas) return

    const { routes: rts, renderMode: mode, heatScheme: scheme, heatIntensity: intensity, mapStyle: style } =
      heatParamsRef.current

    const size = map.getSize()
    if (size.x <= 0 || size.y <= 0) return

    const dpr = Math.min(window.devicePixelRatio || 1, 2)
    const targetW = Math.round(size.x * dpr)
    const targetH = Math.round(size.y * dpr)
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW
      canvas.height = targetH
    }
    canvas.style.width = `${size.x}px`
    canvas.style.height = `${size.y}px`

    const ctx = canvas.getContext('2d', { willReadFrequently: true })
    if (!ctx) return

    const topLeft = map.containerPointToLayerPoint([0, 0])
    L.DomUtil.setPosition(canvas, topLeft)
    canvas.style.transition = 'opacity 220ms ease'

    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.clearRect(0, 0, targetW, targetH)
    if (mode !== 'heatmap' || rts.length === 0) return

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    const zoom = map.getZoom()
    const bounds = map.getBounds().pad(0.18)

    const isLight = isLightMapStyle(style)
    const baseCore = zoom <= 9 ? 1.15 : zoom <= 11 ? 1.45 : zoom <= 13 ? 1.85 : zoom <= 15 ? 2.2 : 2.6
    const coreWidth = isLight ? baseCore + 0.35 : baseCore
    const midGlowWidth = coreWidth * (isLight ? 1.75 : 1.9)
    const outerGlowWidth = coreWidth * (isLight ? 2.7 : 3.1)

    const boost = isLight ? 1.25 : 1.0
    const baseCoreAlpha = Math.min(0.48, Math.max(0.07, 0.155 * intensity * boost))
    const baseMidAlpha = Math.min(0.25, Math.max(0.032, 0.072 * intensity * boost))
    const baseOuterAlpha = Math.min(0.14, Math.max(0.016, 0.034 * intensity * boost))

    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'
    ctx.globalCompositeOperation = 'source-over'

    const projectedPaths: Array<Array<[number, number]>> = []
    for (const r of rts) {
      if (r.points.length < 2) continue
      const p0 = r.points[0]
      const pm = r.points[Math.floor(r.points.length / 2)]
      const pe = r.points[r.points.length - 1]
      if (!bounds.contains(p0) && !bounds.contains(pm) && !bounds.contains(pe)) {
        let anyIn = false
        for (let i = 1; i < r.points.length; i += 6) {
          if (bounds.contains(r.points[i])) {
            anyIn = true
            break
          }
        }
        if (!anyIn) continue
      }

      const pts: Array<[number, number]> = []
      let lastX = -99999
      let lastY = -99999
      for (let i = 0; i < r.points.length; i++) {
        const [lat, lng] = r.points[i]
        const pt = map.latLngToContainerPoint([lat, lng])
        const dx = pt.x - lastX
        const dy = pt.y - lastY
        if (i === 0 || i === r.points.length - 1 || dx * dx + dy * dy >= 1.25) {
          pts.push([pt.x, pt.y])
          lastX = pt.x
          lastY = pt.y
        }
      }
      if (pts.length >= 2) projectedPaths.push(pts)
    }

    if (projectedPaths.length === 0) return

    const traceSmoothPaths = () => {
      for (const pts of projectedPaths) {
        ctx.beginPath()
        ctx.moveTo(pts[0][0], pts[0][1])
        if (pts.length === 2) {
          ctx.lineTo(pts[1][0], pts[1][1])
        } else {
          for (let i = 1; i < pts.length - 1; i++) {
            const xc = (pts[i][0] + pts[i + 1][0]) * 0.5
            const yc = (pts[i][1] + pts[i + 1][1]) * 0.5
            ctx.quadraticCurveTo(pts[i][0], pts[i][1], xc, yc)
          }
          const last = pts[pts.length - 1]
          ctx.lineTo(last[0], last[1])
        }
        ctx.stroke()
      }
    }

    ctx.strokeStyle = `rgba(255,255,255,${baseOuterAlpha})`
    ctx.lineWidth = outerGlowWidth
    traceSmoothPaths()

    ctx.strokeStyle = `rgba(255,255,255,${baseMidAlpha})`
    ctx.lineWidth = midGlowWidth
    traceSmoothPaths()

    ctx.strokeStyle = `rgba(255,255,255,${baseCoreAlpha})`
    ctx.lineWidth = coreWidth
    traceSmoothPaths()

    const imgData = ctx.getImageData(0, 0, targetW, targetH)
    const data = imgData.data
    const lut = buildHeatmapLut(scheme, isLightMapStyle(style))
    for (let i = 0; i < data.length; i += 4) {
      const alpha = data[i + 3]
      if (alpha === 0) continue
      const idx = alpha * 4
      data[i] = lut[idx]
      data[i + 1] = lut[idx + 1]
      data[i + 2] = lut[idx + 2]
      data[i + 3] = lut[idx + 3]
    }
    ctx.putImageData(imgData, 0, 0)
  })

  // Init Leaflet map once
  useEffect(() => {
    if (!containerRef.current || mapRef.current) return
    const canvasRenderer = L.canvas({ padding: 0.5 })
    canvasRendererRef.current = canvasRenderer

    const saved = initialViewRef.current
    const map = L.map(containerRef.current, {
      center: saved ? [saved.lat, saved.lng] : [22.62, 114.32],
      zoom: saved ? Math.max(4, saved.zoom) : 11,
      minZoom: 4,
      maxZoom: 18,
      maxBounds: [
        [-82, -180],
        [82, 180],
      ],
      maxBoundsViscosity: 1.0,
      zoomControl: !hideDefaultZoom,
      preferCanvas: true,
      attributionControl: false,
    })
    if (saved) {
      hasFittedRef.current = true
    }

    tileGroupRef.current = L.layerGroup().addTo(map)
    const heatCanvas = L.DomUtil.create('canvas', 'leaflet-zoom-hide strava-heatmap-canvas') as HTMLCanvasElement
    heatCanvas.style.pointerEvents = 'none'
    heatCanvas.style.position = 'absolute'
    heatCanvas.style.zIndex = '350'
    map.getPanes().overlayPane.appendChild(heatCanvas)
    heatCanvasRef.current = heatCanvas

    layerGroupRef.current = L.layerGroup().addTo(map)
    hoverGroupRef.current = L.layerGroup().addTo(map)
    highlightGroupRef.current = L.layerGroup().addTo(map)
    mapRef.current = map

    let saveTimer: number | null = null
    const persistViewport = () => {
      if (!onViewportChangeRef.current) return
      if (saveTimer !== null) window.clearTimeout(saveTimer)
      saveTimer = window.setTimeout(() => {
        const c = map.getCenter()
        onViewportChangeRef.current?.({
          lat: Number(c.lat.toFixed(6)),
          lng: Number(c.lng.toFixed(6)),
          zoom: map.getZoom(),
        })
      }, 220)
    }

    const redraw = () => drawHeatmapCanvas.current()
    map.on('moveend zoomend resize viewreset', redraw)
    map.on('moveend zoomend', persistViewport)

    return () => {
      if (saveTimer !== null) {
        window.clearTimeout(saveTimer)
        const c = map.getCenter()
        onViewportChangeRef.current?.({
          lat: Number(c.lat.toFixed(6)),
          lng: Number(c.lng.toFixed(6)),
          zoom: map.getZoom(),
        })
      }
      map.off('moveend zoomend resize viewreset', redraw)
      map.off('moveend zoomend', persistViewport)
      heatCanvas.remove()
      map.remove()
      mapRef.current = null
      tileGroupRef.current = null
      layerGroupRef.current = null
      hoverGroupRef.current = null
      highlightGroupRef.current = null
      heatCanvasRef.current = null
      hasFittedRef.current = false
    }
  }, [hideDefaultZoom])

  // Switch Gaode City-Map Urban Fabric tile basemap
  useEffect(() => {
    const map = mapRef.current
    const tiles = tileGroupRef.current
    if (!map || !tiles) return
    tiles.clearLayers()

    const gaodeTileUrl = showLabels
      ? 'https://webrd0{s}.is.autonavi.com/appmaptile?lang=zh_cn&size=1&scale=1&style=8&x={x}&y={y}&z={z}'
      : 'https://webrd0{s}.is.autonavi.com/appmaptile?lang=zh_cn&size=1&scale=1&style=8&ltype=11&x={x}&y={y}&z={z}'

    const styleClassMap: Partial<Record<MapStyleId, string>> = {
      'city-black-gold': 'citymap-black-gold',
      'city-noir': 'citymap-noir',
      'city-nordic': 'citymap-nordic',
      'city-river': 'citymap-river',
      'city-parchment': 'citymap-parchment',
    }

    if (styleClassMap[mapStyle]) {
      L.tileLayer(gaodeTileUrl, {
        subdomains: ['1', '2', '3', '4'],
        maxZoom: 18,
        noWrap: true,
        className: styleClassMap[mapStyle],
      }).addTo(tiles)
    } else if (mapStyle === 'gaode-sat') {
      L.tileLayer('https://webst0{s}.is.autonavi.com/appmaptile?style=6&x={x}&y={y}&z={z}', {
        subdomains: ['1', '2', '3', '4'],
        maxZoom: 18,
        noWrap: true,
        className: 'gaode-sat-tiles',
      }).addTo(tiles)
      if (showLabels) {
        L.tileLayer('https://webst0{s}.is.autonavi.com/appmaptile?style=8&x={x}&y={y}&z={z}', {
          subdomains: ['1', '2', '3', '4'],
          maxZoom: 18,
          noWrap: true,
          opacity: 0.9,
          className: 'gaode-sat-labels',
        }).addTo(tiles)
      }
    }
  }, [mapStyle, showLabels])

  // Render routes
  useEffect(() => {
    const map = mapRef.current
    const group = layerGroupRef.current
    const renderer = canvasRendererRef.current
    if (!map || !group || !renderer) return

    group.clearLayers()
    const isHeatmap = renderMode === 'heatmap'
    const isLight = isLightMapStyle(mapStyle)
    const lineColor = isLight
      ? SCHEME_PRIMARY_HEX_LIGHT[heatScheme]
      : isHeatmap
        ? SCHEME_PRIMARY_HEX[heatScheme]
        : strokeColor
    const hasSelection = selectedId !== null

    for (const r of alignedRoutes) {
      if (r.points.length < 2) continue
      const line = L.polyline(r.points, {
        renderer,
        color: lineColor,
        weight: isHeatmap ? 9 : isLight ? 2.6 : 2.2,
        opacity: isHeatmap ? 0.001 : hasSelection ? Math.min(0.18, opacity * 0.25) : isLight ? Math.min(0.95, opacity + 0.15) : opacity,
        smoothFactor: 0.35,
        interactive: Boolean(onSelectRouteRef.current),
      })
      if (onSelectRouteRef.current) {
        line.on('click', () => onSelectRouteRef.current?.(r))
        line.bindTooltip(`${r.date} · ${r.title}`, {
          sticky: true,
          direction: 'top',
          opacity: 0.94,
          className: 'strava-map-tooltip',
        })
      }
      line.addTo(group)
    }

    if (!hasFittedRef.current && alignedRoutes.length > 0) {
      const bounds = getRouteBounds(alignedRoutes, fitAllRoutes)
      if (bounds) {
        map.fitBounds(bounds, {
          padding: compact ? [20, 20] : [36, 36],
          maxZoom: compact ? 14 : 13,
        })
        hasFittedRef.current = true
      }
    }

    drawHeatmapCanvas.current()
  }, [alignedRoutes, strokeColor, opacity, renderMode, heatScheme, heatIntensity, mapStyle, selectedId, fitAllRoutes, compact])

  // Spotlight dimming
  useEffect(() => {
    const canvas = heatCanvasRef.current
    if (!canvas) return
    canvas.style.opacity = selectedId !== null ? '0.24' : '1'
  }, [selectedId])

  // Hover highlight
  useEffect(() => {
    const hl = hoverGroupRef.current
    const renderer = canvasRendererRef.current
    if (!hl || !renderer) return
    hl.clearLayers()
    if (hoveredId === null || hoveredId === selectedId) return
    const target = alignedRoutes.find((r) => r.id === hoveredId)
    if (!target || target.points.length < 2) return
    const isLight = isLightMapStyle(mapStyle)
    L.polyline(target.points, { renderer, color: '#FC4C02', weight: 7, opacity: 0.4, interactive: false }).addTo(hl)
    L.polyline(target.points, {
      renderer,
      color: isLight ? '#0f172a' : '#ffffff',
      weight: 2.5,
      opacity: 0.92,
      interactive: false,
    }).addTo(hl)
  }, [hoveredId, selectedId, alignedRoutes, mapStyle])

  // Selected route Strava Spotlight with animated flow & start/end halos
  useEffect(() => {
    const map = mapRef.current
    const hl = highlightGroupRef.current
    if (!map || !hl) return
    hl.clearLayers()
    if (selectedId === null) {
      prevSelectedIdRef.current = null
      return
    }

    const target = alignedRoutes.find((r) => r.id === selectedId)
    if (!target || target.points.length < 2) return

    const isLight = isLightMapStyle(mapStyle)
    const glowColor = isLight ? '#FC4C02' : '#FF5A1F'
    const coreColor = isLight ? '#FC4C02' : '#FFFFFF'
    const casingColor = isLight ? '#FFFFFF' : '#07080C'
    const svgRenderer = L.svg({ padding: 0.5 })

    L.polyline(target.points, {
      renderer: svgRenderer,
      color: glowColor,
      weight: 16,
      opacity: isLight ? 0.24 : 0.36,
      smoothFactor: 0.2,
      interactive: false,
    }).addTo(hl)
    L.polyline(target.points, {
      renderer: svgRenderer,
      color: casingColor,
      weight: 7.5,
      opacity: 0.92,
      smoothFactor: 0.2,
      interactive: false,
    }).addTo(hl)
    const core = L.polyline(target.points, {
      renderer: svgRenderer,
      color: coreColor,
      weight: 4.2,
      opacity: 1,
      smoothFactor: 0.2,
      interactive: false,
    }).addTo(hl)
    L.polyline(target.points, {
      renderer: svgRenderer,
      color: isLight ? '#FFF7ED' : '#FC4C02',
      weight: 2.1,
      opacity: 0.95,
      dashArray: '10 18',
      smoothFactor: 0.2,
      interactive: false,
      className: 'strava-selected-flow',
    }).addTo(hl)

    L.circleMarker(target.points[0], {
      renderer: svgRenderer,
      radius: 12,
      color: '#10b981',
      weight: 0,
      fillColor: '#10b981',
      fillOpacity: 0.28,
      interactive: false,
    }).addTo(hl)
    L.circleMarker(target.points[0], {
      renderer: svgRenderer,
      radius: 6.5,
      color: '#ffffff',
      weight: 2.5,
      fillColor: '#10b981',
      fillOpacity: 1,
      interactive: false,
    }).addTo(hl)

    const endPt = target.points[target.points.length - 1]
    L.circleMarker(endPt, {
      renderer: svgRenderer,
      radius: 12,
      color: '#ef4444',
      weight: 0,
      fillColor: '#ef4444',
      fillOpacity: 0.28,
      interactive: false,
    }).addTo(hl)
    L.circleMarker(endPt, {
      renderer: svgRenderer,
      radius: 6.5,
      color: '#ffffff',
      weight: 2.5,
      fillColor: '#ef4444',
      fillOpacity: 1,
      interactive: false,
    }).addTo(hl)

    if (skipFirstFlyRef.current) {
      skipFirstFlyRef.current = false
    } else if (prevSelectedIdRef.current !== selectedId) {
      map.flyToBounds(core.getBounds(), { padding: [64, 64], maxZoom: 14, duration: 0.6 })
    }
    prevSelectedIdRef.current = selectedId
  }, [selectedId, alignedRoutes, mapStyle])

  useEffect(() => {
    if (resetViewSignal === 0 || resetViewSignal === lastResetSignalRef.current) return
    lastResetSignalRef.current = resetViewSignal
    const map = mapRef.current
    if (!map) return
    const bounds = getRouteBounds(alignedRoutesRef.current, fitAllRoutes)
    if (bounds) {
      map.flyToBounds(bounds, { padding: compact ? [20, 20] : [36, 36], maxZoom: compact ? 14 : 13, duration: 0.55 })
    }
  }, [resetViewSignal, fitAllRoutes, compact])

  useEffect(() => {
    if (zoomInSignal === 0) return
    mapRef.current?.zoomIn()
  }, [zoomInSignal])

  useEffect(() => {
    if (zoomOutSignal === 0) return
    mapRef.current?.zoomOut()
  }, [zoomOutSignal])

  const cursorLayerRef = useRef<L.LayerGroup | null>(null)
  useEffect(() => {
    const map = mapRef.current
    if (!map) return
    if (!cursorLayerRef.current) {
      cursorLayerRef.current = L.layerGroup().addTo(map)
    }
    const cl = cursorLayerRef.current
    cl.clearLayers()
    if (!cursorPoint) return
    const [rawLat, rawLng] = cursorPoint
    if (!Number.isFinite(rawLat) || !Number.isFinite(rawLng)) return
    const pt: [number, number] = isGcjStyle(mapStyle) ? wgs84ToGcj02(rawLat, rawLng) : [rawLat, rawLng]
    L.circleMarker(pt, {
      radius: 11,
      color: '#22d3ee',
      weight: 0,
      fillColor: '#22d3ee',
      fillOpacity: 0.3,
      interactive: false,
    }).addTo(cl)
    L.circleMarker(pt, {
      radius: 5.5,
      color: '#ffffff',
      weight: 2,
      fillColor: '#06b6d4',
      fillOpacity: 1,
      interactive: false,
    }).addTo(cl)
  }, [cursorPoint, mapStyle])

  // Auto invalidateSize & redraw heatmap when container resizes (e.g. fullscreen toggle)
  useEffect(() => {
    const el = containerRef.current
    if (!el || typeof ResizeObserver === 'undefined') return
    let raf = 0
    const ro = new ResizeObserver(() => {
      cancelAnimationFrame(raf)
      raf = requestAnimationFrame(() => {
        mapRef.current?.invalidateSize()
        drawHeatmapCanvas.current()
      })
    })
    ro.observe(el)
    return () => {
      cancelAnimationFrame(raf)
      ro.disconnect()
    }
  }, [])

  return (
    <div className={`relative w-full ${fullHeight ? 'h-full' : ''}`}>
      <div
        ref={containerRef}
        style={{
          height: fullHeight ? '100%' : `${height}px`,
          backgroundColor: getCanvasBgColor(mapStyle),
        }}
        className={`w-full ${fullHeight ? '' : 'rounded-xl'}`}
      />
    </div>
  )
}
