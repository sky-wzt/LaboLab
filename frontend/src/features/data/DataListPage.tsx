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
} from 'lucide-react'
import { api } from '@/lib/api'
import { formatDuration } from '@/lib/format'
import {
  ActivityTypeBadge,
  CYCLING_SUBTYPE_LIST,
  OTHER_SPORT_TYPE_LIST,
  normalizeActivityType,
} from '@/lib/activityTypes'
import { FusionModal } from './FusionModal'

const DATA_FILTER_KEY = 'labolab_data_filters_v1'

function loadDataFilters(): { typeFilter: string; year: string; device: string } {
  try {
    const raw = localStorage.getItem(DATA_FILTER_KEY)
    if (!raw) return { typeFilter: 'all', year: 'all', device: 'all' }
    const p = JSON.parse(raw)
    let tf = 'all'
    if (typeof p.typeFilter === 'string') {
      tf = p.typeFilter
    } else if (typeof p.sportType === 'string' && p.sportType !== 'all') {
      tf = p.sportType === 'cycling' ? 'sport:cycling' : `act:${p.sportType}`
    }
    return {
      typeFilter: tf,
      year: typeof p.year === 'string' ? p.year : 'all',
      device: typeof p.device === 'string' ? p.device : 'all',
    }
  } catch {
    return { typeFilter: 'all', year: 'all', device: 'all' }
  }
}

