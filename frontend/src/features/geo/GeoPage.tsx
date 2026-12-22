import { useEffect, useMemo, useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import type * as echarts from 'echarts'
import {
  Map,
  Mountain,
  Sparkles,
  Compass,
  ExternalLink,
  Flame,
  Layers,
  Tag,
  Crosshair,
  Plus,
  Minus,
  Search,
  SlidersHorizontal,
  X,
  Maximize2,
  Minimize2,
  ChevronDown,
  ChevronLeft,
  Check,
} from 'lucide-react'
import { api } from '@/lib/api'
import { formatDuration } from '@/lib/format'
import { ActivityTypeBadge } from '@/lib/activityTypes'
import { EChartBox } from '@/components/EChartBox'
import { RoutePosterCanvas } from './RoutePosterCanvas'
import { CompositeRouteMap, SCHEME_PRIMARY_HEX, type CompositeRouteItem } from './CompositeRouteMap'
import {
  loadGeoMemory,
  loadMapPrefs,
  saveGeoMemory,
  saveMapPrefs,
  type HeatmapSchemeId,
  type MapStyleId,
  type MapViewport,
  type RenderMode,
} from './mapPrefs'

const HEAT_SCHEMES: Array<{ id: HeatmapSchemeId; label: string; desc: string; gradient: string; dot: string }> = [
  { id: 'hot', label: '烈焰', desc: 'Hot', gradient: 'linear-gradient(135deg,#7c1d00 0%,#fc4c02 52%,#fff0b8 100%)', dot: '#fc4c02' },
  { id: 'gold', label: '黑金', desc: 'Gold', gradient: 'linear-gradient(135deg,#5c3a16 0%,#d4a373 58%,#fff8e4 100%)', dot: '#d4a373' },
  { id: 'moss', label: '苔绿', desc: 'Moss', gradient: 'linear-gradient(135deg,#203e0a 0%,#84cc16 62%,#f4ffe0 100%)', dot: '#7cc225' },
  { id: 'blue', label: '冰蓝', desc: 'Blue', gradient: 'linear-gradient(135deg,#0c2a6b 0%,#0ea5e9 58%,#f0f9ff 100%)', dot: '#38bdf8' },
  { id: 'purple', label: '紫红', desc: 'Purple', gradient: 'linear-gradient(135deg,#3b0764 0%,#db2777 58%,#fdf2f8 100%)', dot: '#ec4899' },
  { id: 'orange', label: '纯橙', desc: 'Orange', gradient: 'linear-gradient(135deg,#9a2b00 0%,#fc4c02 55%,#ffdac4 100%)', dot: '#f97316' },
  { id: 'gray', label: '极简', desc: 'Gray', gradient: 'linear-gradient(135deg,#52525b 0%,#a1a1aa 50%,#ffffff 100%)', dot: '#d4d4d8' },
]

const CITY_MAP_THEMES: Array<{
  id: MapStyleId
  label: string
  desc: string
  swatch: string
  recommendedHeat?: HeatmapSchemeId
}> = [
  { id: 'city-black-gold', label: '黑金高定', desc: '哑光黑×古铜肌理', swatch: 'bg-gradient-to-br from-[#2b2217] via-[#120f0b] to-[#080705]', recommendedHeat: 'gold' },
  { id: 'city-noir', label: '黑白极简', desc: '纯黑×银白路网', swatch: 'bg-gradient-to-br from-[#27272a] via-[#121214] to-[#050506]' },
  { id: 'city-nordic', label: '简约灰', desc: '北欧画廊浅灰纸', swatch: 'bg-gradient-to-br from-[#f8fafc] via-[#e2e8f0] to-[#cbd5e1]', recommendedHeat: 'hot' },
  { id: 'city-river', label: '江河午夜', desc: '深海蓝×水系脉络', swatch: 'bg-gradient-to-br from-[#16344d] via-[#0c1d2e] to-[#060f1a]', recommendedHeat: 'blue' },
  { id: 'city-parchment', label: '暖米纸感', desc: '温润米白艺术纸', swatch: 'bg-gradient-to-br from-[#faf4ea] via-[#ebe0ce] to-[#d6c5ab]', recommendedHeat: 'orange' },
  { id: 'gaode-sat', label: '卫星实景', desc: '高德高清航拍', swatch: 'bg-gradient-to-br from-[#1e3a2f] to-[#0f172a]' },
  { id: 'art-void', label: '纯黑星图', desc: '无底图纯轨迹', swatch: 'bg-[#050507]' },
]

function YearDropdown({
  value,
  options,
  onChange,
  compact = false,
}: {
  value: string
  options: Array<{ value: string; label: string }>
  onChange: (next: string) => void
  compact?: boolean
}) {
  const [open, setOpen] = useState(false)
  const boxRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const onPointerDown = (e: MouseEvent) => {
      if (boxRef.current && !boxRef.current.contains(e.target as Node)) {
        setOpen(false)
      }
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation()
        setOpen(false)
      }
    }
    window.addEventListener('mousedown', onPointerDown)
    window.addEventListener('keydown', onKeyDown, true)
    return () => {
      window.removeEventListener('mousedown', onPointerDown)
      window.removeEventListener('keydown', onKeyDown, true)
    }
  }, [open])

  const current = options.find((o) => o.value === value) || options[0]

  return (
    <div
      ref={boxRef}
      className="relative"
      style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
      onMouseDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
    >
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className={`inline-flex items-center gap-1.5 font-mono text-xs text-white transition ${
          compact
            ? 'rounded-lg px-1.5 py-0.5 hover:bg-slate-800/80'
            : 'rounded-lg border border-slate-700 bg-[#0f131b] px-2.5 py-1 hover:border-slate-500'
        }`}
      >
        <span>{current?.label ?? value}</span>
        <ChevronDown className={`h-3.5 w-3.5 text-slate-400 transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && (
        <div className="absolute left-0 top-full z-[500] mt-1.5 max-h-64 min-w-[148px] overflow-y-auto rounded-xl border border-slate-700/90 bg-[#0f131b]/95 p-1 shadow-2xl backdrop-blur-md">
          {options.map((opt) => {
            const active = opt.value === value
            return (
              <button
                key={opt.value}
                type="button"
                onClick={() => {
                  onChange(opt.value)
                  setOpen(false)
                }}
                className={`flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left font-mono text-xs transition ${
                  active
                    ? 'bg-cyan-500/20 text-cyan-300'
                    : 'text-slate-200 hover:bg-slate-800/80 hover:text-white'
                }`}
              >
                <span className="truncate">{opt.label}</span>
                {active && <Check className="h-3.5 w-3.5 shrink-0 text-cyan-300" />}
              </button>
            )
          })}
        </div>
      )}
    </div>
  )
}

function RouteCardThumb({
  points,
  date,
  active,
}: {
  points: Array<[number, number]>
  date: string
  active: boolean
}) {
  const { pathD, startPt, endPt } = useMemo(() => {
    if (!points || points.length < 2) return { pathD: '', startPt: null, endPt: null }
    let minLat = Infinity,
      maxLat = -Infinity,
      minLng = Infinity,
      maxLng = -Infinity
    for (const [lat, lng] of points) {
      if (lat < minLat) minLat = lat
      if (lat > maxLat) maxLat = lat
      if (lng < minLng) minLng = lng
      if (lng > maxLng) maxLng = lng
    }
    const latSpan = Math.max(1e-5, maxLat - minLat)
    const lngSpan = Math.max(1e-5, maxLng - minLng)
    const W = 240
    const H = 96
    const padX = 20
    const padY = 14
    const scale = Math.min((W - padX * 2) / lngSpan, (H - padY * 2) / latSpan)
    const offsetX = (W - lngSpan * scale) / 2
    const offsetY = (H - latSpan * scale) / 2
    const step = Math.max(1, Math.floor(points.length / 64))
    const cmds: string[] = []
    let first: [number, number] | null = null
    let last: [number, number] | null = null
    for (let i = 0; i < points.length; i += step) {
      const [lat, lng] = points[i]
      const x = offsetX + (lng - minLng) * scale
      const y = H - (offsetY + (lat - minLat) * scale)
      if (!first) first = [x, y]
      last = [x, y]
      cmds.push(`${cmds.length === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`)
    }
    return { pathD: cmds.join(' '), startPt: first, endPt: last }
  }, [points])

  return (
    <div
      className={`relative h-24 w-full overflow-hidden rounded-xl border transition ${
        active
          ? 'border-[#fc4c02]/50 bg-[#fff6f2]'
          : 'border-slate-800/90 bg-[#f4f5f8]'
      }`}
      style={{
        backgroundImage:
          'radial-gradient(rgba(100, 116, 139, 0.18) 1px, transparent 1px)',
        backgroundSize: '14px 14px',
      }}
    >
      <svg viewBox="0 0 240 96" className="h-full w-full">
        {pathD && (
          <>
            <path
              d={pathD}
              fill="none"
              stroke="#fc4c02"
              strokeWidth={5.5}
              strokeOpacity={active ? 0.22 : 0.14}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            <path
              d={pathD}
              fill="none"
              stroke={active ? '#e04300' : '#fc4c02'}
              strokeWidth={2.3}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </>
        )}
        {startPt && <circle cx={startPt[0]} cy={startPt[1]} r={3} fill="#059669" stroke="#ffffff" strokeWidth={1.4} />}
        {endPt && <circle cx={endPt[0]} cy={endPt[1]} r={3} fill="#e11d48" stroke="#ffffff" strokeWidth={1.4} />}
      </svg>
      <span className="absolute right-2 top-2 rounded-full border border-slate-700/80 bg-[#090b10]/95 px-2 py-0.5 font-mono text-[10px] text-slate-300 backdrop-blur-sm">
        {date}
      </span>
    </div>
  )
}

export function GeoPage() {
  const qc = useQueryClient()
  const initGeoMem = useMemo(() => loadGeoMemory(), [])
  const [tab, setTab] = useState<'heatmap' | 'climbs' | 'annual'>(initGeoMem.tab)
  const [yearFilter, setYearFilter] = useState(initGeoMem.yearFilter)
  const [yearFilterExplicit, setYearFilterExplicit] = useState(Boolean(initGeoMem.yearFilterExplicit))
  const [selectedRouteId, setSelectedRouteId] = useState<number | null>(initGeoMem.selectedRouteId)
  const [hoveredRouteId, setHoveredRouteId] = useState<number | null>(null)
  const [routeSearch, setRouteSearch] = useState('')
  const [routeSort, setRouteSort] = useState<'date' | 'distance' | 'elevation'>(initGeoMem.routeSort)
  const [climbSort, setClimbSort] = useState(initGeoMem.climbSort)
  const [reportYear, setReportYear] = useState(initGeoMem.reportYear)

  // Persistent City-Map & Strava Heatmap prefs
  const initPrefs = useMemo(() => loadMapPrefs(), [])
  const [mapStyle, setMapStyle] = useState<MapStyleId>(initPrefs.mapStyle)
  const [showLabels, setShowLabels] = useState<boolean>(initPrefs.showLabels)
  const [renderMode, setRenderMode] = useState<RenderMode>(initPrefs.renderMode)
  const [heatScheme, setHeatScheme] = useState<HeatmapSchemeId>(initPrefs.heatScheme)
  const [heatIntensity, setHeatIntensity] = useState<number>(initPrefs.heatIntensity)
  const [lineOpacity, setLineOpacity] = useState<number>(initPrefs.lineOpacity)
  const [controlsOpen, setControlsOpen] = useState(initGeoMem.controlsOpen)
  const [drawerOpen, setDrawerOpen] = useState(initGeoMem.drawerOpen)
  const [openStylePicker, setOpenStylePicker] = useState<'mode' | 'labels' | 'map' | 'heat' | null>(null)
  const optionsMenuRef = useRef<HTMLDivElement>(null)
  const [resetSig, setResetSig] = useState(0)
  const [zoomInSig, setZoomInSig] = useState(0)
  const [zoomOutSig, setZoomOutSig] = useState(0)
  const [mapFullscreen, setMapFullscreen] = useState(false)
  const [posterFullscreen, setPosterFullscreen] = useState(false)

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setMapFullscreen(false)
        setPosterFullscreen(false)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  useEffect(() => {
    if (!controlsOpen) return
    const onPointerDown = (e: MouseEvent) => {
      if (optionsMenuRef.current && !optionsMenuRef.current.contains(e.target as Node)) {
        setOpenStylePicker(null)
        setControlsOpen(false)
      }
    }
    window.addEventListener('mousedown', onPointerDown)
    return () => window.removeEventListener('mousedown', onPointerDown)
  }, [controlsOpen])

  useEffect(() => {
    saveMapPrefs({ mapStyle, showLabels, renderMode, heatScheme, heatIntensity, lineOpacity })
  }, [mapStyle, showLabels, renderMode, heatScheme, heatIntensity, lineOpacity])

  useEffect(() => {
    saveGeoMemory({
      tab,
      yearFilter,
      yearFilterExplicit,
      routeSort,
      climbSort,
      reportYear,
      controlsOpen,
      drawerOpen,
      selectedRouteId,
    })
  }, [tab, yearFilter, yearFilterExplicit, routeSort, climbSort, reportYear, controlsOpen, drawerOpen, selectedRouteId])

  const handleViewportChange = (view: MapViewport) => {
    saveGeoMemory({ viewport: view })
  }

  const { data: geoData } = useQuery({
    queryKey: ['geo-routes', yearFilter],
    queryFn: () => api.getGeoRoutes(yearFilter),
  })

  // If default current year has no routes yet, gracefully fall back to the latest year that has routes
  useEffect(() => {
    if (yearFilterExplicit) return
    if (!geoData || !Array.isArray(geoData.years) || geoData.years.length === 0) return
    if ((geoData.routes?.length ?? 0) === 0 && !geoData.years.includes(yearFilter)) {
      const latestYear = [...geoData.years].sort((a: string, b: string) => b.localeCompare(a))[0]
      if (latestYear && latestYear !== yearFilter) {
        setYearFilter(latestYear)
      }
    }
  }, [geoData, yearFilter, yearFilterExplicit])

  const { data: climbsData } = useQuery({
    queryKey: ['geo-climbs', climbSort],
    queryFn: () => api.getGeoClimbs(climbSort),
    enabled: tab === 'climbs',
  })

  const { data: annualData } = useQuery({
    queryKey: ['annual-report', reportYear],
    queryFn: () => api.getAnnualReport(reportYear),
    enabled: tab === 'annual',
  })

  const gcjMut = useMutation({
    mutationFn: ({ id, mode }: { id: number; mode: 'wgs84' | 'gcj02_to_wgs84' | 'wgs84_to_gcj02' }) =>
      api.toggleGcj02(id, mode),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['geo-routes'] })
      qc.invalidateQueries({ queryKey: ['annual-report'] })
    },
  })

  const routes: any[] = geoData?.routes || []
  const compositeRoutes = useMemo<CompositeRouteItem[]>(
    () =>
      routes
        .filter((rt) => Array.isArray(rt.polyline) && rt.polyline.length >= 2)
        .map((rt) => ({
          id: rt.id,
          title: rt.title,
          date: String(rt.start_time || '').slice(0, 10),
          sport_type: rt.sport_type,
          activity_type: rt.activity_type,
          distance_m: rt.distance_m || 0,
          elevation_gain_m: rt.elevation_gain_m || 0,
          coord_mode: rt.coord_mode || (rt.coord_corrected ? 'gcj02_to_wgs84' : 'wgs84'),
          // GeoJSON [lng, lat] -> Leaflet [lat, lng]
          points: rt.polyline.map(([lng, lat]: [number, number]) => [lat, lng] as [number, number]),
        })),
    [routes]
  )

  const filteredListRoutes = useMemo(() => {
    const q = routeSearch.trim().toLowerCase()
    const list = q
      ? compositeRoutes.filter((r) => r.title.toLowerCase().includes(q) || r.date.includes(q))
      : [...compositeRoutes]
    list.sort((a, b) => {
      if (routeSort === 'distance') return b.distance_m - a.distance_m
      if (routeSort === 'elevation') return b.elevation_gain_m - a.elevation_gain_m
      return b.date.localeCompare(a.date)
    })
    return list
  }, [compositeRoutes, routeSearch, routeSort])

  const selectedRoute = routes.find((r) => r.id === selectedRouteId) || null

  const monthlyOption = useMemo<echarts.EChartsOption>(() => {
    const m: any[] = annualData?.monthly || []
    return {
      backgroundColor: 'transparent',
      tooltip: { trigger: 'axis', backgroundColor: '#0f131b', borderColor: '#1e293b', textStyle: { color: '#e2e8f0', fontSize: 11 } },
      legend: { top: 0, textStyle: { color: '#94a3b8', fontSize: 11 } },
      grid: { left: 46, right: 46, top: 32, bottom: 26 },
      xAxis: { type: 'category', data: m.map((x) => x.month), axisLabel: { color: '#94a3b8', fontSize: 10 } },
      yAxis: [
        { type: 'value', name: 'km', splitLine: { lineStyle: { color: '#1e293b', type: 'dashed' } }, axisLabel: { color: '#94a3b8', fontSize: 10 } },
        { type: 'value', name: 'TSS', position: 'right', splitLine: { show: false }, axisLabel: { color: '#f59e0b', fontSize: 10 } },
      ],
      series: [
        { name: '距离 (km)', type: 'bar', barMaxWidth: 24, itemStyle: { color: '#22d3ee', borderRadius: [4, 4, 0, 0] }, data: m.map((x) => x.distance_km) },
        { name: '累计 TSS', type: 'line', yAxisIndex: 1, smooth: 0.25, lineStyle: { width: 2, color: '#f59e0b' }, itemStyle: { color: '#f59e0b' }, data: m.map((x) => x.tss) },
      ],
    }
  }, [annualData])

  if (tab === 'heatmap') {
    const isDesktop = Boolean((window as any).labolabDesktop?.isDesktopApp)
    const activeTheme = CITY_MAP_THEMES.find((t) => t.id === mapStyle) || CITY_MAP_THEMES[0]
    const activeHeat = HEAT_SCHEMES.find((s) => s.id === heatScheme) || HEAT_SCHEMES[0]
    const topOffset = mapFullscreen || isDesktop ? 'top-10' : 'top-3'
    const drawerEase = 'duration-300 ease-[cubic-bezier(0.22,1,0.36,1)]'
    const mapControlShift = drawerOpen ? 'translate-x-[304px]' : 'translate-x-0'

    return (
      <div
        className={
          mapFullscreen
            ? 'fixed inset-0 z-50 overflow-hidden bg-[#0a0907]'
            : 'relative h-full w-full overflow-hidden bg-[#0a0907]'
        }
      >
        {/* Subtle frosted pill behind Win11 native - □ × buttons so they stay readable over dark maps */}
        {isDesktop && (
          <div className="pointer-events-none fixed right-0 top-0 z-[430] h-8 w-[140px] rounded-bl-xl bg-white/85 shadow-sm backdrop-blur-md" />
        )}
        {/* Full-bleed Map Canvas */}
        <CompositeRouteMap
          routes={compositeRoutes}
          mapStyle={mapStyle}
          showLabels={showLabels}
          renderMode={renderMode}
          heatScheme={heatScheme}
          heatIntensity={heatIntensity}
          opacity={lineOpacity}
          strokeColor={SCHEME_PRIMARY_HEX[heatScheme]}
          selectedId={selectedRouteId}
          hoveredId={hoveredRouteId}
          onSelectRoute={(rt) => setSelectedRouteId((prev) => (prev === rt.id ? null : rt.id))}
          resetViewSignal={resetSig}
          zoomInSignal={zoomInSig}
          zoomOutSignal={zoomOutSig}
          initialView={initGeoMem.viewport}
          onViewportChange={handleViewportChange}
          hideDefaultZoom
          fullHeight
        />

        {/* Left Collapsible Route Drawer with Attached Handle */}
        <div
          className={`absolute bottom-3 left-3 z-[425] flex w-[288px] flex-col rounded-2xl border border-slate-700/80 bg-[#0b0e14]/95 shadow-2xl backdrop-blur-md transition-transform ${drawerEase} ${topOffset} ${
            drawerOpen ? 'translate-x-0' : '-translate-x-[300px]'
          }`}
          style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
        >
          {/* Attached Collapse / Expand Handle (moves seamlessly with drawer) */}
          <button
            type="button"
            onClick={() => setDrawerOpen((v) => !v)}
            title={drawerOpen ? '收起轨迹面板' : '展开轨迹面板'}
            className="absolute -right-[22px] top-1/2 z-[430] flex h-12 w-[22px] -translate-y-1/2 items-center justify-center rounded-r-xl border border-l-0 border-slate-700/85 bg-[#0b0e14]/95 text-slate-300 shadow-lg backdrop-blur-md transition-colors hover:bg-[#161d2b] hover:text-white"
          >
            <ChevronLeft
              className={`h-3.5 w-3.5 transition-transform ${drawerEase} ${drawerOpen ? 'rotate-0' : 'rotate-180'}`}
            />
          </button>

          {/* Search Input */}
          <div className="p-3 pb-2">
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-slate-400" />
              <input
                value={routeSearch}
                onChange={(e) => setRouteSearch(e.target.value)}
                placeholder="搜索轨迹标题或日期..."
                className="w-full rounded-full border border-slate-700/80 bg-[#121722] py-2 pl-8 pr-3 text-xs text-slate-100 placeholder:text-slate-500 focus:border-cyan-400/70 focus:outline-none"
              />
            </div>
            <div className="mt-2.5 flex items-center justify-between px-0.5 text-[11px]">
              <span className="font-mono text-slate-400">{filteredListRoutes.length} 条户外轨迹</span>
              <div className="flex gap-1">
                {(
                  [
                    { id: 'date', label: '日期' },
                    { id: 'distance', label: '距离' },
                    { id: 'elevation', label: '爬升' },
                  ] as const
                ).map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => setRouteSort(s.id)}
                    className={`rounded-full px-2 py-0.5 text-[10px] transition ${
                      routeSort === s.id
                        ? 'bg-cyan-500/20 font-medium text-cyan-300'
                        : 'text-slate-400 hover:bg-slate-800/80 hover:text-slate-100'
                    }`}
                  >
                    {s.label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Route Cards List */}
          <div className="flex-1 space-y-2.5 overflow-y-auto px-3 pb-3">
            {filteredListRoutes.map((rt) => {
              const active = rt.id === selectedRouteId
              return (
                <button
                  key={rt.id}
                  type="button"
                  onMouseEnter={() => setHoveredRouteId(rt.id)}
                  onMouseLeave={() => setHoveredRouteId((prev) => (prev === rt.id ? null : prev))}
                  onClick={() => setSelectedRouteId(active ? null : rt.id)}
                  className={`group block w-full rounded-xl border p-2 text-left transition ${
                    active
                      ? 'border-amber-400/80 bg-amber-500/10 ring-1 ring-amber-400/30'
                      : 'border-slate-800/90 bg-[#111621]/90 hover:border-slate-600 hover:bg-[#151c2a]'
                  }`}
                >
                  <RouteCardThumb points={rt.points} date={rt.date} active={active} />
                  <div className="mt-2 px-0.5">
                    <div className="flex items-center justify-between gap-1.5">
                      <div className="truncate text-xs font-semibold text-slate-100 group-hover:text-white">
                        {rt.title}
                      </div>
                      <ActivityTypeBadge activityType={rt.activity_type} sportType={rt.sport_type} compact />
                    </div>
                    <div className="mt-1 flex items-center gap-2 font-mono text-[11px] text-slate-400">
                      <span className="text-cyan-300">{(rt.distance_m / 1000).toFixed(1)} 公里</span>
                      <span className="text-slate-600">·</span>
                      <span className="text-emerald-300">+{Math.round(rt.elevation_gain_m)} 米</span>
                    </div>
                  </div>
                </button>
              )
            })}
            {filteredListRoutes.length === 0 && (
              <div className="py-16 text-center text-xs text-slate-500">暂无含 GPS 坐标的户外活动轨迹。</div>
            )}
          </div>
        </div>

        {/* Top Floating Pill Controls (Next to Drawer) */}
        <div
          className={`absolute left-4 z-[425] flex flex-wrap items-center gap-2 transition-transform ${drawerEase} ${topOffset} ${mapControlShift}`}
          style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
        >
          {/* Year Pill */}
          <div className="rounded-full border border-slate-700/90 bg-[#0b0e14]/95 px-2.5 py-1 shadow-lg backdrop-blur-md">
            <YearDropdown
              compact
              value={yearFilter}
              options={[
                {
                  value: 'all',
                  label: yearFilter === 'all' ? `全部年份 (${compositeRoutes.length} 条)` : '全部年份',
                },
                ...Array.from(
                  new Set([
                    ...(yearFilter !== 'all' ? [yearFilter] : []),
                    ...(geoData?.years || []),
                  ])
                )
                  .sort((a: string, b: string) => b.localeCompare(a))
                  .map((y: string) => ({
                    value: y,
                    label: yearFilter === y ? `${y} 年 (${compositeRoutes.length} 条)` : `${y} 年`,
                  })),
              ]}
              onChange={(next) => {
                setYearFilter(next)
                setYearFilterExplicit(true)
                setSelectedRouteId(null)
              }}
            />
          </div>

          {/* Unified Map Options Pill + Anchored Popover */}
          <div ref={optionsMenuRef} className="relative">
            <button
              type="button"
              onClick={() => {
                setOpenStylePicker(null)
                setControlsOpen((v) => !v)
              }}
              className={`inline-flex items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-[11px] font-medium shadow-lg backdrop-blur-md transition ${
                controlsOpen
                  ? 'border-amber-500/60 bg-[#0b0e14]/95 text-amber-300'
                  : 'border-slate-700/90 bg-[#0b0e14]/95 text-slate-200 hover:border-slate-500 hover:text-white'
              }`}
            >
              <SlidersHorizontal className="h-3.5 w-3.5" />
              <span>地图选项</span>
              <ChevronDown
                className={`h-3.5 w-3.5 text-slate-400 transition-transform ${controlsOpen ? 'rotate-180' : ''}`}
              />
            </button>

            {controlsOpen && (
              <div
                className="absolute left-0 top-full z-[450] mt-2 w-[288px] space-y-2.5 rounded-2xl border border-slate-700/90 bg-[#0b0e14]/95 p-3.5 text-xs shadow-2xl backdrop-blur-md"
                style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
                onMouseDown={(e) => e.stopPropagation()}
              >
                {/* 地图类型 Dropdown */}
                <div className="relative space-y-1">
                  <div className="text-[11px] font-medium text-slate-400">地图类型</div>
                  <button
                    type="button"
                    onClick={() => setOpenStylePicker((p) => (p === 'map' ? null : 'map'))}
                    className="flex w-full items-center justify-between gap-2 rounded-lg border border-slate-700/80 bg-[#11151e] px-2.5 py-2 text-left transition hover:border-slate-500"
                  >
                    <span className="flex min-w-0 items-center gap-2">
                      <span className={`h-5 w-5 shrink-0 rounded border border-white/15 ${activeTheme.swatch}`} />
                      <span className="truncate font-medium text-slate-100">{activeTheme.label}</span>
                      <span className="truncate text-[10px] text-slate-400">{activeTheme.desc}</span>
                    </span>
                    <ChevronDown
                      className={`h-3.5 w-3.5 shrink-0 text-slate-400 transition-transform ${
                        openStylePicker === 'map' ? 'rotate-180' : ''
                      }`}
                    />
                  </button>
                  {openStylePicker === 'map' && (
                    <div className="absolute left-0 right-0 top-full z-[520] mt-1 space-y-1 rounded-xl border border-slate-700/90 bg-[#0f131b] p-1.5 shadow-2xl">
                      {CITY_MAP_THEMES.map((t) => {
                        const selected = mapStyle === t.id
                        return (
                          <button
                            key={t.id}
                            type="button"
                            onClick={() => {
                              setMapStyle(t.id)
                              setOpenStylePicker(null)
                            }}
                            className={`flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left transition ${
                              selected
                                ? 'bg-amber-500/15 text-amber-200 ring-1 ring-amber-400/50'
                                : 'text-slate-200 hover:bg-slate-800/80'
                            }`}
                          >
                            <span className="flex min-w-0 items-center gap-2">
                              <span className={`h-5 w-5 shrink-0 rounded border border-white/15 ${t.swatch}`} />
                              <span className="truncate text-[11px] font-medium text-slate-100">{t.label}</span>
                              <span className="truncate text-[10px] text-slate-400">{t.desc}</span>
                            </span>
                            {selected && <Check className="h-3.5 w-3.5 shrink-0 text-amber-300" />}
                          </button>
                        )
                      })}
                    </div>
                  )}
                </div>

                {/* 轨迹颜色 Dropdown */}
                <div className="relative space-y-1">
                  <div className="text-[11px] font-medium text-slate-400">轨迹颜色</div>
                  <button
                    type="button"
                    onClick={() => setOpenStylePicker((p) => (p === 'heat' ? null : 'heat'))}
                    className="flex w-full items-center justify-between gap-2 rounded-lg border border-slate-700/80 bg-[#11151e] px-2.5 py-2 text-left transition hover:border-slate-500"
                  >
                    <span className="flex min-w-0 items-center gap-2">
                      <span
                        className="h-5 w-5 shrink-0 rounded border border-white/15"
                        style={{ background: activeHeat.gradient }}
                      />
                      <span className="truncate font-medium text-slate-100">{activeHeat.label}</span>
                      <span className="truncate text-[10px] text-slate-400">{activeHeat.desc}</span>
                    </span>
                    <ChevronDown
                      className={`h-3.5 w-3.5 shrink-0 text-slate-400 transition-transform ${
                        openStylePicker === 'heat' ? 'rotate-180' : ''
                      }`}
                    />
                  </button>
                  {openStylePicker === 'heat' && (
                    <div className="absolute left-0 right-0 top-full z-[520] mt-1 space-y-1 rounded-xl border border-slate-700/90 bg-[#0f131b] p-1.5 shadow-2xl">
                      {HEAT_SCHEMES.map((s) => {
                        const selected = heatScheme === s.id
                        return (
                          <button
                            key={s.id}
                            type="button"
                            onClick={() => {
                              setHeatScheme(s.id)
                              setOpenStylePicker(null)
                            }}
                            className={`flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left transition ${
                              selected
                                ? 'bg-cyan-500/15 text-cyan-200 ring-1 ring-cyan-400/50'
                                : 'text-slate-200 hover:bg-slate-800/80'
                            }`}
                          >
                            <span className="flex min-w-0 items-center gap-2">
                              <span
                                className="h-5 w-5 shrink-0 rounded border border-white/15"
                                style={{ background: s.gradient }}
                              />
                              <span className="truncate text-[11px] font-medium text-slate-100">{s.label}</span>
                              <span className="truncate text-[10px] text-slate-400">{s.desc}</span>
                            </span>
                            {selected && <Check className="h-3.5 w-3.5 shrink-0 text-cyan-300" />}
                          </button>
                        )
                      })}
                    </div>
                  )}
                </div>

                {/* 城市标注 Dropdown */}
                <div className="relative space-y-1">
                  <div className="text-[11px] font-medium text-slate-400">城市标注</div>
                  <button
                    type="button"
                    onClick={() => setOpenStylePicker((p) => (p === 'labels' ? null : 'labels'))}
                    className="flex w-full items-center justify-between gap-2 rounded-lg border border-slate-700/80 bg-[#11151e] px-2.5 py-2 text-left transition hover:border-slate-500"
                  >
                    <span className="flex min-w-0 items-center gap-2">
                      <span
                        className={`flex h-5 w-5 shrink-0 items-center justify-center rounded border border-white/15 ${
                          showLabels ? 'bg-cyan-500/20 text-cyan-300' : 'bg-slate-800 text-slate-300'
                        }`}
                      >
                        <Tag className="h-3 w-3" />
                      </span>
                      <span className="truncate font-medium text-slate-100">
                        {showLabels ? '含标注' : '无字肌理'}
                      </span>
                      <span className="truncate text-[10px] text-slate-400">
                        {showLabels ? '显示地名与路名' : '纯净路网底图'}
                      </span>
                    </span>
                    <ChevronDown
                      className={`h-3.5 w-3.5 shrink-0 text-slate-400 transition-transform ${
                        openStylePicker === 'labels' ? 'rotate-180' : ''
                      }`}
                    />
                  </button>
                  {openStylePicker === 'labels' && (
                    <div className="absolute left-0 right-0 top-full z-[520] mt-1 space-y-1 rounded-xl border border-slate-700/90 bg-[#0f131b] p-1.5 shadow-2xl">
                      {(
                        [
                          { val: false, label: '无字肌理', desc: '纯净路网底图' },
                          { val: true, label: '含标注', desc: '显示地名与路名' },
                        ] as const
                      ).map((opt) => {
                        const selected = showLabels === opt.val
                        return (
                          <button
                            key={String(opt.val)}
                            type="button"
                            onClick={() => {
                              setShowLabels(opt.val)
                              setOpenStylePicker(null)
                            }}
                            className={`flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left transition ${
                              selected
                                ? 'bg-cyan-500/15 text-cyan-200 ring-1 ring-cyan-400/50'
                                : 'text-slate-200 hover:bg-slate-800/80'
                            }`}
                          >
                            <span className="flex min-w-0 items-center gap-2">
                              <span
                                className={`flex h-5 w-5 shrink-0 items-center justify-center rounded border border-white/15 ${
                                  opt.val ? 'bg-cyan-500/20 text-cyan-300' : 'bg-slate-800 text-slate-300'
                                }`}
                              >
                                <Tag className="h-3 w-3" />
                              </span>
                              <span className="truncate text-[11px] font-medium text-slate-100">{opt.label}</span>
                              <span className="truncate text-[10px] text-slate-400">{opt.desc}</span>
                            </span>
                            {selected && <Check className="h-3.5 w-3.5 shrink-0 text-cyan-300" />}
                          </button>
                        )
                      })}
                    </div>
                  )}
                </div>

                {/* 显示模式 Dropdown */}
                <div className="relative space-y-1">
                  <div className="text-[11px] font-medium text-slate-400">显示模式</div>
                  <button
                    type="button"
                    onClick={() => setOpenStylePicker((p) => (p === 'mode' ? null : 'mode'))}
                    className="flex w-full items-center justify-between gap-2 rounded-lg border border-slate-700/80 bg-[#11151e] px-2.5 py-2 text-left transition hover:border-slate-500"
                  >
                    <span className="flex min-w-0 items-center gap-2">
                      <span
                        className={`flex h-5 w-5 shrink-0 items-center justify-center rounded border border-white/15 ${
                          renderMode === 'heatmap'
                            ? 'bg-orange-500/20 text-orange-300'
                            : 'bg-cyan-500/20 text-cyan-300'
                        }`}
                      >
                        {renderMode === 'heatmap' ? <Flame className="h-3 w-3" /> : <Layers className="h-3 w-3" />}
                      </span>
                      <span className="truncate font-medium text-slate-100">
                        {renderMode === 'heatmap' ? '热图' : '线条'}
                      </span>
                      <span className="truncate text-[10px] text-slate-400">
                        {renderMode === 'heatmap' ? '叠加密度热力' : '单条轨迹线条'}
                      </span>
                    </span>
                    <ChevronDown
                      className={`h-3.5 w-3.5 shrink-0 text-slate-400 transition-transform ${
                        openStylePicker === 'mode' ? 'rotate-180' : ''
                      }`}
                    />
                  </button>
                  {openStylePicker === 'mode' && (
                    <div className="absolute left-0 right-0 top-full z-[520] mt-1 space-y-1 rounded-xl border border-slate-700/90 bg-[#0f131b] p-1.5 shadow-2xl">
                      {(
                        [
                          { id: 'heatmap', label: '热图', desc: '叠加密度热力' },
                          { id: 'lines', label: '线条', desc: '单条轨迹线条' },
                        ] as const
                      ).map((m) => {
                        const selected = renderMode === m.id
                        return (
                          <button
                            key={m.id}
                            type="button"
                            onClick={() => {
                              setRenderMode(m.id)
                              setOpenStylePicker(null)
                            }}
                            className={`flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left transition ${
                              selected
                                ? 'bg-cyan-500/15 text-cyan-200 ring-1 ring-cyan-400/50'
                                : 'text-slate-200 hover:bg-slate-800/80'
                            }`}
                          >
                            <span className="flex min-w-0 items-center gap-2">
                              <span
                                className={`flex h-5 w-5 shrink-0 items-center justify-center rounded border border-white/15 ${
                                  m.id === 'heatmap'
                                    ? 'bg-orange-500/20 text-orange-300'
                                    : 'bg-cyan-500/20 text-cyan-300'
                                }`}
                              >
                                {m.id === 'heatmap' ? <Flame className="h-3 w-3" /> : <Layers className="h-3 w-3" />}
                              </span>
                              <span className="truncate text-[11px] font-medium text-slate-100">{m.label}</span>
                              <span className="truncate text-[10px] text-slate-400">{m.desc}</span>
                            </span>
                            {selected && <Check className="h-3.5 w-3.5 shrink-0 text-cyan-300" />}
                          </button>
                        )
                      })}
                    </div>
                  )}
                </div>

                <div className="space-y-2 border-t border-slate-800 pt-2.5">
                  {renderMode === 'heatmap' ? (
                    <div>
                      <div className="mb-1 flex justify-between text-[11px] text-slate-300">
                        <span>热力叠加亮度</span>
                        <span className="font-mono text-cyan-300">{heatIntensity.toFixed(2)}x</span>
                      </div>
                      <input
                        type="range"
                        min={0.4}
                        max={1.6}
                        step={0.05}
                        value={heatIntensity}
                        onChange={(e) => setHeatIntensity(Number(e.target.value))}
                        className="w-full accent-orange-400"
                      />
                    </div>
                  ) : (
                    <div>
                      <div className="mb-1 flex justify-between text-[11px] text-slate-300">
                        <span>线条透明度</span>
                        <span className="font-mono text-cyan-300">{Math.round(lineOpacity * 100)}%</span>
                      </div>
                      <input
                        type="range"
                        min={0.15}
                        max={0.95}
                        step={0.05}
                        value={lineOpacity}
                        onChange={(e) => setLineOpacity(Number(e.target.value))}
                        className="w-full accent-cyan-400"
                      />
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>

          {selectedRoute && (
            <button
              type="button"
              onClick={() => setSelectedRouteId(null)}
              className="inline-flex items-center gap-1 rounded-full border border-amber-500/50 bg-[#0b0e14]/95 px-3 py-1.5 text-[11px] font-medium text-amber-300 shadow-lg backdrop-blur-md hover:bg-amber-500/20"
            >
              <X className="h-3 w-3" /> 取消聚光灯
            </button>
          )}
        </div>

        {/* Top-Right Floating Mode Switcher Pills */}
        <div
          className={`absolute right-3 z-[425] flex items-center gap-1.5 ${topOffset}`}
          style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
        >
          <div className="inline-flex rounded-full border border-slate-700/90 bg-[#0b0e14]/95 p-0.5 text-xs shadow-lg backdrop-blur-md">
            <button
              type="button"
              onClick={() => setTab('heatmap')}
              className="inline-flex items-center gap-1.5 rounded-full bg-cyan-500/20 px-3 py-1 text-[11px] font-medium text-cyan-300"
            >
              <Map className="h-3.5 w-3.5" /> 热力图
            </button>
            <button
              type="button"
              onClick={() => {
                setMapFullscreen(false)
                setTab('climbs')
              }}
              className="inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[11px] font-medium text-slate-300 transition hover:text-white"
            >
              <Mountain className="h-3.5 w-3.5" /> 爬坡榜
            </button>
            <button
              type="button"
              onClick={() => {
                setMapFullscreen(false)
                setTab('annual')
              }}
              className="inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[11px] font-medium text-slate-300 transition hover:text-white"
            >
              <Sparkles className="h-3.5 w-3.5" /> 年度海报
            </button>
          </div>
        </div>

        {/* Left Vertical Map Controls (Zoom Pill + Recenter + Fullscreen) */}
        <div
          className={`absolute left-4 z-[420] flex flex-col items-center gap-2 transition-transform ${drawerEase} ${
            mapFullscreen || isDesktop ? 'top-[88px]' : 'top-[60px]'
          } ${mapControlShift}`}
          style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
        >
          <div className="flex flex-col overflow-hidden rounded-full border border-slate-700/90 bg-[#0b0e14]/95 shadow-lg backdrop-blur-md">
            <button
              type="button"
              onClick={() => setZoomInSig((n) => n + 1)}
              className="flex h-8 w-8 items-center justify-center text-slate-200 transition hover:bg-slate-800 hover:text-white"
              title="放大"
            >
              <Plus className="h-3.5 w-3.5" />
            </button>
            <div className="mx-1.5 border-t border-slate-800" />
            <button
              type="button"
              onClick={() => setZoomOutSig((n) => n + 1)}
              className="flex h-8 w-8 items-center justify-center text-slate-200 transition hover:bg-slate-800 hover:text-white"
              title="缩小"
            >
              <Minus className="h-3.5 w-3.5" />
            </button>
          </div>

          <button
            type="button"
            onClick={() => {
              setSelectedRouteId(null)
              setResetSig((n) => n + 1)
            }}
            className="flex h-8 w-8 items-center justify-center rounded-full border border-slate-700/90 bg-[#0b0e14]/95 text-slate-200 shadow-lg backdrop-blur-md transition hover:bg-slate-800 hover:text-white"
            title="回到全历史轨迹视野"
          >
            <Crosshair className="h-3.5 w-3.5" />
          </button>

          <button
            type="button"
            onClick={() => setMapFullscreen((v) => !v)}
            className={`flex h-8 w-8 items-center justify-center rounded-full border shadow-lg backdrop-blur-md transition ${
              mapFullscreen
                ? 'border-cyan-500/60 bg-cyan-500/20 text-cyan-300 hover:bg-cyan-500/30'
                : 'border-slate-700/90 bg-[#0b0e14]/95 text-slate-200 hover:bg-slate-800 hover:text-white'
            }`}
            title={mapFullscreen ? '退出全屏 (ESC)' : '全屏查看热力地图'}
          >
            {mapFullscreen ? <Minimize2 className="h-3.5 w-3.5" /> : <Maximize2 className="h-3.5 w-3.5" />}
          </button>
        </div>

        {/* Bottom Floating 3-mode GPS Rectification Bar when a route is selected */}
        {selectedRoute && (
          <div
            className={`absolute bottom-4 right-4 z-[425] flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-slate-700/90 bg-[#0b0e14]/95 px-4 py-2.5 text-xs shadow-2xl backdrop-blur-md transition-[left] ${drawerEase} ${
              drawerOpen ? 'left-[320px]' : 'left-4'
            }`}
            style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
          >
            <div className="min-w-0">
              <div className="truncate font-semibold text-white">{selectedRoute.title}</div>
              <div className="font-mono text-[11px] text-slate-400">
                {selectedRoute.start_time.slice(0, 10)} · {(selectedRoute.distance_m / 1000).toFixed(1)} km · +
                {Math.round(selectedRoute.elevation_gain_m)} m
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-[#0f131b] p-0.5 text-[11px]">
                <Compass className="ml-1.5 h-3.5 w-3.5 text-cyan-400" />
                {(
                  [
                    { id: 'wgs84', label: '标准 WGS-84' },
                    { id: 'gcj02_to_wgs84', label: 'GCJ-02→WGS-84' },
                    { id: 'wgs84_to_gcj02', label: 'iGPSPORT 反向' },
                  ] as const
                ).map((m) => {
                  const active =
                    selectedRoute.coord_mode || (selectedRoute.coord_corrected ? 'gcj02_to_wgs84' : 'wgs84')
                  return (
                    <button
                      key={m.id}
                      disabled={gcjMut.isPending}
                      onClick={() => gcjMut.mutate({ id: selectedRoute.id, mode: m.id })}
                      className={`rounded px-2 py-1 ${
                        active === m.id ? 'bg-emerald-500/20 text-emerald-300' : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      {m.label}
                    </button>
                  )
                })}
              </div>
              <Link
                to={`/data/${selectedRoute.id}`}
                className="inline-flex items-center gap-1 rounded-lg bg-cyan-500 px-3 py-1.5 text-xs font-semibold text-slate-950"
              >
                单次实验室 <ExternalLink className="h-3 w-3" />
              </Link>
            </div>
          </div>
        )}
      </div>
    )
  }

  return (
    <div className="w-full space-y-3 px-5 pb-4 pt-3">
      {/* Minimal 3-mode Switcher Only */}
      <div className="flex items-center">
        <div className="inline-flex rounded-full border border-slate-800 bg-[#0f131b] p-0.5 text-xs">
          <button
            onClick={() => setTab('heatmap')}
            className="inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-slate-400 hover:text-white"
          >
            <Map className="h-3.5 w-3.5" /> 全历史热力图
          </button>
          <button
            onClick={() => setTab('climbs')}
            className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 ${
              tab === 'climbs' ? 'bg-emerald-500/20 text-emerald-300' : 'text-slate-400 hover:text-white'
            }`}
          >
            <Mountain className="h-3.5 w-3.5" /> 爬坡排行榜
          </button>
          <button
            onClick={() => setTab('annual')}
            className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 ${
              tab === 'annual' ? 'bg-amber-500/20 text-amber-300' : 'text-slate-400 hover:text-white'
            }`}
          >
            <Sparkles className="h-3.5 w-3.5" /> 年度报告与艺术海报
          </button>
        </div>
      </div>

      {tab === 'climbs' && (
        <div className="rounded-xl border border-slate-800/80 bg-[#0f131b] p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-semibold text-white">自动识别爬坡山头榜单 ({climbsData?.climbs?.length ?? 0})</span>
            <div className="flex items-center gap-1 text-xs">
              <span className="text-slate-500 mr-1">排序:</span>
              {[
                { id: 'vam', label: '最佳 VAM' },
                { id: 'elevation_gain_m', label: '最大爬升' },
                { id: 'avg_grade_pct', label: '平均坡度' },
                { id: 'w_per_kg', label: '功体比 W/kg' },
              ].map((s) => (
                <button
                  key={s.id}
                  onClick={() => setClimbSort(s.id)}
                  className={`rounded-md px-2.5 py-1 ${
                    climbSort === s.id ? 'bg-emerald-500/20 text-emerald-300' : 'text-slate-400 hover:bg-slate-800'
                  }`}
                >
                  {s.label}
                </button>
              ))}
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-800 text-[11px] text-slate-400">
                <tr>
                  <th className="py-2">#</th>
                  <th>来源活动 / 日期</th>
                  <th className="text-right">爬升</th>
                  <th className="text-right">距离</th>
                  <th className="text-right">均坡 / 最大坡</th>
                  <th className="text-right">VAM (m/h)</th>
                  <th className="text-right">均功 / W/kg</th>
                  <th className="text-right">均心率</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60 font-mono tabular-nums">
                {(climbsData?.climbs || []).map((c: any, idx: number) => (
                  <tr key={c.id} className="hover:bg-slate-800/30">
                    <td className="py-2.5 text-slate-500">{idx + 1}</td>
                    <td className="font-sans">
                      <Link to={`/data/${c.activity_id}`} className="font-medium text-slate-100 hover:text-cyan-300">
                        {c.activity_title}
                      </Link>
                      <div className="font-mono text-[10px] text-slate-500">{String(c.activity_date).slice(0, 10)}</div>
                    </td>
                    <td className="text-right text-emerald-300">+{Math.round(c.elevation_gain_m)} m</td>
                    <td className="text-right text-slate-200">{(c.distance_m / 1000).toFixed(2)} km</td>
                    <td className="text-right text-amber-300">
                      {c.avg_grade_pct}% / {c.max_grade_pct}%
                    </td>
                    <td className="text-right font-semibold text-cyan-300">{c.vam}</td>
                    <td className="text-right text-slate-200">
                      {c.avg_power ? `${Math.round(c.avg_power)}W (${c.w_per_kg ?? '--'})` : '--'}
                    </td>
                    <td className="text-right text-rose-300">{c.avg_hr ?? '--'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'annual' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="text-sm font-semibold text-white">{reportYear} 年度运动报告与艺术海报</span>
              <select
                value={reportYear}
                onChange={(e) => setReportYear(Number(e.target.value))}
                className="rounded-lg border border-slate-700 bg-[#0f131b] px-2.5 py-1 font-mono text-xs text-white"
              >
                {(annualData?.available_years || [reportYear]).map((y: number) => (
                  <option key={y} value={y}>{y} 年</option>
                ))}
              </select>
            </div>
          </div>

          {/* Annual KPIs */}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-5 font-mono tabular-nums">
            <div className="rounded-xl border border-slate-800/80 bg-[#0f131b] p-4">
              <div className="font-sans text-[11px] text-slate-400">年度总距离</div>
              <div className="mt-1 text-2xl font-semibold text-cyan-300">{annualData?.summary?.distance_km ?? 0} km</div>
            </div>
            <div className="rounded-xl border border-slate-800/80 bg-[#0f131b] p-4">
              <div className="font-sans text-[11px] text-slate-400">年度总爬升</div>
              <div className="mt-1 text-2xl font-semibold text-emerald-300">{annualData?.summary?.elevation_m ?? 0} m</div>
            </div>
            <div className="rounded-xl border border-slate-800/80 bg-[#0f131b] p-4">
              <div className="font-sans text-[11px] text-slate-400">总活动时长</div>
              <div className="mt-1 text-2xl font-semibold text-white">{formatDuration(annualData?.summary?.moving_sec)}</div>
            </div>
            <div className="rounded-xl border border-slate-800/80 bg-[#0f131b] p-4">
              <div className="font-sans text-[11px] text-slate-400">总训练负荷</div>
              <div className="mt-1 text-2xl font-semibold text-amber-300">{annualData?.summary?.total_tss ?? 0} TSS</div>
            </div>
            <div className="rounded-xl border border-slate-800/80 bg-[#0f131b] p-4">
              <div className="font-sans text-[11px] text-slate-400">骑行次数 / 户外轨迹</div>
              <div className="mt-1 text-2xl font-semibold text-white">
                {annualData?.summary?.ride_count ?? 0}
                <span className="ml-1.5 text-xs text-slate-400">({annualData?.summary?.outdoor_route_count ?? 0} 条轨迹)</span>
              </div>
            </div>
          </div>

          {/* Monthly Chart + Peak Records */}
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
            <div className="rounded-xl border border-slate-800/80 bg-[#0f131b] p-4 lg:col-span-8">
              <div className="mb-2 text-xs font-semibold text-white">月度距离与训练负荷分布</div>
              <EChartBox option={monthlyOption} height={240} />
            </div>
            <div className="rounded-xl border border-slate-800/80 bg-[#0f131b] p-4 space-y-2.5 lg:col-span-4">
              <div className="text-xs font-semibold text-white">年度之最 (Peak Records)</div>
              {[
                { label: '单次最长距离', rec: annualData?.records?.longest_ride, fmt: (v: number) => `${(v / 1000).toFixed(1)} km` },
                { label: '单次最高爬升', rec: annualData?.records?.biggest_climb, fmt: (v: number) => `${Math.round(v)} m` },
                { label: '单次最高 NP', rec: annualData?.records?.highest_np, fmt: (v: number) => `${Math.round(v)} W` },
                { label: '单次最高 TSS', rec: annualData?.records?.highest_tss, fmt: (v: number) => `${Math.round(v)} TSS` },
              ].map((item) => (
                <div key={item.label} className="rounded-lg bg-[#141923] px-3 py-2 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="text-slate-400">{item.label}</span>
                    <span className="font-mono font-semibold text-cyan-300">
                      {item.rec ? item.fmt(item.rec.value) : '--'}
                    </span>
                  </div>
                  {item.rec && (
                    <div className="mt-0.5 truncate text-[10px] text-slate-500">
                      {item.rec.date} · {item.rec.title}
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>

          {/* Interactive Annual Art Poster & Route Matrix Studio */}
          <div
            className={
              posterFullscreen
                ? 'fixed inset-0 z-50 overflow-y-auto bg-[#07090e]/95 px-6 pb-6 pt-10 backdrop-blur-md'
                : 'rounded-xl border border-slate-800/80 bg-[#0f131b] p-4'
            }
          >
            <div className="mb-3 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <div className="text-sm font-semibold text-white">年度轨迹艺术海报与矩阵工坊</div>
                {posterFullscreen && (
                  <YearDropdown
                    value={String(reportYear)}
                    options={(annualData?.available_years || [reportYear]).map((y: number) => ({
                      value: String(y),
                      label: `${y} 年`,
                    }))}
                    onChange={(next) => setReportYear(Number(next))}
                  />
                )}
              </div>
              <button
                onClick={() => setPosterFullscreen((v) => !v)}
                className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs transition ${
                  posterFullscreen
                    ? 'border-cyan-500/50 bg-cyan-500/20 text-cyan-300 hover:bg-cyan-500/30'
                    : 'border-slate-700 bg-[#141923] text-slate-300 hover:border-cyan-400 hover:text-white'
                }`}
                title={posterFullscreen ? '退出全屏 (ESC)' : '全屏查看与导出艺术海报'}
              >
                {posterFullscreen ? (
                  <>
                    <Minimize2 className="h-3.5 w-3.5" /> 退出全屏 (ESC)
                  </>
                ) : (
                  <>
                    <Maximize2 className="h-3.5 w-3.5" /> 全屏工坊
                  </>
                )}
              </button>
            </div>
            <div className={posterFullscreen ? 'mx-auto max-w-[1400px]' : ''}>
              <RoutePosterCanvas
                year={reportYear}
                routes={annualData?.routes || []}
                totalDistanceKm={annualData?.summary?.distance_km ?? 0}
                totalElevationM={annualData?.summary?.elevation_m ?? 0}
              />
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
