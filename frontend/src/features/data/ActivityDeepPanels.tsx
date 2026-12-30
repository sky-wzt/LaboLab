import { useMemo, useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useNavigate } from 'react-router-dom'
import type * as echarts from 'echarts'
import {
  Download,
  GitCompare,
  Layers,
  RotateCcw,
  Save,
  Scissors,
  Sparkles,
  Trash2,
  Wand2,
} from 'lucide-react'
import { api } from '@/lib/api'
import { formatClock, formatDuration } from '@/lib/format'
import { EChartBox } from '@/components/EChartBox'

const ZONE_COLORS = ['#64748b', '#3b82f6', '#10b981', '#f59e0b', '#f97316', '#f43f5e', '#a855f7']

interface DeepPanelsProps {
  activityId: number
  activityTitle: string
  analysis: any
  sliceRange: [number, number] | null
  activeIntervalIdx: number | null
  excludeWarmup: number
  onChangeExcludeWarmup: (v: number) => void
  onSelectInterval: (idx: number, startSec: number, endSec: number) => void
  onStatusMsg: (msg: string) => void
}

export function ExtendedMetricsRibbon({ ext, decoupling }: { ext: any; decoupling: any }) {
  if (!ext || Object.keys(ext).length === 0) return null
  const items = [
    { label: '滑行占比', val: ext.coasting_pct != null ? `${ext.coasting_pct}%` : '--' },
    { label: '>FTP 做功', val: ext.joules_above_ftp_kj != null ? `${ext.joules_above_ftp_kj} kJ` : '--' },
    { label: '碳水估算', val: ext.carbs_used_g != null ? `${ext.carbs_used_g} g` : '--' },
    { label: 'HRRc 恢复', val: ext.hrrc != null ? `${ext.hrrc} bpm` : '--' },
    { label: "W' 消耗", val: ext.w_prime_drop_pct != null ? `-${ext.w_prime_drop_pct}%` : '--' },
    { label: 'TID 分布', val: ext.tid_type || '--' },
    { label: '极化指数', val: ext.polarization_index != null ? String(ext.polarization_index) : '--' },
    { label: '心率滞后', val: decoupling?.available ? `${decoupling.hr_lag_sec}s` : '--' },
    {
      label: decoupling?.ref_hr ? `@${decoupling.ref_hr}bpm` : '参考功率',
      val: decoupling?.power_at_ref_hr ? `${decoupling.power_at_ref_hr}W` : '--',
    },
  ]
  return (
    <div className="grid grid-cols-3 gap-2 sm:grid-cols-5 lg:grid-cols-9">
      {items.map((it) => (
        <div key={it.label} className="rounded-lg border border-slate-800/70 bg-[#0f131b] px-2.5 py-1.5">
          <div className="text-[10px] text-slate-500">{it.label}</div>
          <div className="mt-0.5 font-mono text-xs font-semibold text-slate-200 tabular-nums">{it.val}</div>
        </div>
      ))}
    </div>
  )
}

