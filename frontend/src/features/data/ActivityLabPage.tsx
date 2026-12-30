import { useEffect, useMemo, useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate, useParams } from 'react-router-dom'
import * as echarts from 'echarts'
import { ArrowLeft, Compass, Mountain, SlidersHorizontal, Pencil, Zap, Award, GitMerge, Undo2 } from 'lucide-react'
import { api } from '@/lib/api'
import { formatClock, formatDuration } from '@/lib/format'
import { EChartBox } from '@/components/EChartBox'
import { CompositeRouteMap, type CompositeRouteItem } from '@/features/geo/CompositeRouteMap'
import type { MapStyleId } from '@/features/geo/mapPrefs'
import {
  ActivityToolsTab,
  EditableIntervalsPanel,
  ExtendedMetricsRibbon,
  HrDeepTab,
  PowerDeepTab,
} from './ActivityDeepPanels'
import {
  CYCLING_SUBTYPE_LIST,
  OTHER_SPORT_TYPE_LIST,
  getActivityTypeMeta,
  normalizeActivityType,
} from '@/lib/activityTypes'

const DUR_LABELS: Record<number, string> = {
  1: '1s',
  5: '5s',
  10: '10s',
  15: '15s',
  30: '30s',
  60: '1m',
  120: '2m',
  180: '3m',
  300: '5m',
  480: '8m',
  600: '10m',
  900: '15m',
  1200: '20m',
  1800: '30m',
  2700: '45m',
  3600: '1h',
  5400: '1.5h',
  7200: '2h',
}

