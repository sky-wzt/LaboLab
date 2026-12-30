import { useEffect, useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type * as echarts from 'echarts'
import { Check, Download, Flame, GitCompare, Save, Trophy } from 'lucide-react'
import { api } from '@/lib/api'
import { formatDuration, toIsoDate } from '@/lib/format'
import { EChartBox } from '@/components/EChartBox'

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

const CURVE_PALETTE = ['#22d3ee', '#10b981', '#f59e0b', '#f43f5e', '#a855f7', '#38bdf8', '#fb923c', '#94a3b8']
const ZONE_COLORS = ['#64748b', '#3b82f6', '#10b981', '#f59e0b', '#f97316', '#f43f5e', '#a855f7']

// =========================================================================
// 1. Multi-Period + Fatigued kJ Power Curves Lab
// =========================================================================
export function PowerCurvesTab() {
  const [preloadKj, setPreloadKj] = useState(0)
  const [scope, setScope] = useState<'all' | 'indoor' | 'outdoor'>('all')
  const [unit, setUnit] = useState<'w' | 'wkg'>('w')
  const [selectedIds, setSelectedIds] = useState<string[]>(['42d', '90d', 'this_year', 'all'])

  const { data, isLoading } = useQuery({
    queryKey: ['power-curves', preloadKj, scope],
    queryFn: () => api.getMultiPeriodPowerCurves(preloadKj, scope),
  })

  const curves: any[] = data?.curves || []
  const durs: number[] = data?.durations || []
  const weightKg = Number(data?.weight_kg || 68)
  const coggan = data?.coggan_profile

  const toggleCurve = (id: string) => {
    setSelectedIds((prev) => (prev.includes(id) ? (prev.length > 1 ? prev.filter((x) => x !== id) : prev) : [...prev, id]))
  }

  const chartOption = useMemo<echarts.EChartsOption>(() => {
    const active = curves.filter((c) => selectedIds.includes(c.id))
    const conv = (v: number | undefined) => {
      if (v == null) return null
      return unit === 'wkg' ? Number((v / weightKg).toFixed(2)) : v
    }
    return {
      backgroundColor: 'transparent',
      tooltip: { trigger: 'axis', backgroundColor: '#0f131b', borderColor: '#1e293b', textStyle: { color: '#e2e8f0', fontSize: 11 } },
      legend: { top: 0, textStyle: { color: '#94a3b8', fontSize: 11 } },
      grid: { left: 48, right: 18, top: 34, bottom: 28 },
      xAxis: {
        type: 'category',
        data: durs.map((d) => DUR_LABELS[d] || `${d}s`),
        axisLabel: { color: '#94a3b8', fontSize: 10 },
      },
      yAxis: {
        type: 'value',
        name: unit === 'wkg' ? 'W/kg' : 'W',
        splitLine: { lineStyle: { color: '#1e293b', type: 'dashed' } },
        axisLabel: { color: '#94a3b8', fontSize: 10 },
      },
      series: active.map((c, idx) => ({
        name: c.label,
        type: 'line',
        smooth: 0.25,
        showSymbol: false,
        lineStyle: { width: idx === 0 ? 2.4 : 1.8, color: CURVE_PALETTE[idx % CURVE_PALETTE.length] },
        itemStyle: { color: CURVE_PALETTE[idx % CURVE_PALETTE.length] },
        data: durs.map((d) => conv(c.mmp?.[String(d)])),
      })),
    }
  }, [curves, selectedIds, durs, unit, weightKg])

  const keyDurs = [5, 15, 30, 60, 180, 300, 600, 1200, 1800, 3600]

  return (
    <div className="space-y-4">
      {/* Controls Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-800/80 bg-[#0f131b] p-3.5">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 rounded-lg border border-slate-800 bg-[#090b10] p-0.5 text-xs">
            <Flame className="ml-1.5 h-3.5 w-3.5 text-amber-400" />
            {[0, 500, 1000, 1500, 2000].map((kj) => (
              <button
                key={kj}
                onClick={() => setPreloadKj(kj)}
                className={`rounded-md px-2 py-1 font-mono text-[11px] ${
                  preloadKj === kj ? 'bg-amber-500/20 text-amber-300' : 'text-slate-400 hover:text-white'
                }`}
              >
                {kj === 0 ? '正常' : `前置 ${kj}kJ`}
              </button>
            ))}
          </div>

          <div className="flex rounded-lg border border-slate-800 bg-[#090b10] p-0.5 text-xs">
            {(
              [
                ['all', '全部'],
                ['outdoor', '户外'],
                ['indoor', '室内'],
              ] as const
            ).map(([k, lbl]) => (
              <button
                key={k}
                onClick={() => setScope(k)}
                className={`rounded-md px-2.5 py-1 ${scope === k ? 'bg-slate-800 text-white' : 'text-slate-400'}`}
              >
                {lbl}
              </button>
            ))}
          </div>
        </div>

        <div className="flex rounded-lg border border-slate-800 bg-[#090b10] p-0.5 text-xs">
          <button
            onClick={() => setUnit('w')}
            className={`rounded-md px-2.5 py-1 ${unit === 'w' ? 'bg-cyan-500/20 text-cyan-300' : 'text-slate-400'}`}
          >
            W
          </button>
          <button
            onClick={() => setUnit('wkg')}
            className={`rounded-md px-2.5 py-1 ${unit === 'wkg' ? 'bg-cyan-500/20 text-cyan-300' : 'text-slate-400'}`}
          >
            W/kg
          </button>
        </div>
      </div>

      {/* Coggan Profile KPI Strip */}
      {coggan && (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-6 font-mono tabular-nums">
          <div className="rounded-xl border border-slate-800/80 bg-[#0f131b] p-3">
            <div className="font-sans text-[10px] text-slate-500">Coggan 分级</div>
            <div className="mt-1 font-sans text-sm font-semibold text-amber-300">{coggan.tier}</div>
          </div>
          <div className="rounded-xl border border-slate-800/80 bg-[#0f131b] p-3">
            <div className="font-sans text-[10px] text-slate-500">MAP (5m)</div>
            <div className="mt-1 text-lg font-semibold text-cyan-300">{coggan.map_w ? `${coggan.map_w}W` : '--'}</div>
          </div>
          <div className="rounded-xl border border-slate-800/80 bg-[#0f131b] p-3">
            <div className="font-sans text-[10px] text-slate-500">估计 VO2max</div>
            <div className="mt-1 text-lg font-semibold text-emerald-300">{coggan.est_vo2max ?? '--'}</div>
          </div>
          <div className="rounded-xl border border-slate-800/80 bg-[#0f131b] p-3">
            <div className="font-sans text-[10px] text-slate-500">TMAP</div>
            <div className="mt-1 text-lg font-semibold text-white">
              {coggan.tmap_sec ? formatDuration(coggan.tmap_sec) : '--'}
            </div>
          </div>
          <div className="rounded-xl border border-slate-800/80 bg-[#0f131b] p-3">
            <div className="font-sans text-[10px] text-slate-500">TTE (阈值耐受)</div>
            <div className="mt-1 text-lg font-semibold text-white">{coggan.tte_min ? `${coggan.tte_min}m` : '--'}</div>
          </div>
          <div className="rounded-xl border border-slate-800/80 bg-[#0f131b] p-3">
            <div className="font-sans text-[10px] text-slate-500">eFTP 分位</div>
            <div className="mt-1 text-lg font-semibold text-violet-300">Top {Math.max(1, Math.round(100 - (coggan.percentiles?.eftp || 0)))}%</div>
          </div>
        </div>
      )}

      {/* Curve Selector Chips + Chart */}
      <div className="rounded-xl border border-slate-800/80 bg-[#0f131b] p-4 space-y-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {curves.map((c, idx) => {
            const on = selectedIds.includes(c.id)
            return (
              <button
                key={c.id}
                onClick={() => toggleCurve(c.id)}
                className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] transition ${
                  on
                    ? 'border-cyan-500/40 bg-cyan-500/15 text-white'
                    : 'border-slate-800 bg-[#090b10] text-slate-500 hover:text-slate-300'
                }`}
              >
                <span
                  className="h-2 w-2 rounded-full"
                  style={{ backgroundColor: CURVE_PALETTE[idx % CURVE_PALETTE.length], opacity: on ? 1 : 0.35 }}
                />
                <span>{c.label}</span>
                <span className="font-mono text-[10px] text-slate-400">({c.activity_count})</span>
              </button>
            )
          })}
        </div>

        {isLoading ? (
          <div className="flex h-72 items-center justify-center text-xs text-slate-400">计算中...</div>
        ) : (
          <EChartBox option={chartOption} height={310} />
        )}
      </div>

      {/* Best Efforts Matrix */}
      <div className="rounded-xl border border-slate-800/80 bg-[#0f131b] p-4 overflow-x-auto">
        <div className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-white">
          <Trophy className="h-3.5 w-3.5 text-amber-400" /> 多周期最佳成绩对照 ({unit === 'wkg' ? 'W/kg' : 'W'})
        </div>
        <table className="w-full text-left text-xs font-mono tabular-nums">
          <thead className="border-b border-slate-800 text-[10px] text-slate-400">
            <tr>
              <th className="py-2 pr-3 font-sans">周期</th>
              <th className="px-2 py-2 text-right">eFTP</th>
              {keyDurs.map((d) => (
                <th key={d} className="px-2 py-2 text-right">
                  {DUR_LABELS[d]}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-800/50">
            {curves
              .filter((c) => selectedIds.includes(c.id))
              .map((c) => (
                <tr key={c.id} className="hover:bg-slate-800/30">
                  <td className="py-2 pr-3 font-sans font-medium text-slate-200">{c.label}</td>
                  <td className="px-2 py-2 text-right text-amber-300">{c.eftp ? `${c.eftp}W` : '--'}</td>
                  {keyDurs.map((d) => {
                    const v = c.mmp?.[String(d)]
                    return (
                      <td key={d} className="px-2 py-2 text-right text-slate-300">
                        {v != null ? (unit === 'wkg' ? (v / weightKg).toFixed(2) : Math.round(v)) : '--'}
                      </td>
                    )
                  })}
                </tr>
              ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}

// =========================================================================
// 2. Daily Subjective Wellness Check-In Bar (with optional ICU push)
// =========================================================================
export function WellnessCheckinCard({ latest }: { latest?: any }) {
  const qc = useQueryClient()
  const [day, setDay] = useState(() => toIsoDate(new Date()))
  const [weightKg, setWeightKg] = useState('')
  const [rhr, setRhr] = useState('')
  const [hrv, setHrv] = useState('')
  const [fatigue, setFatigue] = useState<number>(2)
  const [soreness, setSoreness] = useState<number>(2)
  const [mood, setMood] = useState<number>(2)
  const [notes, setNotes] = useState('')
  const [pushIcu, setPushIcu] = useState(false)
  const [msg, setMsg] = useState<string | null>(null)

  useEffect(() => {
    if (latest) {
      if (latest.weight_kg && !weightKg) setWeightKg(String(latest.weight_kg))
      if (latest.resting_hr && !rhr) setRhr(String(latest.resting_hr))
      if (latest.hrv_ms && !hrv) setHrv(String(latest.hrv_ms))
    }
  }, [latest])

  const saveMut = useMutation({
    mutationFn: () =>
      api.saveWellnessCheckin(day, {
        weight_kg: weightKg ? Number(weightKg) : undefined,
        resting_hr: rhr ? Number(rhr) : undefined,
        hrv_ms: hrv ? Number(hrv) : undefined,
        fatigue,
        soreness,
        mood,
        notes: notes.trim() || undefined,
        push_icu: pushIcu,
      }),
    onSuccess: (r) => {
      qc.invalidateQueries({ queryKey: ['fitness-wellness'] })
      qc.invalidateQueries({ queryKey: ['calendar'] })
      setMsg(r.icu_sync === 'synced' ? '已保存并同步到 Intervals.icu' : '今日状态已保存')
      setTimeout(() => setMsg(null), 3500)
    },
    onError: (e: any) => setMsg(`保存失败：${e.message}`),
  })

  return (
    <div className="rounded-xl border border-slate-800/80 bg-[#0f131b] p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs font-semibold text-white">每日主观恢复打卡</span>
        <div className="flex items-center gap-2 text-xs">
          <input
            type="date"
            value={day}
            onChange={(e) => setDay(e.target.value)}
            className="rounded-md border border-slate-700 bg-[#090b10] px-2 py-1 font-mono text-[11px] text-white"
          />
          <label className="inline-flex cursor-pointer items-center gap-1 text-[11px] text-slate-400">
            <input type="checkbox" checked={pushIcu} onChange={(e) => setPushIcu(e.target.checked)} />
            回写 ICU
          </label>
          <button
            disabled={saveMut.isPending}
            onClick={() => saveMut.mutate()}
            className="inline-flex items-center gap-1 rounded-lg bg-emerald-500 px-3 py-1 text-xs font-semibold text-slate-950 hover:bg-emerald-400"
          >
            <Save className="h-3.5 w-3.5" /> 保存
          </button>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4 lg:grid-cols-7 text-xs">
        <label className="text-[11px] text-slate-400">
          体重 kg
          <input
            type="number"
            step="0.1"
            value={weightKg}
            onChange={(e) => setWeightKg(e.target.value)}
            className="mt-1 w-full rounded-md border border-slate-700 bg-[#090b10] px-2 py-1 font-mono text-white"
          />
        </label>
        <label className="text-[11px] text-slate-400">
          静息心率
          <input
            type="number"
            value={rhr}
            onChange={(e) => setRhr(e.target.value)}
            className="mt-1 w-full rounded-md border border-slate-700 bg-[#090b10] px-2 py-1 font-mono text-white"
          />
        </label>
        <label className="text-[11px] text-slate-400">
          HRV (ms)
          <input
            type="number"
            step="0.1"
            value={hrv}
            onChange={(e) => setHrv(e.target.value)}
            className="mt-1 w-full rounded-md border border-slate-700 bg-[#090b10] px-2 py-1 font-mono text-white"
          />
        </label>
        {(
          [
            ['疲劳 (1低-4高)', fatigue, setFatigue],
            ['酸痛 (1低-4高)', soreness, setSoreness],
            ['心情 (1佳-4差)', mood, setMood],
          ] as const
        ).map(([lbl, val, setter]) => (
          <div key={lbl} className="text-[11px] text-slate-400">
            <div>{lbl}</div>
            <div className="mt-1 grid grid-cols-4 gap-1">
              {[1, 2, 3, 4].map((n) => (
                <button
                  key={n}
                  type="button"
                  onClick={() => setter(n)}
                  className={`rounded py-1 font-mono text-[11px] ${
                    val === n ? 'bg-cyan-500/25 text-cyan-200 ring-1 ring-cyan-500/50' : 'bg-[#090b10] text-slate-500'
                  }`}
                >
                  {n}
                </button>
              ))}
            </div>
          </div>
        ))}
        <label className="text-[11px] text-slate-400">
          备注
          <input
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="睡眠/腿感..."
            className="mt-1 w-full rounded-md border border-slate-700 bg-[#090b10] px-2 py-1 text-white"
          />
        </label>
      </div>
      {msg && <div className="text-xs text-emerald-300">{msg}</div>}
    </div>
  )
}

// =========================================================================
// 3. Totals & Multi-Mode Compare Tab (Period Compare + 2-4 Activity Overlay)
// =========================================================================
export function TotalsAndCompareTab({ initialCompareIds }: { initialCompareIds?: number[] }) {
  const [sub, setSub] = useState<'totals' | 'periods' | 'activities'>(
    initialCompareIds && initialCompareIds.length > 0 ? 'activities' : 'totals'
  )

  // Totals state
  const year = new Date().getFullYear()
  const [tStart, setTStart] = useState(`${year}-01-01`)
  const [tEnd, setTEnd] = useState(toIsoDate(new Date()))
  const [tScope, setTScope] = useState<'all' | 'indoor' | 'outdoor'>('all')

  const { data: totals } = useQuery({
    queryKey: ['analytics-totals', tStart, tEnd, tScope],
    queryFn: () => api.getTotals({ start: tStart, end: tEnd, scope: tScope }),
    enabled: sub === 'totals',
  })

  // Period Compare state
  const [pAStart, setPAStart] = useState(`${year}-01-01`)
  const [pAEnd, setPAEnd] = useState(toIsoDate(new Date()))
  const [pBStart, setPBStart] = useState(`${year - 1}-01-01`)
  const [pBEnd, setPBEnd] = useState(`${year - 1}-${toIsoDate(new Date()).slice(5)}`)
  const [pMetric, setPMetric] = useState<'cum_distance_km' | 'cum_tss' | 'cum_hours'>('cum_distance_km')

  const { data: pCmp } = useQuery({
    queryKey: ['compare-periods', pAStart, pAEnd, pBStart, pBEnd],
    queryFn: () =>
      api.comparePeriods({
        start_a: pAStart,
        end_a: pAEnd,
        start_b: pBStart,
        end_b: pBEnd,
        label_a: `${pAStart.slice(0, 4)} 周期 A`,
        label_b: `${pBStart.slice(0, 4)} 周期 B`,
      }),
    enabled: sub === 'periods',
  })

  // Activity Overlay Compare state
  const [pickedIds, setPickedIds] = useState<number[]>(initialCompareIds || [])
  const [actAxis, setActAxis] = useState<'time' | 'distance'>('time')
  const [actStream, setActStream] = useState<'power' | 'heart_rate' | 'speed_kph' | 'altitude'>('power')

  const { data: actListData } = useQuery({
    queryKey: ['compare-act-picker'],
    queryFn: () => api.listActivities({ sport_type: 'cycling' }),
    enabled: sub === 'activities',
  })

  const { data: actCmp } = useQuery({
    queryKey: ['compare-activities', pickedIds.join(','), actAxis],
    queryFn: () => api.compareActivities(pickedIds, actAxis),
    enabled: sub === 'activities' && pickedIds.length >= 2,
  })

  const periodOption = useMemo<echarts.EChartsOption>(() => {
    if (!pCmp) return {}
    const a: number[] = pCmp.period_a?.[pMetric] || []
    const b: number[] = pCmp.period_b?.[pMetric] || []
    const len = Math.max(a.length, b.length)
    return {
      backgroundColor: 'transparent',
      tooltip: { trigger: 'axis', backgroundColor: '#0f131b', borderColor: '#1e293b', textStyle: { color: '#e2e8f0', fontSize: 11 } },
      legend: { top: 0, textStyle: { color: '#94a3b8', fontSize: 11 } },
      grid: { left: 48, right: 16, top: 32, bottom: 26 },
      xAxis: { type: 'category', data: Array.from({ length: len }, (_, i) => `D${i + 1}`), axisLabel: { color: '#64748b', fontSize: 10 } },
      yAxis: { type: 'value', splitLine: { lineStyle: { color: '#1e293b', type: 'dashed' } }, axisLabel: { color: '#94a3b8', fontSize: 10 } },
      series: [
        { name: pCmp.period_a.label, type: 'line', showSymbol: false, lineStyle: { width: 2.2, color: '#22d3ee' }, data: a },
        { name: pCmp.period_b.label, type: 'line', showSymbol: false, lineStyle: { width: 1.8, type: 'dashed', color: '#f59e0b' }, data: b },
      ],
    }
  }, [pCmp, pMetric])

  const pwrHrOption = useMemo<echarts.EChartsOption>(() => {
    if (!pCmp) return {}
    const pa = (pCmp.period_a?.power_vs_hr || []).map((x: any) => [x.hr, x.power])
    const pb = (pCmp.period_b?.power_vs_hr || []).map((x: any) => [x.hr, x.power])
    return {
      backgroundColor: 'transparent',
      tooltip: { trigger: 'item', backgroundColor: '#0f131b', borderColor: '#1e293b', textStyle: { color: '#e2e8f0', fontSize: 11 } },
      legend: { top: 0, textStyle: { color: '#94a3b8', fontSize: 11 } },
      grid: { left: 46, right: 16, top: 32, bottom: 28 },
      xAxis: { type: 'value', name: 'bpm', scale: true, axisLabel: { color: '#94a3b8', fontSize: 10 }, splitLine: { lineStyle: { color: '#1e293b', type: 'dashed' } } },
      yAxis: { type: 'value', name: 'W', scale: true, axisLabel: { color: '#94a3b8', fontSize: 10 }, splitLine: { lineStyle: { color: '#1e293b', type: 'dashed' } } },
      series: [
        { name: pCmp.period_a.label, type: 'line', smooth: 0.25, lineStyle: { width: 2.2, color: '#22d3ee' }, itemStyle: { color: '#22d3ee' }, data: pa },
        { name: pCmp.period_b.label, type: 'line', smooth: 0.25, lineStyle: { width: 1.8, type: 'dashed', color: '#f59e0b' }, itemStyle: { color: '#f59e0b' }, data: pb },
      ],
    }
  }, [pCmp])

  const overlayOption = useMemo<echarts.EChartsOption>(() => {
    const acts: any[] = actCmp?.activities || []
    return {
      backgroundColor: 'transparent',
      tooltip: { trigger: 'axis', backgroundColor: '#0f131b', borderColor: '#1e293b', textStyle: { color: '#e2e8f0', fontSize: 11 } },
      legend: { top: 0, textStyle: { color: '#94a3b8', fontSize: 11 } },
      grid: { left: 48, right: 16, top: 34, bottom: 30 },
      xAxis: {
        type: 'value',
        name: actAxis === 'distance' ? 'km' : 'min',
        axisLabel: { color: '#94a3b8', fontSize: 10 },
        splitLine: { lineStyle: { color: '#1e293b', type: 'dashed' } },
      },
      yAxis: {
        type: 'value',
        scale: true,
        axisLabel: { color: '#94a3b8', fontSize: 10 },
        splitLine: { lineStyle: { color: '#1e293b', type: 'dashed' } },
      },
      dataZoom: [{ type: 'inside' }],
      series: acts.map((a, idx) => {
        const xs: number[] = a.streams?.x || []
        const ys: (number | null)[] = a.streams?.[actStream] || []
        return {
          name: `${a.date} ${a.title.slice(0, 14)}`,
          type: 'line',
          showSymbol: false,
          connectNulls: true,
          lineStyle: { width: 1.8, color: CURVE_PALETTE[idx % CURVE_PALETTE.length] },
          itemStyle: { color: CURVE_PALETTE[idx % CURVE_PALETTE.length] },
          data: xs.map((x, i) => [x, ys[i]]),
        }
      }),
    }
  }, [actCmp, actAxis, actStream])

  const exportTotalsCsv = () => {
    const rows: any[] = totals?.monthly || []
    if (!rows.length) return
    const head = 'Month,Count,DistanceKm,DurationSec,ElevationM,TSS,AvgSpeedKph,AvgPower,AvgHR,AvgEF,eFTP\n'
    const body = rows
      .map((r) =>
        [r.month, r.count, r.distance_km, r.duration_sec, r.elevation_m, r.tss, r.avg_speed_kph, r.avg_power ?? '', r.avg_hr ?? '', r.avg_ef ?? '', r.eftp ?? ''].join(',')
      )
      .join('\n')
    const blob = new Blob([head + body], { type: 'text/csv;charset=utf-8;' })
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    a.download = `labolab_totals_${tStart}_${tEnd}.csv`
    a.click()
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex rounded-lg border border-slate-800 bg-[#0f131b] p-0.5 text-xs">
          {(
            [
              ['totals', '周期汇总 (Totals)'],
              ['periods', '跨期对比'],
              ['activities', '多活动叠图对比'],
            ] as const
          ).map(([k, lbl]) => (
            <button
              key={k}
              onClick={() => setSub(k)}
              className={`rounded-md px-3 py-1.5 ${sub === k ? 'bg-cyan-500/20 text-cyan-300' : 'text-slate-400 hover:text-white'}`}
            >
              {lbl}
            </button>
          ))}
        </div>
      </div>

      {sub === 'totals' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-800/80 bg-[#0f131b] p-3.5 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              <input type="date" value={tStart} onChange={(e) => setTStart(e.target.value)} className="rounded border border-slate-700 bg-[#090b10] px-2 py-1 font-mono text-white" />
              <span className="text-slate-500">→</span>
              <input type="date" value={tEnd} onChange={(e) => setTEnd(e.target.value)} className="rounded border border-slate-700 bg-[#090b10] px-2 py-1 font-mono text-white" />
              <div className="flex rounded border border-slate-800 bg-[#090b10] p-0.5">
                {(['all', 'outdoor', 'indoor'] as const).map((s) => (
                  <button
                    key={s}
                    onClick={() => setTScope(s)}
                    className={`rounded px-2 py-0.5 ${tScope === s ? 'bg-slate-800 text-white' : 'text-slate-400'}`}
                  >
                    {s === 'all' ? '全部' : s === 'outdoor' ? '户外' : '室内'}
                  </button>
                ))}
              </div>
            </div>
            <button onClick={exportTotalsCsv} className="inline-flex items-center gap-1 rounded-lg border border-slate-700 px-2.5 py-1 text-slate-300 hover:text-white">
              <Download className="h-3.5 w-3.5" /> CSV
            </button>
          </div>

          {totals && (
            <>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-6 font-mono tabular-nums">
                {[
                  ['活动 / 活跃天', `${totals.summary.activity_count} / ${totals.summary.active_days}d`],
                  ['总里程', `${totals.summary.distance_km} km`],
                  ['总时长', formatDuration(totals.summary.duration_sec)],
                  ['累计爬升', `${totals.summary.elevation_m} m`],
                  ['总负荷 TSS', String(Math.round(totals.summary.tss))],
                  ['TID 分布', totals.tid?.polarization_index != null ? `${totals.tid.tid_type} · ${totals.tid.polarization_index}` : totals.tid?.tid_type || '--'],
                ].map(([k, v]) => (
                  <div key={k} className="rounded-xl border border-slate-800/80 bg-[#0f131b] p-3">
                    <div className="font-sans text-[10px] text-slate-500">{k}</div>
                    <div className="mt-1 truncate text-base font-semibold text-white">{v}</div>
                  </div>
                ))}
              </div>

              {/* 7-Zone & 3-Zone Bar */}
              <div className="rounded-xl border border-slate-800/80 bg-[#0f131b] p-4 space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-white">功率区间结构</span>
                  <span className="font-mono text-[11px] text-cyan-300">
                    S1 耐力 {totals.tid?.s1_pct}% · S2 阈值 {totals.tid?.s2_pct}% · S3 高强 {totals.tid?.s3_pct}%
                  </span>
                </div>
                <div className="flex h-3 w-full overflow-hidden rounded-full bg-slate-800">
                  {(() => {
                    const arr: number[] = totals.power_zones_sec || []
                    const tot = Math.max(1, arr.reduce((a, b) => a + b, 0))
                    return arr.map((s, i) =>
                      s > 0 ? <div key={i} title={`Z${i + 1}: ${formatDuration(s)}`} style={{ width: `${(s / tot) * 100}%`, backgroundColor: ZONE_COLORS[i] }} /> : null
                    )
                  })()}
                </div>
              </div>

              {/* Monthly Table with Mean ± SD */}
              <div className="rounded-xl border border-slate-800/80 bg-[#0f131b] p-4 overflow-x-auto">
                <table className="w-full text-left text-xs font-mono tabular-nums">
                  <thead className="border-b border-slate-800 text-[10px] text-slate-400">
                    <tr>
                      <th className="py-2 pr-3 font-sans">月份</th>
                      <th className="px-2 py-2 text-right">次</th>
                      <th className="px-2 py-2 text-right">距离 km</th>
                      <th className="px-2 py-2 text-right">时长</th>
                      <th className="px-2 py-2 text-right">爬升 m</th>
                      <th className="px-2 py-2 text-right">TSS</th>
                      <th className="px-2 py-2 text-right">均功</th>
                      <th className="px-2 py-2 text-right">均心率</th>
                      <th className="px-2 py-2 text-right">EF</th>
                      <th className="px-2 py-2 text-right">eFTP</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/50">
                    {totals.monthly.map((m: any) => (
                      <tr key={m.month} className="hover:bg-slate-800/30">
                        <td className="py-2 pr-3 text-slate-200">{m.month}</td>
                        <td className="px-2 py-2 text-right text-slate-400">{m.count}</td>
                        <td className="px-2 py-2 text-right text-white">{m.distance_km}</td>
                        <td className="px-2 py-2 text-right text-slate-300">{formatDuration(m.duration_sec)}</td>
                        <td className="px-2 py-2 text-right text-emerald-300">{m.elevation_m}</td>
                        <td className="px-2 py-2 text-right text-amber-300">{Math.round(m.tss)}</td>
                        <td className="px-2 py-2 text-right text-cyan-300">{m.avg_power ?? '--'}</td>
                        <td className="px-2 py-2 text-right text-rose-300">{m.avg_hr ?? '--'}</td>
                        <td className="px-2 py-2 text-right text-slate-200">{m.avg_ef ?? '--'}</td>
                        <td className="px-2 py-2 text-right text-violet-300">{m.eftp ? `${m.eftp}W` : '--'}</td>
                      </tr>
                    ))}
                    {totals.monthly_stats && (
                      <tr className="border-t-2 border-slate-700 font-medium text-white">
                        <td className="py-2 pr-3 font-sans font-semibold text-white">月均 ± SD</td>
                        <td className="px-2 py-2 text-right">--</td>
                        <td className="px-2 py-2 text-right">
                          {totals.monthly_stats.distance_km?.mean ?? '--'}±{totals.monthly_stats.distance_km?.sd ?? '--'}
                        </td>
                        <td className="px-2 py-2 text-right">
                          {totals.monthly_stats.duration_sec?.mean ? formatDuration(Math.round(totals.monthly_stats.duration_sec.mean)) : '--'}
                        </td>
                        <td className="px-2 py-2 text-right">{totals.monthly_stats.elevation_m?.mean ?? '--'}</td>
                        <td className="px-2 py-2 text-right">
                          {totals.monthly_stats.tss?.mean ?? '--'}±{totals.monthly_stats.tss?.sd ?? '--'}
                        </td>
                        <td className="px-2 py-2 text-right">{totals.monthly_stats.avg_power?.mean ?? '--'}</td>
                        <td className="px-2 py-2 text-right">{totals.monthly_stats.avg_hr?.mean ?? '--'}</td>
                        <td className="px-2 py-2 text-right">{totals.monthly_stats.avg_ef?.mean ?? '--'}</td>
                        <td className="px-2 py-2 text-right">{totals.monthly_stats.eftp?.mean ?? '--'}</td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>
      )}

      {sub === 'periods' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-800/80 bg-[#0f131b] p-3.5 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-medium text-cyan-300">A:</span>
              <input type="date" value={pAStart} onChange={(e) => setPAStart(e.target.value)} className="rounded border border-slate-700 bg-[#090b10] px-2 py-1 font-mono text-white" />
              <input type="date" value={pAEnd} onChange={(e) => setPAEnd(e.target.value)} className="rounded border border-slate-700 bg-[#090b10] px-2 py-1 font-mono text-white" />
              <span className="ml-2 font-medium text-amber-300">B:</span>
              <input type="date" value={pBStart} onChange={(e) => setPBStart(e.target.value)} className="rounded border border-slate-700 bg-[#090b10] px-2 py-1 font-mono text-white" />
              <input type="date" value={pBEnd} onChange={(e) => setPBEnd(e.target.value)} className="rounded border border-slate-700 bg-[#090b10] px-2 py-1 font-mono text-white" />
            </div>
            <div className="flex rounded border border-slate-800 bg-[#090b10] p-0.5">
              {(
                [
                  ['cum_distance_km', '累计里程'],
                  ['cum_tss', '累计 TSS'],
                  ['cum_hours', '累计时长'],
                ] as const
              ).map(([k, lbl]) => (
                <button
                  key={k}
                  onClick={() => setPMetric(k)}
                  className={`rounded px-2 py-0.5 ${pMetric === k ? 'bg-slate-800 text-white' : 'text-slate-400'}`}
                >
                  {lbl}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <div className="rounded-xl border border-slate-800/80 bg-[#0f131b] p-4">
              <div className="mb-2 text-xs font-semibold text-white">累计进度叠加</div>
              <EChartBox option={periodOption} height={270} />
            </div>
            <div className="rounded-xl border border-slate-800/80 bg-[#0f131b] p-4">
              <div className="mb-2 text-xs font-semibold text-white">功率 vs 心率 效率曲线对比</div>
              <EChartBox option={pwrHrOption} height={270} />
            </div>
          </div>
        </div>
      )}

      {sub === 'activities' && (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
          <div className="rounded-xl border border-slate-800/80 bg-[#0f131b] p-3.5 lg:col-span-4 space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="inline-flex items-center gap-1.5 font-semibold text-white">
                <GitCompare className="h-3.5 w-3.5 text-cyan-400" /> 选择 2–4 条活动 ({pickedIds.length}/4)
              </span>
              {pickedIds.length > 0 && (
                <button onClick={() => setPickedIds([])} className="text-[11px] text-slate-400 hover:text-white">
                  清空
                </button>
              )}
            </div>
            <div className="max-h-96 space-y-1 overflow-y-auto pr-1">
              {(actListData?.activities || []).slice(0, 60).map((a) => {
                const on = pickedIds.includes(a.id)
                return (
                  <button
                    key={a.id}
                    onClick={() =>
                      setPickedIds((prev) =>
                        prev.includes(a.id) ? prev.filter((x) => x !== a.id) : prev.length < 4 ? [...prev, a.id] : prev
                      )
                    }
                    className={`flex w-full items-center justify-between rounded-lg border px-2.5 py-2 text-left text-xs transition ${
                      on ? 'border-cyan-500/50 bg-cyan-500/15 text-white' : 'border-slate-800/70 bg-[#090b10] text-slate-300 hover:border-slate-700'
                    }`}
                  >
                    <div className="min-w-0 flex-1 pr-2">
                      <div className="truncate font-medium">{a.title}</div>
                      <div className="font-mono text-[10px] text-slate-500">
                        {a.start_time.slice(0, 10)} · {(a.distance_m / 1000).toFixed(1)}km · {a.normalized_power ? `${Math.round(a.normalized_power)}W` : '--'}
                      </div>
                    </div>
                    {on && <Check className="h-3.5 w-3.5 shrink-0 text-cyan-300" />}
                  </button>
                )
              })}
            </div>
          </div>

          <div className="rounded-xl border border-slate-800/80 bg-[#0f131b] p-4 lg:col-span-8 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex rounded border border-slate-800 bg-[#090b10] p-0.5">
                {(
                  [
                    ['power', '功率'],
                    ['heart_rate', '心率'],
                    ['speed_kph', '速度'],
                    ['altitude', '海拔'],
                  ] as const
                ).map(([k, lbl]) => (
                  <button
                    key={k}
                    onClick={() => setActStream(k)}
                    className={`rounded px-2.5 py-1 ${actStream === k ? 'bg-cyan-500/20 text-cyan-300' : 'text-slate-400'}`}
                  >
                    {lbl}
                  </button>
                ))}
              </div>
              <div className="flex rounded border border-slate-800 bg-[#090b10] p-0.5">
                <button onClick={() => setActAxis('time')} className={`rounded px-2.5 py-1 ${actAxis === 'time' ? 'bg-slate-800 text-white' : 'text-slate-400'}`}>
                  时间对齐
                </button>
                <button onClick={() => setActAxis('distance')} className={`rounded px-2.5 py-1 ${actAxis === 'distance' ? 'bg-slate-800 text-white' : 'text-slate-400'}`}>
                  距离对齐
                </button>
              </div>
            </div>

            {pickedIds.length < 2 ? (
              <div className="flex h-72 items-center justify-center text-xs text-slate-500">
                在左侧勾选 2–4 条活动进行 1Hz 曲线叠图对比
              </div>
            ) : (
              <>
                <EChartBox option={overlayOption} height={290} />
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs font-mono tabular-nums">
                    <thead className="border-b border-slate-800 text-[10px] text-slate-400">
                      <tr>
                        <th className="py-1.5 font-sans">活动</th>
                        <th className="px-2 py-1.5 text-right">距离</th>
                        <th className="px-2 py-1.5 text-right">时长</th>
                        <th className="px-2 py-1.5 text-right">NP</th>
                        <th className="px-2 py-1.5 text-right">均心率</th>
                        <th className="px-2 py-1.5 text-right">EF</th>
                        <th className="px-2 py-1.5 text-right">TSS</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/50">
                      {(actCmp?.activities || []).map((a: any, idx: number) => (
                        <tr key={a.id}>
                          <td className="py-1.5 font-sans text-slate-200">
                            <span className="mr-1.5 inline-block h-2 w-2 rounded-full" style={{ backgroundColor: CURVE_PALETTE[idx % CURVE_PALETTE.length] }} />
                            {a.date} {a.title}
                          </td>
                          <td className="px-2 py-1.5 text-right">{a.distance_km}km</td>
                          <td className="px-2 py-1.5 text-right">{formatDuration(a.moving_time_sec)}</td>
                          <td className="px-2 py-1.5 text-right text-cyan-300">{a.normalized_power ?? '--'}W</td>
                          <td className="px-2 py-1.5 text-right text-rose-300">{a.avg_hr ?? '--'}</td>
                          <td className="px-2 py-1.5 text-right text-emerald-300">{a.ef ?? '--'}</td>
                          <td className="px-2 py-1.5 text-right text-amber-300">{a.tss ?? '--'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
