import { useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useSearchParams } from 'react-router-dom'
import type * as echarts from 'echarts'
import { Activity, BarChart3, Flame, HeartPulse, SlidersHorizontal, Zap } from 'lucide-react'
import { api } from '@/lib/api'
import { formatDuration } from '@/lib/format'
import { EChartBox } from '@/components/EChartBox'
import { PowerCurvesTab, TotalsAndCompareTab, WellnessCheckinCard } from './FitnessDeepPanels'

const EFTP_MIN_DUR_PRESETS = [
  { sec: 180, label: '3m' },
  { sec: 300, label: '5m' },
  { sec: 480, label: '8m' },
  { sec: 600, label: '10m' },
  { sec: 900, label: '15m' },
  { sec: 1200, label: '20m' },
]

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

export function FitnessPage() {
  const [searchParams] = useSearchParams()
  const initTab = searchParams.get('tab')
  const initIds = (searchParams.get('ids') || '')
    .split(',')
    .map((x) => Number(x))
    .filter((n) => Number.isFinite(n) && n > 0)

  const [tab, setTab] = useState<'load' | 'power' | 'compare' | 'wellness'>(
    initTab === 'compare' || initTab === 'power' || initTab === 'wellness' ? initTab : 'load'
  )
  const [days, setDays] = useState(90)
  const [sportScope, setSportScope] = useState<'cycling' | 'all'>('cycling')
  const [formMode, setFormMode] = useState<'abs' | 'pct'>('abs')
  const [zoneMode, setZoneMode] = useState<'minutes' | 'pcts'>('minutes')
  const [mmpUnit, setMmpUnit] = useState<'w' | 'wkg'>('w')
  const [eftpMinDur, setEftpMinDur] = useState<number | undefined>(undefined)
  const [showEftpPopover, setShowEftpPopover] = useState(false)
  const [customMinDurInput, setCustomMinDurInput] = useState('')

  // HRV chart layer toggles (ported from garmin-icu-dashboard)
  const [hrvLayers, setHrvLayers] = useState({
    hrv: true,
    avg7: true,
    band: true,
    upper: false,
    lower: false,
    rhr: true,
  })
  const [showBbValleyLine, setShowBbValleyLine] = useState(true)

  const { data: fit } = useQuery({
    queryKey: ['fitness-summary', days, sportScope, eftpMinDur ?? 'saved'],
    queryFn: () => api.getFitnessSummary(days, sportScope, eftpMinDur),
  })

  const effectiveEftpMinDur: number = eftpMinDur ?? fit?.eftp_detail?.min_duration_sec ?? 180

  const applyEftpMinDuration = (sec: number) => {
    const clamped = Math.max(60, Math.min(3600, Math.round(sec)))
    setEftpMinDur(clamped)
    setShowEftpPopover(false)
    api.patchSystemSettings({ eftp_min_duration_sec: clamped }).catch(() => {})
  }

  const { data: well } = useQuery({
    queryKey: ['fitness-wellness', days],
    queryFn: () => api.getFitnessWellness(days),
  })

  // 1. Zoomable PMC Chart (CTL solid + future dashed, ATL, TSB colored)
  const pmcOption = useMemo<echarts.EChartsOption>(() => {
    const list: any[] = fit?.pmc_series || []
    const dates = list.map((x) => x.date)
    const todayIdx = list.findIndex((x) => x.is_future) - 1
    const splitAt = todayIdx >= 0 ? todayIdx : list.length - 1

    const ctlHist = list.map((x, i) => (i <= splitAt ? x.ctl : null))
    const ctlFut = list.map((x, i) => (i >= splitAt ? x.ctl : null))
    const atlHist = list.map((x, i) => (i <= splitAt ? x.atl : null))
    const atlFut = list.map((x, i) => (i >= splitAt ? x.atl : null))
    const tsbAll = list.map((x) => (formMode === 'pct' ? x.tsb_pct ?? 0 : x.tsb))
    const tssBars = list.map((x) => (x.tss > 0 ? x.tss : null))
    const eventMarks = (fit?.events || [])
      .filter((ev: any) => dates.includes(ev.d))
      .map((ev: any) => {
        const pt = list.find((x) => x.date === ev.d)
        const color =
          ev.item_type === 'race'
            ? '#f59e0b'
            : ev.item_type === 'sick' || ev.item_type === 'injured'
            ? '#f43f5e'
            : ev.item_type === 'season'
            ? '#10b981'
            : '#a855f7'
        return {
          name: ev.title,
          coord: [ev.d, pt?.ctl ?? 0],
          value: ev.item_type === 'race' ? ev.race_priority || 'R' : ev.item_type === 'sick' ? '病' : ev.item_type === 'injured' ? '伤' : '注',
          itemStyle: { color },
        }
      })

    return {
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
        data: ['CTL 体能', 'ATL 疲劳', 'TSB 状态', '日 TSS'],
      },
      grid: [
        { left: 56, right: 48, top: 36, height: '48%' },
        { left: 56, right: 48, top: '64%', height: '21%' },
      ],
      axisPointer: { link: [{ xAxisIndex: 'all' }] },
      xAxis: [
        { type: 'category', gridIndex: 0, data: dates, axisLabel: { show: false }, axisLine: { lineStyle: { color: '#1e293b' } } },
        { type: 'category', gridIndex: 1, data: dates, axisLabel: { color: '#64748b', fontSize: 10 }, axisLine: { lineStyle: { color: '#334155' } } },
      ],
      yAxis: [
        { type: 'value', gridIndex: 0, name: 'CTL / ATL', nameTextStyle: { color: '#94a3b8', fontSize: 10 }, splitLine: { lineStyle: { color: '#1e293b', type: 'dashed' } }, axisLabel: { color: '#94a3b8', fontSize: 10 } },
        { type: 'value', gridIndex: 0, position: 'right', name: 'TSS', nameTextStyle: { color: '#64748b', fontSize: 10 }, splitLine: { show: false }, axisLabel: { color: '#64748b', fontSize: 10 } },
        { type: 'value', gridIndex: 1, name: formMode === 'pct' ? 'Form %' : 'TSB', nameTextStyle: { color: '#10b981', fontSize: 10 }, splitLine: { lineStyle: { color: '#1e293b', type: 'dashed' } }, axisLabel: { color: '#94a3b8', fontSize: 10, formatter: formMode === 'pct' ? '{value}%' : '{value}' } },
      ],
      dataZoom: [
        { type: 'inside', xAxisIndex: [0, 1] },
        { type: 'slider', xAxisIndex: [0, 1], height: 16, bottom: 4, borderColor: '#1e293b' },
      ],
      series: [
        { name: '日 TSS', type: 'bar', xAxisIndex: 0, yAxisIndex: 1, barMaxWidth: 6, itemStyle: { color: 'rgba(245,158,11,0.28)' }, data: tssBars },
        {
          name: 'CTL 体能',
          type: 'line',
          xAxisIndex: 0,
          yAxisIndex: 0,
          showSymbol: false,
          smooth: 0.2,
          lineStyle: { width: 2.2, color: '#22d3ee' },
          itemStyle: { color: '#22d3ee' },
          markPoint: eventMarks.length ? { symbolSize: 24, label: { color: '#0f172a', fontSize: 9, fontWeight: 'bold' }, data: eventMarks } : undefined,
          data: ctlHist,
        },
        { name: 'CTL 预测', type: 'line', xAxisIndex: 0, yAxisIndex: 0, showSymbol: false, smooth: 0.2, lineStyle: { width: 1.8, type: 'dashed', color: '#22d3ee' }, data: ctlFut },
        { name: 'ATL 疲劳', type: 'line', xAxisIndex: 0, yAxisIndex: 0, showSymbol: false, smooth: 0.2, lineStyle: { width: 1.8, color: '#f43f5e' }, itemStyle: { color: '#f43f5e' }, data: atlHist },
        { name: 'ATL 预测', type: 'line', xAxisIndex: 0, yAxisIndex: 0, showSymbol: false, smooth: 0.2, lineStyle: { width: 1.5, type: 'dashed', color: '#f43f5e' }, data: atlFut },
        {
          name: 'TSB 状态',
          type: 'line',
          xAxisIndex: 1,
          yAxisIndex: 2,
          showSymbol: false,
          smooth: 0.2,
          lineStyle: { width: 1.8, color: '#10b981' },
          areaStyle: { color: 'rgba(16,185,129,0.16)' },
          markArea: {
            silent: true,
            data: [
              [{ yAxis: 5, itemStyle: { color: 'rgba(16,185,129,0.08)' } }, { yAxis: 25 }],
              [{ yAxis: -30, itemStyle: { color: 'rgba(34,211,238,0.06)' } }, { yAxis: -10 }],
              [{ yAxis: -60, itemStyle: { color: 'rgba(244,63,94,0.10)' } }, { yAxis: -30 }],
            ],
          },
          data: tsbAll,
        },
      ],
    }
  }, [fit, formMode])

  // 1b. eFTP & Aerobic EF Long-Term Trend Chart
  const trendOption = useMemo<echarts.EChartsOption>(() => {
    const eftpList: any[] = fit?.eftp_history || []
    const efList: any[] = fit?.ef_history || []
    const dateSet = Array.from(new Set([...eftpList.map((x) => x.date), ...efList.map((x) => x.date)])).sort()
    const eftpMap = new Map(eftpList.map((x) => [x.date, x.eftp]))
    const efMap = new Map(efList.map((x) => [x.date, x.ef]))
    return {
      backgroundColor: 'transparent',
      tooltip: { trigger: 'axis', backgroundColor: '#0f131b', borderColor: '#1e293b', textStyle: { color: '#e2e8f0', fontSize: 11 } },
      legend: { top: 0, textStyle: { color: '#94a3b8', fontSize: 11 } },
      grid: { left: 46, right: 46, top: 30, bottom: 26 },
      xAxis: { type: 'category', data: dateSet.map((d) => d.slice(5)), axisLabel: { color: '#64748b', fontSize: 10 } },
      yAxis: [
        { type: 'value', name: 'eFTP (W)', scale: true, splitLine: { lineStyle: { color: '#1e293b', type: 'dashed' } }, axisLabel: { color: '#f59e0b', fontSize: 10 } },
        { type: 'value', name: 'EF', position: 'right', scale: true, splitLine: { show: false }, axisLabel: { color: '#10b981', fontSize: 10 } },
      ],
      series: [
        { name: '滚动 eFTP (W)', type: 'line', yAxisIndex: 0, smooth: 0.25, connectNulls: true, lineStyle: { width: 2.2, color: '#f59e0b' }, itemStyle: { color: '#f59e0b' }, data: dateSet.map((d) => eftpMap.get(d) ?? null) },
        { name: '有氧效率 EF', type: 'scatter', yAxisIndex: 1, symbolSize: 6, itemStyle: { color: 'rgba(16,185,129,0.75)' }, data: dateSet.map((d) => efMap.get(d) ?? null) },
      ],
    }
  }, [fit])

  // 2. Weekly 7-Zone Distribution (Minutes vs Percentage)
  const weeklyZoneOption = useMemo<echarts.EChartsOption>(() => {
    const wks: any[] = fit?.weekly_zones || []
    const labels = wks.map((w) => w.week_start.slice(5))
    const zNames = ['Z1 恢复', 'Z2 耐力', 'Z3 节奏', 'Z4 阈值', 'Z5 VO2', 'Z6 无氧', 'Z7 神经']
    const zColors = ['#64748b', '#3b82f6', '#10b981', '#f59e0b', '#f97316', '#f43f5e', '#a855f7']
    return {
      backgroundColor: 'transparent',
      tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' }, backgroundColor: '#0f131b', borderColor: '#1e293b', textStyle: { color: '#e2e8f0', fontSize: 11 } },
      legend: {
        top: 0,
        textStyle: { color: '#94a3b8', fontSize: 10 },
        data: showBbValleyLine ? ['Body Battery 区间', '平均压力', '谷值电量'] : ['Body Battery 区间', '平均压力'],
      },
      grid: { left: 42, right: 16, top: 34, bottom: 26 },
      xAxis: { type: 'category', data: labels, axisLabel: { color: '#94a3b8', fontSize: 10 }, axisLine: { lineStyle: { color: '#334155' } } },
      yAxis: {
        type: 'value',
        max: zoneMode === 'pcts' ? 100 : undefined,
        axisLabel: { color: '#94a3b8', fontSize: 10, formatter: zoneMode === 'pcts' ? '{value}%' : '{value}m' },
        splitLine: { lineStyle: { color: '#1e293b', type: 'dashed' } },
      },
      series: zNames.map((name, zi) => ({
        name,
        type: 'bar',
        stack: 'zones',
        barMaxWidth: 28,
        itemStyle: { color: zColors[zi] },
        data: wks.map((w) => w[zoneMode]?.[zi] ?? 0),
      })),
    }
  }, [fit, zoneMode])

  // 3. Multi-Window MMP Power Duration Curve
  const mmpOption = useMemo<echarts.EChartsOption>(() => {
    const m = fit?.mmp
    if (!m) return {}
    const wKg = Number(fit?.weight_kg || 68)
    const durs: number[] = m.durations || []
    const conv = (v: number | undefined) => {
      if (v == null) return null
      return mmpUnit === 'wkg' ? Number((v / wKg).toFixed(2)) : v
    }
    return {
      backgroundColor: 'transparent',
      tooltip: { trigger: 'axis', backgroundColor: '#0f131b', borderColor: '#1e293b', textStyle: { color: '#e2e8f0', fontSize: 11 } },
      legend: { top: 0, textStyle: { color: '#94a3b8', fontSize: 11 } },
      grid: { left: 46, right: 16, top: 32, bottom: 26 },
      xAxis: { type: 'category', data: durs.map((d) => DUR_LABELS[d] || `${d}s`), axisLabel: { color: '#94a3b8', fontSize: 10 } },
      yAxis: { type: 'value', name: mmpUnit === 'wkg' ? 'W/kg' : 'W', splitLine: { lineStyle: { color: '#1e293b', type: 'dashed' } }, axisLabel: { color: '#94a3b8', fontSize: 10 } },
      series: [
        { name: '近 30 天', type: 'line', smooth: 0.25, showSymbol: false, lineStyle: { width: 2.2, color: '#22d3ee' }, data: durs.map((d) => conv(m.d30?.[String(d)])) },
        { name: '近 90 天', type: 'line', smooth: 0.25, showSymbol: false, lineStyle: { width: 2, color: '#10b981' }, data: durs.map((d) => conv(m.d90?.[String(d)])) },
        { name: '本年度', type: 'line', smooth: 0.25, showSymbol: false, lineStyle: { width: 1.5, type: 'dashed', color: '#f59e0b' }, data: durs.map((d) => conv(m.year?.[String(d)])) },
        { name: '历史全周期', type: 'line', smooth: 0.25, showSymbol: false, lineStyle: { width: 1.4, type: 'dotted', color: '#94a3b8' }, data: durs.map((d) => conv(m.all?.[String(d)])) },
        ...(m.model_curve && Object.keys(m.model_curve).length > 0
          ? [{ name: 'Morton CP 模型', type: 'line' as const, smooth: 0.3, showSymbol: false, lineStyle: { width: 1.8, type: 'dashed' as const, color: '#c084fc' }, data: durs.map((d) => conv(m.model_curve?.[String(d)])) }]
          : []),
      ],
    }
  }, [fit, mmpUnit])

  // 4. Rider Phenotype 4-Axis Radar
  const radarOption = useMemo<echarts.EChartsOption>(() => {
    const sc = fit?.phenotype?.scores || {}
    return {
      backgroundColor: 'transparent',
      radar: {
        radius: '52%',
        center: ['50%', '52%'],
        indicator: [
          { name: `5s 冲刺\n${fit?.phenotype?.w_per_kg?.['5s'] ?? 0}`, max: 100 },
          { name: `1m 无氧\n${fit?.phenotype?.w_per_kg?.['1m'] ?? 0}`, max: 100 },
          { name: `5m VO2\n${fit?.phenotype?.w_per_kg?.['5m'] ?? 0}`, max: 100 },
          { name: `20m 阈值\n${fit?.phenotype?.w_per_kg?.['20m'] ?? 0}`, max: 100 },
        ],
        axisName: { color: '#cbd5e1', fontSize: 11 },
        splitArea: { areaStyle: { color: ['rgba(30,41,59,0.25)', 'rgba(15,23,42,0.4)'] } },
        splitLine: { lineStyle: { color: '#334155' } },
        axisLine: { lineStyle: { color: '#334155' } },
      },
      series: [
        {
          type: 'radar',
          data: [
            {
              value: [sc.sprint_5s ?? 0, sc.anaerobic_1m ?? 0, sc.vo2max_5m ?? 0, sc.threshold_20m ?? 0],
              areaStyle: { color: 'rgba(34,211,238,0.25)' },
              lineStyle: { color: '#22d3ee', width: 2 },
              itemStyle: { color: '#22d3ee' },
            },
          ],
        },
      ],
    }
  }, [fit])

  // 5. Wellness HRV Chart (adaptive Y-axis + baseline band + toggles)
  const hrvOption = useMemo<echarts.EChartsOption>(() => {
    const s: any[] = well?.series || []
    const dates = s.map((x) => x.date.slice(5))
    const series: any[] = []
    if (hrvLayers.band) {
      series.push(
        { name: '_base_lo', type: 'line', stack: 'hrv_band', showSymbol: false, lineStyle: { opacity: 0 }, data: s.map((x) => x.hrv_baseline_low ?? null), silent: true },
        {
          name: '基线区间',
          type: 'line',
          stack: 'hrv_band',
          showSymbol: false,
          lineStyle: { opacity: 0 },
          areaStyle: { color: 'rgba(16,185,129,0.14)' },
          data: s.map((x) =>
            x.hrv_baseline_high != null && x.hrv_baseline_low != null
              ? Number((x.hrv_baseline_high - x.hrv_baseline_low).toFixed(1))
              : null
          ),
        }
      )
    }
    if (hrvLayers.upper) {
      series.push({ name: '基线上限', type: 'line', showSymbol: false, lineStyle: { width: 1, type: 'dashed', color: '#10b981' }, data: s.map((x) => x.hrv_baseline_high ?? null) })
    }
    if (hrvLayers.lower) {
      series.push({ name: '基线下限', type: 'line', showSymbol: false, lineStyle: { width: 1, type: 'dashed', color: '#10b981' }, data: s.map((x) => x.hrv_baseline_low ?? null) })
    }
    if (hrvLayers.hrv) {
      series.push({ name: '夜间 HRV', type: 'line', symbolSize: 5, lineStyle: { width: 1.6, color: '#22d3ee' }, itemStyle: { color: '#22d3ee' }, data: s.map((x) => x.hrv_ms ?? null) })
    }
    if (hrvLayers.avg7) {
      series.push({ name: '7日均值', type: 'line', smooth: 0.3, showSymbol: false, lineStyle: { width: 2.2, color: '#38bdf8' }, data: s.map((x) => x.hrv_7d_avg ?? null) })
    }
    if (hrvLayers.rhr) {
      series.push({ name: '静息心率', type: 'line', yAxisIndex: 1, smooth: 0.25, showSymbol: false, lineStyle: { width: 1.6, color: '#f43f5e' }, data: s.map((x) => x.resting_hr ?? null) })
    }

    return {
      backgroundColor: 'transparent',
      tooltip: { trigger: 'axis', backgroundColor: '#0f131b', borderColor: '#1e293b', textStyle: { color: '#e2e8f0', fontSize: 11 } },
      grid: { left: 48, right: 48, top: 34, bottom: 26 },
      xAxis: { type: 'category', data: dates, axisLabel: { color: '#94a3b8', fontSize: 10 } },
      yAxis: [
        { type: 'value', name: 'HRV (ms)', scale: true, splitLine: { lineStyle: { color: '#1e293b', type: 'dashed' } }, axisLabel: { color: '#94a3b8', fontSize: 10 } },
        { type: 'value', name: 'RHR', position: 'right', scale: true, splitLine: { show: false }, axisLabel: { color: '#f43f5e', fontSize: 10 } },
      ],
      series,
    }
  }, [well, hrvLayers])

  // 6. Body Battery Floating Peak/Valley Capsule Bars + Stress + Optional Valley Curve
  const bbOption = useMemo<echarts.EChartsOption>(() => {
    const s: any[] = well?.series || []
    const dates = s.map((x) => x.date.slice(5))
    const series: any[] = [
      { name: '_bb_base', type: 'bar', stack: 'bb', itemStyle: { color: 'transparent' }, data: s.map((x) => x.body_battery_low ?? 0), silent: true },
      {
        name: 'Body Battery 区间',
        type: 'bar',
        stack: 'bb',
        barMaxWidth: 14,
        itemStyle: { color: '#10b981', borderRadius: [4, 4, 4, 4] },
        data: s.map((x) =>
          x.body_battery_high != null && x.body_battery_low != null
            ? Math.max(2, x.body_battery_high - x.body_battery_low)
            : null
        ),
      },
      { name: '平均压力', type: 'line', smooth: 0.25, showSymbol: false, lineStyle: { width: 1.6, color: '#f59e0b' }, data: s.map((x) => x.stress_avg ?? null) },
    ]
    if (showBbValleyLine) {
      series.push({
        name: '谷值电量',
        type: 'line',
        smooth: 0.25,
        showSymbol: false,
        lineStyle: { width: 1.5, type: 'dashed', color: '#22d3ee' },
        data: s.map((x) => x.body_battery_low ?? null),
      })
    }
    return {
      backgroundColor: 'transparent',
      tooltip: { trigger: 'axis', backgroundColor: '#0f131b', borderColor: '#1e293b', textStyle: { color: '#e2e8f0', fontSize: 11 } },
      legend: {
        top: 0,
        textStyle: { color: '#94a3b8', fontSize: 10 },
        data: showBbValleyLine ? ['Body Battery 区间', '平均压力', '谷值电量'] : ['Body Battery 区间', '平均压力'],
      },
      grid: { left: 40, right: 16, top: 30, bottom: 26 },
      xAxis: { type: 'category', data: dates, axisLabel: { color: '#94a3b8', fontSize: 10 } },
      yAxis: { type: 'value', max: 100, splitLine: { lineStyle: { color: '#1e293b', type: 'dashed' } }, axisLabel: { color: '#94a3b8', fontSize: 10 } },
      series,
    }
  }, [well, showBbValleyLine])

  // 7. Sleep Stages Stacked Bar + Sleep Score Line
  const sleepOption = useMemo<echarts.EChartsOption>(() => {
    const s: any[] = well?.series || []
    const dates = s.map((x) => x.date.slice(5))
    const hrs = (v: number | null | undefined) => (v != null ? Number((v / 3600).toFixed(2)) : 0)
    return {
      backgroundColor: 'transparent',
      tooltip: { trigger: 'axis', backgroundColor: '#0f131b', borderColor: '#1e293b', textStyle: { color: '#e2e8f0', fontSize: 11 } },
      legend: {
        top: 0,
        textStyle: { color: '#94a3b8', fontSize: 10 },
        data: showBbValleyLine ? ['Body Battery 区间', '平均压力', '谷值电量'] : ['Body Battery 区间', '平均压力'],
      },
      grid: { left: 42, right: 42, top: 32, bottom: 26 },
      xAxis: { type: 'category', data: dates, axisLabel: { color: '#94a3b8', fontSize: 10 } },
      yAxis: [
        { type: 'value', name: '小时', splitLine: { lineStyle: { color: '#1e293b', type: 'dashed' } }, axisLabel: { color: '#94a3b8', fontSize: 10 } },
        { type: 'value', name: '评分', position: 'right', max: 100, splitLine: { show: false }, axisLabel: { color: '#22d3ee', fontSize: 10 } },
      ],
      series: [
        { name: '深睡', type: 'bar', stack: 'sleep', barMaxWidth: 16, itemStyle: { color: '#3b82f6' }, data: s.map((x) => hrs(x.sleep_deep_sec)) },
        { name: 'REM', type: 'bar', stack: 'sleep', barMaxWidth: 16, itemStyle: { color: '#a855f7' }, data: s.map((x) => hrs(x.sleep_rem_sec)) },
        { name: '浅睡', type: 'bar', stack: 'sleep', barMaxWidth: 16, itemStyle: { color: '#38bdf8' }, data: s.map((x) => hrs(x.sleep_light_sec)) },
        { name: '清醒', type: 'bar', stack: 'sleep', barMaxWidth: 16, itemStyle: { color: '#f59e0b' }, data: s.map((x) => hrs(x.sleep_awake_sec)) },
        { name: '睡眠评分', type: 'line', yAxisIndex: 1, smooth: 0.25, showSymbol: false, lineStyle: { width: 2, color: '#22d3ee' }, data: s.map((x) => x.sleep_score ?? null) },
      ],
    }
  }, [well])

  const readiness = well?.readiness
  const latestW = well?.latest

  return (
    <div className="w-full space-y-5 p-6">
      {/* Top Controls Strip */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap rounded-lg border border-slate-800 bg-[#0f131b] p-0.5 text-xs">
          <button
            onClick={() => setTab('load')}
            className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 ${
              tab === 'load' ? 'bg-cyan-500/20 text-cyan-300' : 'text-slate-400 hover:text-white'
            }`}
          >
            <Activity className="h-3.5 w-3.5" /> 体能与负荷
          </button>
          <button
            onClick={() => setTab('power')}
            className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 ${
              tab === 'power' ? 'bg-amber-500/20 text-amber-300' : 'text-slate-400 hover:text-white'
            }`}
          >
            <Flame className="h-3.5 w-3.5" /> 功率曲线
          </button>
          <button
            onClick={() => setTab('compare')}
            className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 ${
              tab === 'compare' ? 'bg-violet-500/20 text-violet-300' : 'text-slate-400 hover:text-white'
            }`}
          >
            <BarChart3 className="h-3.5 w-3.5" /> 统计与对比
          </button>
          <button
            onClick={() => setTab('wellness')}
            className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 ${
              tab === 'wellness' ? 'bg-emerald-500/20 text-emerald-300' : 'text-slate-400 hover:text-white'
            }`}
          >
            <HeartPulse className="h-3.5 w-3.5" /> 恢复与打卡
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">

          <div className="flex rounded-lg border border-slate-800 bg-[#0f131b] p-0.5 text-xs font-mono">
            {[60, 90, 180, 365].map((d) => (
              <button
                key={d}
                onClick={() => setDays(d)}
                className={`rounded-md px-2.5 py-1 ${days === d ? 'bg-slate-800 text-white' : 'text-slate-400'}`}
              >
                {d}d
              </button>
            ))}
          </div>

          {tab === 'load' && (
            <div className="flex rounded-lg border border-slate-800 bg-[#0f131b] p-0.5 text-xs">
              <button
                onClick={() => setSportScope('cycling')}
                className={`rounded-md px-2.5 py-1 ${sportScope === 'cycling' ? 'bg-cyan-500/20 text-cyan-300' : 'text-slate-400'}`}
              >
                仅骑行
              </button>
              <button
                onClick={() => setSportScope('all')}
                className={`rounded-md px-2.5 py-1 ${sportScope === 'all' ? 'bg-cyan-500/20 text-cyan-300' : 'text-slate-400'}`}
              >
                全运动
              </button>
            </div>
          )}
        </div>
      </div>

      {tab === 'power' ? (
        <PowerCurvesTab />
      ) : tab === 'compare' ? (
        <TotalsAndCompareTab initialCompareIds={initIds} />
      ) : tab === 'load' ? (
        <>
          {/* Current PMC + eFTP Summary Ribbon */}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-6 font-mono tabular-nums">
            <div className="rounded-xl border border-slate-800/80 bg-[#0f131b] p-3.5">
              <div className="font-sans text-[11px] text-slate-400">CTL 长期体能</div>
              <div className="mt-1 text-2xl font-semibold text-cyan-300">{fit?.current?.ctl ?? 0}</div>
            </div>
            <div className="rounded-xl border border-slate-800/80 bg-[#0f131b] p-3.5">
              <div className="font-sans text-[11px] text-slate-400">ATL 短期疲劳</div>
              <div className="mt-1 text-2xl font-semibold text-rose-300">{fit?.current?.atl ?? 0}</div>
            </div>
            <div className="rounded-xl border border-slate-800/80 bg-[#0f131b] p-3.5">
              <div className="flex items-center justify-between">
                <span className="font-sans text-[11px] text-slate-400">TSB 状态</span>
                <button
                  onClick={() => setFormMode((m) => (m === 'abs' ? 'pct' : 'abs'))}
                  className="rounded border border-slate-700 px-1.5 py-0.5 text-[10px] text-slate-300 hover:border-cyan-400"
                >
                  {formMode === 'pct' ? '%CTL' : '绝对'}
                </button>
              </div>
              <div className="mt-1 text-2xl font-semibold text-emerald-300">
                {formMode === 'pct' ? `${fit?.current?.tsb_pct ?? 0}%` : fit?.current?.tsb ?? 0}
              </div>
            </div>
            <div className="rounded-xl border border-slate-800/80 bg-[#0f131b] p-3.5">
              <div className="font-sans text-[11px] text-slate-400">周爬坡率 Ramp</div>
              <div
                className={`mt-1 text-2xl font-semibold ${
                  (fit?.current?.ramp_rate ?? 0) > 7 ? 'text-rose-400' : 'text-cyan-300'
                }`}
              >
                {(fit?.current?.ramp_rate ?? 0) >= 0 ? `+${fit?.current?.ramp_rate ?? 0}` : fit?.current?.ramp_rate}
              </div>
            </div>
            <div className="relative rounded-xl border border-slate-800/80 bg-[#0f131b] p-3.5">
              <div className="flex items-center justify-between gap-1">
                <div className="font-sans text-[11px] text-slate-400">估算 eFTP (CP)</div>
                <button
                  type="button"
                  onClick={() => {
                    setCustomMinDurInput(String(effectiveEftpMinDur))
                    setShowEftpPopover((v) => !v)
                  }}
                  title="设置多时长 CP 模型最低检测时长"
                  className="inline-flex items-center gap-1 rounded border border-slate-700/80 bg-slate-900/80 px-1.5 py-0.5 font-mono text-[10px] text-slate-300 transition hover:border-amber-400/50 hover:text-amber-300"
                >
                  <SlidersHorizontal className="h-2.5 w-2.5" />
                  ≥{DUR_LABELS[effectiveEftpMinDur] || `${effectiveEftpMinDur}s`}
                </button>
              </div>
              <div className="mt-1 flex items-baseline gap-1.5">
                <span className="text-2xl font-semibold text-amber-300">{fit?.eftp ?? '--'}W</span>
                {fit?.eftp && fit?.weight_kg ? (
                  <span className="text-[11px] text-slate-400">
                    {(fit.eftp / fit.weight_kg).toFixed(2)} W/kg
                  </span>
                ) : null}
              </div>
              <div className="mt-0.5 truncate font-sans text-[10px] text-slate-500">
                {fit?.eftp_detail?.source_duration_sec
                  ? `源自 ${DUR_LABELS[fit.eftp_detail.source_duration_sec] || `${fit.eftp_detail.source_duration_sec}s`} (${fit.eftp_detail.source_power_w}W) · W' ${((fit.eftp_detail.w_prime_j || 0) / 1000).toFixed(1)}kJ`
                  : 'Morton 3-P CP 模型'}
              </div>

              {showEftpPopover && (
                <div className="absolute right-0 top-10 z-30 w-60 rounded-xl border border-slate-700 bg-[#0b0f17] p-3 font-sans shadow-2xl">
                  <div className="mb-1.5 flex items-center justify-between">
                    <span className="text-[11px] font-semibold text-white">eFTP 最低检测时长</span>
                    <button
                      type="button"
                      onClick={() => setShowEftpPopover(false)}
                      className="text-[10px] text-slate-500 hover:text-slate-300"
                    >
                      关闭
                    </button>
                  </div>
                  <p className="mb-2 text-[10px] leading-relaxed text-slate-400">
                    Morton CP 模型仅采纳不短于该时长的全力输出（默认 3m，与 Intervals.icu 一致）。
                  </p>
                  <div className="mb-2 grid grid-cols-3 gap-1">
                    {EFTP_MIN_DUR_PRESETS.map((p) => (
                      <button
                        key={p.sec}
                        type="button"
                        onClick={() => applyEftpMinDuration(p.sec)}
                        className={`rounded-md py-1 font-mono text-[11px] transition ${
                          effectiveEftpMinDur === p.sec
                            ? 'bg-amber-500/20 text-amber-300 ring-1 ring-amber-500/40'
                            : 'bg-slate-800/70 text-slate-300 hover:bg-slate-800'
                        }`}
                      >
                        {p.label}
                      </button>
                    ))}
                  </div>
                  <form
                    onSubmit={(e) => {
                      e.preventDefault()
                      const val = Number(customMinDurInput)
                      if (!Number.isNaN(val) && val >= 60) applyEftpMinDuration(val)
                    }}
                    className="flex items-center gap-1.5"
                  >
                    <input
                      type="number"
                      min={60}
                      max={3600}
                      step={30}
                      value={customMinDurInput}
                      onChange={(e) => setCustomMinDurInput(e.target.value)}
                      placeholder="自定义秒数 (60-3600)"
                      className="w-full rounded-md border border-slate-700 bg-slate-900 px-2 py-1 font-mono text-[11px] text-white outline-none focus:border-amber-400/60"
                    />
                    <button
                      type="submit"
                      className="shrink-0 rounded-md bg-amber-500/20 px-2.5 py-1 text-[11px] font-medium text-amber-300 hover:bg-amber-500/30"
                    >
                      应用
                    </button>
                  </form>
                </div>
              )}
            </div>
            <div className="rounded-xl border border-slate-800/80 bg-[#0f131b] p-3.5">
              <div className="font-sans text-[11px] text-slate-400">车手类型</div>
              <div className="mt-1.5 font-sans text-sm font-semibold text-white">
                {fit?.phenotype?.archetype ?? '--'}
              </div>
              <div className="font-sans text-[10px] text-slate-500">短板：{fit?.phenotype?.weakness ?? '--'}</div>
            </div>
          </div>

          {/* PMC Chart */}
          <div className="rounded-xl border border-slate-800/80 bg-[#0f131b] p-4">
            <div className="mb-2 flex items-center justify-between">
              <span className="text-xs font-semibold text-white">PMC 体能疲劳曲线</span>
              <div className="flex rounded-md border border-slate-800 bg-[#090b10] p-0.5 text-[10px]">
                <button
                  onClick={() => setFormMode('abs')}
                  className={`rounded px-2 py-0.5 ${formMode === 'abs' ? 'bg-slate-800 text-white' : 'text-slate-400'}`}
                >
                  绝对 TSB
                </button>
                <button
                  onClick={() => setFormMode('pct')}
                  className={`rounded px-2 py-0.5 ${formMode === 'pct' ? 'bg-slate-800 text-white' : 'text-slate-400'}`}
                >
                  % 健康度
                </button>
              </div>
            </div>
            <EChartBox option={pmcOption} height={360} />
          </div>

          {/* eFTP & Aerobic EF Long-Term History */}
          {(fit?.eftp_history?.length > 0 || fit?.ef_history?.length > 0) && (
            <div className="rounded-xl border border-slate-800/80 bg-[#0f131b] p-4">
              <div className="mb-2 text-xs font-semibold text-white">滚动 eFTP 与有氧效率 (EF) 演变趋势</div>
              <EChartBox option={trendOption} height={240} />
            </div>
          )}

          {/* Weekly Zone Distribution + Rider Radar */}
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
            <div className="rounded-xl border border-slate-800/80 bg-[#0f131b] p-4 lg:col-span-8">
              <div className="mb-2 flex items-center justify-between">
                <span className="text-xs font-semibold text-white">周训练功率区间时间分布</span>
                <div className="flex rounded-md border border-slate-800 bg-[#090b10] p-0.5 text-[11px]">
                  <button
                    onClick={() => setZoneMode('minutes')}
                    className={`rounded px-2.5 py-0.5 ${zoneMode === 'minutes' ? 'bg-slate-800 text-white' : 'text-slate-400'}`}
                  >
                    分钟
                  </button>
                  <button
                    onClick={() => setZoneMode('pcts')}
                    className={`rounded px-2.5 py-0.5 ${zoneMode === 'pcts' ? 'bg-slate-800 text-white' : 'text-slate-400'}`}
                  >
                    百分比占比 %
                  </button>
                </div>
              </div>
              <EChartBox option={weeklyZoneOption} height={270} />
            </div>

            <div className="rounded-xl border border-slate-800/80 bg-[#0f131b] p-4 lg:col-span-4">
              <div className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-white">
                <Zap className="h-3.5 w-3.5 text-cyan-400" /> 车手四维能力雷达 (近 90 天)
              </div>
              <EChartBox option={radarOption} height={270} />
            </div>
          </div>

          {/* Full-Period MMP Power Duration Curve */}
          <div className="rounded-xl border border-slate-800/80 bg-[#0f131b] p-4">
            <div className="mb-2 flex items-center justify-between">
              <span className="text-xs font-semibold text-white">全周期峰值功率曲线 (MMP Power Duration Curve)</span>
              <div className="flex rounded-md border border-slate-800 bg-[#090b10] p-0.5 text-[11px]">
                <button
                  onClick={() => setMmpUnit('w')}
                  className={`rounded px-2.5 py-0.5 ${mmpUnit === 'w' ? 'bg-slate-800 text-white' : 'text-slate-400'}`}
                >
                  绝对功率 (W)
                </button>
                <button
                  onClick={() => setMmpUnit('wkg')}
                  className={`rounded px-2.5 py-0.5 ${mmpUnit === 'wkg' ? 'bg-slate-800 text-white' : 'text-slate-400'}`}
                >
                  功体比 (W/kg)
                </button>
              </div>
            </div>
            <EChartBox option={mmpOption} height={280} />
          </div>
        </>
      ) : (
        <>
          {/* Wellness Readiness Banner */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-800/80 bg-[#0f131b] p-4">
            <div className="flex items-center gap-3">
              <span
                className={`rounded-full px-3 py-1 text-xs font-semibold ${
                  readiness?.color === 'emerald'
                    ? 'bg-emerald-500/15 text-emerald-300 ring-1 ring-emerald-500/30'
                    : readiness?.color === 'cyan'
                    ? 'bg-cyan-500/15 text-cyan-300 ring-1 ring-cyan-500/30'
                    : readiness?.color === 'amber'
                    ? 'bg-amber-500/15 text-amber-300 ring-1 ring-amber-500/30'
                    : 'bg-slate-800 text-slate-400'
                }`}
              >
                {readiness?.label || '暂无恢复数据'}
              </span>
              {latestW?.hrv_status && (
                <span className="text-xs font-medium text-emerald-400">HRV 状态：{latestW.hrv_status}</span>
              )}
            </div>
            {latestW && (
              <div className="flex items-center gap-5 font-mono text-xs tabular-nums">
                <span>HRV <b className="text-cyan-300">{latestW.hrv_ms ?? '--'} ms</b></span>
                <span>电量 <b className="text-emerald-300">{latestW.body_battery_high ?? '--'}</b>/<b className="text-amber-300">{latestW.body_battery_low ?? '--'}</b></span>
                <span>睡眠 <b className="text-white">{latestW.sleep_score ?? '--'}</b> ({formatDuration(latestW.sleep_duration_sec)})</span>
                <span>RHR <b className="text-rose-300">{latestW.resting_hr ?? '--'}</b></span>
              </div>
            )}
          </div>

          {/* Daily Subjective Check-in */}
          <WellnessCheckinCard latest={latestW} />

          {/* HRV Chart */}
          <div className="rounded-xl border border-slate-800/80 bg-[#0f131b] p-4">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-semibold text-white">HRV 与静息心率趋势（自适应纵轴）</span>
              <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                {(
                  [
                    { k: 'hrv', label: 'HRV 曲线' },
                    { k: 'avg7', label: '7日均值' },
                    { k: 'band', label: '基线区间' },
                    { k: 'upper', label: '基线上限' },
                    { k: 'lower', label: '基线下限' },
                    { k: 'rhr', label: '静息心率' },
                  ] as const
                ).map((t) => (
                  <button
                    key={t.k}
                    onClick={() => setHrvLayers((prev) => ({ ...prev, [t.k]: !prev[t.k] }))}
                    className={`rounded-full border px-2.5 py-0.5 transition ${
                      hrvLayers[t.k]
                        ? 'border-cyan-500/40 bg-cyan-500/15 text-cyan-200'
                        : 'border-slate-800 bg-[#090b10] text-slate-500'
                    }`}
                  >
                    {t.label}
                  </button>
                ))}
              </div>
            </div>
            <EChartBox option={hrvOption} height={280} />
          </div>

          {/* Body Battery & Sleep Stages */}
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <div className="rounded-xl border border-slate-800/80 bg-[#0f131b] p-4">
              <div className="mb-2 flex items-center justify-between">
                <span className="text-xs font-semibold text-white">Body Battery 充放电峰谷与压力</span>
                <button
                  onClick={() => setShowBbValleyLine((v) => !v)}
                  className={`rounded-full border px-2.5 py-0.5 text-[11px] ${
                    showBbValleyLine
                      ? 'border-cyan-500/40 bg-cyan-500/15 text-cyan-200'
                      : 'border-slate-800 text-slate-500'
                  }`}
                >
                  谷值电量曲线
                </button>
              </div>
              <EChartBox option={bbOption} height={260} />
            </div>

            <div className="rounded-xl border border-slate-800/80 bg-[#0f131b] p-4">
              <div className="mb-2 text-xs font-semibold text-white">睡眠分期（深睡 / REM / 浅睡 / 清醒）与评分</div>
              <EChartBox option={sleepOption} height={260} />
            </div>
          </div>
        </>
      )}
    </div>
  )
}