export function DataListPage() {
  const initFilters = useMemo(() => loadDataFilters(), [])
  const [typeFilter, setTypeFilter] = useState(initFilters.typeFilter)
  const [year, setYear] = useState(initFilters.year)
  const [device, setDevice] = useState(initFilters.device)
  const [search, setSearch] = useState('')
  const [uploadReport, setUploadReport] = useState<string | null>(null)
  const [reclassifyMsg, setReclassifyMsg] = useState<string | null>(null)
  const [fusionOpen, setFusionOpen] = useState(false)
  const [dragActive, setDragActive] = useState(false)
  const fileRef = useRef<HTMLInputElement>(null)
  const qc = useQueryClient()

  useEffect(() => {
    try {
      localStorage.setItem(DATA_FILTER_KEY, JSON.stringify({ typeFilter, year, device }))
    } catch {
      // ignore
    }
  }, [typeFilter, year, device])

  const queryFilterParams = useMemo(() => {
    if (typeFilter === 'all') return {}
    if (typeFilter.startsWith('sport:')) {
      return { sport_type: typeFilter.slice(6) }
    }
    if (typeFilter.startsWith('act:')) {
      return { activity_type: typeFilter.slice(4) }
    }
    return { activity_type: typeFilter }
  }, [typeFilter])

  const { data, isLoading } = useQuery({
    queryKey: ['activities', typeFilter, year, device, search],
    queryFn: () => api.listActivities({ ...queryFilterParams, year, device, search }),
  })

  const hasActiveFilter = typeFilter !== 'all' || year !== 'all' || device !== 'all' || search.trim() !== ''
  const filteredSummary = useMemo(() => {
    const list = data?.activities || []
    let distM = 0
    let elevM = 0
    for (const a of list) {
      distM += a.distance_m || 0
      elevM += a.elevation_gain_m || 0
    }
    return {
      count: list.length,
      distanceKm: (distM / 1000).toFixed(1),
      elevationM: Math.round(elevM),
    }
  }, [data?.activities])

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

  const reclassifyMut = useMutation({
    mutationFn: () => api.reclassifyActivities(),
    onSuccess: (res) => {
      setReclassifyMsg(
        res.updated > 0
          ? `已完成扫描：共 ${res.total} 条活动，更新了 ${res.updated} 条骑行细分类型`
          : `已完成扫描（共 ${res.total} 条），所有活动类型均已是最新`
      )
      qc.invalidateQueries({ queryKey: ['activities'] })
      qc.invalidateQueries({ queryKey: ['overview'] })
      qc.invalidateQueries({ queryKey: ['calendar'] })
      setTimeout(() => setReclassifyMsg(null), 5000)
    },
  })

  const uploadMut = useMutation({
    mutationFn: (files: File[]) => api.uploadActivities(files),
    onSuccess: (res) => {
      const lines = res.results.map(
        (r) => `${r.filename}: ${r.status === 'ingested' ? '已入库' : r.status === 'duplicate' ? '重复跳过' : r.message}`
      )
      setUploadReport(lines.join(' | '))
      qc.invalidateQueries({ queryKey: ['activities'] })
      qc.invalidateQueries({ queryKey: ['overview'] })
      qc.invalidateQueries({ queryKey: ['calendar'] })
    },
  })

  const batchMergeMut = useMutation({
    mutationFn: () => api.batchMergeActivities(),
    onSuccess: (res) => {
      setReclassifyMsg(
        `双源智能融合完成：已合并 ${res.merged_count} 组重叠活动（原始记录已安全归档，支持在活动详情页一键撤销）`
      )
      qc.invalidateQueries({ queryKey: ['activities'] })
      qc.invalidateQueries({ queryKey: ['activity-overlaps'] })
      qc.invalidateQueries({ queryKey: ['overview'] })
      qc.invalidateQueries({ queryKey: ['calendar'] })
      qc.invalidateQueries({ queryKey: ['geo-routes'] })
      setTimeout(() => setReclassifyMsg(null), 6000)
    },
  })

  const deleteMut = useMutation({
    mutationFn: (id: number) => api.deleteActivity(id),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['activities'] })
      qc.invalidateQueries({ queryKey: ['overview'] })
      qc.invalidateQueries({ queryKey: ['calendar'] })
    },
  })

  const handleFiles = (files: FileList | null) => {
    if (!files || files.length === 0) return
    uploadMut.mutate(Array.from(files))
  }

  return (
    <div className="w-full space-y-5 p-6">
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
        className={`cursor-pointer rounded-xl border border-dashed px-4 py-3 text-center text-xs transition ${
          dragActive
            ? 'border-cyan-400 bg-cyan-500/10 text-cyan-200'
            : 'border-slate-700 bg-[#0f131b] text-slate-400 hover:border-cyan-500/60 hover:bg-[#131924]'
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
        <div className="inline-flex items-center justify-center gap-2">
          <Upload className="h-3.5 w-3.5 text-cyan-400" />
          <span>
            {uploadMut.isPending
              ? '正在批量解析并归档 .fit / .gpx 文件...'
              : '点击批量上传或直接将 .fit / .gpx 文件拖拽至此区域自动解析归档'}
          </span>
        </div>
        {uploadReport && (
          <div className="mt-1.5 flex items-center justify-center gap-1.5 text-emerald-300">
            <CheckCircle2 className="h-3.5 w-3.5" /> {uploadReport}
          </div>
        )}
      </div>

      {/* Dual-recording overlap alert + One-click Smart Fusion */}
      {data?.overlap_alerts && data.overlap_alerts.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-2.5 text-xs text-amber-200">
          <div className="flex items-center gap-2.5">
            <AlertTriangle className="h-4 w-4 shrink-0 text-amber-400" />
            <span>
              检测到 <strong>{data.overlap_alerts.length}</strong> 组时间重叠的疑似双录活动（间隔 ≤10 分钟，如「
              {data.overlap_alerts[0].activity_a.title}」与「{data.overlap_alerts[0].activity_b.title}」）。
            </span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setFusionOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-amber-500/40 bg-white/90 px-3 py-1 text-xs font-medium text-amber-900 transition hover:bg-white"
            >
              <GitMerge className="h-3.5 w-3.5 text-[#FC4C02]" /> 逐组融合工作台
            </button>
            <button
              type="button"
              disabled={batchMergeMut.isPending}
              onClick={() => {
                if (
                  confirm(
                    `确定一键智能合并全部 ${data.overlap_alerts.length} 组双录活动吗？\n系统将按 1Hz 时间戳自动优选 GPS/功率/心率/踏频通道，原记录安全归档并支持随时撤销。`
                  )
                ) {
                  batchMergeMut.mutate()
                }
              }}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#FC4C02] px-3 py-1 text-xs font-semibold text-white shadow-sm transition hover:bg-[#E34402] disabled:opacity-50"
            >
              <Sparkles className="h-3.5 w-3.5" />
              {batchMergeMut.isPending ? '正在智能融合...' : `一键合并全部 (${data.overlap_alerts.length})`}
            </button>
          </div>
        </div>
      )}

      {/* Filter Bar */}
      <div className="flex flex-wrap items-center gap-2.5">
        <div className="relative flex-1 min-w-[200px] max-w-xs">
          <Search className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-slate-500" />
          <input
            type="text"
            placeholder="搜索标题或设备..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="w-full rounded-lg border border-slate-800 bg-[#0f131b] py-2 pl-8 pr-3 text-xs text-white placeholder-slate-500 focus:border-cyan-400 focus:outline-none"
          />
        </div>

        {/* Year Filter */}
        <label className="inline-flex items-center gap-1.5 rounded-lg border border-slate-800 bg-[#0f131b] px-2.5 py-1.5 text-xs text-slate-300">
          <Calendar className="h-3.5 w-3.5 text-cyan-400" />
          <select
            value={year}
            onChange={(e) => setYear(e.target.value)}
            className="bg-transparent text-xs text-white focus:outline-none"
          >
            <option value="all" className="bg-[#0f131b]">
              全部年份
            </option>
            {(data?.facets?.years || []).map((y) => (
              <option key={y.value} value={y.value} className="bg-[#0f131b]">
                {y.value} 年 ({y.count})
              </option>
            ))}
          </select>
        </label>

        {/* Device Filter */}
        <label className="inline-flex items-center gap-1.5 rounded-lg border border-slate-800 bg-[#0f131b] px-2.5 py-1.5 text-xs text-slate-300">
          <Cpu className="h-3.5 w-3.5 text-amber-400" />
          <select
            value={device}
            onChange={(e) => setDevice(e.target.value)}
            className="max-w-[180px] bg-transparent text-xs text-white focus:outline-none"
          >
            <option value="all" className="bg-[#0f131b]">
              全部设备
            </option>
            {(data?.facets?.devices || []).map((d) => (
              <option key={d.value} value={d.value} className="bg-[#0f131b]">
                {d.value} ({d.count})
              </option>
            ))}
          </select>
        </label>

        {/* Cycling Subtype & Sport Filter */}
        <label className="inline-flex items-center gap-1.5 rounded-lg border border-slate-800 bg-[#0f131b] px-2.5 py-1.5 text-xs text-slate-300">
          <Bike className="h-3.5 w-3.5 text-emerald-400" />
          <select
            value={typeFilter}
            onChange={(e) => setTypeFilter(e.target.value)}
            className="bg-transparent text-xs text-white focus:outline-none"
          >
            <option value="all" className="bg-[#0f131b]">
              全部骑行/运动类型
            </option>
            <option value="sport:cycling" className="bg-[#0f131b]">
              全部骑行{facetCounts.sportMap.cycling ? ` (${facetCounts.sportMap.cycling})` : ''}
            </option>
            <optgroup label="骑行细分类型" className="bg-[#0f131b]">
              {CYCLING_SUBTYPE_LIST.map((t) => {
                const cnt = facetCounts.actMap[t.value] || 0
                return (
                  <option key={t.value} value={`act:${t.value}`} className="bg-[#0f131b]">
                    {t.label}
                    {cnt > 0 ? ` (${cnt})` : ''}
                  </option>
                )
              })}
            </optgroup>
            <optgroup label="其他运动" className="bg-[#0f131b]">
              {OTHER_SPORT_TYPE_LIST.map((t) => {
                const cnt = facetCounts.actMap[t.value] || 0
                return (
                  <option key={t.value} value={`act:${t.value}`} className="bg-[#0f131b]">
                    {t.label}
                    {cnt > 0 ? ` (${cnt})` : ''}
                  </option>
                )
              })}
            </optgroup>
          </select>
        </label>

        <button
          type="button"
          disabled={reclassifyMut.isPending}
          onClick={() => reclassifyMut.mutate()}
          title="重新扫描已入库活动的 FIT 运动子类型与标题，自动细分公路/山地/砾石/骑行台/虚拟骑行等"
          className="inline-flex items-center gap-1 rounded-lg border border-slate-700/80 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-300 transition hover:border-cyan-500/40 hover:text-cyan-300 disabled:opacity-50"
        >
          <Sparkles className="h-3 w-3 text-amber-400" />
          {reclassifyMut.isPending ? '识别中...' : '识别骑行类型'}
        </button>

        {hasActiveFilter && (
          <button
            type="button"
            onClick={() => {
              setTypeFilter('all')
              setYear('all')
              setDevice('all')
              setSearch('')
            }}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-700/80 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-300 transition hover:border-cyan-500/40 hover:text-cyan-300"
          >
            <RotateCcw className="h-3 w-3" /> 重置
          </button>
        )}

        <div className="ml-auto font-mono text-[11px] tabular-nums text-slate-400">
          共 <span className="text-white">{filteredSummary.count}</span> 场 ·{' '}
          <span className="text-cyan-300">{filteredSummary.distanceKm} km</span> ·{' '}
          <span className="text-emerald-300">{filteredSummary.elevationM} m</span>
        </div>
      </div>

      {reclassifyMsg && (
        <div className="flex items-center gap-2 rounded-xl border border-emerald-500/35 bg-emerald-500/10 px-4 py-2 text-xs text-emerald-300">
          <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
          <span>{reclassifyMsg}</span>
        </div>
      )}

      {/* Table */}
      <div className="overflow-x-auto rounded-xl border border-slate-800/80 bg-[#0f131b]">
        <table className="w-full text-left text-xs">
          <thead className="border-b border-slate-800 bg-[#121722] text-[11px] uppercase tracking-wider text-slate-400">
            <tr>
              <th className="px-4 py-3">日期</th>
              <th className="px-3 py-3">标题 / 设备</th>
              <th className="px-3 py-3 text-right">距离</th>
              <th className="px-3 py-3 text-right">爬升</th>
              <th className="px-3 py-3 text-right">移动时长</th>
              <th className="px-3 py-3 text-right">Avg / NP</th>
              <th className="px-3 py-3 text-right">IF</th>
              <th className="px-3 py-3 text-right">TSS</th>
              <th className="px-3 py-3 text-right">均心率</th>
              <th className="px-3 py-3 text-right">EF</th>
              <th className="px-4 py-3 text-right">操作</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-800/60 font-mono tabular-nums">
            {isLoading ? (
              <tr>
                <td colSpan={11} className="py-10 text-center font-sans text-slate-500">
                  加载中...
                </td>
              </tr>
            ) : data?.activities.length === 0 ? (
              <tr>
                <td colSpan={11} className="py-12 text-center font-sans text-slate-500">
                  暂无活动记录，拖入 `.fit` 或 `.gpx` 文件开始分析。
                </td>
              </tr>
            ) : (
              data?.activities.map((a) => (
                <tr key={a.id} className="transition hover:bg-slate-800/30">
                  <td className="px-4 py-3 text-slate-400">{a.start_time.slice(0, 10)}</td>
                  <td className="px-3 py-3 font-sans">
                    <div className="flex items-center gap-2">
                      <Link to={`/data/${a.id}`} className="font-medium text-slate-100 hover:text-cyan-300">
                        {a.title}
                      </Link>
                      <ActivityTypeBadge activityType={a.activity_type} sportType={a.sport_type} compact />
                      {a.merged_from_json && (
                        <span
                          title="双源智能融合记录（点击进入详情可查看来源或撤销融合）"
                          className="inline-flex shrink-0 items-center gap-0.5 rounded-full border border-indigo-400/35 bg-indigo-500/10 px-1.5 py-0.5 text-[10px] font-medium text-indigo-600"
                        >
                          <GitMerge className="h-2.5 w-2.5" /> 融合
                        </span>
                      )}
                    </div>
                    <div className="mt-0.5 text-[10px] text-slate-500">
                      {a.device_name || 'Unknown'}
                      {a.bike_name ? ` · ${a.bike_name}` : ''}
                    </div>
                  </td>
                  <td className="px-3 py-3 text-right text-slate-200">{(a.distance_m / 1000).toFixed(1)} km</td>
                  <td className="px-3 py-3 text-right text-emerald-300">{Math.round(a.elevation_gain_m)} m</td>
                  <td className="px-3 py-3 text-right text-slate-300">{formatDuration(a.moving_time_sec)}</td>
                  <td className="px-3 py-3 text-right text-cyan-300">
                    {a.avg_power ? `${Math.round(a.avg_power)} / ${Math.round(a.normalized_power ?? a.avg_power)}W` : '--'}
                  </td>
                  <td className="px-3 py-3 text-right text-slate-300">{a.intensity_factor ?? '--'}</td>
                  <td className="px-3 py-3 text-right">
                    <span className="text-amber-300">{a.tss != null ? Math.round(a.tss) : '--'}</span>
                    {a.tss_source === 'hr' && <span className="ml-1 text-[9px] text-rose-400">HR</span>}
                  </td>
                  <td className="px-3 py-3 text-right text-rose-300">{a.avg_hr ?? '--'}</td>
                  <td className="px-3 py-3 text-right text-slate-300">{a.efficiency_factor ?? '--'}</td>
                  <td className="px-4 py-3 text-right">
                    <button
                      onClick={() => {
                        if (confirm(`确定软删除「${a.title}」吗？原文件哈希将保留以防重复导入。`)) {
                          deleteMut.mutate(a.id)
                        }
                      }}
                      className="rounded p-1 text-slate-500 hover:bg-rose-500/10 hover:text-rose-400"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
      <FusionModal
        open={fusionOpen}
        onClose={() => setFusionOpen(false)}
        onMerged={(msg) => {
          setReclassifyMsg(msg)
          setTimeout(() => setReclassifyMsg(null), 5000)
        }}
      />
    </div>
  )
}
