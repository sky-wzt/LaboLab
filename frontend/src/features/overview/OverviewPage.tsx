import { useEffect, useMemo, useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import { Upload, ArrowRight, Flame, Mountain, Clock, Route, Calendar, Trophy, RefreshCw, HeartPulse } from 'lucide-react'
import { api } from '@/lib/api'
import { formatDuration } from '@/lib/format'
import { WorkoutChartSvg } from '@/components/WorkoutChartSvg'
import { EChartBox } from '@/components/EChartBox'

const OVERVIEW_PREFS_KEY = 'labolab_overview_prefs_v1'
type OverviewPeriod = 'week' | 'month' | 'year' | 'all'
type OverviewSportScope = 'cycling' | 'all'

function loadOverviewPrefs(): { period: OverviewPeriod; sportScope: OverviewSportScope } {
  try {
    const raw = localStorage.getItem(OVERVIEW_PREFS_KEY)
    if (!raw) return { period: 'week', sportScope: 'cycling' }
    const p = JSON.parse(raw)
    const period: OverviewPeriod =
      p.period === 'week' || p.period === 'month' || p.period === 'year' || p.period === 'all' ? p.period : 'week'
    const sportScope: OverviewSportScope = p.sportScope === 'all' ? 'all' : 'cycling'
    return { period, sportScope }
  } catch {
    return { period: 'week', sportScope: 'cycling' }
  }
}

export function OverviewPage() {
  const initPrefs = useMemo(() => loadOverviewPrefs(), [])
  const [period, setPeriod] = useState<OverviewPeriod>(initPrefs.period)
  const [sportScope, setSportScope] = useState<OverviewSportScope>(initPrefs.sportScope)
  const [uploadMsg, setUploadMsg] = useState<string | null>(null)
  const [syncMsg, setSyncMsg] = useState<string | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  const qc = useQueryClient()

  useEffect(() => {
    try {
      localStorage.setItem(OVERVIEW_PREFS_KEY, JSON.stringify({ period, sportScope }))
    } catch {
      // ignore
    }
  }, [period, sportScope])

  const { data, isLoading } = useQuery({
    queryKey: ['overview', period, sportScope],
    queryFn: () => api.getOverview(period, sportScope),
  })

  const syncMut = useMutation({
    mutationFn: () => api.syncAll(3650, 365),
    onSuccess: (r) => {
      setSyncMsg(
        `同步完成：新增活动 ${r.icu_activities?.ingested ?? 0}，日历 ${r.icu_calendar?.imported ?? 0}，恢复 ${r.wellness_days_synced ?? 0} 天`
      )
      qc.invalidateQueries({ queryKey: ['overview'] })
      qc.invalidateQueries({ queryKey: ['activities'] })
      qc.invalidateQueries({ queryKey: ['calendar'] })
      setTimeout(() => setSyncMsg(null), 5000)
    },
    onError: (e: any) => setSyncMsg(`同步失败：${e.message}`),
  })

  const uploadMut = useMutation({
    mutationFn: (files: File[]) => api.uploadActivities(files),
    onSuccess: (res) => {
      const ok = res.results.filter((r) => r.status === 'ingested').length
      const dup = res.results.filter((r) => r.status === 'duplicate').length
      const err = res.results.filter((r) => r.status === 'error').length
      setUploadMsg(`入库完成：新增 ${ok}，去重 ${dup}${err ? `，失败 ${err}` : ''}`)
      qc.invalidateQueries({ queryKey: ['overview'] })
      qc.invalidateQueries({ queryKey: ['activities'] })
      qc.invalidateQueries({ queryKey: ['calendar'] })
    },
  })

  const handleFiles = (files: FileList | null) => {
    if (!files || files.length === 0) return
    uploadMut.mutate(Array.from(files))
  }

  const kpi = data?.kpi
  const pmc = data?.pmc
  const comp = data?.weekly_compliance
  const profile = data?.profile

  const tssPct =
    comp && comp.planned_tss > 0 ? Math.min(130, Math.round((comp.actual_tss / comp.planned_tss) * 100)) : 0

  return (
    <div className="mx-auto max-w-[1440px] space-y-5 p-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-white">Overview 总览驾驶舱</h1>
          <p className="mt-0.5 text-xs text-slate-400">
            FTP <span className="font-mono text-cyan-300">{profile?.ftp_w ?? '--'}W</span> · 功体比{' '}
            <span className="font-mono text-emerald-300">{profile?.w_per_kg ?? '--'} W/kg</span> · LTHR{' '}
            <span className="font-mono text-rose-300">{profile?.lthr ?? '--'} bpm</span>
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            disabled={syncMut.isPending}
            onClick={() => syncMut.mutate()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-cyan-500/40 bg-cyan-500/10 px-3 py-1.5 text-xs font-medium text-cyan-300 hover:bg-cyan-500/20 disabled:opacity-60"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${syncMut.isPending ? 'animate-spin' : ''}`} />
            {syncMut.isPending ? '同步中...' : '一键同步'}
          </button>
          <div className="flex rounded-lg border border-slate-800 bg-[#0f131b] p-0.5 text-xs">
            {(['week', 'month', 'year', 'all'] as const).map((p) => (
              <button
                key={p}
                onClick={() => setPeriod(p)}
                className={`rounded-md px-2.5 py-1 transition ${
                  period === p ? 'bg-slate-800 text-white' : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {p === 'week' ? '本周' : p === 'month' ? '本月' : p === 'year' ? '今年' : '全周期'}
              </button>
            ))}
          </div>
          <div className="flex rounded-lg border border-slate-800 bg-[#0f131b] p-0.5 text-xs">
            <button
              onClick={() => setSportScope('cycling')}
              className={`rounded-md px-2.5 py-1 ${
                sportScope === 'cycling' ? 'bg-cyan-500/20 text-cyan-300' : 'text-slate-400'
              }`}
            >
              仅骑行
            </button>
            <button
              onClick={() => setSportScope('all')}
              className={`rounded-md px-2.5 py-1 ${
                sportScope === 'all' ? 'bg-cyan-500/20 text-cyan-300' : 'text-slate-400'
              }`}
            >
              全运动
            </button>
          </div>
        </div>
      </div>

      {/* KPI Row */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className="rounded-xl border border-slate-800/80 bg-[#0f131b] p-4">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>累计距离</span>
            <Route className="h-4 w-4 text-cyan-400" />
          </div>
          <div className="mt-2 font-mono text-2xl font-semibold tabular-nums text-white">
            {isLoading ? '--' : `${kpi?.distance_km ?? 0} km`}
          </div>
          <div className="mt-1 text-[11px] text-slate-500">{kpi?.ride_count ?? 0} 场活动</div>
        </div>

        <div className="rounded-xl border border-slate-800/80 bg-[#0f131b] p-4">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>累计爬升</span>
            <Mountain className="h-4 w-4 text-emerald-400" />
          </div>
          <div className="mt-2 font-mono text-2xl font-semibold tabular-nums text-white">
            {isLoading ? '--' : `${kpi?.elevation_m ?? 0} m`}
          </div>
          <div className="mt-1 text-[11px] text-slate-500">海拔滤波累计</div>
        </div>

        <div className="rounded-xl border border-slate-800/80 bg-[#0f131b] p-4">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>移动耗时</span>
            <Clock className="h-4 w-4 text-amber-400" />
          </div>
          <div className="mt-2 font-mono text-2xl font-semibold tabular-nums text-white">
            {isLoading ? '--' : formatDuration(kpi?.moving_sec)}
          </div>
          <div className="mt-1 text-[11px] text-slate-500">有效运动时间</div>
        </div>

        <div className="rounded-xl border border-slate-800/80 bg-[#0f131b] p-4">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>累计负荷 TSS</span>
            <Flame className="h-4 w-4 text-rose-400" />
          </div>
          <div className="mt-2 font-mono text-2xl font-semibold tabular-nums text-white">
            {isLoading ? '--' : kpi?.total_tss ?? 0}
          </div>
          <div className="mt-1 text-[11px] text-slate-500">
            CTL <span className="font-mono text-cyan-300">{pmc?.ctl ?? 0}</span> · ATL{' '}
            <span className="font-mono text-rose-300">{pmc?.atl ?? 0}</span> · TSB{' '}
            <span className="font-mono text-emerald-300">{pmc?.tsb ?? 0}</span>
          </div>
        </div>
      </div>

      {syncMsg && (
        <div className="rounded-lg border border-cyan-500/30 bg-cyan-500/10 px-3.5 py-2 text-xs text-cyan-200">
          {syncMsg}
        </div>
      )}

      {/* Recovery & Wellness Card (Garmin + ICU 14-day fused trend) */}
      {(() => {
        const wSeries: any[] = data?.wellness || []
        const latestW = wSeries.length ? wSeries[wSeries.length - 1] : null
        if (!latestW) return null
        const miniOpt = {
          backgroundColor: 'transparent',
          tooltip: { trigger: 'axis' as const, backgroundColor: '#0f131b', borderColor: '#1e293b', textStyle: { color: '#e2e8f0', fontSize: 10 } },
          grid: { left: 26, right: 26, top: 10, bottom: 20 },
          xAxis: { type: 'category' as const, data: wSeries.map((x) => x.date.slice(5)), axisLabel: { color: '#64748b', fontSize: 9 }, axisLine: { show: false }, axisTick: { show: false } },
          yAxis: [
            { type: 'value' as const, max: 100, show: false },
            { type: 'value' as const, scale: true, show: false },
          ],
          series: [
            { name: '_bb_lo', type: 'bar' as const, stack: 'bb', itemStyle: { color: 'transparent' }, data: wSeries.map((x) => x.body_battery_low ?? 0), silent: true },
            {
              name: 'Body Battery',
              type: 'bar' as const,
              stack: 'bb',
              barMaxWidth: 10,
              itemStyle: { color: 'rgba(16,185,129,0.55)', borderRadius: [3, 3, 3, 3] },
              data: wSeries.map((x) =>
                x.body_battery_high != null && x.body_battery_low != null
                  ? Math.max(2, x.body_battery_high - x.body_battery_low)
                  : null
              ),
            },
            { name: 'HRV (ms)', type: 'line' as const, yAxisIndex: 1, smooth: 0.3, symbolSize: 4, lineStyle: { width: 2, color: '#22d3ee' }, itemStyle: { color: '#22d3ee' }, data: wSeries.map((x) => x.hrv_ms ?? null) },
          ],
        }
        return (
          <div className="rounded-xl border border-slate-800/80 bg-[#0f131b] p-4">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <span className="flex items-center gap-1.5 text-sm font-semibold text-white">
                  <HeartPulse className="h-4 w-4 text-emerald-400" /> 恢复与身体状态
                </span>
                {latestW.hrv_status && (
                  <span className="text-xs font-medium text-emerald-400">{latestW.hrv_status}</span>
                )}
              </div>
              <Link to="/fitness" className="text-xs text-cyan-400 hover:text-cyan-300">
                深度恢复图表 →
              </Link>
            </div>
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-12 items-center">
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 font-mono tabular-nums lg:col-span-7">
                <div className="rounded-lg bg-[#141923] p-3">
                  <div className="font-sans text-[11px] text-slate-400">夜间 HRV</div>
                  <div className="mt-1 text-lg font-semibold text-cyan-300">
                    {latestW.hrv_ms != null ? `${Math.round(latestW.hrv_ms)} ms` : '--'}
                  </div>
                </div>
                <div className="rounded-lg bg-[#141923] p-3">
                  <div className="font-sans text-[11px] text-slate-400">Body Battery</div>
                  <div className="mt-0.5 flex flex-col leading-tight">
                    <span className="text-base font-semibold text-emerald-300">
                      {latestW.body_battery_high ?? '--'}
                    </span>
                    <span className="text-base font-semibold text-amber-300">
                      {latestW.body_battery_low ?? '--'}
                    </span>
                  </div>
                </div>
                <div className="rounded-lg bg-[#141923] p-3">
                  <div className="font-sans text-[11px] text-slate-400">睡眠质量</div>
                  <div className="mt-1 text-lg font-semibold text-white">
                    {latestW.sleep_score ?? '--'}
                    <span className="ml-1.5 text-xs font-normal text-slate-400">
                      {latestW.sleep_duration_sec ? formatDuration(latestW.sleep_duration_sec) : ''}
                    </span>
                  </div>
                </div>
                <div className="rounded-lg bg-[#141923] p-3">
                  <div className="font-sans text-[11px] text-slate-400">静息心率</div>
                  <div className="mt-1 text-lg font-semibold text-rose-300">
                    {latestW.resting_hr != null ? `${latestW.resting_hr} bpm` : '--'}
                  </div>
                </div>
              </div>
              <div className="lg:col-span-5">
                <EChartBox option={miniOpt} height={105} />
              </div>
            </div>
          </div>
        )
      })()}

      {/* Main 12-col Grid */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        {/* Left 8 cols: Recent Rides */}
        <div className="space-y-4 lg:col-span-8">
          <div className="rounded-xl border border-slate-800/80 bg-[#0f131b] p-4">
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-sm font-semibold text-white">近期活动速览</h2>
              <Link to="/data" className="flex items-center gap-1 text-xs text-cyan-400 hover:text-cyan-300">
                全部记录 <ArrowRight className="h-3.5 w-3.5" />
              </Link>
            </div>
            {data?.recent_rides?.length ? (
              <div className="divide-y divide-slate-800/70">
                {data.recent_rides.map((r: any) => (
                  <Link
                    key={r.id}
                    to={`/data/${r.id}`}
                    className="flex items-center justify-between gap-4 py-2.5 transition hover:bg-slate-800/30 -mx-2 px-2 rounded-lg"
                  >
                    <div className="min-w-0">
                      <div className="truncate text-sm font-medium text-slate-100">{r.title}</div>
                      <div className="mt-0.5 text-[11px] text-slate-500 font-mono">
                        {r.start_time.slice(0, 16)} · {(r.distance_m / 1000).toFixed(1)} km · {Math.round(r.elevation_gain_m)} m
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-4 font-mono text-xs tabular-nums">
                      <div className="text-right">
                        <div className="text-cyan-300">{r.normalized_power ? `${Math.round(r.normalized_power)}W` : '--'}</div>
                        <div className="text-[10px] text-slate-500">NP</div>
                      </div>
                      <div className="text-right">
                        <div className="text-rose-300">{r.avg_hr ? `${r.avg_hr}` : '--'}</div>
                        <div className="text-[10px] text-slate-500">HR</div>
                      </div>
                      <div className="w-14 text-right">
                        <div className="text-amber-300">{r.tss != null ? Math.round(r.tss) : '--'}</div>
                        <div className="text-[10px] text-slate-500">{r.tss_source === 'hr' ? 'hrTSS' : 'TSS'}</div>
                      </div>
                    </div>
                  </Link>
                ))}
              </div>
            ) : (
              <div className="py-10 text-center text-xs text-slate-500">
                暂无活动记录，拖入右侧 `.fit` / `.gpx` 文件即可立即分析。
              </div>
            )}
          </div>

          {/* Weekly Compliance */}
          <div className="rounded-xl border border-slate-800/80 bg-[#0f131b] p-4">
            <div className="mb-2 flex items-center justify-between text-xs">
              <span className="font-semibold text-white">本周训练负荷达标进度</span>
              <span className="font-mono text-slate-400">
                {comp?.actual_tss ?? 0} / {comp?.planned_tss ?? 0} TSS ({tssPct}%)
              </span>
            </div>
            <div className="h-2.5 w-full overflow-hidden rounded-full bg-slate-800">
              <div
                className={`h-full rounded-full transition-all ${
                  tssPct >= 85 && tssPct <= 115 ? 'bg-emerald-400' : tssPct > 115 ? 'bg-rose-400' : 'bg-cyan-400'
                }`}
                style={{ width: `${Math.min(100, tssPct)}%` }}
              />
            </div>
          </div>
        </div>

        {/* Right 4 cols: Quick Dropzone + Upcoming Workouts + Races */}
        <div className="space-y-4 lg:col-span-4">
          {/* Quick Dropzone */}
          <div
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault()
              handleFiles(e.dataTransfer.files)
            }}
            onClick={() => fileRef.current?.click()}
            className="cursor-pointer rounded-xl border border-dashed border-cyan-500/40 bg-cyan-500/5 p-5 text-center transition hover:border-cyan-400 hover:bg-cyan-500/10"
          >
            <input
              ref={fileRef}
              type="file"
              accept=".fit,.gpx"
              multiple
              className="hidden"
              onChange={(e) => handleFiles(e.target.files)}
            />
            <Upload className="mx-auto h-6 w-6 text-cyan-400" />
            <div className="mt-2 text-xs font-medium text-slate-200">
              {uploadMut.isPending ? '正在解析并落库...' : '快捷投递箱：拖入或点击上传 .fit / .gpx'}
            </div>
            <div className="mt-1 text-[11px] text-slate-500">支持批量导入、自动指纹去重与日历配对</div>
            {uploadMsg && <div className="mt-2 text-[11px] text-emerald-300">{uploadMsg}</div>}
          </div>

          {/* Upcoming Workouts */}
          <div className="rounded-xl border border-slate-800/80 bg-[#0f131b] p-4">
            <div className="mb-3 flex items-center justify-between">
              <span className="flex items-center gap-1.5 text-sm font-semibold text-white">
                <Calendar className="h-4 w-4 text-cyan-400" /> 今日与未来课表
              </span>
              <Link to="/calendar" className="text-xs text-cyan-400 hover:text-cyan-300">
                排期 →
              </Link>
            </div>
            {data?.upcoming_workouts?.length ? (
              <div className="space-y-2.5">
                {data.upcoming_workouts.map((w: any) => (
                  <div key={w.id} className="rounded-lg border border-slate-800 bg-[#141923] p-2.5">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-medium text-slate-100 truncate">{w.title}</span>
                      <span className="font-mono text-[11px] text-slate-400">{w.target_date}</span>
                    </div>
                    <div className="mt-1.5">
                      <WorkoutChartSvg stepsDoc={w.steps} height={32} />
                    </div>
                    <div className="mt-1.5 flex items-center justify-between font-mono text-[11px] text-slate-400">
                      <span>{formatDuration(w.planned_duration_sec)}</span>
                      <span className="text-amber-300">~{Math.round(w.planned_tss)} TSS</span>
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="py-6 text-center text-xs text-slate-500">
                近期暂无计划课表，去日历拖入经典模板吧。
              </div>
            )}
          </div>

          {/* Races */}
          {data?.upcoming_races?.length > 0 && (
            <div className="rounded-xl border border-slate-800/80 bg-[#0f131b] p-4">
              <div className="mb-2 flex items-center gap-1.5 text-sm font-semibold text-white">
                <Trophy className="h-4 w-4 text-amber-400" /> 目标赛事倒计时
              </div>
              <div className="space-y-2">
                {data.upcoming_races.map((rc: any) => (
                  <div key={rc.id} className="flex items-center justify-between rounded-lg bg-[#141923] px-3 py-2 text-xs">
                    <div>
                      <span className="mr-1.5 rounded bg-amber-500/20 px-1.5 py-0.5 font-mono text-[10px] text-amber-300">
                        {rc.race_priority || 'A'}
                      </span>
                      <span className="text-slate-100">{rc.title}</span>
                    </div>
                    <span className="font-mono text-cyan-300">D-{rc.days_remaining}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
