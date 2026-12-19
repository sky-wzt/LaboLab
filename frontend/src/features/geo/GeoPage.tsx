import { useEffect, useMemo, useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import maplibregl from 'maplibre-gl'
import 'maplibre-gl/dist/maplibre-gl.css'
import type * as echarts from 'echarts'
import { Map, Mountain, Sparkles, Compass, ExternalLink } from 'lucide-react'
import { api } from '@/lib/api'
import { formatDuration } from '@/lib/format'
import { EChartBox } from '@/components/EChartBox'
import { RoutePosterCanvas } from './RoutePosterCanvas'

export function GeoPage() {
  const qc = useQueryClient()
  const [tab, setTab] = useState<'heatmap' | 'climbs' | 'annual'>('heatmap')
  const [yearFilter, setYearFilter] = useState('all')
  const [selectedRouteId, setSelectedRouteId] = useState<number | null>(null)
  const [climbSort, setClimbSort] = useState('vam')
  const [reportYear, setReportYear] = useState(new Date().getFullYear())
  const [heatColor, setHeatColor] = useState(() => localStorage.getItem('labolab_heat_color') || '#22d3ee')

  const mapElRef = useRef<HTMLDivElement>(null)
  const mapInstRef = useRef<maplibregl.Map | null>(null)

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

  useEffect(() => {
    localStorage.setItem('labolab_heat_color', heatColor)
  }, [heatColor])

  const routes: any[] = geoData?.routes || []
  const selectedRoute = routes.find((r) => r.id === selectedRouteId) || null

  // Render MapLibre Full-History Heatmap with Spotlight Highlight
  useEffect(() => {
    if (tab !== 'heatmap' || !mapElRef.current) return
    if (mapInstRef.current) {
      mapInstRef.current.remove()
      mapInstRef.current = null
    }

    const firstPt = routes[0]?.polyline?.[0] || [116.39, 39.9]
    const map = new maplibregl.Map({
      container: mapElRef.current,
      style: {
        version: 8,
        sources: {
          dark: {
            type: 'raster',
            tiles: ['https://a.basemaps.cartocdn.com/dark_nolabels/{z}/{x}/{y}@2x.png'],
            tileSize: 256,
          },
        },
        layers: [{ id: 'dark', type: 'raster', source: 'dark' }],
      },
      center: firstPt,
      zoom: 11,
    })

    map.on('load', () => {
      const features = routes.map((rt) => ({
        type: 'Feature' as const,
        properties: { id: rt.id, selected: rt.id === selectedRouteId ? 1 : 0 },
        geometry: { type: 'LineString' as const, coordinates: rt.polyline },
      }))

      map.addSource('all-routes', {
        type: 'geojson',
        data: { type: 'FeatureCollection', features },
      })

      // Glow outer stroke
      map.addLayer({
        id: 'routes-glow',
        type: 'line',
        source: 'all-routes',
        paint: {
          'line-color': heatColor,
          'line-width': 6,
          'line-opacity': selectedRouteId ? 0.08 : 0.22,
          'line-blur': 4,
        },
      })

      // Crisp core stroke
      map.addLayer({
        id: 'routes-core',
        type: 'line',
        source: 'all-routes',
        paint: {
          'line-color': heatColor,
          'line-width': 2.2,
          'line-opacity': selectedRouteId ? 0.2 : 0.75,
        },
      })

      // Spotlight selected route
      if (selectedRouteId) {
        map.addLayer({
          id: 'route-spotlight',
          type: 'line',
          source: 'all-routes',
          filter: ['==', ['get', 'id'], selectedRouteId],
          paint: {
            'line-color': '#facc15',
            'line-width': 4.5,
            'line-opacity': 1,
          },
        })
      }

      const targetRoutes = selectedRoute ? [selectedRoute] : routes
      if (targetRoutes.length > 0) {
        const bounds = new maplibregl.LngLatBounds()
        targetRoutes.forEach((rt) => rt.polyline.forEach((pt: [number, number]) => bounds.extend(pt)))
        map.fitBounds(bounds, { padding: 40, duration: 300, maxZoom: 14 })
      }
    })

    mapInstRef.current = map
    return () => {
      map.remove()
      mapInstRef.current = null
    }
  }, [tab, routes, selectedRouteId, heatColor])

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
    <div className="mx-auto max-w-[1520px] space-y-4 p-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-white">Geo 地理轨迹与年度报告</h1>
          <p className="mt-0.5 text-xs text-slate-400">
            全历史 GPS 轨迹热力 × 无字城市肌理底图、单轨迹聚光灯与三态坐标纠偏、爬坡排行榜及年度艺术海报工坊。
          </p>
        </div>
        <div className="flex rounded-lg border border-slate-800 bg-[#0f131b] p-0.5 text-xs">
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
          <div className="space-y-3 lg:col-span-9">
            <div className="relative overflow-hidden rounded-xl border border-slate-800/80 bg-[#0f131b]">
              <div ref={mapElRef} className="h-[580px] w-full" />

              {/* Top-left floating filter & palette */}
              <div className="absolute left-3 top-3 flex flex-wrap items-center gap-2 rounded-lg border border-slate-700/80 bg-[#090b10]/85 px-3 py-1.5 text-xs backdrop-blur">
                <select
                  value={yearFilter}
                  onChange={(e) => {
                    setYearFilter(e.target.value)
                    setSelectedRouteId(null)
                  }}
                  className="bg-transparent font-mono text-xs text-white focus:outline-none"
                >
                  <option value="all" className="bg-[#0f131b]">全部年份 ({routes.length} 条)</option>
                  {(geoData?.years || []).map((y: string) => (
                    <option key={y} value={y} className="bg-[#0f131b]">{y} 年</option>
                  ))}
                </select>
                <span className="text-slate-600">|</span>
                {[
                  { c: '#22d3ee', n: '冰蓝' },
                  { c: '#fb923c', n: '炽橙' },
                  { c: '#34d399', n: '翡翠' },
                  { c: '#facc15', n: '流金' },
                ].map((p) => (
                  <button
                    key={p.c}
                    onClick={() => setHeatColor(p.c)}
                    className={`h-4 w-4 rounded-full ring-offset-1 ring-offset-[#090b10] ${
                      heatColor === p.c ? 'ring-2 ring-white' : ''
                    }`}
                    style={{ backgroundColor: p.c }}
                    title={p.n}
                  />
                ))}
                {selectedRoute && (
                  <button
                    onClick={() => setSelectedRouteId(null)}
                    className="ml-1 rounded bg-slate-800 px-2 py-0.5 text-[11px] text-slate-300 hover:text-white"
                  >
                    取消聚光灯
                  </button>
                )}
              </div>

              {/* Bottom floating 3-mode GPS Rectification Bar when a route is selected */}
              {selectedRoute && (
                <div className="absolute bottom-3 left-3 right-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-700/80 bg-[#090b10]/90 px-4 py-2.5 text-xs backdrop-blur">
                  <div>
                    <div className="font-semibold text-white">{selectedRoute.title}</div>
                    <div className="font-mono text-[11px] text-slate-400">
                      {selectedRoute.start_time.slice(0, 10)} · {(selectedRoute.distance_m / 1000).toFixed(1)} km · +{Math.round(selectedRoute.elevation_gain_m)} m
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
                        const active = selectedRoute.coord_mode || (selectedRoute.coord_corrected ? 'gcj02_to_wgs84' : 'wgs84')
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

          {/* Right Route List Sidebar */}
          <div className="flex h-[580px] flex-col rounded-xl border border-slate-800/80 bg-[#0f131b] p-3 lg:col-span-3">
            <div className="mb-2 text-xs font-semibold text-white">户外轨迹列表 ({routes.length})</div>
            <div className="flex-1 space-y-1.5 overflow-y-auto pr-1">
              {[...routes].reverse().map((rt) => (
                <button
                  key={rt.id}
                  onClick={() => setSelectedRouteId(rt.id === selectedRouteId ? null : rt.id)}
                  className={`w-full rounded-lg border p-2.5 text-left transition ${
                    rt.id === selectedRouteId
                      ? 'border-amber-400 bg-amber-500/10'
                      : 'border-slate-800/80 bg-[#141923] hover:border-cyan-500/40'
                  }`}
                >
                  <div className="truncate text-xs font-medium text-slate-100">{rt.title}</div>
                  <div className="mt-1 flex items-center justify-between font-mono text-[10px] text-slate-400">
                    <span>{rt.start_time.slice(0, 10)}</span>
                    <span className="text-cyan-300">{(rt.distance_m / 1000).toFixed(1)} km</span>
                    <span className="text-emerald-300">+{Math.round(rt.elevation_gain_m)}m</span>
                  </div>
                </button>
              ))}
              {routes.length === 0 && (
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
          <div className="rounded-xl border border-slate-800/80 bg-[#0f131b] p-4">
            <div className="mb-3 text-sm font-semibold text-white">年度轨迹艺术海报与矩阵工坊</div>
            <RoutePosterCanvas
              year={reportYear}
              routes={annualData?.routes || []}
              totalDistanceKm={annualData?.summary?.distance_km ?? 0}
              totalElevationM={annualData?.summary?.elevation_m ?? 0}
            />
          </div>
        </div>
      )}
    </div>
  )
}
