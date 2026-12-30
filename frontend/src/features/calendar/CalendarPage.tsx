import { useMemo, useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate } from 'react-router-dom'
import {
  ChevronLeft,
  ChevronRight,
  Plus,
  Copy,
  Trash2,
  Library,
  Trophy,
  StickyNote,
  Unlink,
  Download,
  AlertTriangle,
  RefreshCw,
  Play,
  CloudUpload,
  Upload,
} from 'lucide-react'
import { api, type ActivitySummary, type CalendarItem, type WeeklyRollup, type WorkoutTemplate } from '@/lib/api'
import { addDays, formatDuration, getMonday, toIsoDate } from '@/lib/format'
import { WorkoutChartSvg } from '@/components/WorkoutChartSvg'
import { WorkoutBuilderModal } from './WorkoutBuilderModal'
import { convertZwoToIcuDsl } from '@/features/workouts/WorkoutsPage'

const WEEKDAYS = ['周一', '周二', '周三', '周四', '周五', '周六', '周日']
const SKYLINE_COLORS = ['#64748b', '#3b82f6', '#10b981', '#f59e0b', '#f97316', '#f43f5e', '#a855f7']

function ActivitySkylineBars({ skyline }: { skyline?: Array<{ pct: number; zone: number }> }) {
  if (!skyline || skyline.length === 0) return null
  return (
    <div className="mt-1 flex h-3.5 items-end gap-[1.5px]">
      {skyline.map((b, i) => (
        <div
          key={i}
          className="flex-1 rounded-t-[1px]"
          style={{
            height: `${Math.max(18, Math.min(100, (b.pct / 130) * 100))}%`,
            backgroundColor: SKYLINE_COLORS[Math.min(6, Math.max(0, (b.zone || 1) - 1))],
            opacity: 0.85,
          }}
        />
      ))}
    </div>
  )
}

