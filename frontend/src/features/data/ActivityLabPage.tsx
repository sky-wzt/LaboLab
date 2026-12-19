import { useEffect, useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useParams } from 'react-router-dom'
import * as echarts from 'echarts'
import maplibregl from 'maplibre-gl'
import 'maplibre-gl/dist/maplibre-gl.css'
import { ArrowLeft, Compass, Mountain, SlidersHorizontal, Pencil } from 'lucide-react'
import { api } from '@/lib/api'
import { formatClock, formatDuration } from '@/lib/format'

export function ActivityLabPage() {
  const { id } = useParams()
  const actId = Number(id)
  const qc = useQueryClient()

  const [smooth, setSmooth] = useState(3)
  const [sliceRange, setSliceRange] = useState<[number, number] | null>(null)
  const [editOpen, setEditOpen] = useState(false)
  const [editForm, setEditForm] = useState({ name: '', feel: '', rpe: '', description: '' })
  const [editMsg, setEditMsg] = useState<string | null>(null)

  const chartElRef = useRef<HTMLDivElement>(null)
  const chartInstRef = useRef<echarts.ECharts | null>(null)
  const mapElRef = useRef<HTMLDivElement>(null)
  const mapInstRef = useRef<maplibregl.Map | null>(null)

  const { data: detail, isLoading } = useQuery({
    queryKey: ['activity', actId],
    queryFn: () => api.getActivity(actId),
    enabled: !Number.isNaN(actId),
  })

  const { data: streamData } = useQuery({
    queryKey: ['activity-streams', actId, smooth],
    queryFn: () => api.getStreams(actId, smooth),
    enabled: !Number.isNaN(actId),
  })

  const { data: sliceData } = useQuery({
    queryKey: ['activity-slice', actId, sliceRange?.[0], sliceRange?.[1]],
    queryFn: () => api.getSlice(actId, sliceRange![0], sliceRange![1]),
    enabled: sliceRange !== null && sliceRange[1] > sliceRange[0],
  })

  const gcjMut = useMutation({
    mutationFn: (mode: 'wgs84' | 'gcj02_to_wgs84' | 'wgs84_to_gcj02') => api.toggleGcj02(actId, mode),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['activity', actId] })
      qc.invalidateQueries({ queryKey: ['activity-streams', actId] })
    },
  })

  const editIcuMut = useMutation({
    mutationFn: () =>
      api.editIcuActivity(actId, {
        name: editForm.name || undefined,
        feel: editForm.feel ? Number(editForm.feel) : undefined,
        rpe: editForm.rpe ? Number(editForm.rpe) : undefined,
        description: editForm.description || undefined,
      }),
    onSuccess: (r) => {
      setEditOpen(false)
      setEditMsg(r.status === 'synced' ? '已保存并双向同步回 Intervals.icu' : r.message || '本地已保存')
      qc.invalidateQueries({ queryKey: ['activity', actId] })
      qc.invalidateQueries({ queryKey: ['activities'] })
      setTimeout(() => setEditMsg(null), 4000)
    },
    onError: (e: any) => setEditMsg(`回写失败：${e.message}`),
  })

  // Render ECharts multi-axis chart with brush selection
  useEffect(() => {
    if (!chartElRef.current || !streamData?.streams?.elapsed_sec?.length) return
    if (!chartInstRef.current) {
      chartInstRef.current = echarts.init(chartElRef.current)
    }
    const chart = chartInstRef.current
    const s = streamData.streams
    const elapsed = s.elapsed_sec as number[]

    chart.setOption({
      backgroundColor: 'transparent',
      tooltip: {
        trigger: 'axis',
        backgroundColor: '#0f131b',
        borderColor: '#1e293b',
        textStyle: { color: '#e2e8f0', fontSize: 11 },
      },
      legend: {
        top: 0,
        textStyle: { color: '#94a3b8', fontSize: 11 },
      },
      toolbox: {
        right: 12,
        feature: {
          brush: { type: ['lineX', 'clear'] },
        },
        iconStyle: { borderColor: '#94a3b8' },
      },
      brush: {
        xAxisIndex: 'all',
        brushLink: 'all',
        outOfBrush: { colorAlpha: 0.25 },
        brushStyle: {
          borderWidth: 1,
          color: 'rgba(34, 211, 238, 0.14)',
          borderColor: 'rgba(34, 211, 238, 0.7)',
        },
      },
      grid: { left: 48, right: 54, top: 36, bottom: 42 },
      xAxis: {
        type: 'category',
        data: elapsed.map((sec) => formatClock(sec)),
        axisLine: { lineStyle: { color: '#334155' } },
        axisLabel: { color: '#64748b', fontSize: 10 },
      },
      yAxis: [
        {
          type: 'value',
          name: '功率(W)',
          nameTextStyle: { color: '#22d3ee', fontSize: 10 },
          splitLine: { lineStyle: { color: '#1e293b', type: 'dashed' } },
          axisLabel: { color: '#94a3b8', fontSize: 10 },
        },
        {
          type: 'value',
          name: '心率 / 海拔',
          nameTextStyle: { color: '#f43f5e', fontSize: 10 },
          splitLine: { show: false },
          axisLabel: { color: '#94a3b8', fontSize: 10 },
        },
      ],
      dataZoom: [{ type: 'inside' }, { type: 'slider', height: 18, bottom: 4, borderColor: '#1e293b' }],
      series: [
        {
          name: '功率 (W)',
          type: 'line',
          yAxisIndex: 0,
          showSymbol: false,
          lineStyle: { width: 1.5, color: '#22d3ee' },
          areaStyle: { color: 'rgba(34,211,238,0.12)' },
          data: s.power,
        },
        {
          name: '心率 (bpm)',
          type: 'line',
          yAxisIndex: 1,
          showSymbol: false,
          lineStyle: { width: 1.5, color: '#f43f5e' },
          data: s.heart_rate,
        },
        {
          name: '海拔 (m)',
          type: 'line',
          yAxisIndex: 1,
          showSymbol: false,
          lineStyle: { width: 1, color: '#64748b' },
          areaStyle: { color: 'rgba(100,116,139,0.15)' },
          data: s.altitude,
        },
      ],
    })

    // Enable lineX brush by default so users can immediately drag-select intervals
    chart.dispatchAction({
      type: 'takeGlobalCursor',
      key: 'brush',
      brushOption: { brushType: 'lineX', brushMode: 'single' },
    })

    const onBrushEnd = (params: any) => {
      const areas = params.areas
      if (!areas || areas.length === 0) {
        setSliceRange(null)
        return
      }
      const [i0, i1] = areas[0].coordRange as [number, number]
      const idx0 = Math.max(0, Math.min(elapsed.length - 1, Math.round(i0)))
      const idx1 = Math.max(0, Math.min(elapsed.length - 1, Math.round(i1)))
      if (idx1 > idx0) {
        setSliceRange([elapsed[idx0], elapsed[idx1]])
      }
    }
    chart.off('brushEnd')
    chart.on('brushEnd', onBrushEnd)

    const onResize = () => chart.resize()
    window.addEventListener('resize', onResize)
    return () => {
      window.removeEventListener('resize', onResize)
    }
  }, [streamData])

  // Render MapLibre GL route map
  useEffect(() => {
    if (!mapElRef.current || !detail?.simplified_polyline?.length) return
    const coords = detail.simplified_polyline

    if (mapInstRef.current) {
      mapInstRef.current.remove()
      mapInstRef.current = null
    }

    const map = new maplibregl.Map({
      container: mapElRef.current,
      style: {
        version: 8,
        sources: {
          osm: {
            type: 'raster',
            tiles: ['https://a.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}@2x.png'],
            tileSize: 256,
          },
        },
        layers: [{ id: 'osm', type: 'raster', source: 'osm' }],
      },
      center: coords[0],
      zoom: 12,
    })

    map.on('load', () => {
      map.addSource('route', {
        type: 'geojson',
        data: {
          type: 'Feature',
          properties: {},
          geometry: { type: 'LineString', coordinates: coords },
        },
      })
      map.addLayer({
        id: 'route-line',
        type: 'line',
        source: 'route',
        paint: { 'line-color': '#22d3ee', 'line-width': 3.5, 'line-opacity': 0.9 },
      })
      const bounds = new maplibregl.LngLatBounds()
      coords.forEach((c) => bounds.extend(c as [number, number]))
      map.fitBounds(bounds, { padding: 28, duration: 0 })
    })

    mapInstRef.current = map
    return () => {
      map.remove()
      mapInstRef.current = null
    }
  }, [detail?.simplified_polyline, detail?.coord_corrected])

  if (isLoading || !detail) {
    return <div className="p-8 text-xs text-slate-400">正在加载单次骑行实验室...</div>
  }

  const pZones = detail.zones?.power || []
  const maxZoneSec = Math.max(1, ...pZones)
  const zoneLabels = ['Z1', 'Z2', 'Z3', 'Z4', 'Z5', 'Z6', 'Z7']
  const zoneColors = ['#64748b', '#3b82f6', '#10b981', '#f59e0b', '#f97316', '#f43f5e', '#a855f7']

  return (
    <div className="mx-auto max-w-[1440px] space-y-5 p-6">
      {/* Top Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <Link
            to="/data"
            className="rounded-lg border border-slate-800 bg-[#0f131b] p-2 text-slate-400 hover:text-white"
          >
            <ArrowLeft className="h-4 w-4" />
          </Link>
          <div>
            <h1 className="text-lg font-semibold text-white">{detail.title}</h1>
            <div className="mt-0.5 font-mono text-[11px] text-slate-400">
              {detail.start_time} · {detail.device_name || 'Unknown'} · FTP 快照 {detail.ftp_snapshot ?? '--'}W
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={() => {
              setEditForm({ name: detail.title, feel: '', rpe: '', description: '' })
              setEditOpen(true)
            }}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-[#0f131b] px-3 py-1.5 text-xs text-slate-200 hover:border-cyan-400"
          >
            <Pencil className="h-3.5 w-3.5 text-cyan-400" /> 编辑 / 回写 ICU
          </button>
          {detail.simplified_polyline?.length > 0 && (
            <div className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-[#0f131b] p-0.5 text-[11px]">
              <Compass className="ml-1.5 h-3.5 w-3.5 text-cyan-400" />
              {(
                [
                  { id: 'wgs84', label: '标准 WGS-84' },
                  { id: 'gcj02_to_wgs84', label: 'GCJ-02→WGS-84' },
                  { id: 'wgs84_to_gcj02', label: 'iGPSPORT 反向纠偏' },
                ] as const
              ).map((m) => {
                const activeMode = detail.coord_mode || (detail.coord_corrected ? 'gcj02_to_wgs84' : 'wgs84')
                return (
                  <button
                    key={m.id}
                    disabled={gcjMut.isPending}
                    onClick={() => gcjMut.mutate(m.id)}
                    className={`rounded-md px-2 py-1 transition ${
                      activeMode === m.id
                        ? 'bg-emerald-500/20 text-emerald-300'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {m.label}
                  </button>
                )
              })}
            </div>
          )}
        </div>
      </div>

      {editMsg && (
        <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3.5 py-2 text-xs text-emerald-300">
          {editMsg}
        </div>
      )}

      {editOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
          <div className="w-full max-w-md space-y-4 rounded-xl border border-slate-800 bg-[#0f131b] p-5">
            <h3 className="text-sm font-semibold text-white">编辑活动信息（支持双向回写 Intervals.icu）</h3>
            <div className="space-y-3 text-xs">
              <label className="block text-slate-300">
                活动名称
                <input
                  type="text"
                  value={editForm.name}
                  onChange={(e) => setEditForm({ ...editForm, name: e.target.value })}
                  className="mt-1 w-full rounded-lg border border-slate-700 bg-[#090b10] px-3 py-1.5 text-white"
                />
              </label>
              <div className="grid grid-cols-2 gap-3">
                <label className="block text-slate-300">
                  Feel 主观感受 (1极佳 ~ 5极差)
                  <input
                    type="number"
                    min="1"
                    max="5"
                    value={editForm.feel}
                    onChange={(e) => setEditForm({ ...editForm, feel: e.target.value })}
                    className="mt-1 w-full rounded-lg border border-slate-700 bg-[#090b10] px-3 py-1.5 font-mono text-white"
                  />
                </label>
                <label className="block text-slate-300">
                  RPE 疲劳度 (1 ~ 10)
                  <input
                    type="number"
                    min="1"
                    max="10"
                    value={editForm.rpe}
                    onChange={(e) => setEditForm({ ...editForm, rpe: e.target.value })}
                    className="mt-1 w-full rounded-lg border border-slate-700 bg-[#090b10] px-3 py-1.5 font-mono text-white"
                  />
                </label>
              </div>
              <label className="block text-slate-300">
                训练笔记
                <textarea
                  rows={3}
                  value={editForm.description}
                  onChange={(e) => setEditForm({ ...editForm, description: e.target.value })}
                  className="mt-1 w-full rounded-lg border border-slate-700 bg-[#090b10] px-3 py-1.5 text-white"
                />
              </label>
            </div>
            <div className="flex justify-end gap-2">
              <button
                onClick={() => setEditOpen(false)}
                className="rounded-lg border border-slate-700 px-3 py-1.5 text-xs text-slate-300"
              >
                取消
              </button>
              <button
                disabled={editIcuMut.isPending}
                onClick={() => editIcuMut.mutate()}
                className="rounded-lg bg-cyan-500 px-3.5 py-1.5 text-xs font-semibold text-slate-950"
              >
                {editIcuMut.isPending ? '保存中...' : '保存并同步'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* KPI Ribbon */}
      <div className="grid grid-cols-3 gap-2.5 sm:grid-cols-6 lg:grid-cols-11">
        {[
          { label: '距离', val: `${(detail.distance_m / 1000).toFixed(1)} km` },
          { label: '移动时长', val: formatDuration(detail.moving_time_sec) },
          { label: '均速', val: `${(detail.avg_speed_mps * 3.6).toFixed(1)} kph` },
          { label: '累计爬升', val: `${Math.round(detail.elevation_gain_m)} m`, cls: 'text-emerald-300' },
          { label: 'Avg P', val: detail.avg_power ? `${Math.round(detail.avg_power)}W` : '--' },
          { label: 'NP', val: detail.normalized_power ? `${Math.round(detail.normalized_power)}W` : '--', cls: 'text-cyan-300' },
          { label: 'IF', val: detail.intensity_factor ?? '--' },
          {
            label: detail.tss_source === 'hr' ? 'hrTSS' : 'TSS',
            val: detail.tss != null ? Math.round(detail.tss) : '--',
            cls: 'text-amber-300',
          },
          { label: 'VI', val: detail.variability_index ?? '--' },
          { label: 'EF', val: detail.efficiency_factor ?? '--' },
          {
            label: 'Pa:Hr',
            val: detail.aerobic_decoupling_pct != null ? `${detail.aerobic_decoupling_pct}%` : '--',
            cls: 'text-rose-300',
          },
        ].map((k) => (
          <div key={k.label} className="rounded-lg border border-slate-800/80 bg-[#0f131b] px-3 py-2.5">
            <div className="text-[10px] text-slate-500">{k.label}</div>
            <div className={`mt-1 font-mono text-sm font-semibold tabular-nums ${k.cls || 'text-white'}`}>
              {k.val}
            </div>
          </div>
        ))}
      </div>

      {/* Main Chart + Brush Slice Panel */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <div className="rounded-xl border border-slate-800/80 bg-[#0f131b] p-4 lg:col-span-9">
          <div className="mb-2 flex items-center justify-between">
            <div className="flex items-center gap-2 text-xs font-medium text-slate-200">
              <SlidersHorizontal className="h-3.5 w-3.5 text-cyan-400" />
              多轴时序分析（在图表上水平拖拽可框选任意区间，实时回源 1Hz 聚合）
            </div>
            <div className="flex items-center gap-1 text-[11px]">
              <span className="text-slate-500 mr-1">功率平滑:</span>
              {[1, 3, 10, 30].map((v) => (
                <button
                  key={v}
                  onClick={() => setSmooth(v)}
                  className={`rounded px-2 py-0.5 font-mono ${
                    smooth === v ? 'bg-cyan-500/20 text-cyan-300' : 'text-slate-400 hover:bg-slate-800'
                  }`}
                >
                  {v}s
                </button>
              ))}
            </div>
          </div>
          <div ref={chartElRef} className="h-[340px] w-full" />
        </div>

        {/* Right 3 cols: Live 1Hz Brush Slice Metrics */}
        <div className="rounded-xl border border-slate-800/80 bg-[#0f131b] p-4 lg:col-span-3">
          <div className="text-xs font-semibold text-white">区间框选 1Hz 高精分析</div>
          {sliceData ? (
            <div className="mt-3 space-y-2.5 font-mono text-xs tabular-nums">
              <div className="rounded-lg bg-cyan-500/10 px-3 py-2 text-cyan-300">
                {formatClock(sliceData.start_sec)} → {formatClock(sliceData.end_sec)} ({formatDuration(sliceData.duration_sec)})
              </div>
              {[
                ['区间均功', sliceData.avg_power ? `${sliceData.avg_power} W` : '--'],
                ['区间 NP', sliceData.normalized_power ? `${sliceData.normalized_power} W` : '--'],
                ['功体比', sliceData.w_per_kg ? `${sliceData.w_per_kg} W/kg` : '--'],
                ['VAM 爬升率', `${sliceData.vam} m/h`],
                ['平均坡度', `${sliceData.avg_grade_pct}%`],
                ['海拔净变化', `${sliceData.elevation_delta_m} m`],
                ['区间距离', `${(sliceData.distance_m / 1000).toFixed(2)} km`],
                ['区间均心率', sliceData.avg_hr ? `${sliceData.avg_hr} bpm` : '--'],
                ['区间均速', `${sliceData.avg_speed_kph} kph`],
              ].map(([k, v]) => (
                <div key={k} className="flex items-center justify-between border-b border-slate-800/60 pb-1.5">
                  <span className="font-sans text-slate-400">{k}</span>
                  <span className="text-slate-100">{v}</span>
                </div>
              ))}
            </div>
          ) : (
            <div className="mt-8 text-center text-xs text-slate-500 leading-relaxed">
              在左侧图表上按住鼠标左键水平框选任意片段（例如一段爬坡或间歇），即可毫秒级查看该区间的 1Hz 均功、W/kg、VAM 与平均坡度。
            </div>
          )}
        </div>
      </div>

      {/* Bottom Row: Map + Zones + Climbs */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        {/* Map */}
        <div className="rounded-xl border border-slate-800/80 bg-[#0f131b] p-4 lg:col-span-5">
          <div className="mb-2 text-xs font-semibold text-white">轨迹地图 (WGS-84)</div>
          {detail.simplified_polyline?.length ? (
            <div ref={mapElRef} className="h-64 w-full overflow-hidden rounded-lg" />
          ) : (
            <div className="flex h-64 items-center justify-center rounded-lg bg-[#141923] text-xs text-slate-500">
              无 GPS 轨迹（室内骑行台记录）
            </div>
          )}
        </div>

        {/* Power Zones */}
        <div className="rounded-xl border border-slate-800/80 bg-[#0f131b] p-4 lg:col-span-3">
          <div className="mb-3 text-xs font-semibold text-white">功率 7 区间分布</div>
          <div className="space-y-2">
            {zoneLabels.map((lbl, idx) => {
              const sec = pZones[idx] || 0
              const pct = Math.round((sec / maxZoneSec) * 100)
              return (
                <div key={lbl} className="flex items-center gap-2 text-xs font-mono">
                  <span className="w-6 text-slate-400">{lbl}</span>
                  <div className="h-3 flex-1 overflow-hidden rounded bg-slate-800/80">
                    <div
                      className="h-full rounded"
                      style={{ width: `${pct}%`, backgroundColor: zoneColors[idx] }}
                    />
                  </div>
                  <span className="w-14 text-right text-[11px] text-slate-300">{formatDuration(sec)}</span>
                </div>
              )
            })}
          </div>
        </div>

        {/* Auto-detected Climbs */}
        <div className="rounded-xl border border-slate-800/80 bg-[#0f131b] p-4 lg:col-span-4">
          <div className="mb-3 flex items-center gap-1.5 text-xs font-semibold text-white">
            <Mountain className="h-4 w-4 text-emerald-400" /> 自动识别爬坡段 ({detail.climbs.length})
          </div>
          {detail.climbs.length ? (
            <div className="space-y-2 max-h-64 overflow-y-auto pr-1">
              {detail.climbs.map((c, i) => (
                <button
                  key={c.id}
                  onClick={() => setSliceRange([c.start_sec, c.end_sec])}
                  className="w-full rounded-lg border border-slate-800 bg-[#141923] p-2.5 text-left transition hover:border-cyan-500/50"
                >
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-medium text-slate-100">爬坡 #{i + 1}</span>
                    <span className="font-mono text-emerald-300">
                      +{(c.elevation_gain_m).toFixed(0)}m · {c.avg_grade_pct}%
                    </span>
                  </div>
                  <div className="mt-1 flex items-center justify-between font-mono text-[11px] text-slate-400">
                    <span>{(c.distance_m / 1000).toFixed(2)} km</span>
                    <span>VAM {c.vam}</span>
                    <span className="text-cyan-300">{c.w_per_kg ? `${c.w_per_kg} W/kg` : '--'}</span>
                  </div>
                </button>
              ))}
            </div>
          ) : (
            <div className="py-12 text-center text-xs text-slate-500">
              本场未检测到满足条件（爬升 ≥50m、距离 ≥500m、均坡 ≥3%）的爬坡段。
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
