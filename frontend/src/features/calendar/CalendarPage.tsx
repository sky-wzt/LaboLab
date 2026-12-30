import { useEffect, useMemo, useRef, useState } from 'react'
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
  SlidersHorizontal,
  HeartPulse,
  List,
  CalendarDays,
  ChevronDown,
  ChevronUp,
} from 'lucide-react'
import { api, type ActivitySummary, type CalendarItem, type WeeklyRollup, type WorkoutTemplate } from '@/lib/api'
import { addDays, formatDuration, getMonday, toIsoDate } from '@/lib/format'
import { WorkoutChartSvg } from '@/components/WorkoutChartSvg'
import { WorkoutBuilderModal } from './WorkoutBuilderModal'
import { convertZwoToIcuDsl } from '@/features/workouts/WorkoutsPage'

const WEEKDAYS = ['周一', '周二', '周三', '周四', '周五', '周六', '周日']
const SKYLINE_COLORS = ['#64748b', '#3b82f6', '#10b981', '#f59e0b', '#f97316', '#f43f5e', '#a855f7']
const CAL_OPTS_KEY = 'labolab_calendar_opts_v2'

interface CalendarDisplayOpts {
  skyline: boolean
  wellness: boolean
  zones: boolean
  compliance: boolean
}

function loadCalOpts(): CalendarDisplayOpts {
  const def: CalendarDisplayOpts = { skyline: true, wellness: true, zones: true, compliance: true }
  try {
    const raw = localStorage.getItem(CAL_OPTS_KEY)
    return raw ? { ...def, ...JSON.parse(raw) } : def
  } catch {
    return def
  }
}

