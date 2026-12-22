import { useEffect, useMemo, useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useNavigate } from 'react-router-dom'
import {
  BookOpen,
  CloudDownload,
  CloudUpload,
  Plus,
  Play,
  Save,
  Upload,
  Download,
  CheckCircle2,
  AlertCircle,
  Search,
  Sparkles,
  Calendar,
} from 'lucide-react'
import { api, type WorkoutTemplate } from '@/lib/api'
import { formatDuration } from '@/lib/format'
import { WorkoutChartSvg } from '@/components/WorkoutChartSvg'

const CATEGORY_LABELS: Record<string, string> = {
  all: '全部课程',
  icu: 'ICU 导入',
  custom: '自定义',
  recovery: '恢复',
  endurance: '耐力',
  tempo: '节奏',
  sweetspot: '甜区',
  threshold: '阈值',
  vo2max: 'VO2Max',
  sprint: '冲刺',
  test: '测试',
}

const STARTER_DSL = `Warmup
- 10m ramp 50-75% "渐进热身"

Main Set 3x
- 10m 90% @90rpm "甜区稳态输出"
- 4m 55% "轻松恢复"

Cooldown
- 8m ramp 65-45% "舒缓冷身"`

const DSL_SNIPPETS = [
  { label: '+ 热身 Ramp', code: '\nWarmup\n- 10m ramp 50-75% "渐进热身"\n' },
  { label: '+ 甜区 3×12m', code: '\nSweet Spot 3x\n- 12m 88-92% @90rpm "稳态甜区"\n- 4m 55%\n' },
  { label: '+ VO2 5×4m', code: '\nVO2Max 5x\n- 4m 115% @95rpm "高踏频顶住"\n- 3m 50%\n' },
  { label: '+ 30/30 冲刺', code: '\nMicro 8x\n- 30s 125% @100rpm\n- 30s 55%\n' },
  { label: '+ 冷身', code: '\nCooldown\n- 8m ramp 65-45%\n' },
]

/** Parse a basic Zwift .zwo XML file into Intervals.icu DSL text */
export function convertZwoToIcuDsl(xmlText: string): { title: string; dsl: string } {
  const parser = new DOMParser()
  const doc = parser.parseFromString(xmlText, 'application/xml')
  const name = doc.querySelector('workout_file > name')?.textContent?.trim() || '导入 ZWO 课程'
  const workoutEl = doc.querySelector('workout')
  if (!workoutEl) return { title: name, dsl: xmlText }

  const lines: string[] = []
  const fmtDur = (sec: number) => (sec % 60 === 0 ? `${sec / 60}m` : `${sec}s`)
  const fmtPct = (v: number) => `${Math.round(v * 100)}%`

  Array.from(workoutEl.children).forEach((el) => {
    const tag = el.tagName.toLowerCase()
    if (tag === 'warmup' || tag === 'cooldown' || tag === 'ramp') {
      const dur = Number(el.getAttribute('Duration') || 300)
      const pLo = Number(el.getAttribute('PowerLow') || 0.5)
      const pHi = Number(el.getAttribute('PowerHigh') || 0.75)
      lines.push(`- ${fmtDur(dur)} ramp ${fmtPct(pLo)}-${fmtPct(pHi)}`)
    } else if (tag === 'steadystate') {
      const dur = Number(el.getAttribute('Duration') || 300)
      const p = Number(el.getAttribute('Power') || 0.7)
      const cad = el.getAttribute('Cadence')
      lines.push(`- ${fmtDur(dur)} ${fmtPct(p)}${cad ? ` @${cad}rpm` : ''}`)
    } else if (tag === 'intervalst') {
      const rep = Number(el.getAttribute('Repeat') || 3)
      const onDur = Number(el.getAttribute('OnDuration') || 180)
      const offDur = Number(el.getAttribute('OffDuration') || 180)
      const onP = Number(el.getAttribute('OnPower') || 1.05)
      const offP = Number(el.getAttribute('OffPower') || 0.55)
      lines.push(`\nIntervals ${rep}x`)
      lines.push(`- ${fmtDur(onDur)} ${fmtPct(onP)}`)
      lines.push(`- ${fmtDur(offDur)} ${fmtPct(offP)}\n`)
    } else if (tag === 'freeride') {
      const dur = Number(el.getAttribute('Duration') || 600)
      lines.push(`- ${fmtDur(dur)} freeride`)
    }
  })

  return { title: name, dsl: lines.join('\n').trim() || STARTER_DSL }
}