export function PowerDeepTab({
  analysis,
  excludeWarmup,
  onChangeExcludeWarmup,
}: {
  analysis: any
  excludeWarmup: number
  onChangeExcludeWarmup: (v: number) => void
}) {
  const histOption = useMemo<echarts.EChartsOption>(() => {
    const bins: any[] = analysis?.power_histogram || []
    return {
      backgroundColor: 'transparent',
      tooltip: {
        trigger: 'axis',
        backgroundColor: '#0f131b',
        borderColor: '#1e293b',
        textStyle: { color: '#e2e8f0', fontSize: 11 },
        formatter: (params: any) => {
          const p = Array.isArray(params) ? params[0] : params
          const row = bins[p.dataIndex]
          return row ? `${row.label} W<br/>${formatDuration(row.seconds)} (${row.pct}%)` : ''
        },
      },
      grid: { left: 42, right: 16, top: 18, bottom: 28 },
      xAxis: {
        type: 'category',
        data: bins.map((b) => b.min_w),
        axisLabel: { color: '#64748b', fontSize: 10 },
        axisLine: { lineStyle: { color: '#334155' } },
      },
      yAxis: {
        type: 'value',
        axisLabel: { color: '#64748b', fontSize: 10, formatter: '{value}%' },
        splitLine: { lineStyle: { color: '#1e293b', type: 'dashed' } },
      },
      series: [
        {
          type: 'bar',
          barCategoryGap: '8%',
          data: bins.map((b) => ({
            value: b.pct,
            itemStyle: { color: ZONE_COLORS[Math.min(6, Math.max(0, (b.zone || 1) - 1))], borderRadius: [2, 2, 0, 0] },
          })),
        },
      ],
    }
  }, [analysis?.power_histogram])

  const decOption = useMemo<echarts.EChartsOption>(() => {
    const dec = analysis?.decoupling_detail
    const h1 = (dec?.first_half || []).map((p: any) => [p.hr, p.power, p.minute])
    const h2 = (dec?.second_half || []).map((p: any) => [p.hr, p.power, p.minute])
    return {
      backgroundColor: 'transparent',
      tooltip: {
        trigger: 'item',
        backgroundColor: '#0f131b',
        borderColor: '#1e293b',
        textStyle: { color: '#e2e8f0', fontSize: 11 },
        formatter: (p: any) => `${p.seriesName} · 第${p.value[2]}分<br/>${p.value[1]}W @ ${p.value[0]}bpm`,
      },
      legend: { top: 0, textStyle: { color: '#94a3b8', fontSize: 11 } },
      grid: { left: 46, right: 16, top: 30, bottom: 28 },
      xAxis: {
        type: 'value',
        name: 'bpm',
        scale: true,
        axisLabel: { color: '#64748b', fontSize: 10 },
        splitLine: { lineStyle: { color: '#1e293b', type: 'dashed' } },
      },
      yAxis: {
        type: 'value',
        name: 'W',
        scale: true,
        axisLabel: { color: '#64748b', fontSize: 10 },
        splitLine: { lineStyle: { color: '#1e293b', type: 'dashed' } },
      },
      series: [
        { name: '前半程', type: 'scatter', symbolSize: 6, itemStyle: { color: 'rgba(34,211,238,0.8)' }, data: h1 },
        { name: '后半程', type: 'scatter', symbolSize: 6, itemStyle: { color: 'rgba(244,63,94,0.8)' }, data: h2 },
      ],
    }
  }, [analysis?.decoupling_detail])

  const quadOption = useMemo<echarts.EChartsOption>(() => {
    const q = analysis?.quadrant
    const pts: any[] = q?.points || []
    return {
      backgroundColor: 'transparent',
      tooltip: {
        trigger: 'item',
        backgroundColor: '#0f131b',
        borderColor: '#1e293b',
        textStyle: { color: '#e2e8f0', fontSize: 11 },
        formatter: (p: any) => `${p.value[2]}W · ${p.value[3]}rpm<br/>CPV ${p.value[0]} m/s · AEPF ${p.value[1]} N`,
      },
      grid: { left: 48, right: 18, top: 20, bottom: 32 },
      xAxis: {
        type: 'value',
        name: 'CPV (m/s)',
        nameLocation: 'middle',
        nameGap: 20,
        scale: true,
        axisLabel: { color: '#64748b', fontSize: 10 },
        splitLine: { lineStyle: { color: '#1e293b', type: 'dashed' } },
      },
      yAxis: {
        type: 'value',
        name: 'AEPF (N)',
        scale: true,
        axisLabel: { color: '#64748b', fontSize: 10 },
        splitLine: { lineStyle: { color: '#1e293b', type: 'dashed' } },
      },
      series: [
        {
          type: 'scatter',
          symbolSize: 5,
          itemStyle: { color: 'rgba(251,146,60,0.65)' },
          data: pts,
          markLine: q?.available
            ? {
                silent: true,
                symbol: 'none',
                lineStyle: { color: '#22d3ee', type: 'dashed', width: 1.4 },
                data: [{ xAxis: q.ref_cpv }, { yAxis: q.ref_aepf }],
              }
            : undefined,
        },
      ],
    }
  }, [analysis?.quadrant])

  const dec = analysis?.decoupling_detail
  const quad = analysis?.quadrant

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <div className="rounded-xl border border-slate-800/80 bg-[#0f131b] p-4 lg:col-span-6">
          <div className="mb-2 flex items-center justify-between">
            <span className="text-xs font-semibold text-white">功率分布直方图 (10W)</span>
          </div>
          {analysis?.power_histogram?.length ? (
            <EChartBox option={histOption} height={240} />
          ) : (
            <div className="flex h-60 items-center justify-center text-xs text-slate-500">无功率数据</div>
          )}
        </div>

        <div className="rounded-xl border border-slate-800/80 bg-[#0f131b] p-4 lg:col-span-6">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-semibold text-white">有氧解耦 · 前后半程功率/心率</span>
            <div className="flex items-center gap-2 text-[11px] font-mono">
              {dec?.available && (
                <span className="rounded bg-rose-500/15 px-2 py-0.5 text-rose-300">
                  Pa:Hr {dec.decoupling_pct ?? '--'}% · EF {dec.ef_first ?? '--'}→{dec.ef_second ?? '--'}
                </span>
              )}
              <div className="flex rounded border border-slate-800 bg-[#090b10] p-0.5 text-[10px]">
                {[0, 0.05, 0.1, 0.15].map((v) => (
                  <button
                    key={v}
                    onClick={() => onChangeExcludeWarmup(v)}
                    className={`rounded px-1.5 py-0.5 ${
                      excludeWarmup === v ? 'bg-cyan-500/20 text-cyan-300' : 'text-slate-400'
                    }`}
                  >
                    去头尾 {Math.round(v * 100)}%
                  </button>
                ))}
              </div>
            </div>
          </div>
          {dec?.available ? (
            <EChartBox option={decOption} height={240} />
          ) : (
            <div className="flex h-60 items-center justify-center text-xs text-slate-500">需功率与心率持续 ≥ 6 分钟</div>
          )}
        </div>
      </div>

      <div className="rounded-xl border border-slate-800/80 bg-[#0f131b] p-4">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs font-semibold text-white">象限分析 (Quadrant Analysis · 踏板力 vs 踏板速度)</span>
          {quad?.available && (
            <div className="flex flex-wrap gap-2 font-mono text-[11px]">
              <span className="rounded bg-rose-500/15 px-2 py-0.5 text-rose-300">Q1 高力高频 {quad.quadrants.q1}%</span>
              <span className="rounded bg-amber-500/15 px-2 py-0.5 text-amber-300">Q2 高力低频 {quad.quadrants.q2}%</span>
              <span className="rounded bg-slate-800 px-2 py-0.5 text-slate-300">Q3 低力低频 {quad.quadrants.q3}%</span>
              <span className="rounded bg-cyan-500/15 px-2 py-0.5 text-cyan-300">Q4 低力高频 {quad.quadrants.q4}%</span>
            </div>
          )}
        </div>
        {quad?.available ? (
          <EChartBox option={quadOption} height={270} />
        ) : (
          <div className="flex h-60 items-center justify-center text-xs text-slate-500">需同时具备功率与踏频数据</div>
        )}
      </div>
    </div>
  )
}

