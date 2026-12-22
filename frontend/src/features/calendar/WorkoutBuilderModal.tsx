import { useEffect, useRef, useState } from 'react'
import { Download, Plus, X, AlertCircle, BookmarkPlus, CloudUpload, Upload } from 'lucide-react'
import { api, type WorkoutBlockPreview } from '@/lib/api'
import { formatDuration } from '@/lib/format'
import { WorkoutChartSvg } from '@/components/WorkoutChartSvg'
import { convertZwoToIcuDsl } from '@/features/workouts/WorkoutsPage'

interface Props {
  open: boolean
  targetDate?: string
  initialTitle?: string
  initialDsl?: string
  editingItemId?: number | null
  onClose: () => void
  onSaved: () => void
}

const DEFAULT_DSL = `Warmup
- 10m ramp 50-75% "循序渐进热身"

Main Set 4x
- 4m 110% @95rpm "保持高踏频"
- 3m 55% "放松恢复"

Cooldown
- 5m ramp 60-45%`

export function WorkoutBuilderModal({
  open,
  targetDate,
  initialTitle = '新结构化课表',
  initialDsl = DEFAULT_DSL,
  editingItemId = null,
  onClose,
  onSaved,
}: Props) {
  const [title, setTitle] = useState(initialTitle)
  const [dateStr, setDateStr] = useState(targetDate || '')
  const [category, setCategory] = useState('threshold')
  const [dsl, setDsl] = useState(initialDsl)
  const [parsed, setParsed] = useState<{
    duration_sec: number
    estimated_np: number
    estimated_if: number
    estimated_tss: number
    ftp_w: number
    blocks: WorkoutBlockPreview[]
    errors: Array<{ line: number; message: string }>
    steps_json: any
  } | null>(null)
  const [saving, setSaving] = useState(false)
  const [pushingIcu, setPushingIcu] = useState(false)
  const [exportTol, setExportTol] = useState(3)
  const fileInputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (open) {
      setTitle(initialTitle)
      setDateStr(targetDate || '')
      setDsl(initialDsl || DEFAULT_DSL)
    }
  }, [open, initialTitle, initialDsl, targetDate])

  useEffect(() => {
    if (!open) return
    const timer = setTimeout(() => {
      api
        .parseDsl(dsl, dateStr || undefined)
        .then((res) => setParsed(res))
        .catch(() => {})
    }, 180)
    return () => clearTimeout(timer)
  }, [dsl, dateStr, open])

  if (!open) return null

  const appendBlock = (snippet: string) => {
    setDsl((prev) => `${prev.trim()}\n\n${snippet}`)
  }

  const handleSaveCalendar = async () => {
    if (!dateStr) return
    setSaving(true)
    try {
      if (editingItemId) {
        await api.patchCalendarItem(editingItemId, {
          target_date: dateStr,
          title,
          dsl_text: dsl,
        })
      } else {
        await api.createCalendarItem({
          target_date: dateStr,
          item_type: 'workout',
          title,
          dsl_text: dsl,
        })
      }
      onSaved()
      onClose()
    } finally {
      setSaving(false)
    }
  }

  const handleSaveLibrary = async () => {
    setSaving(true)
    try {
      await api.createWorkout({ title, category, dsl_text: dsl })
      onSaved()
      alert('已保存至个人课表模板库')
    } finally {
      setSaving(false)
    }
  }

  const handlePushIcu = async () => {
    setPushingIcu(true)
    try {
      const target = dateStr ? 'calendar' : 'library'
      const res = await api.pushWorkoutToIcu({
        title: title.trim() || 'LABOLAB Workout',
        dsl_text: dsl,
        target,
        target_date: dateStr || undefined,
        workout_type: 'Ride',
      })
      alert(
        res.target === 'calendar'
          ? `已同步课程「${res.title}」到 Intervals.icu 日历（${res.target_date}）`
          : `已同步课程「${res.title}」到 Intervals.icu 个人课表库`
      )
    } catch (e: any) {
      alert(`同步到 ICU 失败：${e?.message || String(e)}`)
    } finally {
      setPushingIcu(false)
    }
  }

  const handleImportFile = async (file: File) => {
    const text = await file.text()
    if (file.name.toLowerCase().endsWith('.zwo') || text.includes('<workout_file')) {
      const converted = convertZwoToIcuDsl(text)
      setTitle(converted.title)
      setDsl(converted.dsl)
    } else {
      setTitle(file.name.replace(/\.(txt|icu|mrc|erg)$/i, ''))
      setDsl(text.trim())
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm">
      <div className="flex max-h-[92vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-slate-800 bg-[#0f131b] shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-800 px-5 py-3.5">
          <div>
            <h2 className="text-sm font-semibold text-white">结构化功率课表编辑器 (Workout DSL Builder)</h2>
            <p className="text-[11px] text-slate-400">
              严格语法：`ramp 50-70%` 斜坡、`65-75%` 稳态区间、`115%`/`280W` 单值、`Z1~Z7`、`freeride`、`@95rpm`、`"提示语"`、`4x` 重复组
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-[#141923] px-2.5 py-1.5 text-xs text-slate-200 hover:border-cyan-400"
            >
              <Upload className="h-3.5 w-3.5" /> 导入 .zwo/.txt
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
            <button onClick={onClose} className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white">
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 space-y-4 overflow-y-auto p-5">
          <div className="grid gap-3 sm:grid-cols-3">
            <label className="block text-[11px] text-slate-400">
              课表名称
              <input
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-700 bg-[#090b10] px-3 py-1.5 text-xs text-white focus:border-cyan-400 focus:outline-none"
              />
            </label>
            <label className="block text-[11px] text-slate-400">
              排期日期
              <input
                type="date"
                value={dateStr}
                onChange={(e) => setDateStr(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-700 bg-[#090b10] px-3 py-1.5 font-mono text-xs text-white focus:border-cyan-400 focus:outline-none"
              />
            </label>
            <label className="block text-[11px] text-slate-400">
              分类（存模板库用）
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-700 bg-[#090b10] px-3 py-1.5 text-xs text-white focus:border-cyan-400 focus:outline-none"
              >
                <option value="endurance">耐力 Endurance</option>
                <option value="sweetspot">甜区 Sweet Spot</option>
                <option value="threshold">阈值 Threshold</option>
                <option value="vo2max">最大摄氧 VO2Max</option>
                <option value="recovery">恢复 Recovery</option>
                <option value="sprint">冲刺 Sprint</option>
              </select>
            </label>
          </div>

          {/* Live Power Profile SVG */}
          <div className="rounded-xl border border-slate-800 bg-[#090b10] p-4">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2 font-mono text-xs">
              <div className="flex items-center gap-4">
                <span className="text-slate-300">时长: {formatDuration(parsed?.duration_sec)}</span>
                <span className="text-cyan-300">预估 NP: {parsed?.estimated_np ?? 0}W</span>
                <span className="text-emerald-300">IF: {parsed?.estimated_if ?? 0}</span>
                <span className="text-amber-300">TSS: {parsed?.estimated_tss ?? 0}</span>
              </div>
              <span className="text-[11px] text-slate-500">基准 FTP: {parsed?.ftp_w ?? 250}W</span>
            </div>
            <WorkoutChartSvg blocks={parsed?.blocks} height={110} />
          </div>

          {/* Quick Visual Block Inserts */}
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] text-slate-500 mr-1">快捷积木插入:</span>
            {[
              { label: '+ 热身斜坡', code: 'Warmup\n- 10m ramp 50-75% "热身"' },
              { label: '+ 稳态区间', code: '- 15m 88-92% @90rpm "甜区稳态"' },
              { label: '+ 间歇组 4x', code: 'Intervals 4x\n- 4m 115% @95rpm "全力顶住"\n- 3m 50% "放松"' },
              { label: '+ 自由骑行', code: '- 10m freeride "自由输出"' },
              { label: '+ 冷身斜坡', code: 'Cooldown\n- 5m ramp 60-45% "冷身"' },
            ].map((b) => (
              <button
                key={b.label}
                type="button"
                onClick={() => appendBlock(b.code)}
                className="rounded-md border border-slate-700 bg-[#141923] px-2.5 py-1 text-[11px] text-slate-300 hover:border-cyan-500/60 hover:text-cyan-300"
              >
                {b.label}
              </button>
            ))}
          </div>

          {/* DSL Editor */}
          <div>
            <textarea
              value={dsl}
              onChange={(e) => setDsl(e.target.value)}
              rows={10}
              spellCheck={false}
              className="w-full rounded-xl border border-slate-700 bg-[#090b10] p-3.5 font-mono text-xs leading-relaxed text-slate-100 focus:border-cyan-400 focus:outline-none"
            />
            {parsed?.errors && parsed.errors.length > 0 && (
              <div className="mt-2 space-y-1 rounded-lg border border-rose-500/40 bg-rose-500/10 p-2.5 text-xs text-rose-300">
                {parsed.errors.map((e, idx) => (
                  <div key={idx} className="flex items-center gap-1.5">
                    <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                    <span>
                      第 {e.line} 行: {e.message}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-800 bg-[#0d1118] px-5 py-3">
          <div className="flex items-center gap-2">
            <label className="flex items-center gap-1.5 text-[11px] text-slate-400">
              码表容差 ±
              <input
                type="number"
                value={exportTol}
                onChange={(e) => setExportTol(Number(e.target.value))}
                className="w-12 rounded border border-slate-700 bg-[#090b10] px-1.5 py-1 font-mono text-xs text-white"
              />
              %
            </label>
            <button
              type="button"
              onClick={() =>
                api.exportWorkout('fit', { title, dsl_text: dsl, tolerance_pct: exportTol }, title)
              }
              className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-[#141923] px-2.5 py-1.5 text-xs text-slate-200 hover:border-cyan-500/60"
            >
              <Download className="h-3.5 w-3.5 text-cyan-400" /> 导出 .fit
            </button>
            <button
              type="button"
              onClick={() => api.exportWorkout('zwo', { title, dsl_text: dsl }, title)}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-[#141923] px-2.5 py-1.5 text-xs text-slate-200 hover:border-emerald-500/60"
            >
              <Download className="h-3.5 w-3.5 text-emerald-400" /> 导出 .zwo
            </button>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={pushingIcu || !dsl.trim()}
              onClick={handlePushIcu}
              className="inline-flex items-center gap-1.5 rounded-lg border border-sky-500/40 bg-sky-500/10 px-3 py-1.5 text-xs font-medium text-sky-400 hover:bg-sky-500/20 disabled:opacity-40"
            >
              <CloudUpload className="h-3.5 w-3.5" /> {pushingIcu ? '推送中...' : '同步到 ICU'}
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={handleSaveLibrary}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 px-3 py-1.5 text-xs text-slate-200 hover:bg-slate-800"
            >
              <BookmarkPlus className="h-3.5 w-3.5" /> 存为模板
            </button>
            {dateStr && (
              <button
                type="button"
                disabled={saving}
                onClick={handleSaveCalendar}
                className="inline-flex items-center gap-1.5 rounded-lg bg-cyan-500 px-4 py-1.5 text-xs font-semibold text-slate-950 hover:bg-cyan-400"
              >
                <Plus className="h-3.5 w-3.5" /> {editingItemId ? '更新日历课表' : '排入日历'}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