export function ActivityLabPage() {
  const { id } = useParams()
  const navigate = useNavigate()
  const actId = Number(id)
  const qc = useQueryClient()

  const [smooth, setSmooth] = useState(3)
  const [xAxisMode, setXAxisMode] = useState<'time' | 'distance'>('time')
  const [hidePauses, setHidePauses] = useState(true)
  const [lanes, setLanes] = useState({
    power: true,
    wprime: false,
    hr: true,
    cadence: true,
    altitude: true,
  })
  const [zoneUnit, setZoneUnit] = useState<'time' | 'pct'>('time')
  const [sliceRange, setSliceRange] = useState<[number, number] | null>(null)
  const [activeIntervalIdx, setActiveIntervalIdx] = useState<number | null>(null)
  const [activeTab, setActiveTab] = useState<'timeline' | 'power' | 'hr' | 'route' | 'data' | 'tools'>('timeline')
  const [showExtended, setShowExtended] = useState(true)
  const [excludeWarmup, setExcludeWarmup] = useState(0)
  const [hoverCoord, setHoverCoord] = useState<[number, number] | null>(null)

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setSliceRange(null)
        setActiveIntervalIdx(null)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const [editOpen, setEditOpen] = useState(false)
  const [editForm, setEditForm] = useState({ name: '', feel: '', rpe: '', description: '' })
  const [editMsg, setEditMsg] = useState<string | null>(null)
  const [singleMapStyle, setSingleMapStyle] = useState<MapStyleId>('city-black-gold')
  const [singleMapLabels, setSingleMapLabels] = useState(true)

  const chartElRef = useRef<HTMLDivElement>(null)
  const chartInstRef = useRef<echarts.ECharts | null>(null)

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

  const { data: analysis } = useQuery({
    queryKey: ['activity-analysis', actId, excludeWarmup],
    queryFn: () => api.getActivityAnalysisV2(actId, excludeWarmup),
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

  const typeMut = useMutation({
    mutationFn: (activity_type: string) => api.patchActivity(actId, { activity_type }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['activity', actId] })
      qc.invalidateQueries({ queryKey: ['activities'] })
      qc.invalidateQueries({ queryKey: ['overview'] })
      qc.invalidateQueries({ queryKey: ['calendar'] })
    },
  })

  const unmergeMut = useMutation({
    mutationFn: () => api.unmergeActivity(actId),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['activities'] })
      qc.invalidateQueries({ queryKey: ['activity-overlaps'] })
      qc.invalidateQueries({ queryKey: ['overview'] })
      qc.invalidateQueries({ queryKey: ['calendar'] })
      qc.invalidateQueries({ queryKey: ['geo-routes'] })
      navigate('/data')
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

  // Render Intervals.icu-style Synchronized Multi-Lane ECharts Telemetry
  useEffect(() => {
    if (!chartElRef.current || !streamData?.streams?.elapsed_sec?.length) return
    if (!chartInstRef.current) {
      chartInstRef.current = echarts.init(chartElRef.current)
    }
    const chart = chartInstRef.current
    const s = streamData.streams
    const rawElapsed = s.elapsed_sec as number[]
    const rawDistKm = (s.distance_km || []) as (number | null)[]
    const rawPower = (s.power || []) as (number | null)[]
    const rawHr = (s.heart_rate || []) as (number | null)[]
    const rawCadence = (s.cadence || []) as (number | null)[]
    const rawAlt = (s.altitude || []) as (number | null)[]
    const rawSpeed = (s.speed_kph || []) as (number | null)[]
    const rawWPrime = (s.w_prime_bal || []) as (number | null)[]

    // Intervals.icu-style gap handling: by default fold out full pause/auto-pause gaps where all sensors are null
    let keptIdx: number[]
    if (hidePauses) {
      keptIdx = []
      for (let i = 0; i < rawElapsed.length; i++) {
        if (
          rawPower[i] != null ||
          rawHr[i] != null ||
          rawCadence[i] != null ||
          rawAlt[i] != null ||
          rawSpeed[i] != null
        ) {
          keptIdx.push(i)
        }
      }
      if (keptIdx.length === 0) keptIdx = rawElapsed.map((_, i) => i)
    } else {
      keptIdx = rawElapsed.map((_, i) => i)
    }

    const pick = <T,>(arr: T[]) => keptIdx.map((i) => arr[i])
    const elapsed = pick(rawElapsed)
    const distKm = pick(rawDistKm)
    const powerArr = pick(rawPower)
    const hrArr = pick(rawHr)
    const cadenceArr = pick(rawCadence)
    const altArr = pick(rawAlt)
    const wPrimeArr = pick(rawWPrime)

    const xLabels =
      xAxisMode === 'time'
        ? elapsed.map((sec) => formatClock(sec))
        : distKm.map((d) => (d != null ? `${d.toFixed(1)}k` : ''))

    // Build dynamic stacked lanes (Power, HR, Cadence, Altitude)
    const activeLanes: Array<{
      key: string
      title: string
      color: string
      data: (number | null)[]
      area?: string
      extra?: { name: string; color: string; data: (number | null)[] }
    }> = []

    if (lanes.power) {
      activeLanes.push({
        key: 'power',
        title: '功率 (W)',
        color: '#22d3ee',
        data: powerArr,
        area: 'rgba(34,211,238,0.16)',
        extra: lanes.wprime
          ? { name: "W' Bal (J)", color: '#a855f7', data: wPrimeArr }
          : undefined,
      })
    }
    if (lanes.hr) {
      activeLanes.push({
        key: 'hr',
        title: '心率 (bpm)',
        color: '#f43f5e',
        data: hrArr,
        area: 'rgba(244,63,94,0.08)',
      })
    }
    if (lanes.cadence) {
      activeLanes.push({
        key: 'cadence',
        title: '踏频 (rpm)',
        color: '#f59e0b',
        data: cadenceArr,
      })
    }
    if (lanes.altitude) {
      activeLanes.push({
        key: 'altitude',
        title: '海拔 (m)',
        color: '#64748b',
        data: altArr,
        area: 'rgba(100,116,139,0.22)',
      })
    }
    if (activeLanes.length === 0) {
      activeLanes.push({ key: 'power', title: '功率 (W)', color: '#22d3ee', data: powerArr })
    }

    const nLanes = activeLanes.length
    const topPad = 24
    const bottomPad = 48
    const gapPct = 4
    const usablePct = 100 - 14 // leave top & bottom room
    const laneHeight = (usablePct - gapPct * (nLanes - 1)) / nLanes

    const grids: any[] = []
    const xAxes: any[] = []
    const yAxes: any[] = []
    const series: any[] = []

    // Optional highlight markArea for selected interval/slice
    let markAreaData: any = undefined
    if (sliceRange) {
      const i0 = elapsed.findIndex((t) => t >= sliceRange[0])
      const i1 = elapsed.findIndex((t) => t >= sliceRange[1])
      if (i0 >= 0 && i1 > i0) {
        markAreaData = {
          silent: true,
          itemStyle: { color: 'rgba(34, 211, 238, 0.16)', borderColor: 'rgba(34,211,238,0.5)', borderWidth: 1 },
          data: [[{ xAxis: i0 }, { xAxis: i1 }]],
        }
      }
    }

    activeLanes.forEach((lane, idx) => {
      const topPct = 4 + idx * (laneHeight + gapPct)
      grids.push({
        left: 52,
        right: lane.extra ? 56 : 24,
        top: `${topPct}%`,
        height: `${laneHeight}%`,
      })
      xAxes.push({
        type: 'category',
        gridIndex: idx,
        data: xLabels,
        axisLine: { lineStyle: { color: '#1e293b' } },
        axisTick: { show: idx === nLanes - 1 },
        axisLabel: { show: idx === nLanes - 1, color: '#64748b', fontSize: 10 },
      })
      const yIdxPrimary = yAxes.length
      yAxes.push({
        type: 'value',
        gridIndex: idx,
        name: lane.title,
        nameLocation: 'middle',
        nameGap: 36,
        nameTextStyle: { color: lane.color, fontSize: 10 },
        splitNumber: 3,
        scale: lane.key === 'altitude' || lane.key === 'hr',
        splitLine: { lineStyle: { color: '#1e293b', type: 'dashed' } },
        axisLabel: { color: '#64748b', fontSize: 10 },
      })
      series.push({
        name: lane.title,
        type: 'line',
        xAxisIndex: idx,
        yAxisIndex: yIdxPrimary,
        showSymbol: false,
        connectNulls: hidePauses,
        itemStyle: { color: lane.color },
        lineStyle: { width: 1.5, color: lane.color },
        areaStyle: lane.area ? { color: lane.area } : undefined,
        markArea: idx === 0 ? markAreaData : undefined,
        data: lane.data,
      })
      if (lane.extra) {
        const yIdxExtra = yAxes.length
        yAxes.push({
          type: 'value',
          gridIndex: idx,
          position: 'right',
          splitLine: { show: false },
          axisLabel: { color: lane.extra.color, fontSize: 9 },
        })
        series.push({
          name: lane.extra.name,
          type: 'line',
          xAxisIndex: idx,
          yAxisIndex: yIdxExtra,
          showSymbol: false,
          connectNulls: hidePauses,
          itemStyle: { color: lane.extra.color },
          lineStyle: { width: 1.2, type: 'dashed', color: lane.extra.color },
          data: lane.extra.data,
        })
      }
    })

    const allXIdx = activeLanes.map((_, i) => i)
    chart.setOption(
      {
        backgroundColor: 'transparent',
        axisPointer: {
          link: [{ xAxisIndex: 'all' }],
          lineStyle: { color: '#22d3ee', width: 1, type: 'dashed' },
        },
        tooltip: {
          trigger: 'axis',
          axisPointer: { type: 'line' },
          backgroundColor: '#0f131b',
          borderColor: '#1e293b',
          textStyle: { color: '#e2e8f0', fontSize: 11 },
          formatter: (params: any) => {
            const list = Array.isArray(params) ? params : [params]
            if (!list.length) return ''
            const header = list[0].axisValueLabel || ''
            const seen = new Set<string>()
            const rows: string[] = []
            for (const p of list) {
              if (!p?.seriesName || seen.has(p.seriesName)) continue
              seen.add(p.seriesName)
              const val = p.value != null && p.value !== '' ? p.value : '--'
              rows.push(
                `<div style="display:flex;align-items:center;justify-content:space-between;gap:14px;margin-top:3px;">` +
                  `<span style="display:inline-flex;align-items:center;gap:6px;">` +
                    `<span style="width:7px;height:7px;border-radius:50%;background:${p.color};display:inline-block;"></span>` +
                    `<span style="opacity:0.85;">${p.seriesName}</span>` +
                  `</span>` +
                  `<span style="font-family:monospace;font-weight:600;">${val}</span>` +
                `</div>`
              )
            }
            return `<div style="min-width:136px;"><div style="font-family:monospace;font-weight:600;margin-bottom:4px;opacity:0.9;">${header}</div>${rows.join('')}</div>`
          },
        },
        toolbox: {
          right: 12,
          top: 0,
          feature: { brush: { type: ['lineX', 'clear'] } },
          iconStyle: { borderColor: '#64748b' },
        },
        brush: {
          xAxisIndex: allXIdx,
          brushLink: 'all',
          outOfBrush: { colorAlpha: 0.25 },
          brushStyle: {
            borderWidth: 1,
            color: 'rgba(34, 211, 238, 0.14)',
            borderColor: 'rgba(34, 211, 238, 0.7)',
          },
        },
        grid: grids,
        xAxis: xAxes,
        yAxis: yAxes,
        dataZoom: [
          { type: 'inside', xAxisIndex: allXIdx },
          { type: 'slider', xAxisIndex: allXIdx, height: 18, bottom: 4, borderColor: '#1e293b' },
        ],
        series,
      },
      { notMerge: true }
    )

    chart.dispatchAction({
      type: 'takeGlobalCursor',
      key: 'brush',
      brushOption: { brushType: 'lineX', brushMode: 'single' },
    })

    chart.off('brushEnd')
    chart.on('brushEnd', (params: any) => {
      const areas = params.areas
      if (!areas || areas.length === 0) {
        setSliceRange(null)
        setActiveIntervalIdx(null)
        return
      }
      const [i0, i1] = areas[0].coordRange as [number, number]
      const idx0 = Math.max(0, Math.min(elapsed.length - 1, Math.round(i0)))
      const idx1 = Math.max(0, Math.min(elapsed.length - 1, Math.round(i1)))
      if (idx1 > idx0) {
        setSliceRange([elapsed[idx0], elapsed[idx1]])
        setActiveIntervalIdx(null)
      }
    })

    const rawLat = (s.lat || []) as (number | null)[]
    const rawLng = (s.lng || []) as (number | null)[]
    const keptLat = keptIdx.map((i) => rawLat[i])
    const keptLng = keptIdx.map((i) => rawLng[i])

    chart.off('updateAxisPointer')
    chart.on('updateAxisPointer', (ev: any) => {
      const ax = ev?.axesInfo?.[0]
      if (!ax || ax.value == null) return
      const idx = Math.max(0, Math.min(keptLat.length - 1, Math.round(ax.value)))
      const la = keptLat[idx]
      const ln = keptLng[idx]
      if (la != null && ln != null && Number.isFinite(la) && Number.isFinite(ln)) {
        setHoverCoord([la, ln])
      }
    })

    const onResize = () => chart.resize()
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [streamData, lanes, xAxisMode, hidePauses, sliceRange, activeTab])

  // Build single-ride route item for Gaode City-Map CompositeRouteMap
  const singleRouteItems = useMemo<CompositeRouteItem[]>(() => {
    if (!detail?.simplified_polyline?.length) return []
    return [
      {
        id: detail.id,
        title: detail.title,
        date: String(detail.start_time || '').slice(0, 10),
        distance_m: detail.distance_m || 0,
        elevation_gain_m: detail.elevation_gain_m || 0,
        coord_mode: detail.coord_mode || (detail.coord_corrected ? 'gcj02_to_wgs84' : 'wgs84'),
        points: detail.simplified_polyline.map(([lng, lat]) => [lat, lng] as [number, number]),
      },
    ]
  }, [detail])

  // Activity MMP vs Historical Best Option
  const mmpOption = useMemo<echarts.EChartsOption>(() => {
    const pc = analysis?.power_curve
    if (!pc) return {}
    const durs: number[] = pc.durations || []
    const labels = durs.map((d) => DUR_LABELS[d] || `${d}s`)
    const actVals = durs.map((d) => pc.activity_mmp?.[String(d)] ?? null)
    const d90Vals = durs.map((d) => pc.best_90d_mmp?.[String(d)] ?? null)
    const allVals = durs.map((d) => pc.best_all_mmp?.[String(d)] ?? null)
    return {
      backgroundColor: 'transparent',
      tooltip: {
        trigger: 'axis',
        backgroundColor: '#0f131b',
        borderColor: '#1e293b',
        textStyle: { color: '#e2e8f0', fontSize: 11 },
      },
      legend: { top: 0, textStyle: { color: '#94a3b8', fontSize: 11 } },
      grid: { left: 46, right: 16, top: 32, bottom: 26 },
      xAxis: {
        type: 'category',
        data: labels,
        axisLine: { lineStyle: { color: '#334155' } },
        axisLabel: { color: '#94a3b8', fontSize: 10 },
      },
      yAxis: {
        type: 'value',
        name: 'W',
        splitLine: { lineStyle: { color: '#1e293b', type: 'dashed' } },
        axisLabel: { color: '#94a3b8', fontSize: 10 },
      },
      series: [
        {
          name: '本次骑行',
          type: 'line',
          smooth: 0.25,
          symbolSize: 5,
          lineStyle: { width: 2.5, color: '#22d3ee' },
          itemStyle: { color: '#22d3ee' },
          areaStyle: { color: 'rgba(34,211,238,0.12)' },
          data: actVals,
        },
        {
          name: '近 90 天最佳',
          type: 'line',
          smooth: 0.25,
          showSymbol: false,
          lineStyle: { width: 1.5, type: 'dashed', color: '#f59e0b' },
          data: d90Vals,
        },
        {
          name: '历史全周期巅峰',
          type: 'line',
          smooth: 0.25,
          showSymbol: false,
          lineStyle: { width: 1.2, type: 'dotted', color: '#64748b' },
          data: allVals,
        },
      ],
    }
  }, [analysis])

  if (isLoading || !detail) {
    return <div className="p-8 text-xs text-slate-400">正在加载单次骑行实验室...</div>
  }

  const pZones = detail.zones?.power || []
  const hZones = detail.zones?.hr || []
  const totalPSec = Math.max(1, pZones.reduce((a, b) => a + b, 0))
  const totalHSec = Math.max(1, hZones.reduce((a, b) => a + b, 0))
  const pLabels = ['Z1', 'Z2', 'Z3', 'Z4', 'Z5', 'Z6', 'Z7']
  const pColors = ['#64748b', '#3b82f6', '#10b981', '#f59e0b', '#f97316', '#f43f5e', '#a855f7']
  const hLabels = ['Z1', 'Z2', 'Z3', 'Z4', 'Z5']
  const hColors = ['#64748b', '#38bdf8', '#10b981', '#f59e0b', '#f43f5e']
  const prList: string[] = analysis?.power_curve?.pr_durations || []

  return (
    <div className="w-full space-y-4 p-5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <Link
            to="/data"
            className="rounded-lg border border-slate-800 bg-[#0f131b] p-2 text-slate-400 hover:text-white"
          >
            <ArrowLeft className="h-4 w-4" />
          </Link>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-lg font-semibold text-white">{detail.title}</h1>
              {(() => {
                const meta = getActivityTypeMeta(detail.activity_type, detail.sport_type)
                const curVal = normalizeActivityType(detail.activity_type, detail.sport_type)
                return (
                  <label
                    title="点击修改该活动的骑行/运动类型"
                    style={{
                      backgroundColor: meta.bg,
                      borderColor: meta.border,
                      color: meta.text,
                    }}
                    className="inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-medium transition hover:opacity-90"
                  >
                    <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: meta.accent }} />
                    <select
                      value={curVal}
                      disabled={typeMut.isPending}
                      onChange={(e) => typeMut.mutate(e.target.value)}
                      style={{ color: meta.text }}
                      className="cursor-pointer bg-transparent text-[11px] font-medium focus:outline-none"
                    >
                      <optgroup label="骑行细分类型">
                        {CYCLING_SUBTYPE_LIST.map((t) => (
                          <option key={t.value} value={t.value} className="text-slate-900">
                            {t.label}
                          </option>
                        ))}
                      </optgroup>
                      <optgroup label="其他运动">
                        {OTHER_SPORT_TYPE_LIST.map((t) => (
                          <option key={t.value} value={t.value} className="text-slate-900">
                            {t.label}
                          </option>
                        ))}
                      </optgroup>
                    </select>
                  </label>
                )
              })()}
              {detail.merged_from && (
                <span
                  title={`由 ${detail.merged_from.sources.map((s) => `${s.title} (${s.device || 'Unknown'})`).join(' + ')} 融合生成`}
                  className="inline-flex items-center gap-1 rounded-full border border-indigo-400/35 bg-indigo-500/10 px-2 py-0.5 text-[10px] font-medium text-indigo-600"
                >
                  <GitMerge className="h-3 w-3" /> 双源融合
                </span>
              )}
              {prList.length > 0 && (
                <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] font-medium text-amber-300 ring-1 ring-amber-500/30">
                  <Award className="h-3 w-3" /> 刷新 {prList.length} 项峰值 PR
                </span>
              )}
            </div>
            <div className="mt-0.5 font-mono text-[11px] text-slate-400">
              {detail.start_time} · {detail.device_name || 'Unknown'} · FTP 快照 {detail.ftp_snapshot ?? '--'}W
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {detail.merged_from && (
            <button
              type="button"
              disabled={unmergeMut.isPending}
              onClick={() => {
                if (confirm('确定撤销本次双源融合，并恢复原始的两条独立活动记录吗？')) {
                  unmergeMut.mutate()
                }
              }}
              className="inline-flex items-center gap-1.5 rounded-lg border border-rose-400/40 bg-rose-500/10 px-3 py-1.5 text-xs text-rose-600 transition hover:bg-rose-500/20 disabled:opacity-50"
            >
              <Undo2 className="h-3.5 w-3.5" /> {unmergeMut.isPending ? '撤销中...' : '撤销融合'}
            </button>
          )}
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

      {/* High-Density ICU KPI Ribbon */}
      <div className="grid grid-cols-3 gap-2 sm:grid-cols-6 lg:grid-cols-11">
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
          <div key={k.label} className="rounded-lg border border-slate-800/80 bg-[#0f131b] px-2.5 py-2">
            <div className="text-[10px] text-slate-500">{k.label}</div>
            <div className={`mt-0.5 font-mono text-sm font-semibold tabular-nums ${k.cls || 'text-white'}`}>
              {k.val}
            </div>
          </div>
        ))}
      </div>

      {/* Best Interval Chips + Extended Toggle + 5-Tab Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              ['timeline', '时间线'],
              ['power', '功率'],
              ['hr', '心率'],
              ['route', '路线'],
              ['data', '数据'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              onClick={() => setActiveTab(id)}
              className={`rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                activeTab === id
                  ? 'bg-cyan-500/20 text-cyan-200 ring-1 ring-cyan-500/40'
                  : 'border border-slate-800 bg-[#0f131b] text-slate-400 hover:text-white'
              }`}
            >
              {label}
            </button>
          ))}
          <button
            onClick={() => setActiveTab(activeTab === 'tools' ? 'timeline' : 'tools')}
            className={`rounded-lg px-3 py-1.5 text-xs font-medium transition ${
              activeTab === 'tools'
                ? 'bg-amber-500/20 text-amber-200 ring-1 ring-amber-500/40'
                : 'border border-slate-800 bg-[#0f131b] text-slate-400 hover:text-white'
            }`}
          >
            操作
          </button>
          <button
            onClick={() => setShowExtended((v) => !v)}
            className={`rounded-lg border px-2.5 py-1.5 text-[11px] transition ${
              showExtended
                ? 'border-slate-700 bg-slate-800/60 text-slate-200'
                : 'border-slate-800 bg-[#0f131b] text-slate-500'
            }`}
          >
            扩展指标 {showExtended ? '▾' : '▸'}
          </button>
        </div>

        {analysis?.best_interval_chips?.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5">
            {analysis.best_interval_chips.map((chip: any) => (
              <button
                key={`${chip.first_index}-${chip.label}`}
                onClick={() => {
                  setActiveTab('timeline')
                  setActiveIntervalIdx(chip.first_index)
                  setSliceRange([chip.start_sec, chip.end_sec])
                }}
                className="rounded-full border border-amber-500/30 bg-amber-500/10 px-2.5 py-0.5 font-mono text-[11px] text-amber-300 transition hover:bg-amber-500/20"
              >
                {chip.label}
              </button>
            ))}
          </div>
        )}
      </div>

      {showExtended && (
        <ExtendedMetricsRibbon ext={analysis?.extended_metrics} decoupling={analysis?.decoupling_detail} />
      )}

      {activeTab === 'power' && (
        <PowerDeepTab
          analysis={analysis}
          excludeWarmup={excludeWarmup}
          onChangeExcludeWarmup={setExcludeWarmup}
        />
      )}

      {activeTab === 'hr' && <HrDeepTab analysis={analysis} />}

      {activeTab === 'data' && (
        <EditableIntervalsPanel
          activityId={actId}
          analysis={analysis}
          activeIntervalIdx={activeIntervalIdx}
          onSelectInterval={(idx, s, e) => {
            setActiveIntervalIdx(idx)
            setSliceRange([s, e])
            setActiveTab('timeline')
          }}
          onStatusMsg={(msg) => {
            setEditMsg(msg)
            setTimeout(() => setEditMsg(null), 4000)
          }}
        />
      )}

      {activeTab === 'tools' && (
        <ActivityToolsTab
          activityId={actId}
          activityTitle={detail.title}
          sliceRange={sliceRange}
          onStatusMsg={(msg) => {
            setEditMsg(msg)
            setTimeout(() => setEditMsg(null), 4000)
          }}
        />
      )}

      {/* ICU Synchronized Multi-Lane Telemetry + Live 1Hz Slice */}
      <div className={activeTab === 'timeline' ? 'grid grid-cols-1 gap-4 lg:grid-cols-12' : 'hidden'}>
        <div className="rounded-xl border border-slate-800/80 bg-[#0f131b] p-4 lg:col-span-9">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            {/* Lane Toggle Pills */}
            <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
              <SlidersHorizontal className="h-3.5 w-3.5 text-cyan-400 mr-1" />
              {(
                [
                  { k: 'power', label: '功率', color: 'cyan' },
                  { k: 'wprime', label: "W' Bal", color: 'violet' },
                  { k: 'hr', label: '心率', color: 'rose' },
                  { k: 'cadence', label: '踏频', color: 'amber' },
                  { k: 'altitude', label: '海拔', color: 'slate' },
                ] as const
              ).map((t) => {
                const on = lanes[t.k]
                return (
                  <button
                    key={t.k}
                    onClick={() => setLanes((prev) => ({ ...prev, [t.k]: !prev[t.k] }))}
                    className={`rounded-full px-2.5 py-0.5 border transition ${
                      on
                        ? 'border-cyan-500/40 bg-cyan-500/15 text-cyan-200'
                        : 'border-slate-800 bg-[#090b10] text-slate-500 hover:text-slate-300'
                    }`}
                  >
                    {t.label}
                  </button>
                )
              })}
            </div>

            {/* Axis & Smoothing Controls */}
            <div className="flex items-center gap-3 text-[11px]">
              <div className="flex rounded-md border border-slate-800 bg-[#090b10] p-0.5">
                <button
                  onClick={() => setXAxisMode('time')}
                  className={`rounded px-2 py-0.5 ${xAxisMode === 'time' ? 'bg-slate-800 text-white' : 'text-slate-400'}`}
                >
                  时间轴
                </button>
                <button
                  onClick={() => setXAxisMode('distance')}
                  className={`rounded px-2 py-0.5 ${xAxisMode === 'distance' ? 'bg-slate-800 text-white' : 'text-slate-400'}`}
                >
                  距离轴
                </button>
              </div>
              <button
                type="button"
                onClick={() => setHidePauses((v) => !v)}
                title={hidePauses ? '当前已折叠停表断点并平滑桥接掉点（Intervals.icu 模式）' : '当前显示原始停表空白段'}
                className={`rounded-md border px-2 py-0.5 transition ${
                  hidePauses
                    ? 'border-cyan-500/40 bg-cyan-500/15 text-cyan-300'
                    : 'border-slate-800 bg-[#090b10] text-slate-400 hover:text-slate-200'
                }`}
              >
                {hidePauses ? '连续曲线' : '含停表'}
              </button>
              <div className="flex items-center gap-0.5">
                <span className="text-slate-500 mr-1">平滑:</span>
                {[1, 3, 10, 30].map((v) => (
                  <button
                    key={v}
                    onClick={() => setSmooth(v)}
                    className={`rounded px-1.5 py-0.5 font-mono ${
                      smooth === v ? 'bg-cyan-500/20 text-cyan-300' : 'text-slate-400 hover:bg-slate-800'
                    }`}
                  >
                    {v}s
                  </button>
                ))}
              </div>
            </div>
          </div>
          <div ref={chartElRef} className="h-[440px] w-full" />
        </div>

        {/* Right 3 cols: Live 1Hz Slice */}
        <div className="rounded-xl border border-slate-800/80 bg-[#0f131b] p-4 lg:col-span-3">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-white">1Hz 区间切片分析</span>
            {sliceRange && (
              <button
                onClick={() => {
                  setSliceRange(null)
                  setActiveIntervalIdx(null)
                }}
                className="text-[11px] text-slate-400 hover:text-cyan-300"
              >
                清除选区
              </button>
            )}
          </div>
          {sliceData ? (
            <div className="mt-3 space-y-2 font-mono text-xs tabular-nums">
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
                ['区间踏频', sliceData.avg_cadence ? `${sliceData.avg_cadence} rpm` : '--'],
                ['区间均速', `${sliceData.avg_speed_kph} kph`],
              ].map(([k, v]) => (
                <div key={k} className="flex items-center justify-between border-b border-slate-800/60 pb-1.5">
                  <span className="font-sans text-slate-400">{k}</span>
                  <span className="text-slate-100">{v}</span>
                </div>
              ))}
            </div>
          ) : (
            <div className="mt-10 text-center text-xs text-slate-500 leading-relaxed">
              在左侧多泳道图上水平拖拽框选任意片段，或点击下方「自动间歇表」的任意一行，即可实时查看该区间的 1Hz 精确功率、W/kg、VAM 与心率数据。
            </div>
          )}
        </div>
      </div>

      {/* ICU Auto-Detected Intervals Table */}
      {analysis?.intervals?.length > 0 && (
        <div className="rounded-xl border border-slate-800/80 bg-[#0f131b] p-4">
          <div className="mb-2.5 flex items-center justify-between">
            <span className="flex items-center gap-1.5 text-xs font-semibold text-white">
              <Zap className="h-3.5 w-3.5 text-amber-400" /> 自动检测间歇表 (Intervals) — 点击任意行联动高亮聚焦
            </span>
            <span className="font-mono text-[11px] text-slate-500">共 {analysis.intervals.length} 段</span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-800 text-[10px] uppercase tracking-wider text-slate-400">
                <tr>
                  <th className="py-2 pr-3">段</th>
                  <th className="px-2 py-2">时间范围</th>
                  <th className="px-2 py-2 text-right">时长</th>
                  <th className="px-2 py-2 text-right">均功</th>
                  <th className="px-2 py-2 text-right">NP</th>
                  <th className="px-2 py-2 text-right">%FTP</th>
                  <th className="px-2 py-2 text-right">W/kg</th>
                  <th className="px-2 py-2 text-right">均 / 最大心率</th>
                  <th className="px-2 py-2 text-right">踏频</th>
                  <th className="px-2 py-2 text-right">解耦率</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/50 font-mono tabular-nums">
                {analysis.intervals.map((iv: any) => {
                  const isSel = activeIntervalIdx === iv.index
                  const isWork = iv.type === 'WORK'
                  return (
                    <tr
                      key={iv.index}
                      onClick={() => {
                        setActiveIntervalIdx(iv.index)
                        setSliceRange([iv.start_sec, iv.end_sec])
                      }}
                      className={`cursor-pointer transition ${
                        isSel
                          ? 'bg-cyan-500/15'
                          : isWork
                          ? 'hover:bg-slate-800/40'
                          : 'opacity-65 hover:bg-slate-800/25'
                      }`}
                    >
                      <td className="py-2 pr-3 font-sans">
                        <span
                          className={`inline-block rounded px-1.5 py-0.5 text-[10px] font-medium ${
                            isWork ? 'bg-amber-500/15 text-amber-300' : 'bg-slate-800 text-slate-400'
                          }`}
                        >
                          {iv.label}
                        </span>
                      </td>
                      <td className="px-2 py-2 text-slate-400">
                        {formatClock(iv.start_sec)}–{formatClock(iv.end_sec)}
                      </td>
                      <td className="px-2 py-2 text-right text-slate-200">{formatDuration(iv.duration_sec)}</td>
                      <td className="px-2 py-2 text-right font-semibold text-cyan-300">{iv.avg_power}W</td>
                      <td className="px-2 py-2 text-right text-slate-200">{iv.normalized_power}W</td>
                      <td className="px-2 py-2 text-right text-amber-300">{iv.pct_ftp}%</td>
                      <td className="px-2 py-2 text-right text-emerald-300">{iv.w_per_kg ?? '--'}</td>
                      <td className="px-2 py-2 text-right text-rose-300">
                        {iv.avg_hr ?? '--'} / {iv.max_hr ?? '--'}
                      </td>
                      <td className="px-2 py-2 text-right text-slate-300">{iv.avg_cadence ?? '--'}</td>
                      <td className="px-2 py-2 text-right text-slate-400">
                        {iv.decoupling_pct != null ? `${iv.decoupling_pct}%` : '--'}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Activity MMP vs Historical Best + Power/HR Dual Zones */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <div className="rounded-xl border border-slate-800/80 bg-[#0f131b] p-4 lg:col-span-7">
          <div className="mb-2 flex items-center justify-between">
            <span className="text-xs font-semibold text-white">单次峰值功率曲线 (MMP) vs 历史巅峰</span>
            {prList.length > 0 && (
              <span className="font-mono text-[11px] text-amber-300">
                PR 节点: {prList.slice(0, 6).map((d) => DUR_LABELS[Number(d)] || `${d}s`).join(', ')}
              </span>
            )}
          </div>
          <EChartBox option={mmpOption} height={240} />
        </div>

        {/* Power 7-Zone & HR 5-Zone Dual Distribution */}
        <div className="rounded-xl border border-slate-800/80 bg-[#0f131b] p-4 lg:col-span-5 space-y-4">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-white">功率 7 区间 & 心率 5 区间</span>
            <div className="flex rounded-md border border-slate-800 bg-[#090b10] p-0.5 text-[10px]">
              <button
                onClick={() => setZoneUnit('time')}
                className={`rounded px-2 py-0.5 ${zoneUnit === 'time' ? 'bg-slate-800 text-white' : 'text-slate-400'}`}
              >
                时长
              </button>
              <button
                onClick={() => setZoneUnit('pct')}
                className={`rounded px-2 py-0.5 ${zoneUnit === 'pct' ? 'bg-slate-800 text-white' : 'text-slate-400'}`}
              >
                占比 %
              </button>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <div className="text-[10px] font-medium text-cyan-300">功率区间</div>
              {pLabels.map((lbl, idx) => {
                const sec = pZones[idx] || 0
                const pct = (sec / totalPSec) * 100
                return (
                  <div key={lbl} className="flex items-center gap-1.5 text-[11px] font-mono">
                    <span className="w-5 text-slate-400">{lbl}</span>
                    <div className="h-2.5 flex-1 overflow-hidden rounded bg-slate-800/80">
                      <div className="h-full rounded" style={{ width: `${Math.min(100, pct)}%`, backgroundColor: pColors[idx] }} />
                    </div>
                    <span className="w-12 text-right text-[10px] text-slate-300">
                      {zoneUnit === 'pct' ? `${pct.toFixed(0)}%` : formatDuration(sec)}
                    </span>
                  </div>
                )
              })}
            </div>

            <div className="space-y-1.5">
              <div className="text-[10px] font-medium text-rose-300">心率区间</div>
              {hLabels.map((lbl, idx) => {
                const sec = hZones[idx] || 0
                const pct = (sec / totalHSec) * 100
                return (
                  <div key={lbl} className="flex items-center gap-1.5 text-[11px] font-mono">
                    <span className="w-5 text-slate-400">{lbl}</span>
                    <div className="h-2.5 flex-1 overflow-hidden rounded bg-slate-800/80">
                      <div className="h-full rounded" style={{ width: `${Math.min(100, pct)}%`, backgroundColor: hColors[idx] }} />
                    </div>
                    <span className="w-12 text-right text-[10px] text-slate-300">
                      {zoneUnit === 'pct' ? `${pct.toFixed(0)}%` : formatDuration(sec)}
                    </span>
                  </div>
                )
              })}
            </div>
          </div>
        </div>
      </div>

      {/* Bottom Row: Route Map + Auto-Detected Climbs (visible in timeline & expanded in route tab) */}
      <div className={activeTab === 'timeline' || activeTab === 'route' ? 'grid grid-cols-1 gap-4 lg:grid-cols-12' : 'hidden'}>
        <div className={`rounded-xl border border-slate-800/80 bg-[#0f131b] p-4 ${activeTab === 'route' ? 'lg:col-span-8' : 'lg:col-span-7'}`}>
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-semibold text-white">高德城市肌理轨迹地图</span>
            <div className="flex items-center gap-1 text-[10px]">
              {(
                [
                  { id: 'city-black-gold', label: '黑金' },
                  { id: 'city-nordic', label: '简约灰' },
                  { id: 'gaode-sat', label: '卫星' },
                ] as const
              ).map((s) => (
                <button
                  key={s.id}
                  onClick={() => setSingleMapStyle(s.id)}
                  className={`rounded px-2 py-0.5 ${
                    singleMapStyle === s.id ? 'bg-amber-500/20 text-amber-300' : 'text-slate-400 hover:bg-slate-800'
                  }`}
                >
                  {s.label}
                </button>
              ))}
              <button
                onClick={() => setSingleMapLabels((v) => !v)}
                className={`rounded px-2 py-0.5 ${
                  singleMapLabels ? 'bg-cyan-500/20 text-cyan-300' : 'text-slate-400 hover:bg-slate-800'
                }`}
              >
                {singleMapLabels ? '含标注' : '无字'}
              </button>
            </div>
          </div>
          {singleRouteItems.length ? (
            <div className="overflow-hidden rounded-lg border border-slate-800/70">
              <CompositeRouteMap
                routes={singleRouteItems}
                mapStyle={singleMapStyle}
                showLabels={singleMapLabels}
                renderMode="lines"
                selectedId={detail.id}
                cursorPoint={hoverCoord}
                fitAllRoutes
                compact={activeTab !== 'route'}
                height={activeTab === 'route' ? 460 : 272}
              />
            </div>
          ) : (
            <div className="flex h-64 items-center justify-center rounded-lg bg-[#141923] text-xs text-slate-500">
              无 GPS 轨迹（室内骑行台记录）
            </div>
          )}
        </div>

        <div className={`rounded-xl border border-slate-800/80 bg-[#0f131b] p-4 ${activeTab === 'route' ? 'lg:col-span-4' : 'lg:col-span-5'}`}>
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
                      +{c.elevation_gain_m.toFixed(0)}m · {c.avg_grade_pct}%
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

      {/* Edit & Push to ICU Modal */}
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
    </div>
  )
}
