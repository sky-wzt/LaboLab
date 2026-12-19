import { useEffect, useMemo, useState } from 'react'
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
} from 'lucide-react'
import { api } from '@/lib/api'
import { formatDuration } from '@/lib/format'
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

const HEAT_SCHEMES: Array<{ id: HeatmapSchemeId; label: string; gradient: string; dot: string }> = [
  { id: 'hot', label: '烈焰 Hot', gradient: 'linear-gradient(90deg,#7c1d00 0%,#e83d00 35%,#fc4c02 60%,#ffae19 85%,#fff8d6 100%)', dot: '#fc4c02' },
  { id: 'gold', label: '黑金 Gold', gradient: 'linear-gradient(90deg,#5c3a16 0%,#a87638 35%,#d4a373 65%,#f5ce86 88%,#fff8e4 100%)', dot: '#d4a373' },
  { id: 'moss', label: '苔绿 Moss', gradient: 'linear-gradient(90deg,#203e0a 0%,#4f850d 38%,#84cc16 70%,#bef264 90%,#f4ffe0 100%)', dot: '#7cc225' },
  { id: 'blue', label: '冰蓝 Blue', gradient: 'linear-gradient(90deg,#0c2a6b 0%,#1d4ed8 35%,#0ea5e9 68%,#7dd3fc 90%,#f0f9ff 100%)', dot: '#38bdf8' },
  { id: 'purple', label: '紫红 Purple', gradient: 'linear-gradient(90deg,#3b0764 0%,#7e22ce 38%,#db2777 70%,#f472b6 90%,#fdf2f8 100%)', dot: '#ec4899' },
  { id: 'orange', label: '纯橙 Orange', gradient: 'linear-gradient(90deg,#9a2b00 0%,#fc4c02 55%,#ff7638 85%,#ffdac4 100%)', dot: '#f97316' },
  { id: 'gray', label: '极简 Gray', gradient: 'linear-gradient(90deg,#52525b 0%,#a1a1aa 50%,#e4e4e7 85%,#ffffff 100%)', dot: '#d4d4d8' },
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

function MiniRouteSvg({ points, active }: { points: Array<[number, number]>; active: boolean }) {
  const pathD = useMemo(() => {
    if (!points || points.length < 2) return ''
    let minLat = Infinity, maxLat = -Infinity, minLng = Infinity, maxLng = -Infinity
    for (const [lat, lng] of points) {
      if (lat < minLat) minLat = lat
      if (lat > maxLat) maxLat = lat
      if (lng < minLng) minLng = lng
      if (lng > maxLng) maxLng = lng
    }
    const latSpan = Math.max(1e-5, maxLat - minLat)
    const lngSpan = Math.max(1e-5, maxLng - minLng)
    const pad = 4
    const size = 40
    const scale = (size - pad * 2) / Math.max(latSpan, lngSpan)
    const offsetX = (size - lngSpan * scale) / 2
    const offsetY = (size - latSpan * scale) / 2
    const step = Math.max(1, Math.floor(points.length / 44))
    const cmds: string[] = []
    for (let i = 0; i < points.length; i += step) {
      const [lat, lng] = points[i]
      const x = offsetX + (lng - minLng) * scale
      const y = size - (offsetY + (lat - minLat) * scale)
      cmds.push(`${cmds.length === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`)
    }
    return cmds.join(' ')
  }, [points])

  return (
    <div
      className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border transition ${
        active ? 'border-amber-400/70 bg-amber-500/15' : 'border-slate-800 bg-[#090b10]'
      }`}
    >
      <svg viewBox="0 0 40 40" className="h-9 w-9">
        {pathD && (
          <path
            d={pathD}
            fill="none"
            stroke={active ? '#facc15' : '#22d3ee'}
            strokeWidth={active ? 2.1 : 1.6}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        )}
      </svg>
    </div>
  )
}

export function GeoPage() {
  const qc = useQueryClient()
  const initGeoMem = useMemo(() => loadGeoMemory(), [])
  const [tab, setTab] = useState<'heatmap' | 'climbs' | 'annual'>(initGeoMem.tab)
  const [yearFilter, setYearFilter] = useState(initGeoMem.yearFilter)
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
    saveMapPrefs({ mapStyle, showLabels, renderMode, heatScheme, heatIntensity, lineOpacity })
  }, [mapStyle, showLabels, renderMode, heatScheme, heatIntensity, lineOpacity])

  useEffect(() => {
    saveGeoMemory({
      tab,
      yearFilter,
      routeSort,
      climbSort,
      reportYear,
      controlsOpen,
      selectedRouteId,
    })
  }, [tab, yearFilter, routeSort, climbSort, reportYear, controlsOpen, selectedRouteId])

  const handleViewportChange = (view: MapViewport) => {
    saveGeoMemory({ viewport: view })
  }

  const { data: geoData } = useQuery({
    queryKey: ['geo-routes', yearFilter],
    queryFn: () => api.getGeoRoutes(yearFilter),
  })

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

  return (
    <div className="mx-auto max-w-[1600px] space-y-3 px-5 pb-4 pt-3">
      {/* Minimal 3-mode Switcher Only */}
      <div className="flex items-center">
        <div className="inline-flex rounded-lg border border-slate-800 bg-[#0f131b] p-0.5 text-xs">
          <button
            onClick={() => setTab('heatmap')}
            className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 ${
              tab === 'heatmap' ? 'bg-cyan-500/20 text-cyan-300' : 'text-slate-400 hover:text-white'
            }`}
          >
            <Map className="h-3.5 w-3.5" /> 全历史热力图
          </button>
          <button
            onClick={() => setTab('climbs')}
            className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 ${
              tab === 'climbs' ? 'bg-emerald-500/20 text-emerald-300' : 'text-slate-400 hover:text-white'
            }`}
          >
            <Mountain className="h-3.5 w-3.5" /> 爬坡排行榜
          </button>
          <button
            onClick={() => setTab('annual')}
            className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 ${
              tab === 'annual' ? 'bg-amber-500/20 text-amber-300' : 'text-slate-400 hover:text-white'
            }`}
          >
            <Sparkles className="h-3.5 w-3.5" /> 年度报告与艺术海报
          </button>
        </div>
      </div>

      {tab === 'heatmap' && (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
          {/* Map Area */}
          <div className="lg:col-span-9">
            <div
              className={
                mapFullscreen
                  ? 'fixed inset-0 z-50 overflow-hidden bg-[#0a0907]'
                  : 'relative h-[calc(100vh-96px)] min-h-[560px] overflow-hidden rounded-xl border border-slate-800/80 bg-[#0a0907]'
              }
            >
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

              {/* Top-left floating filter, mode & quick style bar */}
              <div className="absolute left-3 top-3 z-[420] flex flex-wrap items-center gap-1.5 rounded-xl border border-slate-700/80 bg-[#090b10]/88 px-2.5 py-1.5 text-xs shadow-lg backdrop-blur">
                <select
                  value={yearFilter}
                  onChange={(e) => {
                    setYearFilter(e.target.value)
                    setSelectedRouteId(null)
                  }}
                  className="bg-transparent font-mono text-xs text-white focus:outline-none"
                >
                  <option value="all" className="bg-[#0f131b]">
                    全部年份 ({compositeRoutes.length} 条)
                  </option>
                  {(geoData?.years || []).map((y: string) => (
                    <option key={y} value={y} className="bg-[#0f131b]">
                      {y} 年
                    </option>
                  ))}
                </select>
                <span className="text-slate-700">|</span>
                <div className="inline-flex rounded-lg border border-slate-800 bg-[#0f131b] p-0.5 text-[11px]">
                  <button
                    onClick={() => setRenderMode('heatmap')}
                    className={`inline-flex items-center gap-1 rounded px-2 py-0.5 ${
                      renderMode === 'heatmap' ? 'bg-orange-500/20 text-orange-300' : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    <Flame className="h-3 w-3" /> 热力
                  </button>
                  <button
                    onClick={() => setRenderMode('lines')}
                    className={`inline-flex items-center gap-1 rounded px-2 py-0.5 ${
                      renderMode === 'lines' ? 'bg-cyan-500/20 text-cyan-300' : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    <Layers className="h-3 w-3" /> 线条
                  </button>
                </div>
                <button
                  onClick={() => setShowLabels((v) => !v)}
                  className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] transition ${
                    showLabels
                      ? 'border-cyan-500/40 bg-cyan-500/15 text-cyan-300'
                      : 'border-slate-800 bg-[#0f131b] text-slate-400 hover:text-white'
                  }`}
                  title="切换城市路名与地名标注"
                >
                  <Tag className="h-3 w-3" /> {showLabels ? '含标注' : '无字肌理'}
                </button>
                <button
                  onClick={() => setControlsOpen((v) => !v)}
                  className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-medium transition ${
                    controlsOpen
                      ? 'border-amber-500/50 bg-amber-500/20 text-amber-300'
                      : 'border-slate-700 bg-[#0f131b] text-slate-200 hover:border-slate-500'
                  }`}
                >
                  <SlidersHorizontal className="h-3 w-3" /> 底图与配色
                </button>
                {selectedRoute && (
                  <button
                    onClick={() => setSelectedRouteId(null)}
                    className="inline-flex items-center gap-1 rounded-lg bg-amber-500/20 px-2 py-1 text-[11px] text-amber-300 hover:bg-amber-500/30"
                  >
                    <X className="h-3 w-3" /> 取消聚光灯
                  </button>
                )}
              </div>

              {/* Top-right zoom, recenter & fullscreen controls */}
              <div
                className={`absolute right-3 z-[420] flex flex-col gap-1 rounded-xl border border-slate-700/80 bg-[#090b10]/85 p-1 backdrop-blur ${
                  mapFullscreen ? 'top-10' : 'top-3'
                }`}
              >
                <button
                  onClick={() => setZoomInSig((n) => n + 1)}
                  className="rounded-lg p-1.5 text-slate-300 hover:bg-slate-800 hover:text-white"
                  title="放大"
                >
                  <Plus className="h-3.5 w-3.5" />
                </button>
                <button
                  onClick={() => setZoomOutSig((n) => n + 1)}
                  className="rounded-lg p-1.5 text-slate-300 hover:bg-slate-800 hover:text-white"
                  title="缩小"
                >
                  <Minus className="h-3.5 w-3.5" />
                </button>
                <button
                  onClick={() => {
                    setSelectedRouteId(null)
                    setResetSig((n) => n + 1)
                  }}
                  className="rounded-lg p-1.5 text-slate-300 hover:bg-slate-800 hover:text-white"
                  title="回到全历史轨迹视野"
                >
                  <Crosshair className="h-3.5 w-3.5" />
                </button>
                <div className="my-0.5 border-t border-slate-800" />
                <button
                  onClick={() => setMapFullscreen((v) => !v)}
                  className={`rounded-lg p-1.5 transition ${
                    mapFullscreen
                      ? 'bg-cyan-500/20 text-cyan-300 hover:bg-cyan-500/30'
                      : 'text-slate-300 hover:bg-slate-800 hover:text-white'
                  }`}
                  title={mapFullscreen ? '退出全屏 (ESC)' : '全屏查看热力地图'}
                >
                  {mapFullscreen ? <Minimize2 className="h-3.5 w-3.5" /> : <Maximize2 className="h-3.5 w-3.5" />}
                </button>
              </div>

              {/* Collapsible City-Map Themes & 256-level Strava Heatmap Drawer */}
              {controlsOpen && (
                <div className="absolute left-3 top-14 z-[430] w-[320px] space-y-3 rounded-xl border border-slate-700/90 bg-[#090b10]/94 p-3.5 text-xs shadow-2xl backdrop-blur">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-white">高德城市肌理底图 (7 套)</span>
                    <button onClick={() => setControlsOpen(false)} className="text-slate-400 hover:text-white">
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                  <div className="grid grid-cols-2 gap-1.5">
                    {CITY_MAP_THEMES.map((t) => (
                      <button
                        key={t.id}
                        onClick={() => {
                          setMapStyle(t.id)
                          if (t.recommendedHeat) setHeatScheme(t.recommendedHeat)
                        }}
                        className={`flex items-center gap-2 rounded-lg border p-1.5 text-left transition ${
                          mapStyle === t.id
                            ? 'border-amber-400/80 bg-amber-500/10'
                            : 'border-slate-800 bg-[#11151e] hover:border-slate-600'
                        }`}
                      >
                        <span className={`h-6 w-6 shrink-0 rounded-md border border-white/15 ${t.swatch}`} />
                        <div className="min-w-0">
                          <div className="truncate text-[11px] font-medium text-slate-100">{t.label}</div>
                          <div className="truncate text-[9px] text-slate-400">{t.desc}</div>
                        </div>
                      </button>
                    ))}
                  </div>

                  <div className="space-y-1.5 border-t border-slate-800 pt-2.5">
                    <div className="font-semibold text-white">Strava 256 级热力色带</div>
                    <div className="grid grid-cols-2 gap-1.5">
                      {HEAT_SCHEMES.map((s) => (
                        <button
                          key={s.id}
                          onClick={() => setHeatScheme(s.id)}
                          className={`rounded-lg border p-1.5 text-left transition ${
                            heatScheme === s.id
                              ? 'border-cyan-400/80 bg-cyan-500/10'
                              : 'border-slate-800 bg-[#11151e] hover:border-slate-600'
                          }`}
                        >
                          <div className="mb-1 flex items-center justify-between text-[10px] text-slate-200">
                            <span>{s.label}</span>
                            <span className="h-2 w-2 rounded-full" style={{ backgroundColor: s.dot }} />
                          </div>
                          <div className="h-1.5 w-full rounded-full" style={{ background: s.gradient }} />
                        </button>
                      ))}
                    </div>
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

              {/* Bottom floating 3-mode GPS Rectification Bar when a route is selected */}
              {selectedRoute && (
                <div className="absolute bottom-3 left-3 right-3 z-[420] flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-700/80 bg-[#090b10]/92 px-4 py-2.5 text-xs shadow-xl backdrop-blur">
                  <div>
                    <div className="font-semibold text-white">{selectedRoute.title}</div>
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
          </div>

          {/* Right Route List Sidebar with Mini SVG Silhouettes */}
          <div className="flex h-[calc(100vh-96px)] min-h-[560px] flex-col rounded-xl border border-slate-800/80 bg-[#0f131b] p-3 lg:col-span-3">
            <div className="mb-2 flex items-center justify-between text-xs font-semibold text-white">
              <span>户外轨迹 ({filteredListRoutes.length})</span>
              <div className="flex gap-1 text-[10px] font-normal">
                {(
                  [
                    { id: 'date', label: '日期' },
                    { id: 'distance', label: '距离' },
                    { id: 'elevation', label: '爬升' },
                  ] as const
                ).map((s) => (
                  <button
                    key={s.id}
                    onClick={() => setRouteSort(s.id)}
                    className={`rounded px-1.5 py-0.5 ${
                      routeSort === s.id ? 'bg-cyan-500/20 text-cyan-300' : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    {s.label}
                  </button>
                ))}
              </div>
            </div>
            <div className="relative mb-2">
              <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-500" />
              <input
                value={routeSearch}
                onChange={(e) => setRouteSearch(e.target.value)}
                placeholder="搜索轨迹标题或日期..."
                className="w-full rounded-lg border border-slate-800 bg-[#090b10] py-1.5 pl-8 pr-2 text-xs text-slate-200 placeholder:text-slate-500 focus:border-cyan-500/50 focus:outline-none"
              />
            </div>
            <div className="flex-1 space-y-1.5 overflow-y-auto pr-1">
              {filteredListRoutes.map((rt) => {
                const active = rt.id === selectedRouteId
                return (
                  <button
                    key={rt.id}
                    onMouseEnter={() => setHoveredRouteId(rt.id)}
                    onMouseLeave={() => setHoveredRouteId((prev) => (prev === rt.id ? null : prev))}
                    onClick={() => setSelectedRouteId(active ? null : rt.id)}
                    className={`flex w-full items-center gap-2.5 rounded-lg border p-2 text-left transition ${
                      active
                        ? 'border-amber-400 bg-amber-500/10'
                        : 'border-slate-800/80 bg-[#141923] hover:border-cyan-500/40'
                    }`}
                  >
                    <MiniRouteSvg points={rt.points} active={active} />
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-xs font-medium text-slate-100">{rt.title}</div>
                      <div className="mt-1 flex items-center justify-between font-mono text-[10px] text-slate-400">
                        <span>{rt.date}</span>
                        <span className="text-cyan-300">{(rt.distance_m / 1000).toFixed(1)} km</span>
                        <span className="text-emerald-300">+{Math.round(rt.elevation_gain_m)}m</span>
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
        </div>
      )}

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
                ? 'fixed inset-0 z-50 overflow-y-auto bg-[#07090e]/98 px-6 pb-6 pt-10 backdrop-blur'
                : 'rounded-xl border border-slate-800/80 bg-[#0f131b] p-4'
            }
          >
            <div className="mb-3 flex items-center justify-between gap-2">
              <div className="text-sm font-semibold text-white">年度轨迹艺术海报与矩阵工坊</div>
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