export function HrDeepTab({ analysis }: { analysis: any }) {
  const hrHistOption = useMemo<echarts.EChartsOption>(() => {
    const bins: any[] = analysis?.hr_histogram || []
    const colors = ['#64748b', '#38bdf8', '#10b981', '#f59e0b', '#f43f5e']
    return {
      backgroundColor: 'transparent',
      tooltip: {
        trigger: 'axis',
        backgroundColor: '#0f131b',
        borderColor: '#1e293b',
        textStyle: { color: '#e2e8f0', fontSize: 11 },
        formatter: (params: any) => {
          const p = Array.isArray(params) ? params[0] : params
          const r = bins[p.dataIndex]
          return r ? `${r.label} bpm<br/>${formatDuration(r.seconds)} (${r.pct}%)` : ''
        },
      },
      grid: { left: 42, right: 16, top: 18, bottom: 28 },
      xAxis: {
        type: 'category',
        data: bins.map((b) => b.min_hr),
        axisLabel: { color: '#64748b', fontSize: 10 },
        axisLine: { lineStyle: { color: '#334155' } },
      },
      yAxis: {
        type: 'value',
        axisLabel: { color: '#64748b', fontSize: 10, formatter: '{value}%' },
        splitLine: { lineStyle: { color: '#1e293b', type: 'dashed' } },
      },
      series: [
        {
          type: 'bar',
          barCategoryGap: '8%',
          data: bins.map((b) => ({
            value: b.pct,
            itemStyle: { color: colors[Math.min(4, Math.max(0, (b.zone || 1) - 1))], borderRadius: [2, 2, 0, 0] },
          })),
        },
      ],
    }
  }, [analysis?.hr_histogram])

  const cumHrOption = useMemo<echarts.EChartsOption>(() => {
    const pts: any[] = analysis?.cumulative_hr || []
    return {
      backgroundColor: 'transparent',
      tooltip: {
        trigger: 'axis',
        backgroundColor: '#0f131b',
        borderColor: '#1e293b',
        textStyle: { color: '#e2e8f0', fontSize: 11 },
        formatter: (params: any) => {
          const p = Array.isArray(params) ? params[0] : params
          const r = pts[p.dataIndex]
          return r ? `≥ ${r.hr} bpm<br/>累计 ${formatDuration(r.seconds)} (${r.minutes} min)` : ''
        },
      },
      grid: { left: 48, right: 16, top: 18, bottom: 28 },
      xAxis: {
        type: 'category',
        data: pts.map((x) => x.hr),
        axisLabel: { color: '#64748b', fontSize: 10 },
        axisLine: { lineStyle: { color: '#334155' } },
      },
      yAxis: {
        type: 'value',
        name: 'min',
        axisLabel: { color: '#64748b', fontSize: 10 },
        splitLine: { lineStyle: { color: '#1e293b', type: 'dashed' } },
      },
      series: [
        {
          type: 'line',
          smooth: 0.2,
          showSymbol: false,
          lineStyle: { width: 2.2, color: '#f43f5e' },
          areaStyle: { color: 'rgba(244,63,94,0.16)' },
          data: pts.map((x) => x.minutes),
        },
      ],
    }
  }, [analysis?.cumulative_hr])

  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
      <div className="rounded-xl border border-slate-800/80 bg-[#0f131b] p-4 lg:col-span-6">
        <div className="mb-2 text-xs font-semibold text-white">心率分布直方图 (5 bpm)</div>
        {analysis?.hr_histogram?.length ? (
          <EChartBox option={hrHistOption} height={260} />
        ) : (
          <div className="flex h-64 items-center justify-center text-xs text-slate-500">无心率数据</div>
        )}
      </div>
      <div className="rounded-xl border border-slate-800/80 bg-[#0f131b] p-4 lg:col-span-6">
        <div className="mb-2 text-xs font-semibold text-white">累计心率曲线 (Time ≥ HR · VO2Max 评估)</div>
        {analysis?.cumulative_hr?.length ? (
          <EChartBox option={cumHrOption} height={260} />
        ) : (
          <div className="flex h-64 items-center justify-center text-xs text-slate-500">无心率数据</div>
        )}
      </div>
    </div>
  )
}

