import { useEffect, useMemo, useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useNavigate, useSearchParams } from 'react-router-dom'
import {
  Bluetooth,
  BluetoothConnected,
  Heart,
  Zap,
  Gauge,
  Play,
  Pause,
  Square,
  RotateCcw,
  Plus,
  Minus,
  Sliders,
  Mountain,
  Activity,
  Radio,
  CheckCircle2,
  AlertCircle,
  FlaskConical,
  X,
  BookOpen,
  Tv,
} from 'lucide-react'
import { api } from '@/lib/api'
import { formatClock } from '@/lib/format'
import { EChartBox } from '@/components/EChartBox'
import { WorkoutChartSvg } from '@/components/WorkoutChartSvg'
import { SensorPairingModal } from './SensorPairingModal'
import { useTrainerSession } from './TrainerContext'
import { WorkoutsStudio } from '@/features/workouts/WorkoutsPage'
import { CinemaModeView } from './CinemaModeView'

const POWER_ZONES = [
  { id: 'Z1', name: '积极恢复', maxPct: 55, color: '#94A3B8' },
  { id: 'Z2', name: '有氧耐力', maxPct: 75, color: '#3B82F6' },
  { id: 'Z3', name: '节奏区', maxPct: 90, color: '#10B981' },
  { id: 'Z4', name: '乳酸阈值', maxPct: 105, color: '#F59E0B' },
  { id: 'Z5', name: '最大摄氧', maxPct: 120, color: '#FC4C02' },
  { id: 'Z6', name: '无氧耐力', maxPct: 150, color: '#EF4444' },
  { id: 'Z7', name: '神经冲刺', maxPct: 999, color: '#9333EA' },
]

function getPowerZone(watts: number | null, ftp: number) {
  if (watts == null || watts <= 0 || ftp <= 0) return { ...POWER_ZONES[0], pct: 0 }
  const pct = Math.round((watts / ftp) * 100)
  const z = POWER_ZONES.find((item) => pct <= item.maxPct) || POWER_ZONES[POWER_ZONES.length - 1]
  return { ...z, pct }
}

function getHrZone(hr: number | null, lthr: number) {
  if (hr == null || hr <= 0 || lthr <= 0) return { id: '--', name: '待测', color: '#94A3B8', pct: 0 }
  const pct = Math.round((hr / lthr) * 100)
  if (pct < 81) return { id: 'Z1', name: '恢复', color: '#3B82F6', pct }
  if (pct < 89) return { id: 'Z2', name: '有氧', color: '#10B981', pct }
  if (pct < 93) return { id: 'Z3', name: '节奏', color: '#F59E0B', pct }
  if (pct < 100) return { id: 'Z4', name: '阈值', color: '#FC4C02', pct }
  return { id: 'Z5', name: '极限', color: '#EF4444', pct }
}

