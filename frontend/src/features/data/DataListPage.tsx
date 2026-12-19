import { useEffect, useMemo, useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import {
  Upload,
  Search,
  Trash2,
  AlertTriangle,
  CheckCircle2,
  RefreshCw,
  Calendar,
  Cpu,
  Activity,
  RotateCcw,
} from 'lucide-react'
import { api } from '@/lib/api'
import { formatDuration } from '@/lib/format'

const DATA_FILTER_KEY = 'labolab_data_filters_v1'

const SPORT_LABELS: Record<string, string> = {
  cycling: '骑行',
  running: '跑步',
  swimming: '游泳',
  walking: '徒步/步行',
  hiking: '登山',
  strength: '力量训练',
  other: '其他运动',
}

function loadDataFilters(): { sportType: string; year: string; device: string } {
  try {
    const raw = localStorage.getItem(DATA_FILTER_KEY)
    if (!raw) return { sportType: 'all', year: 'all', device: 'all' }
    const p = JSON.parse(raw)
    return {
      sportType: typeof p.sportType === 'string' ? p.sportType : 'all',
      year: typeof p.year === 'string' ? p.year : 'all',
      device: typeof p.device === 'string' ? p.device : 'all',
    }
  } catch {
    return { sportType: 'all', year: 'all', device: 'all' }
  }
}

export function DataListPage() {
  const initFilters = useMemo(() => loadDataFilters(), [])
  const [sportType, setSportType] = useState(initFilters.sportType)
  const [year, setYear] = useState(initFilters.year)
  const [device, setDevice] = useState(initFilters.device)
  const [search, setSearch] = useState('')
  const [uploadReport, setUploadReport] = useState<string | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  const qc = useQueryClient()

  useEffect(() => {
    try {
      localStorage.setItem(DATA_FILTER_KEY, JSON.stringify({ sportType, year, device }))
    } catch {
      // ignore
    }
  }, [sportType, year, device])

  const icuSyncMut = useMutation({
    mutationFn: () => api.syncIcuActivities(),
    onSuccess: (r) => {
      setUploadReport(
        `Intervals.icu 同步完成：拉取 ${r.total_remote} 条，新增 ${r.ingested}，去重 ${r.duplicates}，跳过 ${r.skipped}`
      )
      qc.invalidateQueries({ queryKey: ['activities'] })
      qc.invalidateQueries({ queryKey: ['overview'] })
      qc.invalidateQueries({ queryKey: ['calendar'] })
    },
    onError: (e: any) => setUploadReport(`ICU 同步失败：${e.message}`),
  })

  const { data, isLoading } = useQuery({
    queryKey: ['activities', sportType, year, device, search],
    queryFn: () => api.listActivities({ sport_type: sportType, year, device, search }),
  })

  const hasActiveFilter = sportType !== 'all' || year !== 'all' || device !== 'all' || search.trim() !== ''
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

  const sportOptions = useMemo(() => {
    const fromApi = data?.facets?.sport_types || []
    if (fromApi.length === 0) {
      return [
        { value: 'cycling', count: 0 },
        { value: 'running', count: 0 },
      ]
    }
    return fromApi
  }, [data?.facets?.sport_types])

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
    <div className="mx-auto max-w-[1440px] space-y-5 p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-white">Data 数据中枢</h1>
          <p className="mt-0.5 text-xs text-slate-400">
            支持拖拽上传 .fit / .gpx 文件或直接丢入本地 inbox 目录自动入库。点击任意行进入单次骑行深度实验室。
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            disabled={icuSyncMut.isPending}
            onClick={() => icuSyncMut.mutate()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-cyan-500/40 bg-cyan-500/10 px-3 py-2 text-xs font-medium text-cyan-300 hover:bg-cyan-500/20 disabled:opacity-60"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${icuSyncMut.isPending ? 'animate-spin' : ''}`} />
            {icuSyncMut.isPending ? '同步 ICU 中...' : '从 Intervals.icu 同步 .fit'}
          </button>
          <button
            onClick={() => fileRef.current?.click()}
            className="inline-flex items-center gap-2 rounded-lg bg-cyan-500 px-3.5 py-2 text-xs font-semibold text-slate-950 hover:bg-cyan-400"
          >
            <Upload className="h-4 w-4" />
            {uploadMut.isPending ? '解析中...' : '批量上传 .fit / .gpx'}
          </button>
        </div>
        <input
          ref={fileRef}
          type="file"
          accept=".fit,.gpx"
          multiple
          className="hidden"
          onChange={(e) => handleFiles(e.target.files)}
        />
      </div>

      {/* Dropzone bar */}
      <div
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault()
          handleFiles(e.dataTransfer.files)
        }}
        className="rounded-xl border border-dashed border-slate-700 bg-[#0f131b] px-4 py-3 text-center text-xs text-slate-400 hover:border-cyan-500/60"
      >
        直接将码表/手表导出的 `.fit` 或 `.gpx` 文件拖拽至此区域自动解析归档
        {uploadReport && (
          <div className="mt-1.5 flex items-center justify-center gap-1.5 text-emerald-300">
            <CheckCircle2 className="h-3.5 w-3.5" /> {uploadReport}
          </div>
        )}
      </div>

      {/* Dual-recording overlap alert */}
      {data?.overlap_alerts && data.overlap_alerts.length > 0 && (
        <div className="flex items-center gap-2.5 rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-2.5 text-xs text-amber-200">
          <AlertTriangle className="h-4 w-4 shrink-0 text-amber-400" />
          <span>
            检测到 {data.overlap_alerts.length} 组时间重叠的疑似双录活动（间隔 ≤10 分钟，如「
            {data.overlap_alerts[0].activity_a.title}」与「{data.overlap_alerts[0].activity_b.title}」），双源智能融合引擎将在 v0.2 开放一键合并。
          </span>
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

        {/* Sport Type Filter */}
        <label className="inline-flex items-center gap-1.5 rounded-lg border border-slate-800 bg-[#0f131b] px-2.5 py-1.5 text-xs text-slate-300">
          <Activity className="h-3.5 w-3.5 text-emerald-400" />
          <select
            value={sportType}
            onChange={(e) => setSportType(e.target.value)}
            className="bg-transparent text-xs text-white focus:outline-none"
          >
            <option value="all" className="bg-[#0f131b]">
              全部运动类型
            </option>
            {sportOptions.map((s) => (
              <option key={s.value} value={s.value} className="bg-[#0f131b]">
                {SPORT_LABELS[s.value] || s.value}
                {s.count > 0 ? ` (${s.count})` : ''}
              </option>
            ))}
          </select>
        </label>

        {hasActiveFilter && (
          <button
            type="button"
            onClick={() => {
              setSportType('all')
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
                    <Link to={`/data/${a.id}`} className="font-medium text-slate-100 hover:text-cyan-300">
                      {a.title}
                    </Link>
                    <div className="text-[10px] text-slate-500">
                      {a.device_name || 'Unknown'} · {a.bike_name || a.sport_type}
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
    </div>
  )
}