export function EditableIntervalsPanel({
  activityId,
  analysis,
  activeIntervalIdx,
  onSelectInterval,
  onStatusMsg,
}: Pick<DeepPanelsProps, 'activityId' | 'analysis' | 'activeIntervalIdx' | 'onSelectInterval' | 'onStatusMsg'>) {
  const qc = useQueryClient()
  const [editing, setEditing] = useState(false)
  const [filter, setFilter] = useState<'all' | 'WORK' | 'RECOVERY'>('all')
  const [draft, setDraft] = useState<any[]>([])

  const saveMut = useMutation({
    mutationFn: (payload: { intervals?: any[]; reset?: boolean }) => api.saveActivityIntervals(activityId, payload),
    onSuccess: (_r, vars) => {
      setEditing(false)
      qc.invalidateQueries({ queryKey: ['activity-analysis', activityId] })
      onStatusMsg(vars.reset ? '已恢复自动检测分段' : '自定义分段已保存')
    },
    onError: (e: any) => onStatusMsg(`保存失败：${e.message}`),
  })

  const rows: any[] = editing ? draft : analysis?.intervals || []
  const visible = rows.filter((r) => filter === 'all' || r.type === filter)

  const startEdit = () => {
    setDraft((analysis?.intervals || []).map((x: any) => ({ ...x })))
    setEditing(true)
  }

  const splitAt = (idxInDraft: number) => {
    const iv = draft[idxInDraft]
    if (!iv || iv.end_sec - iv.start_sec < 20) return
    const mid = Math.floor((iv.start_sec + iv.end_sec) / 2)
    const next = [...draft]
    next.splice(
      idxInDraft,
      1,
      { ...iv, label: `${iv.label} A`, end_sec: mid, duration_sec: mid - iv.start_sec + 1 },
      { ...iv, label: `${iv.label} B`, start_sec: mid + 1, duration_sec: iv.end_sec - mid }
    )
    setDraft(next.map((x, i) => ({ ...x, index: i + 1 })))
  }

  const mergeWithNext = (idxInDraft: number) => {
    if (idxInDraft >= draft.length - 1) return
    const a = draft[idxInDraft]
    const b = draft[idxInDraft + 1]
    const next = [...draft]
    next.splice(idxInDraft, 2, {
      ...a,
      end_sec: b.end_sec,
      duration_sec: b.end_sec - a.start_sec + 1,
    })
    setDraft(next.map((x, i) => ({ ...x, index: i + 1 })))
  }

  const removeAt = (idxInDraft: number) => {
    const next = draft.filter((_, i) => i !== idxInDraft).map((x, i) => ({ ...x, index: i + 1 }))
    setDraft(next)
  }

  const exportCsv = () => {
    const header = 'Index,Type,Label,StartSec,EndSec,DurationSec,AvgPower,NP,PctFTP,Wkg,AvgHR,MaxHR,Cadence\n'
    const lines = rows
      .map((r) =>
        [
          r.index,
          r.type,
          `"${(r.label || '').replace(/"/g, '""')}"`,
          r.start_sec,
          r.end_sec,
          r.duration_sec,
          r.avg_power ?? '',
          r.normalized_power ?? '',
          r.pct_ftp ?? '',
          r.w_per_kg ?? '',
          r.avg_hr ?? '',
          r.max_hr ?? '',
          r.avg_cadence ?? '',
        ].join(',')
      )
      .join('\n')
    const blob = new Blob([header + lines], { type: 'text/csv;charset=utf-8;' })
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    a.download = `activity_${activityId}_intervals.csv`
    a.click()
  }

  return (
    <div className="rounded-xl border border-slate-800/80 bg-[#0f131b] p-4">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="text-xs font-semibold text-white">间歇分段 ({rows.length})</span>
          <div className="flex rounded-md border border-slate-800 bg-[#090b10] p-0.5 text-[10px]">
            {(
              [
                ['all', '全部'],
                ['WORK', '发力'],
                ['RECOVERY', '恢复'],
              ] as const
            ).map(([k, lbl]) => (
              <button
                key={k}
                onClick={() => setFilter(k)}
                className={`rounded px-2 py-0.5 ${filter === k ? 'bg-slate-800 text-white' : 'text-slate-400'}`}
              >
                {lbl}
              </button>
            ))}
          </div>
        </div>
        <div className="flex items-center gap-1.5 text-[11px]">
          {!editing ? (
            <>
              <button
                onClick={startEdit}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-[#090b10] px-2.5 py-1 text-slate-200 hover:border-cyan-400"
              >
                <Scissors className="h-3 w-3 text-cyan-400" /> 编辑分段
              </button>
              {analysis?.is_custom_intervals && (
                <button
                  onClick={() => saveMut.mutate({ reset: true })}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-[#090b10] px-2.5 py-1 text-slate-300 hover:border-amber-400"
                >
                  <RotateCcw className="h-3 w-3" /> 重置自动
                </button>
              )}
              <button
                onClick={exportCsv}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-[#090b10] px-2.5 py-1 text-slate-300 hover:text-white"
              >
                <Download className="h-3 w-3" /> CSV
              </button>
            </>
          ) : (
            <>
              <button
                onClick={() => setEditing(false)}
                className="rounded-lg border border-slate-700 px-2.5 py-1 text-slate-400"
              >
                取消
              </button>
              <button
                disabled={saveMut.isPending}
                onClick={() =>
                  saveMut.mutate({
                    intervals: draft.map((x) => ({
                      type: x.type,
                      label: x.label,
                      start_sec: Number(x.start_sec),
                      end_sec: Number(x.end_sec),
                    })),
                  })
                }
                className="inline-flex items-center gap-1 rounded-lg bg-cyan-500 px-3 py-1 font-semibold text-slate-950"
              >
                <Save className="h-3 w-3" /> 保存
              </button>
            </>
          )}
        </div>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead className="border-b border-slate-800 text-[10px] uppercase tracking-wider text-slate-400">
            <tr>
              <th className="py-2 pr-3">段</th>
              <th className="px-2 py-2">时间</th>
              <th className="px-2 py-2 text-right">时长</th>
              <th className="px-2 py-2 text-right">均功</th>
              <th className="px-2 py-2 text-right">NP</th>
              <th className="px-2 py-2 text-right">%FTP</th>
              <th className="px-2 py-2 text-right">W/kg</th>
              <th className="px-2 py-2 text-right">心率</th>
              <th className="px-2 py-2 text-right">踏频</th>
              {editing && <th className="px-2 py-2 text-right">拆/并/删</th>}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-800/50 font-mono tabular-nums">
            {visible.map((iv: any) => {
              const draftIdx = rows.findIndex((x) => x.index === iv.index)
              const isSel = activeIntervalIdx === iv.index
              const isWork = iv.type === 'WORK'
              return (
                <tr
                  key={`${iv.index}-${iv.start_sec}`}
                  onClick={() => !editing && onSelectInterval(iv.index, iv.start_sec, iv.end_sec)}
                  className={`transition ${
                    editing ? '' : 'cursor-pointer'
                  } ${isSel ? 'bg-cyan-500/15' : isWork ? 'hover:bg-slate-800/40' : 'opacity-70 hover:bg-slate-800/25'}`}
                >
                  <td className="py-2 pr-3 font-sans">
                    {editing ? (
                      <div className="flex items-center gap-1.5">
                        <select
                          value={iv.type}
                          onChange={(e) => {
                            const next = [...draft]
                            next[draftIdx] = { ...next[draftIdx], type: e.target.value }
                            setDraft(next)
                          }}
                          className="rounded border border-slate-700 bg-[#090b10] px-1 py-0.5 text-[10px] text-slate-200"
                        >
                          <option value="WORK">发力</option>
                          <option value="RECOVERY">恢复</option>
                        </select>
                        <input
                          value={iv.label}
                          onChange={(e) => {
                            const next = [...draft]
                            next[draftIdx] = { ...next[draftIdx], label: e.target.value }
                            setDraft(next)
                          }}
                          className="w-24 rounded border border-slate-700 bg-[#090b10] px-1.5 py-0.5 text-[11px] text-white"
                        />
                      </div>
                    ) : (
                      <span
                        className={`inline-block rounded px-1.5 py-0.5 text-[10px] font-medium ${
                          isWork ? 'bg-amber-500/15 text-amber-300' : 'bg-slate-800 text-slate-400'
                        }`}
                      >
                        {iv.label}
                      </span>
                    )}
                  </td>
                  <td className="px-2 py-2 text-slate-400">
                    {formatClock(iv.start_sec)}–{formatClock(iv.end_sec)}
                  </td>
                  <td className="px-2 py-2 text-right text-slate-200">{formatDuration(iv.duration_sec)}</td>
                  <td className="px-2 py-2 text-right font-semibold text-cyan-300">{iv.avg_power ?? '--'}W</td>
                  <td className="px-2 py-2 text-right text-slate-200">{iv.normalized_power ?? '--'}W</td>
                  <td className="px-2 py-2 text-right text-amber-300">{iv.pct_ftp ?? '--'}%</td>
                  <td className="px-2 py-2 text-right text-emerald-300">{iv.w_per_kg ?? '--'}</td>
                  <td className="px-2 py-2 text-right text-rose-300">
                    {iv.avg_hr ?? '--'}/{iv.max_hr ?? '--'}
                  </td>
                  <td className="px-2 py-2 text-right text-slate-300">{iv.avg_cadence ?? '--'}</td>
                  {editing && (
                    <td className="px-2 py-2 text-right">
                      <div className="inline-flex items-center gap-1">
                        <button
                          onClick={() => splitAt(draftIdx)}
                          title="从中间拆分"
                          className="rounded border border-slate-700 px-1.5 py-0.5 text-[10px] text-cyan-300 hover:bg-slate-800"
                        >
                          拆
                        </button>
                        <button
                          onClick={() => mergeWithNext(draftIdx)}
                          disabled={draftIdx >= draft.length - 1}
                          title="与下一段合并"
                          className="rounded border border-slate-700 px-1.5 py-0.5 text-[10px] text-emerald-300 hover:bg-slate-800 disabled:opacity-30"
                        >
                          并
                        </button>
                        <button
                          onClick={() => removeAt(draftIdx)}
                          title="删除"
                          className="rounded border border-slate-700 px-1 py-0.5 text-rose-400 hover:bg-slate-800"
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      </div>
                    </td>
                  )}
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </div>
  )
}

export function ActivityToolsTab({
  activityId,
  activityTitle,
  sliceRange,
  onStatusMsg,
}: Pick<DeepPanelsProps, 'activityId' | 'activityTitle' | 'sliceRange' | 'onStatusMsg'>) {
  const qc = useQueryClient()
  const navigate = useNavigate()
  const [maxPowerCap, setMaxPowerCap] = useState('1400')
  const [maxHrCap, setMaxHrCap] = useState('215')
  const [workoutTitle, setWorkoutTitle] = useState(`提取自: ${activityTitle}`)

  const refreshAll = () => {
    qc.invalidateQueries({ queryKey: ['activity', activityId] })
    qc.invalidateQueries({ queryKey: ['activity-streams', activityId] })
    qc.invalidateQueries({ queryKey: ['activity-analysis', activityId] })
  }

  const cleanMut = useMutation({
    mutationFn: (body: Parameters<typeof api.cleanActivity>[1]) => api.cleanActivity(activityId, body),
    onSuccess: (r) => {
      refreshAll()
      const s = r.stats || {}
      onStatusMsg(
        `清洗完成：修复功率尖峰 ${s.power_spikes_fixed || 0} 点、心率尖峰 ${s.hr_spikes_fixed || 0} 点、屏蔽 ${s.ignored_seconds || 0}s`
      )
    },
    onError: (e: any) => onStatusMsg(`操作失败：${e.message}`),
  })

  const extractMut = useMutation({
    mutationFn: () => api.extractWorkoutFromActivity(activityId, { title: workoutTitle }),
    onSuccess: (r) => {
      qc.invalidateQueries({ queryKey: ['workouts'] })
      onStatusMsg(`已提取课表「${r.title}」(预估 TSS ${r.estimated_tss}) 并存入课表库`)
    },
    onError: (e: any) => onStatusMsg(`提取失败：${e.message}`),
  })

  return (
    <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
      {/* Spike Repair */}
      <div className="rounded-xl border border-slate-800/80 bg-[#0f131b] p-4 space-y-3">
        <div className="flex items-center gap-2 text-xs font-semibold text-white">
          <Wand2 className="h-4 w-4 text-cyan-400" /> 尖峰数据清洗
        </div>
        <div className="grid grid-cols-2 gap-2 text-xs">
          <label className="text-slate-400">
            功率上限 (W)
            <input
              type="number"
              value={maxPowerCap}
              onChange={(e) => setMaxPowerCap(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-700 bg-[#090b10] px-2.5 py-1.5 font-mono text-white"
            />
          </label>
          <label className="text-slate-400">
            心率上限 (bpm)
            <input
              type="number"
              value={maxHrCap}
              onChange={(e) => setMaxHrCap(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-700 bg-[#090b10] px-2.5 py-1.5 font-mono text-white"
            />
          </label>
        </div>
        <div className="flex gap-2">
          <button
            disabled={cleanMut.isPending}
            onClick={() => cleanMut.mutate({ fix_power_spikes: true, max_power_w: Number(maxPowerCap) || 1400 })}
            className="flex-1 rounded-lg bg-cyan-500/20 px-3 py-1.5 text-xs font-medium text-cyan-300 hover:bg-cyan-500/30"
          >
            修复功率尖峰
          </button>
          <button
            disabled={cleanMut.isPending}
            onClick={() => cleanMut.mutate({ fix_hr_spikes: true, max_hr_bpm: Number(maxHrCap) || 215 })}
            className="flex-1 rounded-lg bg-rose-500/20 px-3 py-1.5 text-xs font-medium text-rose-300 hover:bg-rose-500/30"
          >
            修复心率尖峰
          </button>
        </div>
      </div>

      {/* Ignore / Crop Current Brush Selection */}
      <div className="rounded-xl border border-slate-800/80 bg-[#0f131b] p-4 space-y-3">
        <div className="flex items-center gap-2 text-xs font-semibold text-white">
          <Scissors className="h-4 w-4 text-amber-400" /> 选区屏蔽与剪裁
        </div>
        <div className="rounded-lg bg-[#090b10] px-3 py-2 font-mono text-xs text-slate-300">
          {sliceRange ? `${formatClock(sliceRange[0])} → ${formatClock(sliceRange[1])}` : '先在「时间线」框选区间'}
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            disabled={!sliceRange || cleanMut.isPending}
            onClick={() =>
              sliceRange &&
              cleanMut.mutate({
                ignore_parts: [{ start_sec: sliceRange[0], end_sec: sliceRange[1], channels: ['power'] }],
              })
            }
            className="flex-1 rounded-lg border border-slate-700 bg-[#090b10] px-2.5 py-1.5 text-xs text-slate-200 hover:border-amber-400 disabled:opacity-40"
          >
            屏蔽功率
          </button>
          <button
            disabled={!sliceRange || cleanMut.isPending}
            onClick={() =>
              sliceRange &&
              cleanMut.mutate({
                ignore_parts: [{ start_sec: sliceRange[0], end_sec: sliceRange[1], channels: ['heart_rate'] }],
              })
            }
            className="flex-1 rounded-lg border border-slate-700 bg-[#090b10] px-2.5 py-1.5 text-xs text-slate-200 hover:border-rose-400 disabled:opacity-40"
          >
            屏蔽心率
          </button>
          <button
            disabled={!sliceRange || cleanMut.isPending}
            onClick={() => {
              if (sliceRange && confirm('确定仅保留选区并剪裁头尾吗？')) {
                cleanMut.mutate({ crop_start_sec: sliceRange[0], crop_end_sec: sliceRange[1] })
              }
            }}
            className="flex-1 rounded-lg bg-amber-500/20 px-2.5 py-1.5 text-xs font-medium text-amber-300 hover:bg-amber-500/30 disabled:opacity-40"
          >
            剪裁保留
          </button>
        </div>
      </div>

      {/* Extract Workout & Compare */}
      <div className="rounded-xl border border-slate-800/80 bg-[#0f131b] p-4 space-y-3">
        <div className="flex items-center gap-2 text-xs font-semibold text-white">
          <Sparkles className="h-4 w-4 text-emerald-400" /> 反提取课表 & 叠图对比
        </div>
        <input
          value={workoutTitle}
          onChange={(e) => setWorkoutTitle(e.target.value)}
          className="w-full rounded-lg border border-slate-700 bg-[#090b10] px-2.5 py-1.5 text-xs text-white"
        />
        <div className="flex gap-2">
          <button
            disabled={extractMut.isPending}
            onClick={() => extractMut.mutate()}
            className="inline-flex flex-1 items-center justify-center gap-1 rounded-lg bg-emerald-500/20 px-3 py-1.5 text-xs font-medium text-emerald-300 hover:bg-emerald-500/30"
          >
            <Layers className="h-3.5 w-3.5" /> 提取为课表
          </button>
          <button
            onClick={() => navigate(`/fitness?tab=compare&ids=${activityId}`)}
            className="inline-flex flex-1 items-center justify-center gap-1 rounded-lg border border-slate-700 bg-[#090b10] px-3 py-1.5 text-xs text-cyan-300 hover:border-cyan-400"
          >
            <GitCompare className="h-3.5 w-3.5" /> 添加到对比
          </button>
        </div>
      </div>
    </div>
  )
}
