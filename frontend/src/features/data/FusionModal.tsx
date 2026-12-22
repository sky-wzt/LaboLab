import { useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  X,
  GitMerge,
  Sparkles,
  CheckCircle2,
  MapPin,
  Zap,
  Heart,
  Gauge,
  Mountain,
  AlertCircle,
  Loader2,
} from 'lucide-react'
import { api } from '@/lib/api'
import { formatDuration } from '@/lib/format'
import {
  ActivityTypeBadge,
  CYCLING_SUBTYPE_LIST,
  OTHER_SPORT_TYPE_LIST,
  normalizeActivityType,
} from '@/lib/activityTypes'

interface FusionModalProps {
  open: boolean
  onClose: () => void
  onMerged?: (message: string) => void
}

export function FusionModal({ open, onClose, onMerged }: FusionModalProps) {
  const qc = useQueryClient()
  const [selectedIdx, setSelectedIdx] = useState(0)
  const [title, setTitle] = useState('')
  const [activityType, setActivityType] = useState('road_cycling')
  const [channels, setChannels] = useState({
    primary_id: 0,
    gps_source: 0,
    power_source: 0,
    hr_source: 0,
    cadence_source: 0,
    altitude_source: 0,
  })
  const [statusMsg, setStatusMsg] = useState<string | null>(null)
  const [errMsg, setErrMsg] = useState<string | null>(null)

  const { data, isLoading, refetch } = useQuery({
    queryKey: ['activity-overlaps'],
    queryFn: () => api.getOverlapPairs(),
    enabled: open,
  })

  const pairs = data?.pairs || []
  const currentPair = pairs[selectedIdx] || pairs[0] || null

  useEffect(() => {
    if (!currentPair) return
    const rec = currentPair.recommended
    setTitle(rec.title)
    setActivityType(normalizeActivityType(rec.activity_type, currentPair.activity_a.sport_type))
    setChannels({
      primary_id: rec.primary_id,
      gps_source: rec.gps_source,
      power_source: rec.power_source,
      hr_source: rec.hr_source,
      cadence_source: rec.cadence_source,
      altitude_source: rec.altitude_source,
    })
  }, [currentPair?.pair_key])

  useEffect(() => {
    if (selectedIdx >= pairs.length && pairs.length > 0) {
      setSelectedIdx(pairs.length - 1)
    }
  }, [pairs.length, selectedIdx])

  const invalidateAll = () => {
    qc.invalidateQueries({ queryKey: ['activities'] })
    qc.invalidateQueries({ queryKey: ['activity-overlaps'] })
    qc.invalidateQueries({ queryKey: ['overview'] })
    qc.invalidateQueries({ queryKey: ['calendar'] })
    qc.invalidateQueries({ queryKey: ['geo-routes'] })
    qc.invalidateQueries({ queryKey: ['fitness'] })
  }

  const mergeOneMut = useMutation({
    mutationFn: () => {
      if (!currentPair) throw new Error('未选择待融合活动组')
      return api.mergeActivities({
        activity_a_id: currentPair.activity_a.id,
        activity_b_id: currentPair.activity_b.id,
        primary_id: channels.primary_id,
        gps_source: channels.gps_source,
        power_source: channels.power_source,
        hr_source: channels.hr_source,
        cadence_source: channels.cadence_source,
        altitude_source: channels.altitude_source,
        title: title.trim() || undefined,
        activity_type: activityType,
      })
    },
    onSuccess: (res) => {
      setErrMsg(null)
      const msg = `已融合生成「${res.title}」（${res.device_name}）`
      setStatusMsg(msg)
      onMerged?.(msg)
      invalidateAll()
      refetch()
    },
    onError: (e: any) => setErrMsg(e?.message || '融合失败'),
  })

  const batchMut = useMutation({
    mutationFn: () => api.batchMergeActivities(),
    onSuccess: (res) => {
      setErrMsg(null)
      const msg = `批量智能融合完成：成功合并 ${res.merged_count} 组双录活动${
        res.errors.length ? `（${res.errors.length} 组跳过）` : ''
      }`
      setStatusMsg(msg)
      onMerged?.(msg)
      invalidateAll()
      refetch()
    },
    onError: (e: any) => setErrMsg(e?.message || '批量融合失败'),
  })

  if (!open) return null

  return (
    <div
      className="fixed inset-0 z-[900] flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-sm"
      onClick={(e) => {
        if (e.target === e.currentTarget && !batchMut.isPending) onClose()
      }}
    >
      <div className="flex max-h-[88vh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-slate-50/80 px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#FC4C02]/10 text-[#FC4C02]">
              <GitMerge className="h-4 w-4" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-sm font-semibold text-slate-900">双源智能融合引擎</h2>
                <span className="rounded-full bg-[#FC4C02]/10 px-2 py-0.5 font-mono text-[10px] font-semibold text-[#FC4C02]">
                  {pairs.length} 组重叠
                </span>
              </div>
              <p className="text-[11px] text-slate-500">
                1Hz 时间戳精准对齐 · 互补填补 GPS/功率/心率/踏频断流 · 保留原文件可随时一键撤销融合
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {pairs.length > 0 && (
              <button
                type="button"
                disabled={batchMut.isPending || mergeOneMut.isPending}
                onClick={() => {
                  if (
                    confirm(
                      `确定按智能推荐通道一键合并全部 ${pairs.length} 组双录活动吗？\n原始记录与文件哈希均会安全保留，任意融合记录都可在详情页一键撤销。`
                    )
                  ) {
                    batchMut.mutate()
                  }
                }}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#FC4C02] px-3.5 py-1.5 text-xs font-medium text-white shadow-sm transition hover:bg-[#E34402] disabled:opacity-50"
              >
                {batchMut.isPending ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Sparkles className="h-3.5 w-3.5" />
                )}
                {batchMut.isPending ? `正在融合 ${pairs.length} 组...` : `一键智能合并全部 (${pairs.length})`}
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-200/70 hover:text-slate-700"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Status / Error Feedback */}
        {(statusMsg || errMsg) && (
          <div
            className={`flex items-center gap-2 border-b px-5 py-2 text-xs ${
              errMsg
                ? 'border-rose-200 bg-rose-50 text-rose-700'
                : 'border-emerald-200 bg-emerald-50 text-emerald-700'
            }`}
          >
            {errMsg ? <AlertCircle className="h-3.5 w-3.5 shrink-0" /> : <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />}
            <span>{errMsg || statusMsg}</span>
          </div>
        )}

        {/* Body */}
        {isLoading ? (
          <div className="flex flex-1 items-center justify-center py-20 text-xs text-slate-500">
            <Loader2 className="mr-2 h-4 w-4 animate-spin text-[#FC4C02]" />
            正在扫描时间重叠的双录活动...
          </div>
        ) : pairs.length === 0 ? (
          <div className="flex flex-1 flex-col items-center justify-center py-20 text-center">
            <CheckCircle2 className="h-10 w-10 text-emerald-500" />
            <div className="mt-3 text-sm font-semibold text-slate-800">没有待处理的重叠双录活动</div>
            <p className="mt-1 text-xs text-slate-500">所有时间窗口内的活动记录均已整洁归档。</p>
          </div>
        ) : (
          <div className="grid min-h-0 flex-1 grid-cols-1 md:grid-cols-12">
            {/* Left List: Overlap Pairs */}
            <div className="max-h-[66vh] overflow-y-auto border-r border-slate-200 bg-slate-50/50 p-3 md:col-span-4">
              <div className="space-y-1.5">
                {pairs.map((p, idx) => {
                  const active = idx === selectedIdx
                  return (
                    <button
                      key={p.pair_key}
                      type="button"
                      onClick={() => setSelectedIdx(idx)}
                      className={`w-full rounded-xl border p-2.5 text-left transition ${
                        active
                          ? 'border-[#FC4C02]/60 bg-white shadow-sm ring-1 ring-[#FC4C02]/20'
                          : 'border-slate-200/80 bg-white/70 hover:border-slate-300 hover:bg-white'
                      }`}
                    >
                      <div className="flex items-center justify-between text-[11px] font-mono text-slate-500">
                        <span>{p.activity_a.start_time.slice(0, 16)}</span>
                        <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] text-amber-800">
                          Δ{p.diff_sec}s
                        </span>
                      </div>
                      <div className="mt-1.5 space-y-1 text-xs">
                        <div className="flex items-center justify-between gap-1">
                          <span className="truncate font-medium text-slate-800">A: {p.activity_a.title}</span>
                          <span className="shrink-0 font-mono text-[10px] text-slate-500">
                            {(p.activity_a.distance_m / 1000).toFixed(1)}k
                          </span>
                        </div>
                        <div className="flex items-center justify-between gap-1">
                          <span className="truncate font-medium text-slate-700">B: {p.activity_b.title}</span>
                          <span className="shrink-0 font-mono text-[10px] text-slate-500">
                            {(p.activity_b.distance_m / 1000).toFixed(1)}k
                          </span>
                        </div>
                      </div>
                    </button>
                  )
                })}
              </div>
            </div>

            {/* Right Pane: Side-by-Side Comparison & Channel Picker */}
            {currentPair && (
              <div className="flex max-h-[66vh] flex-col overflow-y-auto p-5 md:col-span-8">
                {/* Side by side cards */}
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  {[
                    { tag: '来源 A', act: currentPair.activity_a, accent: 'border-sky-200 bg-sky-50/40' },
                    { tag: '来源 B', act: currentPair.activity_b, accent: 'border-violet-200 bg-violet-50/40' },
                  ].map(({ tag, act, accent }) => (
                    <div key={act.id} className={`rounded-xl border p-3.5 ${accent}`}>
                      <div className="flex items-center justify-between gap-2">
                        <span className="rounded-md bg-white px-2 py-0.5 text-[11px] font-semibold text-slate-700 shadow-sm">
                          {tag} · #{act.id}
                        </span>
                        <ActivityTypeBadge activityType={act.activity_type} sportType={act.sport_type} compact />
                      </div>
                      <div className="mt-2 truncate text-sm font-semibold text-slate-900">{act.title}</div>
                      <div className="mt-0.5 truncate text-[11px] text-slate-500">
                        {act.device_name} · {act.start_time.slice(11, 19)}
                      </div>
                      <div className="mt-3 grid grid-cols-3 gap-2 font-mono text-[11px] tabular-nums">
                        <div className="rounded-lg bg-white/80 px-2 py-1.5">
                          <div className="font-sans text-[10px] text-slate-400">距离</div>
                          <div className="font-semibold text-slate-800">{(act.distance_m / 1000).toFixed(1)} km</div>
                        </div>
                        <div className="rounded-lg bg-white/80 px-2 py-1.5">
                          <div className="font-sans text-[10px] text-slate-400">时长</div>
                          <div className="font-semibold text-slate-800">{formatDuration(act.moving_time_sec)}</div>
                        </div>
                        <div className="rounded-lg bg-white/80 px-2 py-1.5">
                          <div className="font-sans text-[10px] text-slate-400">爬升</div>
                          <div className="font-semibold text-slate-800">{Math.round(act.elevation_gain_m)} m</div>
                        </div>
                        <div className="rounded-lg bg-white/80 px-2 py-1.5">
                          <div className="font-sans text-[10px] text-slate-400">NP / Avg</div>
                          <div className="font-semibold text-slate-800">
                            {act.avg_power ? `${Math.round(act.normalized_power ?? act.avg_power)}W` : '无'}
                          </div>
                        </div>
                        <div className="rounded-lg bg-white/80 px-2 py-1.5">
                          <div className="font-sans text-[10px] text-slate-400">均心率</div>
                          <div className="font-semibold text-slate-800">{act.avg_hr ? `${act.avg_hr} bpm` : '无'}</div>
                        </div>
                        <div className="rounded-lg bg-white/80 px-2 py-1.5">
                          <div className="font-sans text-[10px] text-slate-400">GPS</div>
                          <div className="font-semibold text-slate-800">{act.has_gps ? '有效' : '无'}</div>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>

                {/* Channel Routing Matrix */}
                <div className="mt-4 rounded-xl border border-slate-200 bg-slate-50/70 p-4">
                  <div className="mb-3 flex items-center justify-between">
                    <span className="text-xs font-semibold text-slate-800">传感器优先通道配置（断流时自动由另一源补齐）</span>
                    <span className="text-[11px] text-slate-500">已预填智能推荐</span>
                  </div>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    {(
                      [
                        { key: 'gps_source', label: 'GPS 轨迹 & 速度', icon: MapPin },
                        { key: 'power_source', label: '功率 & 左右平衡', icon: Zap },
                        { key: 'hr_source', label: '心率流', icon: Heart },
                        { key: 'cadence_source', label: '踏频 & 温度', icon: Gauge },
                        { key: 'altitude_source', label: '气压海拔', icon: Mountain },
                      ] as const
                    ).map(({ key, label, icon: Icon }) => {
                      const val = channels[key]
                      const idA = currentPair.activity_a.id
                      const idB = currentPair.activity_b.id
                      return (
                        <div
                          key={key}
                          className="flex items-center justify-between rounded-lg border border-slate-200 bg-white px-3 py-2"
                        >
                          <span className="flex items-center gap-1.5 text-xs text-slate-700">
                            <Icon className="h-3.5 w-3.5 text-slate-400" />
                            {label}
                          </span>
                          <div className="inline-flex rounded-md border border-slate-200 bg-slate-50 p-0.5 text-[11px]">
                            <button
                              type="button"
                              onClick={() => setChannels((prev) => ({ ...prev, [key]: idA }))}
                              className={`rounded px-2 py-0.5 font-medium transition ${
                                val === idA ? 'bg-sky-600 text-white shadow-sm' : 'text-slate-600 hover:text-slate-900'
                              }`}
                            >
                              来源 A
                            </button>
                            <button
                              type="button"
                              onClick={() => setChannels((prev) => ({ ...prev, [key]: idB }))}
                              className={`rounded px-2 py-0.5 font-medium transition ${
                                val === idB ? 'bg-violet-600 text-white shadow-sm' : 'text-slate-600 hover:text-slate-900'
                              }`}
                            >
                              来源 B
                            </button>
                          </div>
                        </div>
                      )
                    })}
                  </div>
                </div>

                {/* Output Title & Type */}
                <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-12">
                  <label className="sm:col-span-8">
                    <span className="text-[11px] font-medium text-slate-600">融合后活动标题</span>
                    <input
                      type="text"
                      value={title}
                      onChange={(e) => setTitle(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-[#FC4C02] focus:outline-none"
                    />
                  </label>
                  <label className="sm:col-span-4">
                    <span className="text-[11px] font-medium text-slate-600">骑行细分类型</span>
                    <select
                      value={activityType}
                      onChange={(e) => setActivityType(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-[#FC4C02] focus:outline-none"
                    >
                      <optgroup label="骑行细分类型">
                        {CYCLING_SUBTYPE_LIST.map((t) => (
                          <option key={t.value} value={t.value}>
                            {t.label}
                          </option>
                        ))}
                      </optgroup>
                      <optgroup label="其他运动">
                        {OTHER_SPORT_TYPE_LIST.map((t) => (
                          <option key={t.value} value={t.value}>
                            {t.label}
                          </option>
                        ))}
                      </optgroup>
                    </select>
                  </label>
                </div>

                {/* Footer Action */}
                <div className="mt-5 flex items-center justify-end gap-2 border-t border-slate-200 pt-4">
                  <button
                    type="button"
                    onClick={onClose}
                    className="rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
                  >
                    关闭
                  </button>
                  <button
                    type="button"
                    disabled={mergeOneMut.isPending || batchMut.isPending}
                    onClick={() => mergeOneMut.mutate()}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#FC4C02] px-4 py-2 text-xs font-semibold text-white shadow-sm transition hover:bg-[#E34402] disabled:opacity-50"
                  >
                    {mergeOneMut.isPending ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <GitMerge className="h-3.5 w-3.5" />
                    )}
                    {mergeOneMut.isPending ? '正在执行 1Hz 融合...' : '合并当前这组活动'}
                  </button>
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
