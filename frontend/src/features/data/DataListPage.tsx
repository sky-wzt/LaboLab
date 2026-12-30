import { useEffect, useMemo, useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import {
  Upload,
  Search,
  Trash2,
  AlertTriangle,
  CheckCircle2,
  Calendar,
  Cpu,
  Bike,
  RotateCcw,
  Sparkles,
  GitMerge,
  ArrowUpDown,
  Columns3,
  Download,
  X,
} from 'lucide-react'
import { api, type ActivitySummary } from '@/lib/api'
import { formatDuration } from '@/lib/format'
import {
  ActivityTypeBadge,
  CYCLING_SUBTYPE_LIST,
  OTHER_SPORT_TYPE_LIST,
  getActivityTypeMeta,
  normalizeActivityType,
} from '@/lib/activityTypes'
import { FusionModal } from './FusionModal'

const DATA_FILTER_KEY = 'labolab_data_filters_v2'
const DATA_COLS_KEY = 'labolab_data_cols_v2'
const SKYLINE_COLORS = ['#64748b', '#3b82f6', '#10b981', '#f59e0b', '#f97316', '#f43f5e', '#a855f7']

type SortKey =
  | 'start_time'
  | 'distance_m'
  | 'elevation_gain_m'
  | 'moving_time_sec'
  | 'normalized_power'
  | 'intensity_factor'
  | 'tss'
  | 'avg_hr'
  | 'efficiency_factor'
  | 'aerobic_decoupling_pct'

type ColKey =
  | 'skyline'
  | 'distance'
  | 'elevation'
  | 'duration'
  | 'power'
  | 'if_pct'
  | 'tss'
  | 'hr'
  | 'ef'
  | 'decoupling'
  | 'ftp'
  | 'calories'

const ALL_COLS: Array<{ key: ColKey; label: string; defaultOn: boolean }> = [
  { key: 'skyline', label: '强度图', defaultOn: true },
  { key: 'distance', label: '距离', defaultOn: true },
  { key: 'elevation', label: '爬升', defaultOn: true },
  { key: 'duration', label: '时长', defaultOn: true },
  { key: 'power', label: 'Avg/NP', defaultOn: true },
  { key: 'if_pct', label: '强度', defaultOn: true },
  { key: 'tss', label: '负荷', defaultOn: true },
  { key: 'hr', label: '均心率', defaultOn: true },
  { key: 'ef', label: 'EF', defaultOn: true },
  { key: 'decoupling', label: '解耦%', defaultOn: true },
  { key: 'ftp', label: 'FTP', defaultOn: false },
  { key: 'calories', label: '做功', defaultOn: false },
]

function loadCols(): Record<ColKey, boolean> {
  const defaults = Object.fromEntries(ALL_COLS.map((c) => [c.key, c.defaultOn])) as Record<ColKey, boolean>
  try {
    const raw = localStorage.getItem(DATA_COLS_KEY)
    if (!raw) return defaults
    return { ...defaults, ...JSON.parse(raw) }
  } catch {
    return defaults
  }
}

function loadDataFilters(): { typeFilter: string; year: string; device: string; range: string } {
  try {
    const raw = localStorage.getItem(DATA_FILTER_KEY)
    if (!raw) return { typeFilter: 'all', year: 'all', device: 'all', range: 'all' }
    const p = JSON.parse(raw)
    return {
      typeFilter: typeof p.typeFilter === 'string' ? p.typeFilter : 'all',
      year: typeof p.year === 'string' ? p.year : 'all',
      device: typeof p.device === 'string' ? p.device : 'all',
      range: typeof p.range === 'string' ? p.range : 'all',
    }
  } catch {
    return { typeFilter: 'all', year: 'all', device: 'all', range: 'all' }
  }
}

function SkylineSpark({ skyline }: { skyline?: Array<{ pct: number; zone: number }> }) {
  if (!skyline || skyline.length === 0) {
    return <span className="font-mono text-[10px] text-slate-500">--</span>
  }
  return (
    <div className="flex h-5 w-16 items-end gap-[1.5px]">
      {skyline.map((b, i) => (
        <div
          key={i}
          className="flex-1 rounded-t-[1px]"
          style={{
            height: `${Math.max(16, Math.min(100, (b.pct / 130) * 100))}%`,
            backgroundColor: SKYLINE_COLORS[Math.min(6, Math.max(0, (b.zone || 1) - 1))],
          }}
        />
      ))}
    </div>
  )
}

function exportActivitiesCsv(rows: ActivitySummary[]) {
  const header = [
    'Date',
    'Title',
    'Type',
    'Device',
    'Bike',
    'Distance_km',
    'Elevation_m',
    'MovingTime_sec',
    'AvgPower_W',
    'NP_W',
    'IF',
    'TSS',
    'AvgHR',
    'EF',
    'Decoupling_pct',
    'Work_kJ',
    'FTP',
  ]
  const esc = (v: unknown) => {
    const s = String(v ?? '')
    return s.includes(',') || s.includes('"') ? `"${s.replace(/"/g, '""')}"` : s
  }
  const lines = rows.map((a) =>
    [
      a.start_time.slice(0, 10),
      a.title,
      a.activity_type,
      a.device_name || '',
      a.bike_name || '',
      ((a.distance_m || 0) / 1000).toFixed(2),
      Math.round(a.elevation_gain_m || 0),
      a.moving_time_sec || 0,
      a.avg_power != null ? Math.round(a.avg_power) : '',
      a.normalized_power != null ? Math.round(a.normalized_power) : '',
      a.intensity_factor != null ? a.intensity_factor.toFixed(2) : '',
      a.tss != null ? Math.round(a.tss) : '',
      a.avg_hr != null ? Math.round(a.avg_hr) : '',
      a.efficiency_factor != null ? a.efficiency_factor.toFixed(2) : '',
      a.aerobic_decoupling_pct != null ? a.aerobic_decoupling_pct.toFixed(1) : '',
      a.calories_kj != null ? Math.round(a.calories_kj) : '',
      a.ftp_snapshot != null ? Math.round(a.ftp_snapshot) : '',
    ]
      .map(esc)
      .join(',')
  )
  const blob = new Blob([`\uFEFF${header.join(',')}\n${lines.join('\n')}`], {
    type: 'text/csv;charset=utf-8;',
  })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = `labolab_activities_${new Date().toISOString().slice(0, 10)}.csv`
  a.click()
  URL.revokeObjectURL(url)
}

export function DataListPage() {
  const initFilters = useMemo(() => loadDataFilters(), [])
  const [typeFilter, setTypeFilter] = useState(initFilters.typeFilter)
  const [year, setYear] = useState(initFilters.year)
  const [device, setDevice] = useState(initFilters.device)
  const [range, setRange] = useState(initFilters.range)
  const [search, setSearch] = useState('')
  const [sortKey, setSortKey] = useState<SortKey>('start_time')
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc')
  const [cols, setCols] = useState<Record<ColKey, boolean>>(loadCols)
  const [colsMenuOpen, setColsMenuOpen] = useState(false)
  const [selectedIds, setSelectedIds] = useState<number[]>([])
  const [batchType, setBatchType] = useState('road_cycling')

  const [uploadReport, setUploadReport] = useState<string | null>(null)
  const [reclassifyMsg, setReclassifyMsg] = useState<string | null>(null)
  const [fusionOpen, setFusionOpen] = useState(false)
  const [dragActive, setDragActive] = useState(false)
  const fileRef = useRef<HTMLInputElement>(null)
  const qc = useQueryClient()

  useEffect(() => {
    try {
      localStorage.setItem(DATA_FILTER_KEY, JSON.stringify({ typeFilter, year, device, range }))
    } catch {
      // ignore
    }
  }, [typeFilter, year, device, range])

  useEffect(() => {
    try {
      localStorage.setItem(DATA_COLS_KEY, JSON.stringify(cols))
    } catch {
      // ignore
    }
  }, [cols])

  const queryFilterParams = useMemo(() => {
    if (typeFilter === 'all') return {}
    if (typeFilter.startsWith('sport:')) return { sport_type: typeFilter.slice(6) }
    if (typeFilter.startsWith('act:')) return { activity_type: typeFilter.slice(4) }
    return { activity_type: typeFilter }
  }, [typeFilter])

  const { data, isLoading } = useQuery({
    queryKey: ['activities', typeFilter, year, device, search],
    queryFn: () => api.listActivities({ ...queryFilterParams, year, device, search }),
  })

  const filteredAndSorted = useMemo(() => {
    const raw = data?.activities || []
    const now = Date.now()
    const thisYear = new Date().getFullYear().toString()
    const lastYear = (new Date().getFullYear() - 1).toString()

    const ranged = raw.filter((a) => {
      if (range === 'all') return true
      const d = a.start_time.slice(0, 10)
      if (range === 'this_year') return d.startsWith(thisYear)
      if (range === 'last_year') return d.startsWith(lastYear)
      const ts = new Date(d).getTime()
      if (Number.isNaN(ts)) return true
      if (range === '42d') return now - ts <= 42 * 86400_000
      if (range === '90d') return now - ts <= 90 * 86400_000
      return true
    })

    const copy = [...ranged]
    copy.sort((a, b) => {
      const av = (a as any)[sortKey]
      const bv = (b as any)[sortKey]
      if (sortKey === 'start_time') {
        return sortDir === 'desc'
          ? String(bv || '').localeCompare(String(av || ''))
          : String(av || '').localeCompare(String(bv || ''))
      }
      const an = av == null ? -Infinity : Number(av)
      const bn = bv == null ? -Infinity : Number(bv)
      return sortDir === 'desc' ? bn - an : an - bn
    })
    return copy
  }, [data?.activities, range, sortKey, sortDir])

  const summary = useMemo(() => {
    let distM = 0
    let elevM = 0
    let durSec = 0
    let totalTss = 0
    let npSum = 0
    let npCnt = 0
    let hrSum = 0
    let hrCnt = 0
    let efSum = 0
    let efCnt = 0
    for (const a of filteredAndSorted) {
      distM += a.distance_m || 0
      elevM += a.elevation_gain_m || 0
      durSec += a.moving_time_sec || 0
      totalTss += a.tss || 0
      if (a.normalized_power) {
        npSum += a.normalized_power
        npCnt++
      }
      if (a.avg_hr) {
        hrSum += a.avg_hr
        hrCnt++
      }
      if (a.efficiency_factor) {
        efSum += a.efficiency_factor
        efCnt++
      }
    }
    return {
      count: filteredAndSorted.length,
      distanceKm: (distM / 1000).toFixed(1),
      elevationM: Math.round(elevM),
      durationSec: durSec,
      totalTss: Math.round(totalTss),
      avgNp: npCnt ? Math.round(npSum / npCnt) : null,
      avgHr: hrCnt ? Math.round(hrSum / hrCnt) : null,
      avgEf: efCnt ? (efSum / efCnt).toFixed(2) : null,
    }
  }, [filteredAndSorted])

  const facetCounts = useMemo(() => {
    const actMap: Record<string, number> = {}
    for (const item of data?.facets?.activity_types || []) {
      const k = normalizeActivityType(item.value)
      actMap[k] = (actMap[k] || 0) + item.count
    }
    const sportMap: Record<string, number> = {}
    for (const item of data?.facets?.sport_types || []) {
      sportMap[item.value] = item.count
    }
    return { actMap, sportMap }
  }, [data?.facets?.activity_types, data?.facets?.sport_types])

  const invalidateAll = () => {
    qc.invalidateQueries({ queryKey: ['activities'] })
    qc.invalidateQueries({ queryKey: ['overview'] })
    qc.invalidateQueries({ queryKey: ['calendar'] })
    qc.invalidateQueries({ queryKey: ['geo-routes'] })
  }

  const reclassifyMut = useMutation({
    mutationFn: () => api.reclassifyActivities(),
    onSuccess: (res) => {
      setReclassifyMsg(
        res.updated > 0 ? `已扫描 ${res.total} 条，更新 ${res.updated} 条类型` : `已扫描 ${res.total} 条，均为最新`
      )
      invalidateAll()
      setTimeout(() => setReclassifyMsg(null), 4000)
    },
  })

  const uploadMut = useMutation({
    mutationFn: (files: File[]) => api.uploadActivities(files),
    onSuccess: (res) => {
      const lines = res.results.map(
        (r) => `${r.filename}: ${r.status === 'ingested' ? '已入库' : r.status === 'duplicate' ? '重复跳过' : r.message}`
      )
      setUploadReport(lines.join(' | '))
      invalidateAll()
    },
  })

  const batchMergeMut = useMutation({
    mutationFn: () => api.batchMergeActivities(),
    onSuccess: (res) => {
      setReclassifyMsg(`已合并 ${res.merged_count} 组双录活动（可在详情页撤销）`)
      qc.invalidateQueries({ queryKey: ['activity-overlaps'] })
      invalidateAll()
      setTimeout(() => setReclassifyMsg(null), 5000)
    },
  })

  const batchActionMut = useMutation({
    mutationFn: (body: { ids: number[]; action: 'delete' | 'set_type'; activity_type?: string }) =>
      api.batchActivities(body),
    onSuccess: (res) => {
      setReclassifyMsg(`批量操作完成：影响 ${res.affected} 条记录`)
      setSelectedIds([])
      invalidateAll()
      setTimeout(() => setReclassifyMsg(null), 4000)
    },
  })

  const deleteMut = useMutation({
    mutationFn: (id: number) => api.deleteActivity(id),
    onSuccess: invalidateAll,
  })

  const toggleSort = (key: SortKey) => {
    if (sortKey === key) {
      setSortDir((d) => (d === 'desc' ? 'asc' : 'desc'))
    } else {
      setSortKey(key)
      setSortDir('desc')
    }
  }

  const allChecked =
    filteredAndSorted.length > 0 && filteredAndSorted.every((a) => selectedIds.includes(a.id))

  const toggleAll = () => {
    if (allChecked) {
      setSelectedIds([])
    } else {
      setSelectedIds(filteredAndSorted.map((a) => a.id))
    }
  }

  const toggleRow = (id: number) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]))
  }

  const hasActiveFilter =
    typeFilter !== 'all' || year !== 'all' || device !== 'all' || range !== 'all' || search.trim() !== ''

  const handleFiles = (files: FileList | null) => {
    if (!files || files.length === 0) return
    uploadMut.mutate(Array.from(files))
  }

  const SortTh = ({ label, k, align = 'right' }: { label: string; k: SortKey; align?: 'left' | 'right' }) => (
    <th
      onClick={() => toggleSort(k)}
      className={`cursor-pointer select-none px-2.5 py-2.5 transition hover:text-cyan-400 ${
        align === 'right' ? 'text-right' : 'text-left'
      } ${sortKey === k ? 'text-cyan-400' : ''}`}
    >
      <span className="inline-flex items-center gap-0.5">
        {label}
        <ArrowUpDown className={`h-2.5 w-2.5 ${sortKey === k ? 'opacity-100' : 'opacity-35'}`} />
      </span>
    </th>
  )

  return (
    <div className="w-full space-y-4 p-5">
      {/* Integrated click + drag-and-drop batch upload zone */}
      <div
        role="button"
        tabIndex={0}
        onClick={() => !uploadMut.isPending && fileRef.current?.click()}
        onKeyDown={(e) => {
          if ((e.key === 'Enter' || e.key === ' ') && !uploadMut.isPending) {
            e.preventDefault()
            fileRef.current?.click()
          }
        }}
        onDragOver={(e) => {
          e.preventDefault()
          setDragActive(true)
        }}
        onDragLeave={() => setDragActive(false)}
        onDrop={(e) => {
          e.preventDefault()
          setDragActive(false)
          handleFiles(e.dataTransfer.files)
        }}
        className={`cursor-pointer rounded-xl border border-dashed px-4 py-2.5 text-center text-xs transition ${
          dragActive
            ? 'border-cyan-400 bg-cyan-500/10 text-cyan-200'
            : 'border-slate-700 bg-[#0f131b] text-slate-400 hover:border-cyan-500/60'
        }`}
      >
        <input
          ref={fileRef}
          type="file"
          accept=".fit,.gpx"
          multiple
          className="hidden"
          onChange={(e) => {
            handleFiles(e.target.files)
            e.target.value = ''
          }}
        />
        <div className="inline-flex items-center gap-2">
          <Upload className="h-3.5 w-3.5 text-cyan-400" />
          <span>{uploadMut.isPending ? '正在解析 .fit / .gpx...' : '点击或拖拽批量上传 .fit / .gpx'}</span>
        </div>
        {uploadReport && (
          <div className="mt-1 flex items-center justify-center gap-1.5 text-emerald-400">
            <CheckCircle2 className="h-3.5 w-3.5" /> {uploadReport}
          </div>
        )}
      </div>

      {/* Dual-recording overlap alert */}
      {data?.overlap_alerts && data.overlap_alerts.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-2 text-xs text-amber-200">
          <div className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0 text-amber-400" />
            <span>
              <strong>{data.overlap_alerts.length}</strong> 组疑似双录重叠（{data.overlap_alerts[0].activity_a.title}）
            </span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setFusionOpen(true)}
              className="inline-flex items-center gap-1 rounded-lg border border-amber-500/40 bg-white/90 px-2.5 py-1 text-xs font-medium text-amber-900 hover:bg-white"
            >
              <GitMerge className="h-3.5 w-3.5 text-[#FC4C02]" /> 融合工作台
            </button>
            <button
              type="button"
              disabled={batchMergeMut.isPending}
              onClick={() => {
                if (confirm(`一键智能合并全部 ${data.overlap_alerts.length} 组双录活动？`)) {
                  batchMergeMut.mutate()
                }
              }}
              className="inline-flex items-center gap-1 rounded-lg bg-[#FC4C02] px-2.5 py-1 text-xs font-semibold text-white hover:bg-[#E34402] disabled:opacity-50"
            >
              <Sparkles className="h-3.5 w-3.5" />
              {batchMergeMut.isPending ? '合并中...' : `一键合并 (${data.overlap_alerts.length})`}
            </button>
          </div>
        </div>
      )}

      {/* ICU Summary Ribbon */}
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-8">
        {[
          { label: '场次', val: String(summary.count) },
          { label: '总时长', val: formatDuration(summary.durationSec) },
          { label: '总距离', val: `${summary.distanceKm} km`, cls: 'text-cyan-400' },
          { label: '总爬升', val: `${summary.elevationM} m`, cls: 'text-emerald-400' },
          { label: '总负荷', val: `${summary.totalTss} TSS`, cls: 'text-amber-400' },
          { label: '均 NP', val: summary.avgNp ? `${summary.avgNp} W` : '--' },
          { label: '均心率', val: summary.avgHr ? `${summary.avgHr} bpm` : '--' },
          { label: '均 EF', val: summary.avgEf ?? '--' },
        ].map((kpi) => (
          <div key={kpi.label} className="rounded-lg border border-slate-800/80 bg-[#0f131b] px-3 py-2">
            <div className="text-[10px] text-slate-500">{kpi.label}</div>
            <div className={`mt-0.5 font-mono text-sm font-semibold tabular-nums ${kpi.cls || 'text-slate-100'}`}>
              {kpi.val}
            </div>
          </div>
        ))}
      </div>

      {/* Filter & Quick Range Bar */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex rounded-lg border border-slate-800 bg-[#0f131b] p-0.5 text-[11px]">
          {[
            { id: 'all', label: '全部' },
            { id: '42d', label: '42天' },
            { id: '90d', label: '90天' },
            { id: 'this_year', label: '今年' },
            { id: 'last_year', label: '去年' },
          ].map((r) => (
            <button
              key={r.id}
              onClick={() => setRange(r.id)}
              className={`rounded-md px-2 py-1 transition ${
                range === r.id ? 'bg-cyan-500/20 font-medium text-cyan-300' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              {r.label}
            </button>
          ))}
        </div>

        <div className="relative min-w-[170px] flex-1 max-w-xs">
          <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-500" />
          <input
            type="text"
            placeholder="搜索标题 / 设备"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="w-full rounded-lg border border-slate-800 bg-[#0f131b] py-1.5 pl-8 pr-3 text-xs text-white placeholder-slate-500 focus:border-cyan-400 focus:outline-none"
          />
        </div>

        <label className="inline-flex items-center gap-1 rounded-lg border border-slate-800 bg-[#0f131b] px-2 py-1.5 text-xs">
          <Calendar className="h-3.5 w-3.5 text-cyan-400" />
          <select value={year} onChange={(e) => setYear(e.target.value)} className="bg-transparent text-xs focus:outline-none">
            <option value="all">全部年份</option>
            {(data?.facets?.years || []).map((y) => (
              <option key={y.value} value={y.value}>
                {y.value} ({y.count})
              </option>
            ))}
          </select>
        </label>

        <label className="inline-flex items-center gap-1 rounded-lg border border-slate-800 bg-[#0f131b] px-2 py-1.5 text-xs">
          <Cpu className="h-3.5 w-3.5 text-amber-400" />
          <select value={device} onChange={(e) => setDevice(e.target.value)} className="max-w-[140px] bg-transparent text-xs focus:outline-none">
            <option value="all">全部设备</option>
            {(data?.facets?.devices || []).map((d) => (
              <option key={d.value} value={d.value}>
                {d.value} ({d.count})
              </option>
            ))}
          </select>
        </label>

        <label className="inline-flex items-center gap-1 rounded-lg border border-slate-800 bg-[#0f131b] px-2 py-1.5 text-xs">
          <Bike className="h-3.5 w-3.5 text-emerald-400" />
          <select value={typeFilter} onChange={(e) => setTypeFilter(e.target.value)} className="bg-transparent text-xs focus:outline-none">
            <option value="all">全部类型</option>
            <option value="sport:cycling">全部骑行 {facetCounts.sportMap.cycling ? `(${facetCounts.sportMap.cycling})` : ''}</option>
            <optgroup label="骑行细分">
              {CYCLING_SUBTYPE_LIST.map((t) => (
                <option key={t.value} value={`act:${t.value}`}>
                  {t.label} {facetCounts.actMap[t.value] ? `(${facetCounts.actMap[t.value]})` : ''}
                </option>
              ))}
            </optgroup>
            <optgroup label="其他运动">
              {OTHER_SPORT_TYPE_LIST.map((t) => (
                <option key={t.value} value={`act:${t.value}`}>
                  {t.label} {facetCounts.actMap[t.value] ? `(${facetCounts.actMap[t.value]})` : ''}
                </option>
              ))}
            </optgroup>
          </select>
        </label>

        <button
          type="button"
          disabled={reclassifyMut.isPending}
          onClick={() => reclassifyMut.mutate()}
          className="inline-flex items-center gap-1 rounded-lg border border-slate-700/80 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-300 hover:border-cyan-500/40"
        >
          <Sparkles className="h-3 w-3 text-amber-400" />
          {reclassifyMut.isPending ? '识别中' : '识别类型'}
        </button>

        {/* Columns popover */}
        <div className="relative">
          <button
            type="button"
            onClick={() => setColsMenuOpen((v) => !v)}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-700/80 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-300 hover:border-cyan-500/40"
          >
            <Columns3 className="h-3.5 w-3.5" /> 列
          </button>
          {colsMenuOpen && (
            <div className="absolute left-0 z-30 mt-1.5 w-36 rounded-xl border border-slate-700 bg-[#0f131b] p-2 shadow-xl">
              {ALL_COLS.map((c) => (
                <label key={c.key} className="flex cursor-pointer items-center gap-2 rounded px-1.5 py-1 text-xs text-slate-200 hover:bg-slate-800">
                  <input
                    type="checkbox"
                    checked={cols[c.key]}
                    onChange={(e) => setCols((prev) => ({ ...prev, [c.key]: e.target.checked }))}
                  />
                  {c.label}
                </label>
              ))}
            </div>
          )}
        </div>

        <button
          type="button"
          onClick={() => exportActivitiesCsv(filteredAndSorted)}
          className="inline-flex items-center gap-1 rounded-lg border border-slate-700/80 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-300 hover:border-cyan-500/40"
        >
          <Download className="h-3.5 w-3.5" /> CSV
        </button>

        {hasActiveFilter && (
          <button
            type="button"
            onClick={() => {
              setTypeFilter('all')
              setYear('all')
              setDevice('all')
              setRange('all')
              setSearch('')
            }}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-700/80 px-2 py-1.5 text-xs text-slate-400 hover:text-cyan-300"
          >
            <RotateCcw className="h-3 w-3" /> 重置
          </button>
        )}
      </div>

      {/* Multi-select batch action bar */}
      {selectedIds.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 rounded-xl border border-cyan-500/40 bg-cyan-500/10 px-4 py-2 text-xs">
          <span className="font-mono font-semibold text-cyan-300">已选 {selectedIds.length} 条</span>
          <div className="flex items-center gap-1.5">
            <select
              value={batchType}
              onChange={(e) => setBatchType(e.target.value)}
              className="rounded border border-slate-700 bg-[#0f131b] px-2 py-1 text-xs"
            >
              {[...CYCLING_SUBTYPE_LIST, ...OTHER_SPORT_TYPE_LIST].map((t) => (
                <option key={t.value} value={t.value}>
                  {t.label}
                </option>
              ))}
            </select>
            <button
              onClick={() => batchActionMut.mutate({ ids: selectedIds, action: 'set_type', activity_type: batchType })}
              className="rounded bg-cyan-500 px-2.5 py-1 font-medium text-slate-950 hover:bg-cyan-400"
            >
              批量改类型
            </button>
          </div>
          <button
            onClick={() => exportActivitiesCsv(filteredAndSorted.filter((a) => selectedIds.includes(a.id)))}
            className="inline-flex items-center gap-1 rounded border border-slate-700 bg-[#0f131b] px-2.5 py-1 hover:border-cyan-400"
          >
            <Download className="h-3 w-3" /> 导出所选
          </button>
          <button
            onClick={() => {
              if (confirm(`确认删除选中的 ${selectedIds.length} 条活动记录？`)) {
                batchActionMut.mutate({ ids: selectedIds, action: 'delete' })
              }
            }}
            className="inline-flex items-center gap-1 rounded border border-rose-500/40 bg-rose-500/15 px-2.5 py-1 text-rose-300 hover:bg-rose-500/25"
          >
            <Trash2 className="h-3 w-3" /> 删除
          </button>
          <button onClick={() => setSelectedIds([])} className="ml-auto text-slate-400 hover:text-white">
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {reclassifyMsg && (
        <div className="flex items-center gap-2 rounded-xl border border-emerald-500/35 bg-emerald-500/10 px-4 py-2 text-xs text-emerald-300">
          <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
          <span>{reclassifyMsg}</span>
        </div>
      )}

      {/* High-density ICU Table */}
      <div className="overflow-x-auto rounded-xl border border-slate-800/80 bg-[#0f131b]">
        <table className="w-full text-left text-xs">
          <thead className="border-b border-slate-800 bg-[#121722] text-[10px] font-semibold uppercase tracking-wider text-slate-400">
            <tr>
              <th className="w-8 px-3 py-2.5">
                <input type="checkbox" checked={allChecked} onChange={toggleAll} />
              </th>
              <SortTh label="日期" k="start_time" align="left" />
              <th className="px-3 py-2.5">活动 / 设备</th>
              {cols.skyline && <th className="px-2 py-2.5">强度图</th>}
              {cols.distance && <SortTh label="距离" k="distance_m" />}
              {cols.elevation && <SortTh label="爬升" k="elevation_gain_m" />}
              {cols.duration && <SortTh label="时长" k="moving_time_sec" />}
              {cols.power && <SortTh label="Avg/NP" k="normalized_power" />}
              {cols.if_pct && <SortTh label="IF%" k="intensity_factor" />}
              {cols.tss && <SortTh label="TSS" k="tss" />}
              {cols.hr && <SortTh label="心率" k="avg_hr" />}
              {cols.ef && <SortTh label="EF" k="efficiency_factor" />}
              {cols.decoupling && <SortTh label="解耦" k="aerobic_decoupling_pct" />}
              {cols.ftp && <th className="px-2.5 py-2.5 text-right">FTP</th>}
              {cols.calories && <th className="px-2.5 py-2.5 text-right">kJ</th>}
              <th className="w-10 px-3 py-2.5 text-right" />
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-800/60 font-mono tabular-nums">
            {isLoading ? (
              <tr>
                <td colSpan={16} className="py-10 text-center font-sans text-slate-500">
                  加载中...
                </td>
              </tr>
            ) : filteredAndSorted.length === 0 ? (
              <tr>
                <td colSpan={16} className="py-12 text-center font-sans text-slate-500">
                  暂无活动记录，拖入 .fit 或 .gpx 文件开始分析。
                </td>
              </tr>
            ) : (
              filteredAndSorted.map((a) => {
                const meta = getActivityTypeMeta(a.activity_type, a.sport_type)
                const checked = selectedIds.includes(a.id)
                return (
                  <tr
                    key={a.id}
                    className={`transition hover:bg-slate-800/35 ${checked ? 'bg-cyan-500/5' : ''}`}
                  >
                    <td className="px-3 py-2">
                      <input type="checkbox" checked={checked} onChange={() => toggleRow(a.id)} />
                    </td>
                    <td className="whitespace-nowrap px-2.5 py-2 text-[11px] text-slate-400">
                      {a.start_time.slice(0, 10)}
                    </td>
                    <td className="min-w-[190px] px-3 py-2 font-sans">
                      <div className="flex items-center gap-2">
                        <span
                          className="h-5 w-1 shrink-0 rounded-full"
                          style={{ backgroundColor: meta.accent }}
                        />
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <Link
                              to={`/data/${a.id}`}
                              className="truncate font-medium text-slate-100 hover:text-cyan-300"
                            >
                              {a.title}
                            </Link>
                            <ActivityTypeBadge activityType={a.activity_type} sportType={a.sport_type} compact />
                            {a.merged_from_json && (
                              <span className="inline-flex shrink-0 items-center gap-0.5 rounded-full border border-indigo-400/35 bg-indigo-500/10 px-1.5 py-0.5 text-[9px] text-indigo-400">
                                <GitMerge className="h-2.5 w-2.5" /> 融合
                              </span>
                            )}
                          </div>
                          <div className="truncate text-[10px] text-slate-500">
                            {a.device_name || 'Unknown'}
                            {a.bike_name ? ` · ${a.bike_name}` : ''}
                          </div>
                        </div>
                      </div>
                    </td>
                    {cols.skyline && (
                      <td className="px-2 py-2">
                        <SkylineSpark skyline={a.skyline} />
                      </td>
                    )}
                    {cols.distance && (
                      <td className="whitespace-nowrap px-2.5 py-2 text-right text-slate-200">
                        {((a.distance_m || 0) / 1000).toFixed(1)}
                      </td>
                    )}
                    {cols.elevation && (
                      <td className="whitespace-nowrap px-2.5 py-2 text-right text-slate-300">
                        {Math.round(a.elevation_gain_m || 0)}
                      </td>
                    )}
                    {cols.duration && (
                      <td className="whitespace-nowrap px-2.5 py-2 text-right text-slate-300">
                        {formatDuration(a.moving_time_sec)}
                      </td>
                    )}
                    {cols.power && (
                      <td className="whitespace-nowrap px-2.5 py-2 text-right text-cyan-300">
                        {a.avg_power != null ? Math.round(a.avg_power) : '--'} /{' '}
                        {a.normalized_power != null ? Math.round(a.normalized_power) : '--'}
                      </td>
                    )}
                    {cols.if_pct && (
                      <td className="whitespace-nowrap px-2.5 py-2 text-right text-slate-300">
                        {a.intensity_factor != null ? `${Math.round(a.intensity_factor * 100)}%` : '--'}
                      </td>
                    )}
                    {cols.tss && (
                      <td className="whitespace-nowrap px-2.5 py-2 text-right font-semibold text-amber-300">
                        {a.tss != null ? Math.round(a.tss) : '--'}
                        {a.tss_source === 'hr' && <span className="ml-0.5 text-[9px] text-rose-400">*</span>}
                      </td>
                    )}
                    {cols.hr && (
                      <td className="whitespace-nowrap px-2.5 py-2 text-right text-rose-300">
                        {a.avg_hr != null ? Math.round(a.avg_hr) : '--'}
                      </td>
                    )}
                    {cols.ef && (
                      <td className="whitespace-nowrap px-2.5 py-2 text-right text-emerald-300">
                        {a.efficiency_factor != null ? a.efficiency_factor.toFixed(2) : '--'}
                      </td>
                    )}
                    {cols.decoupling && (
                      <td
                        className={`whitespace-nowrap px-2.5 py-2 text-right ${
                          a.aerobic_decoupling_pct != null && a.aerobic_decoupling_pct > 5
                            ? 'text-rose-400'
                            : 'text-slate-400'
                        }`}
                      >
                        {a.aerobic_decoupling_pct != null ? `${a.aerobic_decoupling_pct.toFixed(1)}%` : '--'}
                      </td>
                    )}
                    {cols.ftp && (
                      <td className="whitespace-nowrap px-2.5 py-2 text-right text-slate-400">
                        {a.ftp_snapshot != null ? Math.round(a.ftp_snapshot) : '--'}
                      </td>
                    )}
                    {cols.calories && (
                      <td className="whitespace-nowrap px-2.5 py-2 text-right text-slate-400">
                        {a.calories_kj != null ? Math.round(a.calories_kj) : '--'}
                      </td>
                    )}
                    <td className="px-3 py-2 text-right">
                      <button
                        onClick={() => {
                          if (confirm(`确认移除「${a.title}」？`)) deleteMut.mutate(a.id)
                        }}
                        className="rounded p-1 text-slate-500 hover:bg-rose-500/10 hover:text-rose-400"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </td>
                  </tr>
                )
              })
            )}
          </tbody>
        </table>
      </div>

      <FusionModal open={fusionOpen} onClose={() => setFusionOpen(false)} />
    </div>
  )
}