export function CalendarPage() {
  const navigate = useNavigate()
  const qc = useQueryClient()
  const libFileInputRef = useRef<HTMLInputElement>(null)
  const [viewMode, setViewMode] = useState<'month' | 'week'>('month')
  const [cursorDate, setCursorDate] = useState(() => new Date())
  const [sportScope, setSportScope] = useState<'cycling' | 'all'>('cycling')
  const [showLibrary, setShowLibrary] = useState(true)
  const [libSearch, setLibSearch] = useState('')

  // Modals / Drawers
  const [builderOpen, setBuilderOpen] = useState(false)
  const [builderTargetDate, setBuilderTargetDate] = useState<string>(toIsoDate(new Date()))
  const [builderEditItem, setBuilderEditItem] = useState<CalendarItem | null>(null)
  const [selectedItem, setSelectedItem] = useState<CalendarItem | null>(null)
  const [copyWeekModal, setCopyWeekModal] = useState<{ src: string; target: string; scale: number } | null>(null)
  const [noteModalDate, setNoteModalDate] = useState<string | null>(null)
  const [noteForm, setNoteForm] = useState({
    item_type: 'note',
    title: '',
    race_priority: 'A',
    note_tag: 'fatigue',
    planned_tss: '',
    planned_hours: '',
    distance_target_km: '',
  })

  // Compute Monday-aligned grid range
  const { startIso, endIso, weeks } = useMemo(() => {
    let gridStart: Date
    let numWeeks: number
    if (viewMode === 'week') {
      gridStart = getMonday(cursorDate)
      numWeeks = 1
    } else {
      const firstOfMonth = new Date(cursorDate.getFullYear(), cursorDate.getMonth(), 1)
      gridStart = getMonday(firstOfMonth)
      numWeeks = 5
      // Include 6th week if month spans 6 calendar rows
      const lastDay = addDays(gridStart, 34)
      const monthEnd = new Date(cursorDate.getFullYear(), cursorDate.getMonth() + 1, 0)
      if (lastDay < monthEnd) numWeeks = 6
    }
    const wkArr: Date[][] = []
    for (let w = 0; w < numWeeks; w++) {
      const row: Date[] = []
      for (let d = 0; d < 7; d++) {
        row.push(addDays(gridStart, w * 7 + d))
      }
      wkArr.push(row)
    }
    return {
      startIso: toIsoDate(gridStart),
      endIso: toIsoDate(addDays(gridStart, numWeeks * 7 - 1)),
      weeks: wkArr,
    }
  }, [cursorDate, viewMode])

  const { data: calData } = useQuery({
    queryKey: ['calendar', startIso, endIso, sportScope],
    queryFn: () => api.getCalendarRange(startIso, endIso, sportScope),
  })

  const { data: workouts } = useQuery({
    queryKey: ['workouts', libSearch],
    queryFn: () => api.listWorkouts('all', libSearch),
  })

  const invalidateAll = () => {
    qc.invalidateQueries({ queryKey: ['calendar'] })
    qc.invalidateQueries({ queryKey: ['workouts'] })
    qc.invalidateQueries({ queryKey: ['overview'] })
  }

  const moveItemMut = useMutation({
    mutationFn: ({ id, target_date }: { id: number; target_date: string }) =>
      api.patchCalendarItem(id, { target_date }),
    onSuccess: invalidateAll,
  })

  const dropTemplateMut = useMutation({
    mutationFn: ({ template, target_date }: { template: WorkoutTemplate; target_date: string }) =>
      api.createCalendarItem({
        target_date,
        item_type: 'workout',
        title: template.title,
        source_workout_id: template.id,
      }),
    onSuccess: invalidateAll,
  })

  const deleteItemMut = useMutation({
    mutationFn: (id: number) => api.deleteCalendarItem(id),
    onSuccess: () => {
      setSelectedItem(null)
      invalidateAll()
    },
  })

  const unpairMut = useMutation({
    mutationFn: (id: number) => api.unpairCalendarItem(id),
    onSuccess: () => {
      setSelectedItem(null)
      invalidateAll()
    },
  })

  const copyWeekMut = useMutation({
    mutationFn: (body: { source_week_start: string; target_week_start: string; intensity_scale: number }) =>
      api.copyWeek(body),
    onSuccess: () => {
      setCopyWeekModal(null)
      invalidateAll()
    },
  })

  const clearWeekMut = useMutation({
    mutationFn: (ws: string) => api.clearWeekUnlinked(ws),
    onSuccess: invalidateAll,
  })

  const syncIcuCalMut = useMutation({
    mutationFn: async () => {
      const [calRes, libRes] = await Promise.all([
        api.syncIcuCalendar(),
        api.pullIcuWorkouts().catch(() => null),
      ])
      return { calRes, libRes }
    },
    onSuccess: ({ calRes, libRes }) => {
      invalidateAll()
      const libPart = libRes
        ? `；课表库新增 ${libRes.imported} 节、更新 ${libRes.updated} 节`
        : ''
      alert(`Intervals.icu 同步完成：日历新增 ${calRes.imported} 项（跳过 ${calRes.skipped} 项）${libPart}`)
    },
    onError: (e: any) => alert(`同步失败：${e.message}`),
  })

  const pushItemIcuMut = useMutation({
    mutationFn: (item: CalendarItem) =>
      api.pushWorkoutToIcu({
        title: item.title,
        dsl_text: item.dsl_text || '',
        target: 'calendar',
        target_date: item.target_date,
        workout_type: 'Ride',
      }),
    onSuccess: (r) => {
      alert(`已将「${r.title}」同步到 Intervals.icu 日历（${r.target_date}）`)
    },
    onError: (e: any) => alert(`同步到 ICU 失败：${e.message}`),
  })

  const handleImportLibFile = async (file: File) => {
    try {
      const text = await file.text()
      const isZwo = file.name.toLowerCase().endsWith('.zwo') || text.includes('<workout_file')
      const parsed = isZwo
        ? convertZwoToIcuDsl(text)
        : { title: file.name.replace(/\.(txt|icu|mrc|erg)$/i, ''), dsl: text.trim() }
      await api.createWorkout({
        title: parsed.title,
        category: 'custom',
        dsl_text: parsed.dsl,
      })
      invalidateAll()
      alert(`已导入课程「${parsed.title}」至课表模板库`)
    } catch (e: any) {
      alert(`导入失败：${e?.message || String(e)}`)
    }
  }

  const launchCalendarItemOnTrainer = async (item: CalendarItem) => {
    const matched = workouts?.find(
      (w) => w.title === item.title && (!item.dsl_text || w.dsl_text.trim() === item.dsl_text.trim())
    )
    if (matched) {
      navigate(`/trainer?workoutId=${matched.id}`)
      return
    }
    if (!item.dsl_text) {
      navigate('/trainer')
      return
    }
    try {
      const saved = await api.createWorkout({
        title: item.title,
        category: 'custom',
        dsl_text: item.dsl_text,
      })
      qc.invalidateQueries({ queryKey: ['workouts'] })
      navigate(`/trainer?workoutId=${saved.id}`)
    } catch (e: any) {
      alert(`启动骑行台失败：${e?.message || String(e)}`)
    }
  }

  const createNoteMut = useMutation({
    mutationFn: () => {
      const defaultTitles: Record<string, string> = {
        race: '目标赛事',
        note: '状态备注',
        sick: '生病休养',
        injured: '伤病恢复',
        holiday: '假期休整',
        season: '新赛季起点',
        target: '周训练目标',
      }
      return api.createCalendarItem({
        target_date: noteModalDate!,
        item_type: noteForm.item_type,
        title: noteForm.title || defaultTitles[noteForm.item_type] || '日历条目',
        race_priority: noteForm.item_type === 'race' ? noteForm.race_priority : undefined,
        note_tag: noteForm.item_type === 'note' ? noteForm.note_tag : undefined,
        planned_tss: noteForm.item_type === 'target' && noteForm.planned_tss ? Number(noteForm.planned_tss) : undefined,
        planned_duration_sec:
          noteForm.item_type === 'target' && noteForm.planned_hours
            ? Math.round(Number(noteForm.planned_hours) * 3600)
            : undefined,
        distance_target_km:
          noteForm.item_type === 'target' && noteForm.distance_target_km
            ? Number(noteForm.distance_target_km)
            : undefined,
      })
    },
    onSuccess: () => {
      setNoteModalDate(null)
      setNoteForm({
        item_type: 'note',
        title: '',
        race_priority: 'A',
        note_tag: 'fatigue',
        planned_tss: '',
        planned_hours: '',
        distance_target_km: '',
      })
      invalidateAll()
    },
  })

  const itemsByDate = useMemo(() => {
    const map: Record<string, CalendarItem[]> = {}
    for (const it of calData?.items || []) {
      if (it.item_type === 'block') continue
      ;(map[it.target_date] ||= []).push(it)
    }
    return map
  }, [calData])

  const actsByDate = useMemo(() => {
    const map: Record<string, ActivitySummary[]> = {}
    for (const a of calData?.unlinked_activities || []) {
      const d = a.start_time.slice(0, 10)
      ;(map[d] ||= []).push(a)
    }
    return map
  }, [calData])

  const rollupByWeek = useMemo(() => {
    const map: Record<string, WeeklyRollup> = {}
    for (const r of calData?.weekly_rollups || []) {
      map[r.week_start] = r
    }
    return map
  }, [calData])

  const todayIso = toIsoDate(new Date())

  const shiftPeriod = (dir: -1 | 1) => {
    if (viewMode === 'week') {
      setCursorDate((d) => addDays(d, dir * 7))
    } else {
      setCursorDate((d) => new Date(d.getFullYear(), d.getMonth() + dir, 1))
    }
  }

  const handleDropOnDate = (e: React.DragEvent, targetDate: string) => {
    e.preventDefault()
    const raw = e.dataTransfer.getData('application/json')
    if (!raw) return
    try {
      const payload = JSON.parse(raw)
      if (payload.kind === 'calendar_item') {
        moveItemMut.mutate({ id: payload.id, target_date: targetDate })
      } else if (payload.kind === 'workout_template') {
        dropTemplateMut.mutate({ template: payload.template, target_date: targetDate })
      }
    } catch {
      // ignore
    }
  }

  return (
    <div className="flex h-full overflow-hidden">
      {/* Main Calendar Area */}
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden p-5">
        {/* Minimal Date Navigation Bar */}
        <div className="mb-3 flex items-center gap-2.5">
          <div className="flex items-center rounded-lg border border-slate-800 bg-[#0f131b]">
            <button onClick={() => shiftPeriod(-1)} className="p-1.5 text-slate-400 hover:text-white">
              <ChevronLeft className="h-4 w-4" />
            </button>
            <span className="px-3 font-mono text-xs font-medium text-slate-200">
              {cursorDate.getFullYear()} 年 {cursorDate.getMonth() + 1} 月
            </span>
            <button onClick={() => shiftPeriod(1)} className="p-1.5 text-slate-400 hover:text-white">
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>
          <button
            onClick={() => setCursorDate(new Date())}
            className="rounded-lg border border-slate-800 bg-[#0f131b] px-2.5 py-1.5 text-xs text-slate-300 hover:text-white"
          >
            今天
          </button>
        </div>

        {/* Calendar Grid Header */}
        <div className="grid grid-cols-8 gap-1.5 pb-1.5 text-center text-[11px] font-medium text-slate-400">
          {WEEKDAYS.map((w) => (
            <div key={w}>{w}</div>
          ))}
          <div className="text-cyan-400">周汇总 (Mon–Sun)</div>
        </div>

        {/* Weeks Rows */}
        <div className="flex-1 space-y-1.5 overflow-y-auto pr-1">
          {weeks.map((weekDays) => {
            const wsIso = toIsoDate(weekDays[0])
            const rollup = rollupByWeek[wsIso]
            return (
              <div key={wsIso} className="grid grid-cols-8 gap-1.5">
                {weekDays.map((d) => {
                  const iso = toIsoDate(d)
                  const isToday = iso === todayIso
                  const inMonth = d.getMonth() === cursorDate.getMonth() || viewMode === 'week'
                  const dayItems = itemsByDate[iso] || []
                  const dayActs = actsByDate[iso] || []

                  // Sort priority: race > season > sick/injured/holiday > target > note > workout
                  const sortedItems = [...dayItems].sort((a, b) => {
                    const rank: Record<string, number> = {
                      race: 0,
                      season: 1,
                      sick: 2,
                      injured: 2,
                      holiday: 3,
                      target: 4,
                      note: 5,
                      workout: 6,
                      block: 7,
                    }
                    return (rank[a.item_type] ?? 9) - (rank[b.item_type] ?? 9)
                  })
                  const dayWell = (calData as any)?.wellness_by_date?.[iso]

                  return (
                    <div
                      key={iso}
                      onDragOver={(e) => e.preventDefault()}
                      onDrop={(e) => handleDropOnDate(e, iso)}
                      className={`group flex min-h-[124px] flex-col rounded-lg border p-1.5 transition ${
                        isToday
                          ? 'border-cyan-500/60 bg-cyan-500/5'
                          : inMonth
                          ? 'border-slate-800/80 bg-[#0f131b]'
                          : 'border-slate-800/40 bg-[#0b0e14] opacity-55'
                      }`}
                    >
                      {/* Date number + quick add */}
                      <div className="mb-1 flex items-center justify-between">
                        <div className="flex items-center gap-1">
                          <span
                            className={`font-mono text-[11px] ${
                              isToday ? 'font-bold text-cyan-300' : 'text-slate-400'
                            }`}
                          >
                            {d.getDate()}
                          </span>
                          {dayWell && (dayWell.hrv_ms || dayWell.sleep_score || dayWell.resting_hr) && (
                            <span
                              title={`睡眠 ${dayWell.sleep_score ?? '--'} · HRV ${dayWell.hrv_ms ?? '--'}ms · RHR ${dayWell.resting_hr ?? '--'}`}
                              className="truncate font-mono text-[9px] text-slate-500"
                            >
                              {dayWell.sleep_score ? `Z${dayWell.sleep_score}` : ''}
                              {dayWell.hrv_ms ? ` · ${Math.round(dayWell.hrv_ms)}` : ''}
                            </span>
                          )}
                        </div>
                        <div className="flex items-center gap-0.5 opacity-0 transition group-hover:opacity-100">
                          <button
                            title="排入课表"
                            onClick={() => {
                              setBuilderEditItem(null)
                              setBuilderTargetDate(iso)
                              setBuilderOpen(true)
                            }}
                            className="rounded p-0.5 text-slate-400 hover:bg-slate-800 hover:text-cyan-300"
                          >
                            <Plus className="h-3 w-3" />
                          </button>
                          <button
                            title="添加赛事/备注"
                            onClick={() => setNoteModalDate(iso)}
                            className="rounded p-0.5 text-slate-400 hover:bg-slate-800 hover:text-amber-300"
                          >
                            <StickyNote className="h-3 w-3" />
                          </button>
                        </div>
                      </div>

                      {/* Cards */}
                      <div className="space-y-1">
                        {sortedItems.map((it) => {
                          if (it.item_type === 'race') {
                            return (
                              <div
                                key={it.id}
                                onClick={() => setSelectedItem(it)}
                                className="flex cursor-pointer items-center gap-1 rounded bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-medium text-amber-200"
                              >
                                <Trophy className="h-3 w-3 shrink-0 text-amber-400" />
                                <span className="truncate">
                                  [{it.race_priority || 'A'}] {it.title}
                                </span>
                              </div>
                            )
                          }
                          if (it.item_type === 'note') {
                            return (
                              <div
                                key={it.id}
                                onClick={() => setSelectedItem(it)}
                                className="cursor-pointer truncate rounded bg-violet-500/15 px-1.5 py-0.5 text-[10px] text-violet-300"
                              >
                                • {it.title}
                              </div>
                            )
                          }
                          if (it.item_type === 'sick' || it.item_type === 'injured') {
                            return (
                              <div
                                key={it.id}
                                onClick={() => setSelectedItem(it)}
                                className="cursor-pointer truncate rounded bg-rose-500/20 px-1.5 py-0.5 text-[10px] font-medium text-rose-300"
                              >
                                {it.item_type === 'sick' ? '🤒' : '🩹'} {it.title}
                              </div>
                            )
                          }
                          if (it.item_type === 'holiday' || it.item_type === 'season') {
                            return (
                              <div
                                key={it.id}
                                onClick={() => setSelectedItem(it)}
                                className="cursor-pointer truncate rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-medium text-emerald-300"
                              >
                                {it.item_type === 'season' ? '🚩' : '🌴'} {it.title}
                              </div>
                            )
                          }
                          if (it.item_type === 'target') {
                            return (
                              <div
                                key={it.id}
                                onClick={() => setSelectedItem(it)}
                                className="cursor-pointer truncate rounded bg-cyan-500/15 px-1.5 py-0.5 font-mono text-[10px] text-cyan-300"
                              >
                                🎯 {it.planned_tss ? `${Math.round(it.planned_tss)}TSS` : it.title}
                              </div>
                            )
                          }

                          // Paired Merged Card (Plan + Actual)
                          if (it.linked_activity) {
                            const act = it.linked_activity
                            const barColor =
                              it.compliance_status === 'green'
                                ? 'bg-emerald-400'
                                : it.compliance_status === 'yellow'
                                ? 'bg-amber-400'
                                : 'bg-rose-400'
                            return (
                              <div
                                key={it.id}
                                onClick={() => setSelectedItem(it)}
                                title={`计划 ${Math.round(it.planned_tss)} TSS → 实际 ${Math.round(act.tss ?? 0)} TSS (${it.compliance_pct ?? '--'}%)`}
                                className="cursor-pointer overflow-hidden rounded-md border border-slate-700 bg-[#161c28] hover:border-cyan-400/60"
                              >
                                <div className={`h-1 w-full ${barColor}`} />
                                <div className="p-1.5">
                                  <div className="flex items-center justify-between gap-1 text-[11px]">
                                    <span className="truncate font-medium text-white">{act.title}</span>
                                    {it.compliance_pct != null && (
                                      <span className="shrink-0 font-mono text-[9px] text-emerald-300">
                                        {Math.round(it.compliance_pct)}%
                                      </span>
                                    )}
                                  </div>
                                  <div className="mt-0.5 flex items-center justify-between font-mono text-[10px] text-slate-400">
                                    <span>{formatDuration(act.moving_time_sec)}</span>
                                    <span className="text-amber-300">{Math.round(act.tss ?? 0)} TSS</span>
                                  </div>
                                  <ActivitySkylineBars skyline={(act as any).skyline} />
                                </div>
                              </div>
                            )
                          }

                          // Unpaired Planned Workout Card (dashed)
                          return (
                            <div
                              key={it.id}
                              draggable
                              onDragStart={(e) => {
                                e.dataTransfer.setData(
                                  'application/json',
                                  JSON.stringify({ kind: 'calendar_item', id: it.id })
                                )
                              }}
                              onClick={() => setSelectedItem(it)}
                              className="cursor-grab rounded-md border border-dashed border-cyan-500/45 bg-cyan-500/5 p-1.5 hover:border-cyan-400"
                            >
                              <div className="truncate text-[11px] font-medium text-cyan-200">{it.title}</div>
                              <div className="my-1">
                                <WorkoutChartSvg stepsDoc={it.steps} height={20} />
                              </div>
                              <div className="flex items-center justify-between font-mono text-[10px] text-slate-400">
                                <span>{formatDuration(it.planned_duration_sec)}</span>
                                <span className="text-cyan-300">~{Math.round(it.planned_tss)} TSS</span>
                              </div>
                            </div>
                          )
                        })}

                        {/* Unlinked Actual Activities */}
                        {dayActs.map((a) => (
                          <Link
                            key={a.id}
                            to={`/data/${a.id}`}
                            className="block rounded-md border border-slate-700/80 bg-[#141a24] p-1.5 hover:border-emerald-400/60"
                          >
                            <div className="truncate text-[11px] font-medium text-slate-100">{a.title}</div>
                            <div className="mt-0.5 flex items-center justify-between font-mono text-[10px] text-slate-400">
                              <span>{(a.distance_m / 1000).toFixed(1)}k</span>
                              <span className="text-amber-300">{a.tss != null ? `${Math.round(a.tss)} TSS` : '--'}</span>
                            </div>
                            <ActivitySkylineBars skyline={(a as any).skyline} />
                          </Link>
                        ))}
                      </div>
                    </div>
                  )
                })}

                {/* Weekly Roll-up Column */}
                <div className="flex flex-col justify-between rounded-lg border border-slate-800/90 bg-[#111622] p-2.5 text-[11px]">
                  <div className="space-y-1.5 font-mono tabular-nums">
                    <div className="flex items-center justify-between">
                      <span className="font-sans text-slate-400">TSS</span>
                      <span>
                        <span className="text-amber-300">{Math.round(rollup?.actual_tss ?? 0)}</span>
                        <span className="text-slate-500">
                          {' '}
                          / {Math.round(rollup?.target_tss || rollup?.planned_tss || 0)}
                        </span>
                      </span>
                    </div>
                    {(rollup?.target_tss || rollup?.planned_tss || 0) > 0 && (
                      <div className="h-1 w-full overflow-hidden rounded-full bg-slate-800">
                        <div
                          className="h-full rounded-full bg-amber-400"
                          style={{
                            width: `${Math.min(
                              100,
                              ((rollup?.actual_tss ?? 0) / Math.max(1, rollup?.target_tss || rollup?.planned_tss || 1)) *
                                100
                            )}%`,
                          }}
                        />
                      </div>
                    )}
                    <div className="flex items-center justify-between">
                      <span className="font-sans text-slate-400">时长</span>
                      <span className="text-slate-200">{formatDuration(rollup?.actual_duration_sec)}</span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="font-sans text-slate-400">距离</span>
                      <span className="text-slate-200">{rollup?.actual_distance_km ?? 0} km</span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="font-sans text-slate-400">Ramp</span>
                      <span
                        className={`flex items-center gap-0.5 ${
                          rollup?.ramp_warning ? 'font-bold text-rose-400' : 'text-cyan-300'
                        }`}
                      >
                        {rollup?.ramp_warning && <AlertTriangle className="h-3 w-3" />}
                        {(rollup?.ramp_rate ?? 0) >= 0 ? `+${rollup?.ramp_rate ?? 0}` : rollup?.ramp_rate}
                      </span>
                    </div>
                    {rollup?.zone_secs && rollup.zone_secs.some((v) => v > 0) && (
                      <div className="pt-0.5">
                        <div className="flex h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
                          {(() => {
                            const tot = Math.max(1, rollup.zone_secs.reduce((a, b) => a + b, 0))
                            return rollup.zone_secs.map((s, zi) =>
                              s > 0 ? (
                                <div
                                  key={zi}
                                  style={{
                                    width: `${(s / tot) * 100}%`,
                                    backgroundColor: SKYLINE_COLORS[zi],
                                  }}
                                />
                              ) : null
                            )
                          })()}
                        </div>
                        {rollup.tid?.tid_type && rollup.tid.tid_type !== '未知' && (
                          <div className="mt-1 flex items-center justify-between font-sans text-[9px] text-slate-400">
                            <span>{rollup.tid.tid_type}</span>
                            <span className="font-mono">
                              {Math.round(rollup.tid.s1_pct)}/{Math.round(rollup.tid.s2_pct)}/{Math.round(rollup.tid.s3_pct)}
                            </span>
                          </div>
                        )}
                      </div>
                    )}
                  </div>

                  {/* Week batch actions */}
                  <div className="mt-2 flex items-center justify-end gap-1 border-t border-slate-800 pt-1.5">
                    <button
                      title="复制本周计划到下一周"
                      onClick={() =>
                        setCopyWeekModal({
                          src: wsIso,
                          target: toIsoDate(addDays(weekDays[0], 7)),
                          scale: 1.0,
                        })
                      }
                      className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-cyan-300"
                    >
                      <Copy className="h-3.5 w-3.5" />
                    </button>
                    <button
                      title="清空本周未完成计划"
                      onClick={() => {
                        if (confirm(`清空 ${wsIso} 所在周所有未完成计划课表？`)) {
                          clearWeekMut.mutate(wsIso)
                        }
                      }}
                      className="rounded p-1 text-slate-400 hover:bg-rose-500/10 hover:text-rose-400"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              </div>
            )
          })}
        </div>
      </div>

      {/* Right Calendar Controls & Workout Library Sidebar */}
      <aside className="flex w-64 shrink-0 flex-col border-l border-slate-800/80 bg-[#0d1118] p-4">
        <div className="space-y-2.5">
          {/* View Mode */}
          <div className="grid grid-cols-2 rounded-lg border border-slate-800 bg-[#090b10] p-0.5 text-xs">
            <button
              type="button"
              onClick={() => setViewMode('month')}
              className={`rounded-md py-1.5 text-center font-medium transition ${
                viewMode === 'month' ? 'bg-slate-800 text-white' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              月视图
            </button>
            <button
              type="button"
              onClick={() => setViewMode('week')}
              className={`rounded-md py-1.5 text-center font-medium transition ${
                viewMode === 'week' ? 'bg-slate-800 text-white' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              周视图
            </button>
          </div>

          {/* Sport Scope */}
          <div className="grid grid-cols-2 rounded-lg border border-slate-800 bg-[#090b10] p-0.5 text-xs">
            <button
              type="button"
              onClick={() => setSportScope('cycling')}
              className={`rounded-md py-1.5 text-center font-medium transition ${
                sportScope === 'cycling' ? 'bg-cyan-500/20 text-cyan-300' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              仅骑行
            </button>
            <button
              type="button"
              onClick={() => setSportScope('all')}
              className={`rounded-md py-1.5 text-center font-medium transition ${
                sportScope === 'all' ? 'bg-cyan-500/20 text-cyan-300' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              全运动
            </button>
          </div>

          {/* Primary Actions */}
          <button
            type="button"
            onClick={() => {
              setBuilderEditItem(null)
              setBuilderTargetDate(todayIso)
              setBuilderOpen(true)
            }}
            className="flex w-full items-center justify-center gap-1.5 rounded-lg bg-cyan-500 py-2 text-xs font-semibold text-slate-950 transition hover:bg-cyan-400"
          >
            <Plus className="h-3.5 w-3.5" /> 新建课表
          </button>

          <div className="grid grid-cols-2 gap-1.5">
            <button
              type="button"
              disabled={syncIcuCalMut.isPending}
              onClick={() => syncIcuCalMut.mutate()}
              className="inline-flex items-center justify-center gap-1 rounded-lg border border-cyan-500/40 bg-cyan-500/10 py-1.5 text-[11px] font-medium text-cyan-300 transition hover:bg-cyan-500/20 disabled:opacity-60"
            >
              <RefreshCw className={`h-3 w-3 ${syncIcuCalMut.isPending ? 'animate-spin' : ''}`} />
              同步 ICU
            </button>
            <button
              type="button"
              onClick={() => setShowLibrary((v) => !v)}
              className={`inline-flex items-center justify-center gap-1 rounded-lg border py-1.5 text-[11px] font-medium transition ${
                showLibrary
                  ? 'border-cyan-500/40 bg-cyan-500/10 text-cyan-300'
                  : 'border-slate-800 bg-[#0f131b] text-slate-400 hover:text-slate-200'
              }`}
            >
              <Library className="h-3 w-3" /> 课表库
            </button>
          </div>
        </div>

        {/* Collapsible Workout Library Section */}
        {showLibrary && (
          <div className="mt-4 flex min-h-0 flex-1 flex-col border-t border-slate-800/80 pt-3">
            <div className="mb-2 flex items-center justify-between gap-1">
              <span className="text-xs font-semibold text-white">课表库 ({workouts?.length ?? 0})</span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => libFileInputRef.current?.click()}
                  title="导入 .zwo 或 ICU 文本课表"
                  className="inline-flex items-center gap-1 rounded-md border border-slate-700/80 px-1.5 py-0.5 text-[10px] text-slate-300 transition hover:border-cyan-400 hover:text-cyan-300"
                >
                  <Upload className="h-2.5 w-2.5" /> 导入
                </button>
                <input
                  ref={libFileInputRef}
                  type="file"
                  accept=".zwo,.txt,.icu"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0]
                    if (f) handleImportLibFile(f)
                    e.target.value = ''
                  }}
                />
              </div>
            </div>
            <input
              type="text"
              placeholder="搜索经典课表..."
              value={libSearch}
              onChange={(e) => setLibSearch(e.target.value)}
              className="mb-2.5 rounded-lg border border-slate-800 bg-[#090b10] px-2.5 py-1.5 text-xs text-white placeholder-slate-500 focus:border-cyan-400 focus:outline-none"
            />
            <div className="flex-1 space-y-2 overflow-y-auto pr-1">
              {workouts?.map((w) => (
                <div
                  key={w.id}
                  draggable
                  onDragStart={(e) => {
                    e.dataTransfer.setData(
                      'application/json',
                      JSON.stringify({ kind: 'workout_template', template: w })
                    )
                  }}
                  className="cursor-grab rounded-lg border border-slate-800 bg-[#121722] p-2.5 transition hover:border-cyan-500/50"
                >
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="truncate font-medium text-slate-100">{w.title}</span>
                    <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[9px] uppercase text-slate-400">
                      {w.category}
                    </span>
                  </div>
                  <div className="my-1.5">
                    <WorkoutChartSvg stepsDoc={w.steps} height={26} />
                  </div>
                  <div className="flex items-center justify-between font-mono text-[10px] text-slate-400">
                    <span>
                      {formatDuration(w.duration_sec)} ·{' '}
                      <span className="text-amber-300">~{Math.round(w.estimated_tss)} TSS</span>
                    </span>
                    <button
                      type="button"
                      onClick={() => navigate(`/trainer?workoutId=${w.id}`)}
                      title="去骑行台按此课程跟练"
                      className="inline-flex items-center gap-0.5 rounded bg-cyan-500/15 px-1.5 py-0.5 font-sans text-[10px] font-medium text-cyan-300 transition hover:bg-cyan-500 hover:text-slate-950"
                    >
                      <Play className="h-2.5 w-2.5 fill-current" /> 跟练
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </aside>

      {/* Selected Item Drawer Modal */}
      {selectedItem && (
        <div className="fixed inset-0 z-40 flex justify-end bg-black/50" onClick={() => setSelectedItem(null)}>
          <div
            className="flex h-full w-full max-w-md flex-col border-l border-slate-800 bg-[#0f131b] p-5"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <div>
                <div className="text-sm font-semibold text-white">{selectedItem.title}</div>
                <div className="font-mono text-[11px] text-slate-400">{selectedItem.target_date}</div>
              </div>
              <button onClick={() => setSelectedItem(null)} className="text-xs text-slate-400 hover:text-white">
                关闭
              </button>
            </div>

            <div className="mt-4 flex-1 space-y-4 overflow-y-auto text-xs">
              {selectedItem.steps && (
                <div className="rounded-xl border border-slate-800 bg-[#090b10] p-3">
                  <WorkoutChartSvg stepsDoc={selectedItem.steps} height={84} />
                  <div className="mt-2 flex justify-between font-mono text-[11px] text-slate-400">
                    <span>计划时长: {formatDuration(selectedItem.planned_duration_sec)}</span>
                    <span>计划 TSS: {Math.round(selectedItem.planned_tss)}</span>
                  </div>
                </div>
              )}

              {selectedItem.linked_activity && (
                <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/5 p-3.5 space-y-2">
                  <div className="flex items-center justify-between font-semibold text-emerald-300">
                    <span>Plan vs. Actual 达标对比</span>
                    <span className="font-mono">{selectedItem.compliance_pct ?? '--'}%</span>
                  </div>
                  <div className="grid grid-cols-2 gap-2 font-mono text-[11px]">
                    <div className="text-slate-400">
                      计划 TSS: {Math.round(selectedItem.planned_tss)}
                    </div>
                    <div className="text-white">
                      实际 TSS: {Math.round(selectedItem.linked_activity.tss ?? 0)}
                    </div>
                    <div className="text-slate-400">
                      计划时长: {formatDuration(selectedItem.planned_duration_sec)}
                    </div>
                    <div className="text-white">
                      实际时长: {formatDuration(selectedItem.linked_activity.moving_time_sec)}
                    </div>
                  </div>
                  <div className="flex items-center gap-2 pt-2">
                    <Link
                      to={`/data/${selectedItem.linked_activity.id}`}
                      className="rounded-lg bg-cyan-500 px-3 py-1.5 text-xs font-semibold text-slate-950"
                    >
                      进入单次实验室 →
                    </Link>
                    <button
                      onClick={() => unpairMut.mutate(selectedItem.id)}
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-700 px-2.5 py-1.5 text-slate-300 hover:text-white"
                    >
                      <Unlink className="h-3.5 w-3.5" /> 解绑
                    </button>
                  </div>
                </div>
              )}

              {selectedItem.item_type === 'workout' && (
                <div className="flex flex-wrap gap-2">
                  <button
                    onClick={() => launchCalendarItemOnTrainer(selectedItem)}
                    className="inline-flex items-center gap-1 rounded-lg bg-[#FC4C02] px-3 py-1.5 font-semibold text-white hover:bg-[#E34402]"
                  >
                    <Play className="h-3.5 w-3.5 fill-current" /> 去骑行台跟练
                  </button>
                  <button
                    disabled={pushItemIcuMut.isPending || !selectedItem.dsl_text}
                    onClick={() => pushItemIcuMut.mutate(selectedItem)}
                    className="inline-flex items-center gap-1 rounded-lg border border-sky-500/40 bg-sky-500/10 px-3 py-1.5 text-sky-400 hover:bg-sky-500/20 disabled:opacity-40"
                  >
                    <CloudUpload className="h-3.5 w-3.5" /> {pushItemIcuMut.isPending ? '同步中...' : '同步到 ICU'}
                  </button>
                  <button
                    onClick={() => {
                      setBuilderEditItem(selectedItem)
                      setBuilderTargetDate(selectedItem.target_date)
                      setSelectedItem(null)
                      setBuilderOpen(true)
                    }}
                    className="rounded-lg border border-slate-700 bg-[#141923] px-3 py-1.5 text-slate-200 hover:border-cyan-400"
                  >
                    编辑课表 DSL
                  </button>
                  <button
                    onClick={() =>
                      api.exportWorkout('fit', { calendar_item_id: selectedItem.id }, selectedItem.title)
                    }
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-[#141923] px-3 py-1.5 text-slate-200"
                  >
                    <Download className="h-3.5 w-3.5 text-cyan-400" /> .fit
                  </button>
                  <button
                    onClick={() =>
                      api.exportWorkout('zwo', { calendar_item_id: selectedItem.id }, selectedItem.title)
                    }
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-[#141923] px-3 py-1.5 text-slate-200"
                  >
                    <Download className="h-3.5 w-3.5 text-emerald-400" /> .zwo
                  </button>
                </div>
              )}
            </div>

            <div className="border-t border-slate-800 pt-3">
              <button
                onClick={() => deleteItemMut.mutate(selectedItem.id)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-1.5 text-xs text-rose-300 hover:bg-rose-500/20"
              >
                <Trash2 className="h-3.5 w-3.5" /> 删除此日历项
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Copy Week Modal */}
      {copyWeekModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
          <div className="w-full max-w-sm space-y-4 rounded-xl border border-slate-800 bg-[#0f131b] p-5">
            <h3 className="text-sm font-semibold text-white">复制整周训练计划</h3>
            <div className="space-y-3 text-xs">
              <div className="font-mono text-slate-400">源周起始（周一）: {copyWeekModal.src}</div>
              <label className="block text-slate-300">
                目标周起始（周一）
                <input
                  type="date"
                  value={copyWeekModal.target}
                  onChange={(e) => setCopyWeekModal({ ...copyWeekModal, target: e.target.value })}
                  className="mt-1 w-full rounded-lg border border-slate-700 bg-[#090b10] px-3 py-1.5 font-mono text-white"
                />
              </label>
              <label className="block text-slate-300">
                整体强度缩放系数（如 1.05 表示 +5% 渐进负荷）
                <input
                  type="number"
                  step="0.05"
                  min="0.7"
                  max="1.3"
                  value={copyWeekModal.scale}
                  onChange={(e) => setCopyWeekModal({ ...copyWeekModal, scale: Number(e.target.value) })}
                  className="mt-1 w-full rounded-lg border border-slate-700 bg-[#090b10] px-3 py-1.5 font-mono text-white"
                />
              </label>
            </div>
            <div className="flex justify-end gap-2">
              <button
                onClick={() => setCopyWeekModal(null)}
                className="rounded-lg border border-slate-700 px-3 py-1.5 text-xs text-slate-300"
              >
                取消
              </button>
              <button
                onClick={() =>
                  copyWeekMut.mutate({
                    source_week_start: copyWeekModal.src,
                    target_week_start: copyWeekModal.target,
                    intensity_scale: copyWeekModal.scale,
                  })
                }
                className="rounded-lg bg-cyan-500 px-3 py-1.5 text-xs font-semibold text-slate-950"
              >
                确认复制
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Calendar Event Modal (Race / Note / Sick / Injured / Holiday / Season / Target) */}
      {noteModalDate && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
          <div className="w-full max-w-md space-y-4 rounded-xl border border-slate-800 bg-[#0f131b] p-5">
            <h3 className="text-sm font-semibold text-white">新增日历条目 ({noteModalDate})</h3>
            <div className="space-y-3 text-xs">
              <div className="grid grid-cols-4 gap-1.5">
                {(
                  [
                    ['race', '比赛'],
                    ['note', '备注'],
                    ['target', '周目标'],
                    ['season', '赛季'],
                    ['sick', '生病'],
                    ['injured', '受伤'],
                    ['holiday', '假期'],
                  ] as const
                ).map(([k, lbl]) => (
                  <button
                    key={k}
                    onClick={() => setNoteForm({ ...noteForm, item_type: k })}
                    className={`rounded-lg border py-1.5 transition ${
                      noteForm.item_type === k
                        ? 'border-cyan-400 bg-cyan-500/15 text-cyan-200'
                        : 'border-slate-700 text-slate-400 hover:text-white'
                    }`}
                  >
                    {lbl}
                  </button>
                ))}
              </div>
              <input
                type="text"
                placeholder={
                  noteForm.item_type === 'race'
                    ? '赛事名称'
                    : noteForm.item_type === 'target'
                    ? '周目标标题（选填）'
                    : noteForm.item_type === 'season'
                    ? '赛季名称（如 2027 Q1）'
                    : '标题 / 说明'
                }
                value={noteForm.title}
                onChange={(e) => setNoteForm({ ...noteForm, title: e.target.value })}
                className="w-full rounded-lg border border-slate-700 bg-[#090b10] px-3 py-1.5 text-white"
              />
              {noteForm.item_type === 'race' && (
                <select
                  value={noteForm.race_priority}
                  onChange={(e) => setNoteForm({ ...noteForm, race_priority: e.target.value })}
                  className="w-full rounded-lg border border-slate-700 bg-[#090b10] px-3 py-1.5 text-white"
                >
                  <option value="A">A 级核心赛事</option>
                  <option value="B">B 级重要赛事</option>
                  <option value="C">C 级以赛代练</option>
                </select>
              )}
              {noteForm.item_type === 'target' && (
                <div className="grid grid-cols-3 gap-2">
                  <input
                    type="number"
                    placeholder="目标 TSS"
                    value={noteForm.planned_tss}
                    onChange={(e) => setNoteForm({ ...noteForm, planned_tss: e.target.value })}
                    className="rounded-lg border border-slate-700 bg-[#090b10] px-2.5 py-1.5 font-mono text-white"
                  />
                  <input
                    type="number"
                    step="0.5"
                    placeholder="目标小时"
                    value={noteForm.planned_hours}
                    onChange={(e) => setNoteForm({ ...noteForm, planned_hours: e.target.value })}
                    className="rounded-lg border border-slate-700 bg-[#090b10] px-2.5 py-1.5 font-mono text-white"
                  />
                  <input
                    type="number"
                    placeholder="目标 km"
                    value={noteForm.distance_target_km}
                    onChange={(e) => setNoteForm({ ...noteForm, distance_target_km: e.target.value })}
                    className="rounded-lg border border-slate-700 bg-[#090b10] px-2.5 py-1.5 font-mono text-white"
                  />
                </div>
              )}
            </div>
            <div className="flex justify-end gap-2">
              <button
                onClick={() => setNoteModalDate(null)}
                className="rounded-lg border border-slate-700 px-3 py-1.5 text-xs text-slate-300"
              >
                取消
              </button>
              <button
                onClick={() => createNoteMut.mutate()}
                className="rounded-lg bg-cyan-500 px-3 py-1.5 text-xs font-semibold text-slate-950"
              >
                保存
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Workout Builder Modal */}
      <WorkoutBuilderModal
        open={builderOpen}
        targetDate={builderTargetDate}
        initialTitle={builderEditItem?.title || '新结构化课表'}
        initialDsl={builderEditItem?.dsl_text || undefined}
        editingItemId={builderEditItem?.id || null}
        onClose={() => setBuilderOpen(false)}
        onSaved={invalidateAll}
      />
    </div>
  )
}