function ActivitySkylineBars({ skyline, height = 16 }: { skyline?: Array<{ pct: number; zone: number }>; height?: number }) {
  if (!skyline || skyline.length === 0) return null
  return (
    <div className="mt-1 flex items-end gap-[1.5px]" style={{ height }}>
      {skyline.map((b, i) => (
        <div
          key={i}
          className="flex-1 rounded-t-[1px]"
          style={{
            height: `${Math.max(16, Math.min(100, (b.pct / 130) * 100))}%`,
            backgroundColor: SKYLINE_COLORS[Math.min(6, Math.max(0, (b.zone || 1) - 1))],
            opacity: 0.9,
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
  const [viewMode, setViewMode] = useState<'month' | 'week' | 'list'>('month')
  const [cursorDate, setCursorDate] = useState(() => new Date())
  const [sportScope, setSportScope] = useState<'cycling' | 'all'>('cycling')
  const [showLibrary, setShowLibrary] = useState(true)
  const [libSearch, setLibSearch] = useState('')
  const [libCategory, setLibCategory] = useState('all')
  const [displayOpts, setDisplayOpts] = useState<CalendarDisplayOpts>(loadCalOpts)
  const [optsMenuOpen, setOptsMenuOpen] = useState(false)
  const [addMenuOpen, setAddMenuOpen] = useState(false)
  const [expandedZoneWeeks, setExpandedZoneWeeks] = useState<Record<string, boolean>>({})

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
  const [wellnessDate, setWellnessDate] = useState<string | null>(null)
  const [wellnessForm, setWellnessForm] = useState({
    weight_kg: '',
    resting_hr: '',
    hrv_ms: '',
    sleep_score: '',
    soreness: '',
    fatigue: '',
    mood: '',
    notes: '',
    push_icu: false,
  })

  useEffect(() => {
    try {
      localStorage.setItem(CAL_OPTS_KEY, JSON.stringify(displayOpts))
    } catch {
      // ignore
    }
  }, [displayOpts])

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
    queryKey: ['workouts', libCategory, libSearch],
    queryFn: () => api.listWorkouts(libCategory, libSearch),
  })

  const invalidateAll = () => {
    qc.invalidateQueries({ queryKey: ['calendar'] })
    qc.invalidateQueries({ queryKey: ['workouts'] })
    qc.invalidateQueries({ queryKey: ['overview'] })
    qc.invalidateQueries({ queryKey: ['fitness-wellness'] })
  }

  const moveItemMut = useMutation({
    mutationFn: ({ id, target_date }: { id: number; target_date: string }) =>
      api.patchCalendarItem(id, { target_date }),
    onSuccess: invalidateAll,
  })

  const dupItemMut = useMutation({
    mutationFn: ({ item, target_date }: { item: CalendarItem; target_date: string }) =>
      api.createCalendarItem({
        target_date,
        item_type: item.item_type,
        title: item.title,
        dsl_text: item.dsl_text || undefined,
        planned_tss: item.planned_tss || undefined,
        planned_duration_sec: item.planned_duration_sec || undefined,
      }),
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

  const saveWellnessMut = useMutation({
    mutationFn: () =>
      api.saveWellnessCheckin(wellnessDate!, {
        weight_kg: wellnessForm.weight_kg ? Number(wellnessForm.weight_kg) : undefined,
        resting_hr: wellnessForm.resting_hr ? Number(wellnessForm.resting_hr) : undefined,
        hrv_ms: wellnessForm.hrv_ms ? Number(wellnessForm.hrv_ms) : undefined,
        sleep_score: wellnessForm.sleep_score ? Number(wellnessForm.sleep_score) : undefined,
        soreness: wellnessForm.soreness ? Number(wellnessForm.soreness) : undefined,
        fatigue: wellnessForm.fatigue ? Number(wellnessForm.fatigue) : undefined,
        mood: wellnessForm.mood ? Number(wellnessForm.mood) : undefined,
        notes: wellnessForm.notes || undefined,
        push_icu: wellnessForm.push_icu,
      }),
    onSuccess: () => {
      setWellnessDate(null)
      invalidateAll()
    },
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
      const libPart = libRes ? `；课表库 +${libRes.imported}/${libRes.updated}` : ''
      alert(`同步完成：日历新增 ${calRes.imported} 项${libPart}`)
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
    onSuccess: (r) => alert(`已同步「${r.title}」至 Intervals.icu (${r.target_date})`),
    onError: (e: any) => alert(`同步到 ICU 失败：${e.message}`),
  })

  const handleImportLibFile = async (file: File) => {
    try {
      const text = await file.text()
      const isZwo = file.name.toLowerCase().endsWith('.zwo') || text.includes('<workout_file')
      const parsed = isZwo
        ? convertZwoToIcuDsl(text)
        : { title: file.name.replace(/\.(txt|icu|mrc|erg)$/i, ''), dsl: text.trim() }
      await api.createWorkout({ title: parsed.title, category: 'custom', dsl_text: parsed.dsl })
      invalidateAll()
      alert(`已导入「${parsed.title}」`)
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
      const saved = await api.createWorkout({ title: item.title, category: 'custom', dsl_text: item.dsl_text })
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

  const openWellnessModal = (iso: string) => {
    const existing = (calData as any)?.wellness_by_date?.[iso] || {}
    setWellnessForm({
      weight_kg: existing.weight_kg != null ? String(existing.weight_kg) : '',
      resting_hr: existing.resting_hr != null ? String(existing.resting_hr) : '',
      hrv_ms: existing.hrv_ms != null ? String(existing.hrv_ms) : '',
      sleep_score: existing.sleep_score != null ? String(existing.sleep_score) : '',
      soreness: existing.soreness != null ? String(existing.soreness) : '',
      fatigue: existing.fatigue != null ? String(existing.fatigue) : '',
      mood: existing.mood != null ? String(existing.mood) : '',
      notes: existing.notes || '',
      push_icu: false,
    })
    setWellnessDate(iso)
  }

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

  const listRows = useMemo(() => {
    const rows: Array<{
      date: string
      kind: 'activity' | 'plan' | 'event'
      title: string
      type: string
      duration_sec?: number
      distance_km?: number
      tss?: number | null
      np?: number | null
      hr?: number | null
      compliance?: number | null
      activityId?: number
      item?: CalendarItem
    }> = []
    for (const it of calData?.items || []) {
      if (it.linked_activity) {
        const a = it.linked_activity
        rows.push({
          date: it.target_date,
          kind: 'activity',
          title: a.title,
          type: '已配对课表',
          duration_sec: a.moving_time_sec,
          distance_km: (a.distance_m || 0) / 1000,
          tss: a.tss,
          np: a.normalized_power,
          hr: a.avg_hr,
          compliance: it.compliance_pct,
          activityId: a.id,
          item: it,
        })
      } else if (it.item_type === 'workout') {
        rows.push({
          date: it.target_date,
          kind: 'plan',
          title: it.title,
          type: '计划课表',
          duration_sec: it.planned_duration_sec,
          tss: it.planned_tss,
          np: it.planned_np,
          item: it,
        })
      } else {
        rows.push({
          date: it.target_date,
          kind: 'event',
          title: it.title,
          type: it.item_type,
          tss: it.planned_tss || null,
          item: it,
        })
      }
    }
    for (const a of calData?.unlinked_activities || []) {
      rows.push({
        date: a.start_time.slice(0, 10),
        kind: 'activity',
        title: a.title,
        type: a.activity_type,
        duration_sec: a.moving_time_sec,
        distance_km: (a.distance_m || 0) / 1000,
        tss: a.tss,
        np: a.normalized_power,
        hr: a.avg_hr,
        activityId: a.id,
      })
    }
    return rows.sort((a, b) => b.date.localeCompare(a.date))
  }, [calData])

  const todayIso = toIsoDate(new Date())

  const shiftPeriod = (dir: -1 | 1) => {
    if (viewMode === 'week') setCursorDate((d) => addDays(d, dir * 7))
    else setCursorDate((d) => new Date(d.getFullYear(), d.getMonth() + dir, 1))
  }

  const handleDropOnDate = (e: React.DragEvent, targetDate: string) => {
    e.preventDefault()
    const raw = e.dataTransfer.getData('application/json')
    if (!raw) return
    try {
      const payload = JSON.parse(raw)
      if (payload.kind === 'calendar_item') {
        if (e.altKey && payload.item) {
          dupItemMut.mutate({ item: payload.item, target_date: targetDate })
        } else {
          moveItemMut.mutate({ id: payload.id, target_date: targetDate })
        }
      } else if (payload.kind === 'workout_template') {
        dropTemplateMut.mutate({ template: payload.template, target_date: targetDate })
      }
    } catch {
      // ignore
    }
  }

  const openEventModal = (dateIso: string, type: string) => {
    setNoteForm({
      item_type: type,
      title: '',
      race_priority: 'A',
      note_tag: 'fatigue',
      planned_tss: '',
      planned_hours: '',
      distance_target_km: '',
    })
    setNoteModalDate(dateIso)
    setAddMenuOpen(false)
  }

  return (
    <div className="flex h-full overflow-hidden">
      {/* Main Calendar Area */}
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden p-4">
        {/* ICU Unified Top Toolbar */}
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center rounded-lg border border-slate-800 bg-[#0f131b]">
              <button onClick={() => shiftPeriod(-1)} className="p-1.5 text-slate-400 hover:text-cyan-400">
                <ChevronLeft className="h-4 w-4" />
              </button>
              <span className="min-w-[96px] px-2 text-center font-mono text-xs font-semibold text-slate-100">
                {cursorDate.getFullYear()} 年 {cursorDate.getMonth() + 1} 月
              </span>
              <button onClick={() => shiftPeriod(1)} className="p-1.5 text-slate-400 hover:text-cyan-400">
                <ChevronRight className="h-4 w-4" />
              </button>
            </div>

            <button
              onClick={() => setCursorDate(new Date())}
              className="rounded-lg border border-slate-800 bg-[#0f131b] px-2.5 py-1.5 text-xs font-medium text-slate-300 hover:border-cyan-400"
            >
              今天
            </button>

            <div className="flex rounded-lg border border-slate-800 bg-[#0f131b] p-0.5 text-xs">
              {(
                [
                  ['month', '月', CalendarDays],
                  ['week', '周', CalendarDays],
                  ['list', '列表', List],
                ] as const
              ).map(([id, lbl, Icon]) => (
                <button
                  key={id}
                  onClick={() => setViewMode(id)}
                  className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 transition ${
                    viewMode === id ? 'bg-cyan-500/20 font-medium text-cyan-300' : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <Icon className="h-3 w-3" /> {lbl}
                </button>
              ))}
            </div>

            <div className="flex rounded-lg border border-slate-800 bg-[#0f131b] p-0.5 text-[11px]">
              <button
                onClick={() => setSportScope('cycling')}
                className={`rounded-md px-2 py-1 ${sportScope === 'cycling' ? 'bg-slate-800 text-white' : 'text-slate-400'}`}
              >
                骑行
              </button>
              <button
                onClick={() => setSportScope('all')}
                className={`rounded-md px-2 py-1 ${sportScope === 'all' ? 'bg-slate-800 text-white' : 'text-slate-400'}`}
              >
                全运动
              </button>
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            {/* Add Dropdown */}
            <div className="relative">
              <button
                onClick={() => {
                  setAddMenuOpen((v) => !v)
                  setOptsMenuOpen(false)
                }}
                className="inline-flex items-center gap-1 rounded-lg bg-cyan-500 px-3 py-1.5 text-xs font-semibold text-slate-950 hover:bg-cyan-400"
              >
                <Plus className="h-3.5 w-3.5" /> 添加
              </button>
              {addMenuOpen && (
                <div className="absolute left-0 z-30 mt-1.5 w-36 rounded-xl border border-slate-700 bg-[#0f131b] p-1.5 shadow-xl">
                  <button
                    onClick={() => {
                      setAddMenuOpen(false)
                      setBuilderEditItem(null)
                      setBuilderTargetDate(todayIso)
                      setBuilderOpen(true)
                    }}
                    className="block w-full rounded px-2.5 py-1.5 text-left text-xs text-slate-200 hover:bg-slate-800"
                  >
                    结构化课表
                  </button>
                  {(
                    [
                      ['race', '比赛 (A/B/C)'],
                      ['target', '周训练目标'],
                      ['note', '状态备注'],
                      ['season', '新赛季起点'],
                      ['sick', '生病休养'],
                      ['injured', '伤病恢复'],
                      ['holiday', '假期休整'],
                    ] as const
                  ).map(([k, lbl]) => (
                    <button
                      key={k}
                      onClick={() => openEventModal(todayIso, k)}
                      className="block w-full rounded px-2.5 py-1.5 text-left text-xs text-slate-200 hover:bg-slate-800"
                    >
                      {lbl}
                    </button>
                  ))}
                  <button
                    onClick={() => {
                      setAddMenuOpen(false)
                      openWellnessModal(todayIso)
                    }}
                    className="block w-full rounded px-2.5 py-1.5 text-left text-xs text-emerald-300 hover:bg-slate-800"
                  >
                    健康打卡
                  </button>
                </div>
              )}
            </div>

            {/* Display Options Popover */}
            <div className="relative">
              <button
                onClick={() => {
                  setOptsMenuOpen((v) => !v)
                  setAddMenuOpen(false)
                }}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-800 bg-[#0f131b] px-2.5 py-1.5 text-xs text-slate-300 hover:border-cyan-400"
              >
                <SlidersHorizontal className="h-3.5 w-3.5" /> 选项
              </button>
              {optsMenuOpen && (
                <div className="absolute left-0 z-30 mt-1.5 w-40 rounded-xl border border-slate-700 bg-[#0f131b] p-2 shadow-xl">
                  {(
                    [
                      ['skyline', 'Skyline 强度图'],
                      ['wellness', '每日健康条'],
                      ['compliance', '合规率徽章'],
                      ['zones', '周区间分布'],
                    ] as const
                  ).map(([k, lbl]) => (
                    <label key={k} className="flex cursor-pointer items-center gap-2 rounded px-1.5 py-1 text-xs text-slate-200 hover:bg-slate-800">
                      <input
                        type="checkbox"
                        checked={displayOpts[k]}
                        onChange={(e) => setDisplayOpts((p) => ({ ...p, [k]: e.target.checked }))}
                      />
                      {lbl}
                    </label>
                  ))}
                </div>
              )}
            </div>

            <button
              disabled={syncIcuCalMut.isPending}
              onClick={() => syncIcuCalMut.mutate()}
              className="inline-flex items-center gap-1 rounded-lg border border-cyan-500/40 bg-cyan-500/10 px-2.5 py-1.5 text-xs font-medium text-cyan-300 hover:bg-cyan-500/20 disabled:opacity-60"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${syncIcuCalMut.isPending ? 'animate-spin' : ''}`} />
              同步 ICU
            </button>

            <button
              onClick={() => setShowLibrary((v) => !v)}
              className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition ${
                showLibrary
                  ? 'border-cyan-500/40 bg-cyan-500/10 text-cyan-300'
                  : 'border-slate-800 bg-[#0f131b] text-slate-400 hover:text-white'
              }`}
            >
              <Library className="h-3.5 w-3.5" /> 课表库
            </button>
          </div>
        </div>

        {/* LIST VIEW */}
        {viewMode === 'list' ? (
          <div className="flex-1 overflow-auto rounded-xl border border-slate-800/80 bg-[#0f131b]">
            <table className="w-full text-left text-xs">
              <thead className="sticky top-0 border-b border-slate-800 bg-[#121722] text-[10px] font-semibold uppercase text-slate-400">
                <tr>
                  <th className="px-3 py-2.5">日期</th>
                  <th className="px-3 py-2.5">标题</th>
                  <th className="px-3 py-2.5">类型</th>
                  <th className="px-3 py-2.5 text-right">时长</th>
                  <th className="px-3 py-2.5 text-right">距离</th>
                  <th className="px-3 py-2.5 text-right">NP</th>
                  <th className="px-3 py-2.5 text-right">心率</th>
                  <th className="px-3 py-2.5 text-right">TSS</th>
                  <th className="px-3 py-2.5 text-right">合规率</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60 font-mono tabular-nums">
                {listRows.length === 0 ? (
                  <tr>
                    <td colSpan={9} className="py-12 text-center font-sans text-slate-500">
                      当前时间范围内暂无记录
                    </td>
                  </tr>
                ) : (
                  listRows.map((r, idx) => (
                    <tr
                      key={idx}
                      onClick={() => {
                        if (r.activityId) navigate(`/data/${r.activityId}`)
                        else if (r.item) setSelectedItem(r.item)
                      }}
                      className="cursor-pointer transition hover:bg-slate-800/40"
                    >
                      <td className="whitespace-nowrap px-3 py-2 text-slate-400">{r.date}</td>
                      <td className="px-3 py-2 font-sans font-medium text-slate-100">{r.title}</td>
                      <td className="px-3 py-2 font-sans text-[11px] text-slate-400">{r.type}</td>
                      <td className="px-3 py-2 text-right">{r.duration_sec ? formatDuration(r.duration_sec) : '--'}</td>
                      <td className="px-3 py-2 text-right">{r.distance_km ? `${r.distance_km.toFixed(1)}k` : '--'}</td>
                      <td className="px-3 py-2 text-right text-cyan-300">{r.np ? `${Math.round(r.np)}W` : '--'}</td>
                      <td className="px-3 py-2 text-right text-rose-300">{r.hr ? Math.round(r.hr) : '--'}</td>
                      <td className="px-3 py-2 text-right font-semibold text-amber-300">
                        {r.tss != null ? Math.round(r.tss) : '--'}
                      </td>
                      <td className="px-3 py-2 text-right text-emerald-300">
                        {r.compliance != null ? `${Math.round(r.compliance)}%` : '--'}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        ) : (
          <>
            {/* Calendar Grid Header */}
            <div className="grid grid-cols-8 gap-1.5 pb-1.5 text-center text-[11px] font-semibold text-slate-500">
              {WEEKDAYS.map((w) => (
                <div key={w}>{w}</div>
              ))}
              <div className="text-cyan-400">周汇总</div>
            </div>

            {/* Weeks Rows */}
            <div className="flex-1 space-y-1.5 overflow-y-auto pr-1">
              {weeks.map((weekDays) => {
                const wsIso = toIsoDate(weekDays[0])
                const rollup = rollupByWeek[wsIso]
                const targetTss = rollup?.target_tss || rollup?.planned_tss || 0
                const tssPct = targetTss > 0 ? Math.min(100, ((rollup?.actual_tss ?? 0) / targetTss) * 100) : 0
                const distTarget = rollup?.target_distance_km || 0
                const distPct = distTarget > 0 ? Math.min(100, ((rollup?.actual_distance_km ?? 0) / distTarget) * 100) : 0
                const durTarget = rollup?.target_duration_sec || rollup?.planned_duration_sec || 0
                const durPct = durTarget > 0 ? Math.min(100, ((rollup?.actual_duration_sec ?? 0) / durTarget) * 100) : 0
                const zonesOpen = expandedZoneWeeks[wsIso] ?? true

                return (
                  <div key={wsIso} className="grid grid-cols-8 gap-1.5">
                    {weekDays.map((d) => {
                      const iso = toIsoDate(d)
                      const isToday = iso === todayIso
                      const inMonth = d.getMonth() === cursorDate.getMonth() || viewMode === 'week'
                      const dayItems = itemsByDate[iso] || []
                      const dayActs = actsByDate[iso] || []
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
                          className={`group flex min-h-[126px] flex-col rounded-lg border p-1.5 transition ${
                            isToday
                              ? 'border-cyan-500/70 bg-cyan-500/5 ring-1 ring-cyan-500/20'
                              : inMonth
                              ? 'border-slate-800/80 bg-[#0f131b]'
                              : 'border-slate-800/40 bg-[#0b0e14] opacity-70'
                          }`}
                        >
                          {/* Date number + Clickable Wellness Strip + Quick Add */}
                          <div className="mb-1 flex items-center justify-between gap-1">
                            <div className="flex min-w-0 items-center gap-1">
                              <span
                                className={`font-mono text-[11px] font-semibold ${
                                  isToday ? 'text-cyan-400' : inMonth ? 'text-slate-300' : 'text-slate-500'
                                }`}
                              >
                                {d.getDate()}
                              </span>
                              {displayOpts.wellness && (
                                <button
                                  type="button"
                                  onClick={() => openWellnessModal(iso)}
                                  title="点击记录/编辑当日健康指标"
                                  className="inline-flex min-w-0 items-center gap-0.5 truncate rounded px-1 py-0.5 font-mono text-[9px] text-slate-400 transition hover:bg-slate-800 hover:text-emerald-300"
                                >
                                  {dayWell && (dayWell.sleep_score || dayWell.hrv_ms || dayWell.resting_hr || dayWell.weight_kg) ? (
                                    <>
                                      {dayWell.sleep_score ? `Z${dayWell.sleep_score}` : ''}
                                      {dayWell.hrv_ms ? ` H${Math.round(dayWell.hrv_ms)}` : ''}
                                      {dayWell.resting_hr ? ` R${dayWell.resting_hr}` : ''}
                                    </>
                                  ) : (
                                    <HeartPulse className="h-2.5 w-2.5 opacity-0 group-hover:opacity-60" />
                                  )}
                                </button>
                              )}
                            </div>

                            <div className="flex shrink-0 items-center gap-0.5 opacity-0 transition group-hover:opacity-100">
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
                                title="添加赛事/备注/伤病"
                                onClick={() => openEventModal(iso, 'note')}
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
                                    className="flex cursor-pointer items-center gap-1 rounded bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-amber-300"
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

                              // Paired Plan + Actual Card
                              if (it.linked_activity) {
                                const act = it.linked_activity
                                const barColor =
                                  it.compliance_status === 'green'
                                    ? 'bg-emerald-500'
                                    : it.compliance_status === 'yellow'
                                    ? 'bg-amber-500'
                                    : 'bg-rose-500'
                                return (
                                  <div
                                    key={it.id}
                                    onClick={() => setSelectedItem(it)}
                                    title={`计划 ${Math.round(it.planned_tss)} → 实际 ${Math.round(act.tss ?? 0)} TSS`}
                                    className="cursor-pointer overflow-hidden rounded-md border border-slate-700 bg-[#161c28] hover:border-cyan-400/70"
                                  >
                                    <div className={`h-1 w-full ${barColor}`} />
                                    <div className="p-1.5">
                                      <div className="flex items-center justify-between gap-1 text-[11px]">
                                        <span className="truncate font-medium text-slate-100">{act.title}</span>
                                        {displayOpts.compliance && it.compliance_pct != null && (
                                          <span
                                            className={`shrink-0 rounded px-1 font-mono text-[9px] font-semibold ${
                                              it.compliance_status === 'green'
                                                ? 'bg-emerald-500/20 text-emerald-300'
                                                : it.compliance_status === 'yellow'
                                                ? 'bg-amber-500/20 text-amber-300'
                                                : 'bg-rose-500/20 text-rose-300'
                                            }`}
                                          >
                                            {Math.round(it.compliance_pct)}%
                                          </span>
                                        )}
                                      </div>
                                      <div className="mt-0.5 flex items-center justify-between font-mono text-[10px] text-slate-400">
                                        <span>{formatDuration(act.moving_time_sec)}</span>
                                        <span className="text-amber-300">{Math.round(act.tss ?? 0)}</span>
                                      </div>
                                      {displayOpts.skyline && <ActivitySkylineBars skyline={(act as any).skyline} />}
                                    </div>
                                  </div>
                                )
                              }

                              // Unpaired Planned Workout Card (Alt+Drag to duplicate)
                              return (
                                <div
                                  key={it.id}
                                  draggable
                                  onDragStart={(e) => {
                                    e.dataTransfer.setData(
                                      'application/json',
                                      JSON.stringify({ kind: 'calendar_item', id: it.id, item: it })
                                    )
                                  }}
                                  onClick={() => setSelectedItem(it)}
                                  title="拖拽移动，按住 Alt 拖拽复制"
                                  className="cursor-grab rounded-md border border-dashed border-cyan-500/50 bg-cyan-500/5 p-1.5 hover:border-cyan-400"
                                >
                                  <div className="truncate text-[11px] font-medium text-cyan-300">{it.title}</div>
                                  <div className="my-1">
                                    <WorkoutChartSvg stepsDoc={it.steps} height={22} />
                                  </div>
                                  <div className="flex items-center justify-between font-mono text-[10px] text-slate-400">
                                    <span>{formatDuration(it.planned_duration_sec)}</span>
                                    <span className="text-cyan-300">~{Math.round(it.planned_tss)}</span>
                                  </div>
                                </div>
                              )
                            })}

                            {/* Unlinked Actual Activities */}
                            {dayActs.map((a) => (
                              <Link
                                key={a.id}
                                to={`/data/${a.id}`}
                                className="block overflow-hidden rounded-md border border-slate-700/80 bg-[#141a24] p-1.5 transition hover:border-emerald-400/70"
                              >
                                <div className="truncate text-[11px] font-medium text-slate-100">{a.title}</div>
                                <div className="mt-0.5 flex items-center justify-between font-mono text-[10px] text-slate-400">
                                  <span>
                                    {formatDuration(a.moving_time_sec)} · {(a.distance_m / 1000).toFixed(0)}k
                                  </span>
                                  <span className="font-semibold text-amber-300">
                                    {a.tss != null ? Math.round(a.tss) : '--'}
                                  </span>
                                </div>
                                {(a.normalized_power || a.avg_hr) && (
                                  <div className="mt-0.5 flex items-center justify-between font-mono text-[9px] text-slate-500">
                                    <span>{a.normalized_power ? `NP ${Math.round(a.normalized_power)}W` : ''}</span>
                                    <span>{a.avg_hr ? `${Math.round(a.avg_hr)}bpm` : ''}</span>
                                  </div>
                                )}
                                {displayOpts.skyline && <ActivitySkylineBars skyline={(a as any).skyline} />}
                              </Link>
                            ))}
                          </div>
                        </div>
                      )
                    })}

                    {/* Upgraded Weekly Roll-up Column (Monday–Sunday) */}
                    <div className="flex flex-col justify-between rounded-lg border border-slate-800/90 bg-[#111622] p-2.5 text-[11px]">
                      <div className="space-y-1.5 font-mono tabular-nums">
                        {/* TSS Progress */}
                        <div>
                          <div className="flex items-center justify-between">
                            <span className="font-sans text-[10px] font-medium text-slate-400">TSS</span>
                            <span>
                              <span className="font-semibold text-amber-400">{Math.round(rollup?.actual_tss ?? 0)}</span>
                              {targetTss > 0 && <span className="text-slate-500"> / {Math.round(targetTss)}</span>}
                            </span>
                          </div>
                          {targetTss > 0 && (
                            <div className="mt-0.5 h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
                              <div className="h-full rounded-full bg-amber-400" style={{ width: `${tssPct}%` }} />
                            </div>
                          )}
                        </div>

                        {/* Duration */}
                        <div>
                          <div className="flex items-center justify-between">
                            <span className="font-sans text-[10px] font-medium text-slate-400">时长</span>
                            <span className="text-slate-200">{formatDuration(rollup?.actual_duration_sec)}</span>
                          </div>
                          {durTarget > 0 && (
                            <div className="mt-0.5 h-1 w-full overflow-hidden rounded-full bg-slate-800">
                              <div className="h-full rounded-full bg-cyan-400" style={{ width: `${durPct}%` }} />
                            </div>
                          )}
                        </div>

                        {/* Distance */}
                        <div>
                          <div className="flex items-center justify-between">
                            <span className="font-sans text-[10px] font-medium text-slate-400">距离</span>
                            <span className="text-slate-200">{rollup?.actual_distance_km ?? 0} km</span>
                          </div>
                          {distTarget > 0 && (
                            <div className="mt-0.5 h-1 w-full overflow-hidden rounded-full bg-slate-800">
                              <div className="h-full rounded-full bg-emerald-400" style={{ width: `${distPct}%` }} />
                            </div>
                          )}
                        </div>

                        {/* Elevation */}
                        <div className="flex items-center justify-between">
                          <span className="font-sans text-[10px] font-medium text-slate-400">爬升</span>
                          <span className="text-slate-300">{Math.round(rollup?.actual_elevation_m ?? 0)} m</span>
                        </div>

                        {/* Ramp Rate */}
                        <div className="flex items-center justify-between">
                          <span className="font-sans text-[10px] font-medium text-slate-400">Ramp</span>
                          <span
                            className={`flex items-center gap-0.5 ${
                              rollup?.ramp_warning ? 'font-bold text-rose-400' : 'text-cyan-400'
                            }`}
                          >
                            {rollup?.ramp_warning && <AlertTriangle className="h-3 w-3" />}
                            {(rollup?.ramp_rate ?? 0) >= 0 ? `+${rollup?.ramp_rate ?? 0}` : rollup?.ramp_rate}
                          </span>
                        </div>

                        {/* Collapsible 7-Zone / TID */}
                        {displayOpts.zones && rollup?.zone_secs && rollup.zone_secs.some((v) => v > 0) && (
                          <div className="border-t border-slate-800/80 pt-1.5">
                            <button
                              type="button"
                              onClick={() =>
                                setExpandedZoneWeeks((p) => ({ ...p, [wsIso]: !zonesOpen }))
                              }
                              className="flex w-full items-center justify-between font-sans text-[10px] text-slate-400 hover:text-slate-200"
                            >
                              <span>{rollup.tid?.tid_type && rollup.tid.tid_type !== '未知' ? rollup.tid.tid_type : '区间分布'}</span>
                              {zonesOpen ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
                            </button>
                            {zonesOpen && (
                              <>
                                <div className="mt-1 flex h-2 w-full overflow-hidden rounded-full bg-slate-800">
                                  {(() => {
                                    const tot = Math.max(1, rollup.zone_secs.reduce((a, b) => a + b, 0))
                                    return rollup.zone_secs.map((s, zi) =>
                                      s > 0 ? (
                                        <div
                                          key={zi}
                                          title={`Z${zi + 1}: ${formatDuration(s)}`}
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
                                  <div className="mt-1 flex justify-between font-mono text-[9px] text-slate-500">
                                    <span>Z1-2 {Math.round(rollup.tid.s1_pct)}%</span>
                                    <span>Z3 {Math.round(rollup.tid.s2_pct)}%</span>
                                    <span>Z4+ {Math.round(rollup.tid.s3_pct)}%</span>
                                  </div>
                                )}
                              </>
                            )}
                          </div>
                        )}
                      </div>

                      {/* Week batch actions */}
                      <div className="mt-2 flex items-center justify-end gap-1 border-t border-slate-800/80 pt-1.5">
                        <button
                          title="设置本周目标"
                          onClick={() => openEventModal(wsIso, 'target')}
                          className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-emerald-400"
                        >
                          <Plus className="h-3.5 w-3.5" />
                        </button>
                        <button
                          title="复制本周计划到下一周"
                          onClick={() =>
                            setCopyWeekModal({ src: wsIso, target: toIsoDate(addDays(weekDays[0], 7)), scale: 1.0 })
                          }
                          className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-cyan-400"
                        >
                          <Copy className="h-3.5 w-3.5" />
                        </button>
                        <button
                          title="清空本周未完成计划"
                          onClick={() => {
                            if (confirm(`清空 ${wsIso} 所在周所有未完成计划课表？`)) clearWeekMut.mutate(wsIso)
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
          </>
        )}
      </div>

      {/* Collapsible Workout Library Drawer */}
      {showLibrary && (
        <aside className="flex w-64 shrink-0 flex-col border-l border-slate-800/80 bg-[#0d1118] p-4">
          <div className="mb-2 flex items-center justify-between gap-1">
            <span className="text-xs font-semibold text-white">课表库 ({workouts?.length ?? 0})</span>
            <button
              type="button"
              onClick={() => libFileInputRef.current?.click()}
              className="inline-flex items-center gap-1 rounded-md border border-slate-700/80 px-1.5 py-0.5 text-[10px] text-slate-300 hover:border-cyan-400 hover:text-cyan-300"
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

          <input
            type="text"
            placeholder="搜索课表..."
            value={libSearch}
            onChange={(e) => setLibSearch(e.target.value)}
            className="mb-2 rounded-lg border border-slate-800 bg-[#090b10] px-2.5 py-1.5 text-xs text-white placeholder-slate-500 focus:border-cyan-400 focus:outline-none"
          />

          <div className="mb-2.5 flex flex-wrap gap-1">
            {(
              [
                ['all', '全部'],
                ['endurance', '耐力'],
                ['threshold', '阈值'],
                ['vo2max', 'VO2'],
                ['custom', '自定义'],
              ] as const
            ).map(([k, lbl]) => (
              <button
                key={k}
                onClick={() => setLibCategory(k)}
                className={`rounded px-1.5 py-0.5 text-[10px] transition ${
                  libCategory === k ? 'bg-cyan-500/20 text-cyan-300' : 'bg-slate-800/60 text-slate-400 hover:text-slate-200'
                }`}
              >
                {lbl}
              </button>
            ))}
          </div>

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
                    className="inline-flex items-center gap-0.5 rounded bg-cyan-500/15 px-1.5 py-0.5 font-sans text-[10px] font-medium text-cyan-300 hover:bg-cyan-500 hover:text-slate-950"
                  >
                    <Play className="h-2.5 w-2.5 fill-current" /> 跟练
                  </button>
                </div>
              </div>
            ))}
          </div>
        </aside>
      )}

      {/* Selected Item Drawer */}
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
                <div className="space-y-2 rounded-xl border border-emerald-500/30 bg-emerald-500/5 p-3.5">
                  <div className="flex items-center justify-between font-semibold text-emerald-300">
                    <span>计划 vs 实际</span>
                    <span className="font-mono">{selectedItem.compliance_pct ?? '--'}%</span>
                  </div>
                  <div className="grid grid-cols-2 gap-2 font-mono text-[11px]">
                    <div className="text-slate-400">计划 TSS: {Math.round(selectedItem.planned_tss)}</div>
                    <div className="text-white">实际 TSS: {Math.round(selectedItem.linked_activity.tss ?? 0)}</div>
                    <div className="text-slate-400">计划时长: {formatDuration(selectedItem.planned_duration_sec)}</div>
                    <div className="text-white">实际时长: {formatDuration(selectedItem.linked_activity.moving_time_sec)}</div>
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
                    <CloudUpload className="h-3.5 w-3.5" /> {pushItemIcuMut.isPending ? '同步中...' : '同步 ICU'}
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
                    编辑 DSL
                  </button>
                  <button
                    onClick={() => api.exportWorkout('fit', { calendar_item_id: selectedItem.id }, selectedItem.title)}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-[#141923] px-3 py-1.5 text-slate-200"
                  >
                    <Download className="h-3.5 w-3.5 text-cyan-400" /> .fit
                  </button>
                  <button
                    onClick={() => api.exportWorkout('zwo', { calendar_item_id: selectedItem.id }, selectedItem.title)}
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
                <Trash2 className="h-3.5 w-3.5" /> 删除
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Quick Wellness Check-in Modal */}
      {wellnessDate && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
          <div className="w-full max-w-md space-y-4 rounded-xl border border-slate-800 bg-[#0f131b] p-5">
            <h3 className="text-sm font-semibold text-white">健康与恢复打卡 ({wellnessDate})</h3>
            <div className="grid grid-cols-2 gap-2.5 text-xs">
              {(
                [
                  ['weight_kg', '体重 (kg)'],
                  ['resting_hr', '静息心率 (bpm)'],
                  ['hrv_ms', 'HRV (ms)'],
                  ['sleep_score', '睡眠评分 (1-100)'],
                  ['soreness', '酸痛 (1-4)'],
                  ['fatigue', '疲劳 (1-4)'],
                  ['mood', '心情 (1-4)'],
                ] as const
              ).map(([k, lbl]) => (
                <label key={k} className="text-slate-400">
                  {lbl}
                  <input
                    type="number"
                    step="any"
                    value={(wellnessForm as any)[k]}
                    onChange={(e) => setWellnessForm((p) => ({ ...p, [k]: e.target.value }))}
                    className="mt-1 w-full rounded-lg border border-slate-700 bg-[#090b10] px-2.5 py-1.5 font-mono text-white"
                  />
                </label>
              ))}
            </div>
            <textarea
              rows={2}
              placeholder="备注"
              value={wellnessForm.notes}
              onChange={(e) => setWellnessForm((p) => ({ ...p, notes: e.target.value }))}
              className="w-full rounded-lg border border-slate-700 bg-[#090b10] px-3 py-1.5 text-xs text-white"
            />
            <label className="flex items-center gap-2 text-xs text-slate-300">
              <input
                type="checkbox"
                checked={wellnessForm.push_icu}
                onChange={(e) => setWellnessForm((p) => ({ ...p, push_icu: e.target.checked }))}
              />
              同步回写到 Intervals.icu
            </label>
            <div className="flex justify-end gap-2">
              <button
                onClick={() => setWellnessDate(null)}
                className="rounded-lg border border-slate-700 px-3 py-1.5 text-xs text-slate-300"
              >
                取消
              </button>
              <button
                disabled={saveWellnessMut.isPending}
                onClick={() => saveWellnessMut.mutate()}
                className="rounded-lg bg-cyan-500 px-3 py-1.5 text-xs font-semibold text-slate-950"
              >
                {saveWellnessMut.isPending ? '保存中...' : '保存'}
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
              <div className="font-mono text-slate-400">源周: {copyWeekModal.src}</div>
              <label className="block text-slate-300">
                目标周（周一）
                <input
                  type="date"
                  value={copyWeekModal.target}
                  onChange={(e) => setCopyWeekModal({ ...copyWeekModal, target: e.target.value })}
                  className="mt-1 w-full rounded-lg border border-slate-700 bg-[#090b10] px-3 py-1.5 font-mono text-white"
                />
              </label>
              <label className="block text-slate-300">
                强度系数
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

      {/* Calendar Event Modal */}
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