export function TrainerPage() {
  const navigate = useNavigate()
  const [searchParams, setSearchParams] = useSearchParams()
  const qc = useQueryClient()
  const [pairingOpen, setPairingOpen] = useState(false)
  const [activeTab, setActiveTab] = useState<'cockpit' | 'cinema' | 'workouts'>(() => {
    const t = searchParams.get('tab')
    if (t === 'workouts') return 'workouts'
    if (t === 'cinema') return 'cinema'
    return 'cockpit'
  })

  const {
    bleSupported,
    ftp,
    lthr,
    workouts,
    hrSensor,
    trainerSensor,
    powerSensor,
    anySensorActive,
    shownPower,
    liveHr,
    liveCadence,
    liveSpeedKph,
    use3sPower,
    setUse3sPower,
    powerMatch,
    setPowerMatch,
    controlMode,
    setControlMode,
    targetWatts,
    setTargetWatts,
    resistancePct,
    setResistancePct,
    slopePct,
    setSlopePct,
    intensityBias,
    setIntensityBias,
    selectedWorkoutId,
    setSelectedWorkoutId,
    selectedWorkout,
    demoMode,
    setDemoMode,
    sessionState,
    setSessionState,
    elapsedSec,
    distanceM,
    workKj,
    lapCount,
    setLapCount,
    samples,
    sessionStartIso,
    notice,
    showNotice,
    electronDevices,
    setElectronDevices,
    connectHr,
    connectTrainer,
    connectPowerMeter,
    disconnectSlot,
    handleStartResume,
    handleReset,
  } = useTrainerSession()

  // Deep-link from Calendar or /workouts redirect: /trainer?workoutId=123 or /trainer?tab=workouts|cinema
  useEffect(() => {
    const wid = searchParams.get('workoutId')
    const tab = searchParams.get('tab')
    if (wid) {
      setSelectedWorkoutId(wid)
      setControlMode('erg')
      setActiveTab('cockpit')
    } else if (tab === 'workouts') {
      setActiveTab('workouts')
    } else if (tab === 'cinema') {
      setActiveTab('cinema')
    }
  }, [searchParams, setSelectedWorkoutId, setControlMode])

  const switchTab = (next: 'cockpit' | 'cinema' | 'workouts') => {
    setActiveTab(next)
    const p = new URLSearchParams(searchParams)
    if (next === 'workouts' || next === 'cinema') {
      p.set('tab', next)
    } else {
      p.delete('tab')
    }
    setSearchParams(p, { replace: true })
  }

  const handleLaunchWorkout = (workoutId: number) => {
    setSelectedWorkoutId(String(workoutId))
    setControlMode('erg')
    switchTab('cockpit')
    showNotice('已加载结构化课程并切换至 ERG 模式，可随时点击「开始训练」开骑', 'ok')
  }

  const activeStepInfo = useMemo(() => {
    if (!selectedWorkout?.steps?.steps?.length) return null
    let cursor = 0
    for (let i = 0; i < selectedWorkout.steps.steps.length; i++) {
      const st = selectedWorkout.steps.steps[i]
      const dur = Number(st.duration_sec || 0)
      if (elapsedSec >= cursor && elapsedSec < cursor + dur) {
        return {
          index: i + 1,
          total: selectedWorkout.steps.steps.length,
          remainingSec: Math.max(0, cursor + dur - elapsedSec),
          cue: st.cue || st.section || `间歇 ${i + 1}`,
          cadence: st.cadence_low ? `${st.cadence_low} rpm` : null,
          progressPct: Math.min(100, (elapsedSec / Math.max(1, selectedWorkout.duration_sec)) * 100),
        }
      }
      cursor += dur
    }
    return {
      index: selectedWorkout.steps.steps.length,
      total: selectedWorkout.steps.steps.length,
      remainingSec: 0,
      cue: '课程已完成',
      cadence: null,
      progressPct: 100,
    }
  }, [selectedWorkout, elapsedSec])

  const sessionStats = useMemo(() => {
    if (samples.length === 0) return { avgP: null, avgHr: null, estTss: 0 }
    const ps = samples.map((s) => s.power).filter((v): v is number => v != null && v > 0)
    const hrs = samples.map((s) => s.heart_rate).filter((v): v is number => v != null && v > 0)
    const avgP = ps.length ? Math.round(ps.reduce((a, b) => a + b, 0) / ps.length) : null
    const avgHr = hrs.length ? Math.round(hrs.reduce((a, b) => a + b, 0) / hrs.length) : null
    let estTss = 0
    if (avgP && ftp > 0) {
      const ifVal = avgP / ftp
      estTss = Math.round(((samples.length * avgP * ifVal) / (ftp * 3600)) * 100)
    } else if (avgHr && lthr > 0) {
      const hrRatio = avgHr / lthr
      estTss = Math.round((samples.length / 3600) * hrRatio * hrRatio * 90)
    }
    return { avgP, avgHr, estTss }
  }, [samples, ftp, lthr])

  const saveMut = useMutation({
    mutationFn: () => {
      const devParts = [trainerSensor.name, hrSensor.name, powerSensor.name].filter(Boolean)
      const devLabel = devParts.length ? devParts.join(' + ') : demoMode ? 'LABOLAB 模拟骑行台' : 'LABOLAB BLE Trainer'
      const title = selectedWorkout
        ? `${selectedWorkout.title} (骑行台)`
        : `骑行台训练 ${new Date().toLocaleDateString('zh-CN', { month: '2-digit', day: '2-digit' })}`
      return api.recordTrainerSession({
        title,
        device_name: devLabel,
        activity_type: 'indoor_trainer',
        start_time: sessionStartIso || new Date().toISOString(),
        samples,
      })
    },
    onSuccess: (res) => {
      qc.invalidateQueries({ queryKey: ['activities'] })
      qc.invalidateQueries({ queryKey: ['overview'] })
      qc.invalidateQueries({ queryKey: ['calendar'] })
      qc.invalidateQueries({ queryKey: ['fitness'] })
      showNotice(`训练已保存入库（TSS ${res.tss ?? '--'}），即将跳转到活动分析页...`, 'ok')
      handleReset()
      setTimeout(() => navigate(`/data/${res.activity_id}`), 900)
    },
    onError: (e: any) => showNotice(`保存失败：${e?.message || String(e)}`, 'err'),
  })

  const chartOption = useMemo(() => {
    const tail = samples.slice(-300)
    const xData = tail.map((s) => formatClock(s.elapsed_sec))
    const pData = tail.map((s) => s.power)
    const hrData = tail.map((s) => s.heart_rate)
    const targetLine = controlMode === 'erg' ? tail.map(() => Math.round((targetWatts * intensityBias) / 100)) : []
    return {
      backgroundColor: 'transparent',
      animation: false,
      grid: { left: 42, right: 42, top: 22, bottom: 26 },
      tooltip: { trigger: 'axis' as const },
      xAxis: {
        type: 'category' as const,
        data: xData,
        axisLine: { show: false },
        axisTick: { show: false },
        axisLabel: { color: '#71717A', fontSize: 10 },
      },
      yAxis: [
        {
          type: 'value' as const,
          name: 'W',
          nameTextStyle: { color: '#FC4C02', fontSize: 10 },
          min: 0,
          splitLine: { lineStyle: { color: '#E4E4E7', type: 'dashed' as const } },
          axisLabel: { color: '#71717A', fontSize: 10 },
        },
        {
          type: 'value' as const,
          name: 'bpm',
          nameTextStyle: { color: '#E11D48', fontSize: 10 },
          min: 60,
          max: 210,
          splitLine: { show: false },
          axisLabel: { color: '#71717A', fontSize: 10 },
        },
      ],
      series: [
        {
          name: '功率 (W)',
          type: 'line' as const,
          yAxisIndex: 0,
          showSymbol: false,
          smooth: 0.2,
          lineStyle: { width: 2.2, color: '#FC4C02' },
          areaStyle: { color: 'rgba(252, 76, 2, 0.12)' },
          data: pData,
        },
        ...(targetLine.length
          ? [
              {
                name: 'ERG 目标',
                type: 'line' as const,
                yAxisIndex: 0,
                showSymbol: false,
                lineStyle: { width: 1.5, type: 'dashed' as const, color: '#3B82F6' },
                data: targetLine,
              },
            ]
          : []),
        {
          name: '心率 (bpm)',
          type: 'line' as const,
          yAxisIndex: 1,
          showSymbol: false,
          smooth: 0.25,
          lineStyle: { width: 2.2, color: '#E11D48' },
          data: hrData,
        },
      ],
    }
  }, [samples, controlMode, targetWatts, intensityBias])

  const pZone = getPowerZone(shownPower, ftp)
  const hZone = getHrZone(liveHr, lthr)
  const effectiveErgTarget = Math.round((targetWatts * intensityBias) / 100)

  return (
    <div className="w-full space-y-4 p-5">
      {/* Top Unified Sensor Bar + Tab Switcher & Session Controls */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-800/80 bg-[#0f131b] px-4 py-3">
        <div className="flex flex-wrap items-center gap-2.5">
          {/* Sub-view switcher: Cockpit vs. Workouts & ICU */}
          <div className="inline-flex rounded-xl border border-slate-800 bg-[#090b10] p-0.5 text-xs">
            <button
              type="button"
              onClick={() => switchTab('cockpit')}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 font-semibold transition ${
                activeTab === 'cockpit'
                  ? 'bg-[#FC4C02] text-white shadow-sm'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <Activity className="h-3.5 w-3.5" /> 驾驶舱
            </button>
            <button
              type="button"
              onClick={() => switchTab('cinema')}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 font-semibold transition ${
                activeTab === 'cinema'
                  ? 'bg-[#FC4C02] text-white shadow-sm'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <Tv className="h-3.5 w-3.5" /> 追剧精简
            </button>
            <button
              type="button"
              onClick={() => switchTab('workouts')}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 font-semibold transition ${
                activeTab === 'workouts'
                  ? 'bg-[#FC4C02] text-white shadow-sm'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <BookOpen className="h-3.5 w-3.5" /> 课程与 ICU
            </button>
          </div>

          <button
            type="button"
            onClick={() => setPairingOpen(true)}
            className={`inline-flex items-center gap-2.5 rounded-xl border px-3.5 py-2 text-xs font-semibold transition ${
              anySensorActive
                ? 'border-emerald-500/45 bg-emerald-500/10 text-emerald-600 hover:bg-emerald-500/15'
                : 'border-[#FC4C02]/50 bg-[#FC4C02]/10 text-[#FC4C02] hover:bg-[#FC4C02]/15'
            }`}
          >
            {anySensorActive ? (
              <BluetoothConnected className="h-4 w-4 shrink-0" />
            ) : (
              <Bluetooth className="h-4 w-4 shrink-0" />
            )}
            <span>蓝牙设备配对</span>
            <span className="flex items-center gap-1.5 border-l border-current/20 pl-2 font-mono text-[11px]">
              <span className={`inline-flex items-center gap-0.5 ${hrSensor.connected || demoMode ? 'text-rose-500' : 'opacity-40'}`}>
                <Heart className="h-3 w-3 fill-current" />
                {liveHr ?? '--'}
              </span>
              <span className={`inline-flex items-center gap-0.5 ${trainerSensor.connected || powerSensor.connected || demoMode ? 'text-[#FC4C02]' : 'opacity-40'}`}>
                <Zap className="h-3 w-3" />
                {shownPower ?? '--'}W
              </span>
              <span className={`inline-flex items-center gap-0.5 ${trainerSensor.connected || powerSensor.connected || demoMode ? 'text-amber-500' : 'opacity-40'}`}>
                <Gauge className="h-3 w-3" />
                {liveCadence ?? '--'}
              </span>
            </span>
          </button>

          <button
            type="button"
            onClick={() => setDemoMode((v) => !v)}
            className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-medium transition ${
              demoMode
                ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-600'
                : 'border-slate-700/80 bg-slate-900/60 text-slate-400 hover:text-slate-200'
            }`}
          >
            <FlaskConical className="h-3.5 w-3.5" />
            {demoMode ? '模拟中' : '模拟'}
          </button>
        </div>

        {/* Workout Picker & Session Controls */}
        <div className="flex flex-wrap items-center gap-2">
          <select
            value={selectedWorkoutId}
            onChange={(e) => setSelectedWorkoutId(e.target.value)}
            className="max-w-[190px] rounded-lg border border-slate-700/80 bg-[#090b10] px-2.5 py-1.5 text-xs text-slate-200 focus:border-[#FC4C02] focus:outline-none"
          >
            <option value="free">自由骑行 / 手动控台</option>
            {workouts.map((w) => (
              <option key={w.id} value={String(w.id)}>
                {w.title} ({Math.round(w.duration_sec / 60)}m)
              </option>
            ))}
          </select>

          {sessionState === 'running' ? (
            <button
              type="button"
              onClick={() => setSessionState('paused')}
              className="inline-flex items-center gap-1.5 rounded-xl bg-amber-500 px-3.5 py-2 text-xs font-semibold text-white shadow-sm transition hover:bg-amber-600"
            >
              <Pause className="h-3.5 w-3.5" /> 暂停
            </button>
          ) : (
            <button
              type="button"
              onClick={handleStartResume}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#FC4C02] px-4 py-2 text-xs font-semibold text-white shadow-sm transition hover:bg-[#E34402]"
            >
              <Play className="h-3.5 w-3.5" /> {sessionState === 'paused' ? '继续训练' : '开始训练'}
            </button>
          )}

          {sessionState !== 'idle' && (
            <>
              <button
                type="button"
                onClick={() => setLapCount((l) => l + 1)}
                className="rounded-xl border border-slate-700 px-3 py-2 text-xs font-medium text-slate-300 hover:border-slate-500"
              >
                计圈 #{lapCount}
              </button>
              <button
                type="button"
                disabled={saveMut.isPending || samples.length < 5}
                onClick={() => saveMut.mutate()}
                className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white shadow-sm transition hover:bg-emerald-700 disabled:opacity-50"
              >
                <Square className="h-3 w-3 fill-current" />
                {saveMut.isPending ? '保存中...' : '结束并入库'}
              </button>
              <button
                type="button"
                onClick={handleReset}
                title="放弃本次记录并清零"
                className="rounded-xl border border-slate-700 p-2 text-slate-400 hover:border-rose-400 hover:text-rose-500"
              >
                <RotateCcw className="h-3.5 w-3.5" />
              </button>
            </>
          )}
        </div>
      </div>

      {!bleSupported && (
        <div className="flex items-center gap-2 rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-2.5 text-xs text-amber-700">
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span>当前浏览器未启用 Web Bluetooth API，请使用 Chrome / Edge 或 LABOLAB Windows 客户端直连蓝牙设备（也可先点击「模拟」体验）。</span>
        </div>
      )}
      {notice && (
        <div
          className={`flex items-center gap-2 rounded-xl border px-4 py-2 text-xs ${
            notice.type === 'err'
              ? 'border-rose-500/40 bg-rose-500/10 text-rose-600'
              : 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700'
          }`}
        >
          {notice.type === 'err' ? <AlertCircle className="h-3.5 w-3.5" /> : <CheckCircle2 className="h-3.5 w-3.5" />}
          <span>{notice.text}</span>
        </div>
      )}

      {activeTab === 'workouts' ? (
        <WorkoutsStudio embedded onLaunchWorkout={handleLaunchWorkout} />
      ) : activeTab === 'cinema' ? (
        <CinemaModeView
          shownPower={shownPower}
          liveHr={liveHr}
          liveCadence={liveCadence}
          liveSpeedKph={liveSpeedKph}
          elapsedSec={elapsedSec}
          distanceM={distanceM}
          workKj={workKj}
          pZone={pZone}
          hZone={hZone}
          controlMode={controlMode}
          effectiveErgTarget={effectiveErgTarget}
          onAdjustErg={(delta) => setTargetWatts((w) => Math.max(50, Math.min(800, w + delta)))}
          anySensorActive={anySensorActive}
          demoMode={demoMode}
          onToggleDemo={() => setDemoMode((v) => !v)}
          onOpenPairing={() => setPairingOpen(true)}
          sessionState={sessionState}
          onStartResume={handleStartResume}
          onPause={() => setSessionState('paused')}
          onSave={() => saveMut.mutate()}
          onReset={handleReset}
          saving={saveMut.isPending}
          canSave={samples.length >= 5}
          activeStepInfo={activeStepInfo}
          onExitCinema={() => switchTab('cockpit')}
        />
      ) : (
        <>
          {/* Wahoo-Style Big-Digit Primary Telemetry Grid */}
          <div className="grid grid-cols-1 gap-4 md:grid-cols-12">
        <div className="relative overflow-hidden rounded-2xl border border-slate-800/80 bg-[#0f131b] p-5 md:col-span-4">
          <div className="flex items-center justify-between">
            <span className="flex items-center gap-1.5 text-xs font-semibold text-slate-400">
              <Heart className="h-4 w-4 text-rose-500" /> 心率
            </span>
            <span
              className="rounded-full px-2 py-0.5 font-mono text-[11px] font-semibold"
              style={{ backgroundColor: `${hZone.color}1a`, color: hZone.color }}
            >
              {hZone.id} · {hZone.name}
            </span>
          </div>
          <div className="mt-4 flex items-baseline gap-2">
            <span className="font-mono text-6xl font-bold tracking-tight tabular-nums text-white">
              {liveHr ?? '--'}
            </span>
            <span className="font-mono text-sm text-slate-400">bpm</span>
          </div>
          <div className="mt-4 flex items-center justify-between text-xs text-slate-400">
            <span>LTHR {lthr} bpm ({hZone.pct}%)</span>
            <span className="font-mono">均值 {sessionStats.avgHr ?? '--'} bpm</span>
          </div>
          <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
            <div
              className="h-full rounded-full transition-all duration-300"
              style={{ width: `${Math.min(100, hZone.pct)}%`, backgroundColor: hZone.color }}
            />
          </div>
        </div>

        <div className="relative overflow-hidden rounded-2xl border border-slate-800/80 bg-[#0f131b] p-5 md:col-span-5">
          <div className="flex items-center justify-between">
            <span className="flex items-center gap-1.5 text-xs font-semibold text-slate-400">
              <Zap className="h-4 w-4 text-[#FC4C02]" /> 功率
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setUse3sPower((v) => !v)}
                className="rounded-md border border-slate-700/80 px-2 py-0.5 font-mono text-[10px] text-slate-400 hover:text-white"
              >
                {use3sPower ? '3s 平滑' : '1s 瞬时'}
              </button>
              <span
                className="rounded-full px-2 py-0.5 font-mono text-[11px] font-semibold"
                style={{ backgroundColor: `${pZone.color}1a`, color: pZone.color }}
              >
                {pZone.id} · {pZone.pct}% FTP
              </span>
            </div>
          </div>

          <div className="mt-4 flex items-baseline justify-between">
            <div className="flex items-baseline gap-2">
              <span className="font-mono text-6xl font-bold tracking-tight tabular-nums text-white">
                {shownPower ?? '--'}
              </span>
              <span className="font-mono text-sm text-slate-400">W</span>
            </div>
            {controlMode === 'erg' && (
              <div className="text-right">
                <div className="text-[10px] uppercase tracking-wider text-slate-400">ERG 目标</div>
                <div className="font-mono text-2xl font-bold tabular-nums text-[#FC4C02]">
                  {effectiveErgTarget}W
                </div>
              </div>
            )}
          </div>

          <div className="mt-4 grid grid-cols-7 gap-1">
            {POWER_ZONES.map((z) => {
              const active = pZone.id === z.id && (shownPower ?? 0) > 0
              return (
                <div
                  key={z.id}
                  className="h-2 rounded-full transition-opacity"
                  style={{ backgroundColor: z.color, opacity: active ? 1 : 0.22 }}
                  title={`${z.id} ${z.name}`}
                />
              )
            })}
          </div>
          <div className="mt-2 flex items-center justify-between font-mono text-[11px] text-slate-400">
            <span>FTP {ftp}W</span>
            <span>均功 {sessionStats.avgP ?? '--'}W</span>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3 md:col-span-3">
          <div className="rounded-2xl border border-slate-800/80 bg-[#0f131b] p-4">
            <div className="flex items-center gap-1 text-[11px] font-medium text-slate-400">
              <Gauge className="h-3.5 w-3.5 text-amber-500" /> 踏频
            </div>
            <div className="mt-2 font-mono text-3xl font-bold tabular-nums text-white">
              {liveCadence ?? '--'}
            </div>
            <div className="text-[11px] text-slate-500">rpm</div>
          </div>

          <div className="rounded-2xl border border-slate-800/80 bg-[#0f131b] p-4">
            <div className="flex items-center gap-1 text-[11px] font-medium text-slate-400">
              <Activity className="h-3.5 w-3.5 text-cyan-500" /> 速度
            </div>
            <div className="mt-2 font-mono text-3xl font-bold tabular-nums text-white">
              {liveSpeedKph > 0 ? liveSpeedKph.toFixed(1) : '--'}
            </div>
            <div className="text-[11px] text-slate-500">km/h</div>
          </div>

          <div className="col-span-2 grid grid-cols-3 gap-2 rounded-2xl border border-slate-800/80 bg-[#0f131b] p-3.5 font-mono tabular-nums">
            <div>
              <div className="font-sans text-[10px] text-slate-400">时长</div>
              <div className="mt-0.5 text-sm font-semibold text-white">{formatClock(elapsedSec)}</div>
            </div>
            <div>
              <div className="font-sans text-[10px] text-slate-400">距离</div>
              <div className="mt-0.5 text-sm font-semibold text-white">{(distanceM / 1000).toFixed(2)}k</div>
            </div>
            <div>
              <div className="font-sans text-[10px] text-slate-400">TSS / kJ</div>
              <div className="mt-0.5 text-sm font-semibold text-[#FC4C02]">
                {sessionStats.estTss} / {Math.round(workKj)}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Structured Workout Interval HUD */}
      {selectedWorkout && selectedWorkout.steps && (
        <div className="rounded-2xl border border-slate-800/80 bg-[#0f131b] p-4">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-2">
              <span className="rounded-md bg-[#FC4C02]/15 px-2 py-0.5 font-semibold text-[#FC4C02]">
                课程模式
              </span>
              <span className="font-semibold text-white">{selectedWorkout.title}</span>
              {activeStepInfo && (
                <span className="text-slate-400">
                  · 第 {activeStepInfo.index}/{activeStepInfo.total} 段 · {activeStepInfo.cue}
                  {activeStepInfo.cadence ? ` (${activeStepInfo.cadence})` : ''}
                </span>
              )}
            </div>
            {activeStepInfo && (
              <span className="font-mono text-xs font-bold text-[#FC4C02]">
                本段剩余 {formatClock(activeStepInfo.remainingSec)}
              </span>
            )}
          </div>
          <div className="relative">
            <WorkoutChartSvg stepsDoc={selectedWorkout.steps} height={74} />
            {activeStepInfo && (
              <div
                className="pointer-events-none absolute bottom-0 top-0 w-0.5 bg-[#FC4C02] shadow-[0_0_8px_#FC4C02]"
                style={{ left: `${activeStepInfo.progressPct}%` }}
              />
            )}
          </div>
        </div>
      )}

      {/* Live Rolling Telemetry Strip Chart */}
      <div className="rounded-2xl border border-slate-800/80 bg-[#0f131b] p-4">
        <div className="mb-2 flex items-center justify-between text-xs">
          <span className="flex items-center gap-1.5 font-semibold text-white">
            <Radio className="h-3.5 w-3.5 text-[#FC4C02]" /> 实时功率 / 心率遥测曲线（近 5 分钟）
          </span>
          <span className="font-mono text-[11px] text-slate-400">
            采样点 {samples.length} · 1Hz · 切换页面保持蓝牙常连
          </span>
        </div>
        {samples.length > 1 ? (
          <EChartBox option={chartOption} height={210} />
        ) : (
          <div className="flex h-[210px] flex-col items-center justify-center rounded-xl border border-dashed border-slate-800 text-center text-xs text-slate-500">
            <p>点击左上角「蓝牙设备配对」连接心率带或智能骑行台，点击「开始训练」即可实时记录。</p>
            <p className="mt-1 text-[11px] text-slate-400">训练与蓝牙连接由应用全局常驻托管，切换至课程/日历/地图等任意页面均不会断连。</p>
          </div>
        )}
      </div>

      {/* Wahoo-Style Bottom FTMS Control Dock */}
      <div className="rounded-2xl border border-slate-800/80 bg-[#0f131b] p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="inline-flex rounded-xl border border-slate-800 bg-[#090b10] p-1 text-xs">
            {(
              [
                { id: 'erg', label: 'ERG 恒定功率', icon: Zap },
                { id: 'resistance', label: '阻力模式', icon: Sliders },
                { id: 'slope', label: '坡度模拟', icon: Mountain },
              ] as const
            ).map(({ id, label, icon: Icon }) => (
              <button
                key={id}
                type="button"
                onClick={() => setControlMode(id)}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 font-medium transition ${
                  controlMode === id
                    ? 'bg-[#FC4C02] text-white shadow-sm'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                <Icon className="h-3.5 w-3.5" /> {label}
              </button>
            ))}
          </div>

          {controlMode === 'erg' && (
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setTargetWatts((w) => Math.max(40, w - 10))}
                className="rounded-lg border border-slate-700 px-2.5 py-1.5 font-mono text-xs text-slate-300 hover:border-[#FC4C02]"
              >
                -10W
              </button>
              <button
                type="button"
                onClick={() => setTargetWatts((w) => Math.max(40, w - 5))}
                className="rounded-lg border border-slate-700 p-1.5 text-slate-300 hover:border-[#FC4C02]"
              >
                <Minus className="h-3.5 w-3.5" />
              </button>
              <div className="min-w-[84px] text-center font-mono text-base font-bold tabular-nums text-white">
                {effectiveErgTarget} W
              </div>
              <button
                type="button"
                onClick={() => setTargetWatts((w) => Math.min(1200, w + 5))}
                className="rounded-lg border border-slate-700 p-1.5 text-slate-300 hover:border-[#FC4C02]"
              >
                <Plus className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setTargetWatts((w) => Math.min(1200, w + 10))}
                className="rounded-lg border border-slate-700 px-2.5 py-1.5 font-mono text-xs text-slate-300 hover:border-[#FC4C02]"
              >
                +10W
              </button>
              <div className="ml-2 flex items-center gap-1">
                {[55, 72, 88, 100, 115].map((pct) => (
                  <button
                    key={pct}
                    type="button"
                    onClick={() => setTargetWatts(Math.round((ftp * pct) / 100))}
                    className="rounded-md border border-slate-700/80 px-2 py-1 font-mono text-[11px] text-slate-400 hover:border-[#FC4C02] hover:text-[#FC4C02]"
                  >
                    {pct}%
                  </button>
                ))}
              </div>
            </div>
          )}

          {controlMode === 'resistance' && (
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => setResistancePct((r) => Math.max(0, r - 5))}
                className="rounded-lg border border-slate-700 px-2.5 py-1.5 font-mono text-xs text-slate-300"
              >
                -5%
              </button>
              <input
                type="range"
                min={0}
                max={100}
                step={1}
                value={resistancePct}
                onChange={(e) => setResistancePct(Number(e.target.value))}
                className="w-40 accent-[#FC4C02]"
              />
              <span className="min-w-[48px] font-mono text-sm font-bold text-white">{resistancePct}%</span>
              <button
                type="button"
                onClick={() => setResistancePct((r) => Math.min(100, r + 5))}
                className="rounded-lg border border-slate-700 px-2.5 py-1.5 font-mono text-xs text-slate-300"
              >
                +5%
              </button>
            </div>
          )}

          {controlMode === 'slope' && (
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => setSlopePct((s) => Math.max(-5, Number((s - 0.5).toFixed(1))))}
                className="rounded-lg border border-slate-700 px-2.5 py-1.5 font-mono text-xs text-slate-300"
              >
                -0.5%
              </button>
              <input
                type="range"
                min={-5}
                max={15}
                step={0.5}
                value={slopePct}
                onChange={(e) => setSlopePct(Number(e.target.value))}
                className="w-40 accent-[#FC4C02]"
              />
              <span className="min-w-[54px] font-mono text-sm font-bold text-white">
                {slopePct > 0 ? `+${slopePct.toFixed(1)}` : slopePct.toFixed(1)}%
              </span>
              <button
                type="button"
                onClick={() => setSlopePct((s) => Math.min(15, Number((s + 0.5).toFixed(1))))}
                className="rounded-lg border border-slate-700 px-2.5 py-1.5 font-mono text-xs text-slate-300"
              >
                +0.5%
              </button>
            </div>
          )}

          <div className="flex items-center gap-2 text-xs">
            <div className="flex items-center gap-1 rounded-lg border border-slate-800 px-2 py-1 font-mono text-[11px] text-slate-400">
              <span>强度</span>
              <button
                type="button"
                onClick={() => setIntensityBias((b) => Math.max(50, b - 5))}
                className="px-1 hover:text-white"
              >
                -
              </button>
              <span className="text-white">{intensityBias}%</span>
              <button
                type="button"
                onClick={() => setIntensityBias((b) => Math.min(150, b + 5))}
                className="px-1 hover:text-white"
              >
                +
              </button>
            </div>
            {trainerSensor.connected && powerSensor.connected && (
              <button
                type="button"
                onClick={() => setPowerMatch((v) => !v)}
                className={`rounded-lg border px-2.5 py-1 text-[11px] font-medium transition ${
                  powerMatch
                    ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-600'
                    : 'border-slate-700 text-slate-400 hover:text-white'
                }`}
              >
                PowerMatch {powerMatch ? '开' : '关'}
              </button>
            )}
          </div>
        </div>
      </div>
        </>
      )}

      {/* Unified Zwift-Style Sensor Pairing Hub Modal */}
      <SensorPairingModal
        open={pairingOpen}
        onClose={() => setPairingOpen(false)}
        bleSupported={bleSupported}
        hrSensor={hrSensor}
        trainerSensor={trainerSensor}
        powerSensor={powerSensor}
        liveHr={liveHr}
        livePower={shownPower}
        liveCadence={liveCadence}
        powerMatch={powerMatch}
        onTogglePowerMatch={() => setPowerMatch((v) => !v)}
        demoMode={demoMode}
        onToggleDemoMode={() => setDemoMode((v) => !v)}
        onConnectHr={connectHr}
        onConnectTrainer={connectTrainer}
        onConnectPower={connectPowerMeter}
        onDisconnect={disconnectSlot}
      />

      {/* Electron Desktop Bluetooth Device Picker Modal */}
      {electronDevices !== null && (
        <div className="fixed inset-0 z-[950] flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-sm">
          <div className="w-full max-w-md overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3">
              <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                <Bluetooth className="h-4 w-4 text-[#FC4C02]" /> 选择蓝牙设备
              </div>
              <button
                type="button"
                onClick={() => {
                  ;(window as any).labolabDesktop?.bluetooth?.cancel?.()
                  setElectronDevices(null)
                }}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="max-h-72 overflow-y-auto p-3">
              {electronDevices.length === 0 ? (
                <div className="py-10 text-center text-xs text-slate-500">正在扫描附近的蓝牙心率带与骑行台...</div>
              ) : (
                <div className="space-y-1.5">
                  {electronDevices.map((d) => (
                    <button
                      key={d.deviceId}
                      type="button"
                      onClick={() => {
                        ;(window as any).labolabDesktop?.bluetooth?.select?.(d.deviceId)
                        setElectronDevices(null)
                      }}
                      className="flex w-full items-center justify-between rounded-xl border border-slate-200 px-3.5 py-2.5 text-left text-xs transition hover:border-[#FC4C02] hover:bg-orange-50/40"
                    >
                      <span className="font-medium text-slate-900">{d.deviceName}</span>
                      <span className="font-mono text-[10px] text-slate-400">点击连接</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