interface WorkoutsStudioProps {
  embedded?: boolean
  onLaunchWorkout?: (workoutId: number) => void
}

export function WorkoutsStudio({ embedded = false, onLaunchWorkout }: WorkoutsStudioProps) {
  const navigate = useNavigate()
  const qc = useQueryClient()
  const fileInputRef = useRef<HTMLInputElement>(null)

  const [category, setCategory] = useState('all')
  const [search, setSearch] = useState('')
  const [selectedId, setSelectedId] = useState<number | null>(null)

  // Editor state
  const [title, setTitle] = useState('我的 ICU 结构化课程')
  const [editCategory, setEditCategory] = useState('custom')
  const [dslText, setDslText] = useState(STARTER_DSL)
  const [icuTarget, setIcuTarget] = useState<'calendar' | 'library'>('calendar')
  const [icuDate, setIcuDate] = useState(() => new Date().toISOString().slice(0, 10))
  const [notice, setNotice] = useState<{ text: string; ok: boolean } | null>(null)

  // Live DSL preview state
  const [parsedPreview, setParsedPreview] = useState<any | null>(null)
  const [parseErrors, setParseErrors] = useState<Array<{ line: number; message: string }>>([])

  const { data: workouts = [], isLoading } = useQuery({
    queryKey: ['workouts'],
    queryFn: () => api.listWorkouts(),
  })

  const flash = (text: string, ok = true) => {
    setNotice({ text, ok })
    setTimeout(() => setNotice((prev) => (prev?.text === text ? null : prev)), 5000)
  }

  // Live debounced DSL parser
  useEffect(() => {
    const t = window.setTimeout(async () => {
      if (!dslText.trim()) {
        setParsedPreview(null)
        setParseErrors([])
        return
      }
      try {
        const res = await api.parseDsl(dslText)
        setParsedPreview(res)
        setParseErrors(res.errors || [])
      } catch {
        // ignore transient errors
      }
    }, 260)
    return () => window.clearTimeout(t)
  }, [dslText])

  const filteredWorkouts = useMemo(() => {
    const q = search.trim().toLowerCase()
    return workouts.filter((w) => {
      if (category !== 'all' && w.category !== category) return false
      if (q && !w.title.toLowerCase().includes(q) && !(w.dsl_text || '').toLowerCase().includes(q)) return false
      return true
    })
  }, [workouts, category, search])

  const selectWorkout = (w: WorkoutTemplate) => {
    setSelectedId(w.id)
    setTitle(w.title)
    setEditCategory(w.category || 'custom')
    setDslText(w.dsl_text || '')
  }

  const handleNewBlank = () => {
    setSelectedId(null)
    setTitle('自定义 ICU 课程')
    setEditCategory('custom')
    setDslText(STARTER_DSL)
  }

  const pullIcuMut = useMutation({
    mutationFn: () => api.pullIcuWorkouts(),
    onSuccess: (res) => {
      qc.invalidateQueries({ queryKey: ['workouts'] })
      flash(
        `已从 Intervals.icu 拉取课表：新增 ${res.imported} 节，更新 ${res.updated} 节（远端共 ${res.total_remote} 项）`,
        true
      )
    },
    onError: (e: any) => flash(e?.message || '从 ICU 拉取课表失败，请检查设置中的 ICU API Key', false),
  })

  const saveLocalMut = useMutation({
    mutationFn: () =>
      api.createWorkout({
        title: title.trim() || '自定义课程',
        category: editCategory,
        dsl_text: dslText,
      }),
    onSuccess: (res) => {
      qc.invalidateQueries({ queryKey: ['workouts'] })
      if (res?.id) setSelectedId(res.id)
      flash(`已保存到本地课程库：「${title.trim() || '自定义课程'}」`, true)
    },
    onError: (e: any) => flash(`保存失败：${e?.message}`, false),
  })

  const pushIcuMut = useMutation({
    mutationFn: () =>
      api.pushWorkoutToIcu({
        title: title.trim() || 'LABOLAB Workout',
        dsl_text: dslText,
        target: icuTarget,
        target_date: icuTarget === 'calendar' ? icuDate : undefined,
        workout_type: 'Ride',
      }),
    onSuccess: (res) => {
      flash(
        res.target === 'library'
          ? `已同步课程「${res.title}」到 Intervals.icu 个人课表库！`
          : `已同步课程「${res.title}」到 Intervals.icu 日历（${res.target_date}）！`,
        true
      )
    },
    onError: (e: any) => flash(e?.message || '同步到 ICU 失败，请先在设置页配置 Intervals.icu 凭证', false),
  })

  const rideNow = async (workoutId?: number) => {
    if (workoutId) {
      if (onLaunchWorkout) {
        onLaunchWorkout(workoutId)
      } else {
        navigate(`/trainer?workoutId=${workoutId}`)
      }
      return
    }
    // Save unsaved DSL first so Trainer can load it cleanly
    try {
      const saved = await api.createWorkout({
        title: title.trim() || '自定义 ICU 课程',
        category: editCategory,
        dsl_text: dslText,
      })
      qc.invalidateQueries({ queryKey: ['workouts'] })
      if (onLaunchWorkout) {
        onLaunchWorkout(saved.id)
      } else {
        navigate(`/trainer?workoutId=${saved.id}`)
      }
    } catch (e: any) {
      flash(`无法启动骑行台课程：${e?.message}`, false)
    }
  }

  const handleImportFile = async (file: File) => {
    const text = await file.text()
    if (file.name.toLowerCase().endsWith('.zwo') || text.includes('<workout_file')) {
      const converted = convertZwoToIcuDsl(text)
      setSelectedId(null)
      setTitle(converted.title)
      setEditCategory('custom')
      setDslText(converted.dsl)
      flash(`已导入并转换为 ICU 课表语言：「${converted.title}」`, true)
    } else {
      setSelectedId(null)
      setTitle(file.name.replace(/\.(txt|icu|mrc|erg)$/i, ''))
      setEditCategory('custom')
      setDslText(text.trim())
      flash(`已导入文本课表：「${file.name}」`, true)
    }
  }

  const handleExport = async (fmt: 'zwo' | 'fit') => {
    try {
      await api.exportWorkout(
        fmt,
        { title: title.trim() || 'Labolab Workout', dsl_text: dslText },
        `${title.trim() || 'workout'}.${fmt}`
      )
    } catch (e: any) {
      flash(`导出失败：${e?.message}`, false)
    }
  }

  return (
    <div className={embedded ? 'w-full space-y-4' : 'w-full space-y-4 p-5'}>
      {/* Top Action Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-800/80 bg-[#0f131b] px-4 py-3">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={pullIcuMut.isPending}
            onClick={() => pullIcuMut.mutate()}
            className="inline-flex items-center gap-1.5 rounded-xl bg-[#FC4C02] px-3.5 py-2 text-xs font-semibold text-white shadow-sm transition hover:bg-[#E34402] disabled:opacity-50"
          >
            <CloudDownload className="h-3.5 w-3.5" />
            {pullIcuMut.isPending ? '正在拉取 ICU 课表...' : '从 ICU 导入课表'}
          </button>

          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700/80 bg-slate-900/60 px-3 py-2 text-xs font-medium text-slate-200 transition hover:border-[#FC4C02] hover:text-[#FC4C02]"
          >
            <Upload className="h-3.5 w-3.5" /> 导入 .zwo / .txt
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept=".zwo,.txt,.icu"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0]
              if (f) handleImportFile(f)
              e.target.value = ''
            }}
          />

          <button
            type="button"
            onClick={handleNewBlank}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700/80 bg-slate-900/60 px-3 py-2 text-xs font-medium text-slate-200 transition hover:border-cyan-400"
          >
            <Plus className="h-3.5 w-3.5" /> 新建 ICU 课表
          </button>
        </div>

        <div className="text-[11px] text-slate-400">
          支持 Intervals.icu 原生课表语言编写 · 双向同步 ICU 日历/课表库 · 一键直连智能骑行台 ERG 开骑
        </div>
      </div>

      {notice && (
        <div
          className={`flex items-center gap-2 rounded-xl border px-4 py-2 text-xs ${
            notice.ok
              ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-600'
              : 'border-rose-500/40 bg-rose-500/10 text-rose-500'
          }`}
        >
          {notice.ok ? <CheckCircle2 className="h-3.5 w-3.5 shrink-0" /> : <AlertCircle className="h-3.5 w-3.5 shrink-0" />}
          <span>{notice.text}</span>
        </div>
      )}

      {/* Main 12-Col Studio: Left Library List + Right ICU DSL Editor */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        {/* Left 5 cols: Workout Library */}
        <div className="flex flex-col rounded-2xl border border-slate-800/80 bg-[#0f131b] p-4 lg:col-span-5">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-slate-500" />
            <input
              type="text"
              placeholder="搜索课程名称或 DSL 内容..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="w-full rounded-lg border border-slate-800 bg-[#090b10] py-2 pl-8 pr-3 text-xs text-white placeholder-slate-500 focus:border-[#FC4C02] focus:outline-none"
            />
          </div>

          {/* Category Chips */}
          <div className="mt-2.5 flex flex-wrap gap-1">
            {['all', 'icu', 'custom', 'endurance', 'sweetspot', 'threshold', 'vo2max', 'sprint'].map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => setCategory(cat)}
                className={`rounded-full px-2.5 py-1 text-[11px] font-medium transition ${
                  category === cat
                    ? 'bg-[#FC4C02] text-white'
                    : 'bg-[#141923] text-slate-400 hover:text-white'
                }`}
              >
                {CATEGORY_LABELS[cat] || cat}
              </button>
            ))}
          </div>

          {/* List */}
          <div className="mt-3 max-h-[580px] flex-1 space-y-2 overflow-y-auto pr-1">
            {isLoading ? (
              <div className="py-10 text-center text-xs text-slate-500">加载课程库中...</div>
            ) : filteredWorkouts.length === 0 ? (
              <div className="py-12 text-center text-xs text-slate-500">
                暂无匹配课程，可点击上方「从 ICU 导入课表」或「新建 ICU 课表」。
              </div>
            ) : (
              filteredWorkouts.map((w) => {
                const active = selectedId === w.id
                return (
                  <div
                    key={w.id}
                    onClick={() => selectWorkout(w)}
                    className={`cursor-pointer rounded-xl border p-3 transition ${
                      active
                        ? 'border-[#FC4C02]/70 bg-[#FC4C02]/5 ring-1 ring-[#FC4C02]/25'
                        : 'border-slate-800/80 bg-[#141923] hover:border-slate-600'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="truncate text-xs font-semibold text-white">{w.title}</span>
                          {w.category === 'icu' && (
                            <span className="shrink-0 rounded bg-sky-500/15 px-1.5 py-0.5 text-[9px] font-semibold text-sky-400">
                              ICU
                            </span>
                          )}
                        </div>
                        <div className="mt-0.5 font-mono text-[10px] text-slate-400">
                          {formatDuration(w.duration_sec)} · NP {Math.round(w.estimated_np)}W · IF {w.estimated_if} ·{' '}
                          <span className="text-[#FC4C02]">TSS {Math.round(w.estimated_tss)}</span>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation()
                          rideNow(w.id)
                        }}
                        title="在智能骑行台按此课程开骑"
                        className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-[#FC4C02]/15 px-2.5 py-1 text-[11px] font-semibold text-[#FC4C02] transition hover:bg-[#FC4C02] hover:text-white"
                      >
                        <Play className="h-3 w-3 fill-current" /> 开骑
                      </button>
                    </div>
                    {w.steps && (
                      <div className="mt-2">
                        <WorkoutChartSvg stepsDoc={w.steps} height={36} />
                      </div>
                    )}
                  </div>
                )
              })
            )}
          </div>
        </div>

        {/* Right 7 cols: ICU DSL Editor, Live Profile Preview & Bidirectional Sync */}
        <div className="flex flex-col space-y-4 rounded-2xl border border-slate-800/80 bg-[#0f131b] p-5 lg:col-span-7">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-12 text-xs">
            <label className="sm:col-span-8">
              <span className="text-[11px] text-slate-400">课程名称</span>
              <input
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-700/80 bg-[#090b10] px-3 py-2 text-xs font-medium text-white focus:border-[#FC4C02] focus:outline-none"
              />
            </label>
            <label className="sm:col-span-4">
              <span className="text-[11px] text-slate-400">课程分类</span>
              <select
                value={editCategory}
                onChange={(e) => setEditCategory(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-700/80 bg-[#090b10] px-3 py-2 text-xs text-white focus:border-[#FC4C02] focus:outline-none"
              >
                <option value="custom">自定义</option>
                <option value="icu">ICU 课表</option>
                <option value="endurance">耐力</option>
                <option value="tempo">节奏</option>
                <option value="sweetspot">甜区</option>
                <option value="threshold">阈值</option>
                <option value="vo2max">VO2Max</option>
                <option value="sprint">冲刺</option>
                <option value="recovery">恢复</option>
              </select>
            </label>
          </div>

          {/* Live Power Profile Preview */}
          <div className="rounded-xl border border-slate-800/80 bg-[#141923] p-3.5">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="flex items-center gap-1.5 font-semibold text-white">
                <BookOpen className="h-3.5 w-3.5 text-[#FC4C02]" /> 实时功率剖面预览
              </span>
              {parsedPreview && (
                <div className="flex items-center gap-3 font-mono text-[11px] text-slate-300">
                  <span>时长 {formatDuration(parsedPreview.duration_sec || 0)}</span>
                  <span>NP {Math.round(parsedPreview.estimated_np || 0)}W</span>
                  <span>IF {parsedPreview.estimated_if ?? '--'}</span>
                  <span className="font-bold text-[#FC4C02]">TSS {Math.round(parsedPreview.estimated_tss || 0)}</span>
                </div>
              )}
            </div>
            {parsedPreview?.steps_json ? (
              <WorkoutChartSvg stepsDoc={parsedPreview.steps_json} height={110} />
            ) : (
              <div className="flex h-[110px] items-center justify-center text-xs text-slate-500">
                在下方输入 Intervals.icu 课表语法即可实时渲染功率阶梯图
              </div>
            )}
          </div>

          {/* Quick ICU DSL Snippets */}
          <div>
            <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
              <span className="flex items-center gap-1 text-[11px] font-medium text-slate-400">
                <Sparkles className="h-3 w-3 text-[#FC4C02]" /> Intervals.icu 课表语言编辑器
              </span>
              <div className="flex flex-wrap gap-1">
                {DSL_SNIPPETS.map((sn) => (
                  <button
                    key={sn.label}
                    type="button"
                    onClick={() => setDslText((prev) => `${prev.trimEnd()}\n${sn.code.trimStart()}`)}
                    className="rounded-md border border-slate-700/80 bg-[#141923] px-2 py-0.5 text-[10px] text-slate-300 hover:border-[#FC4C02] hover:text-[#FC4C02]"
                  >
                    {sn.label}
                  </button>
                ))}
              </div>
            </div>
            <textarea
              rows={9}
              value={dslText}
              onChange={(e) => setDslText(e.target.value)}
              spellCheck={false}
              placeholder={'Warmup\n- 10m ramp 50-75%\n\nMain 3x\n- 10m 90% @90rpm "稳态甜区"\n- 4m 55%'}
              className="w-full rounded-xl border border-slate-700/80 bg-[#090b10] p-3 font-mono text-xs leading-relaxed text-slate-100 focus:border-[#FC4C02] focus:outline-none"
            />
            {parseErrors.length > 0 && (
              <div className="mt-1.5 rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-1.5 text-[11px] text-rose-500">
                第 {parseErrors[0].line} 行语法错误：{parseErrors[0].message}
              </div>
            )}
          </div>

          {/* Push to Intervals.icu Panel */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-800 bg-[#141923] p-3.5 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-medium text-white">同步到 Intervals.icu：</span>
              <div className="inline-flex rounded-lg border border-slate-700/80 bg-[#090b10] p-0.5 text-[11px]">
                <button
                  type="button"
                  onClick={() => setIcuTarget('calendar')}
                  className={`rounded-md px-2.5 py-1 transition ${
                    icuTarget === 'calendar' ? 'bg-[#FC4C02] text-white' : 'text-slate-400'
                  }`}
                >
                  排期到 ICU 日历
                </button>
                <button
                  type="button"
                  onClick={() => setIcuTarget('library')}
                  className={`rounded-md px-2.5 py-1 transition ${
                    icuTarget === 'library' ? 'bg-[#FC4C02] text-white' : 'text-slate-400'
                  }`}
                >
                  存入 ICU 课表库
                </button>
              </div>
              {icuTarget === 'calendar' && (
                <label className="inline-flex items-center gap-1 rounded-lg border border-slate-700/80 bg-[#090b10] px-2 py-1 font-mono text-[11px] text-white">
                  <Calendar className="h-3 w-3 text-[#FC4C02]" />
                  <input
                    type="date"
                    value={icuDate}
                    onChange={(e) => setIcuDate(e.target.value)}
                    className="bg-transparent focus:outline-none"
                  />
                </label>
              )}
            </div>
            <button
              type="button"
              disabled={pushIcuMut.isPending || parseErrors.length > 0 || !dslText.trim()}
              onClick={() => pushIcuMut.mutate()}
              className="inline-flex items-center gap-1.5 rounded-xl bg-sky-600 px-3.5 py-1.5 text-xs font-semibold text-white shadow-sm transition hover:bg-sky-700 disabled:opacity-40"
            >
              <CloudUpload className="h-3.5 w-3.5" />
              {pushIcuMut.isPending ? '正在推送...' : '同步到 ICU'}
            </button>
          </div>

          {/* Primary Bottom Actions */}
          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={parseErrors.length > 0 || !dslText.trim()}
                onClick={() => handleExport('zwo')}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-700 px-2.5 py-1.5 text-[11px] text-slate-300 hover:border-slate-500 disabled:opacity-40"
              >
                <Download className="h-3 w-3" /> 导出 .zwo
              </button>
              <button
                type="button"
                disabled={parseErrors.length > 0 || !dslText.trim()}
                onClick={() => handleExport('fit')}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-700 px-2.5 py-1.5 text-[11px] text-slate-300 hover:border-slate-500 disabled:opacity-40"
              >
                <Download className="h-3 w-3" /> 导出 .fit
              </button>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={saveLocalMut.isPending || parseErrors.length > 0 || !dslText.trim()}
                onClick={() => saveLocalMut.mutate()}
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 px-3.5 py-2 text-xs font-medium text-white transition hover:border-[#FC4C02] hover:text-[#FC4C02] disabled:opacity-40"
              >
                <Save className="h-3.5 w-3.5" /> {saveLocalMut.isPending ? '保存中...' : '保存到本地库'}
              </button>
              <button
                type="button"
                disabled={parseErrors.length > 0 || !dslText.trim()}
                onClick={() => rideNow(selectedId ?? undefined)}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#FC4C02] px-4 py-2 text-xs font-semibold text-white shadow-sm transition hover:bg-[#E34402] disabled:opacity-40"
              >
                <Play className="h-3.5 w-3.5 fill-current" /> 去骑行台按此课表开骑
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}

export function WorkoutsPage() {
  return <WorkoutsStudio />
}
