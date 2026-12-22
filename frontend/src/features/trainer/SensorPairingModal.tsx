import {
  Bluetooth,
  BluetoothConnected,
  Heart,
  Zap,
  Gauge,
  Sliders,
  Battery,
  CheckCircle2,
  FlaskConical,
  X,
  Radio,
  Unplug,
} from 'lucide-react'

export interface PairingSlotView {
  connected: boolean
  connecting: boolean
  name: string | null
  battery: number | null
}

interface SensorPairingModalProps {
  open: boolean
  onClose: () => void
  bleSupported: boolean
  hrSensor: PairingSlotView
  trainerSensor: PairingSlotView
  powerSensor: PairingSlotView
  liveHr: number | null
  livePower: number | null
  liveCadence: number | null
  powerMatch: boolean
  onTogglePowerMatch: () => void
  demoMode: boolean
  onToggleDemoMode: () => void
  onConnectHr: () => void
  onConnectTrainer: () => void
  onConnectPower: () => void
  onDisconnect: (slot: 'hr' | 'trainer' | 'power') => void
}

export function SensorPairingModal({
  open,
  onClose,
  bleSupported,
  hrSensor,
  trainerSensor,
  powerSensor,
  liveHr,
  livePower,
  liveCadence,
  powerMatch,
  onTogglePowerMatch,
  demoMode,
  onToggleDemoMode,
  onConnectHr,
  onConnectTrainer,
  onConnectPower,
  onDisconnect,
}: SensorPairingModalProps) {
  if (!open) return null

  // Zwift-style auto-linked status: FTMS trainer automatically provides Power, Controllable, and Cadence unless overridden
  const powerConnected = powerSensor.connected || trainerSensor.connected || demoMode
  const powerDeviceName = powerSensor.connected
    ? powerSensor.name
    : trainerSensor.connected
    ? `${trainerSensor.name} (内置功率)`
    : demoMode
    ? '模拟功率源'
    : null

  const controllableConnected = trainerSensor.connected || demoMode
  const controllableName = trainerSensor.connected
    ? trainerSensor.name
    : demoMode
    ? '模拟 FTMS 骑行台'
    : null

  const hrConnected = hrSensor.connected || demoMode
  const hrName = hrSensor.connected ? hrSensor.name : demoMode ? '模拟蓝牙心率带' : null

  const cadenceConnected = powerSensor.connected || trainerSensor.connected || demoMode
  const cadenceName = powerSensor.connected
    ? powerSensor.name
    : trainerSensor.connected
    ? `${trainerSensor.name} (内置踏频)`
    : demoMode
    ? '模拟踏频源'
    : null

  const connectedCount = [powerConnected, controllableConnected, hrConnected, cadenceConnected].filter(Boolean).length

  return (
    <div
      className="fixed inset-0 z-[900] flex items-center justify-center bg-slate-900/55 p-4 backdrop-blur-sm"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <div className="w-full max-w-3xl overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-200 bg-slate-50/90 px-5 py-4">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#FC4C02] text-white shadow-sm">
              <Bluetooth className="h-5 w-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-base font-bold text-slate-900">蓝牙传感器配对中心</h2>
                <span className="rounded-full bg-emerald-500/15 px-2.5 py-0.5 font-mono text-[11px] font-semibold text-emerald-700">
                  {connectedCount}/4 通道就绪
                </span>
              </div>
              <p className="text-xs text-slate-500">
                一站式直连智能骑行台、心率带与功率计；连接 FTMS 骑行台后自动联动功率、可控阻力与踏频
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-200/70 hover:text-slate-700"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* 4-Tile Zwift-Style Pairing Grid */}
        <div className="grid grid-cols-1 gap-3.5 p-5 sm:grid-cols-2">
          {/* Tile 1: Controllable Smart Trainer (FTMS) */}
          <div
            className={`relative flex flex-col justify-between rounded-2xl border-2 p-4 transition ${
              controllableConnected
                ? 'border-[#FC4C02] bg-orange-50/40'
                : 'border-slate-200 bg-slate-50/60 hover:border-slate-300'
            }`}
          >
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <div
                  className={`flex h-10 w-10 items-center justify-center rounded-xl ${
                    controllableConnected ? 'bg-[#FC4C02] text-white' : 'bg-slate-200 text-slate-500'
                  }`}
                >
                  <Sliders className="h-5 w-5" />
                </div>
                <div>
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                    可控骑行台 · FTMS
                  </div>
                  <div className="mt-0.5 text-sm font-bold text-slate-900">
                    {trainerSensor.connecting
                      ? '正在搜索骑行台...'
                      : controllableName || '未配对智能骑行台'}
                  </div>
                </div>
              </div>
              {controllableConnected && (
                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-semibold text-emerald-700">
                  <Radio className="h-3 w-3 animate-pulse" /> ERG 就绪
                </span>
              )}
            </div>

            <div className="mt-4 flex items-center justify-between">
              <div className="font-mono text-xs text-slate-500">
                支持 ERG / 阻力 / 坡度双向控台
              </div>
              <div className="flex items-center gap-1.5">
                {trainerSensor.connected ? (
                  <button
                    type="button"
                    onClick={() => onDisconnect('trainer')}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:border-rose-400 hover:text-rose-600"
                  >
                    <Unplug className="h-3.5 w-3.5" /> 断开
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={!bleSupported || trainerSensor.connecting}
                    onClick={onConnectTrainer}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#FC4C02] px-3 py-1.5 text-xs font-semibold text-white shadow-sm transition hover:bg-[#E34402] disabled:opacity-40"
                  >
                    <Bluetooth className="h-3.5 w-3.5" /> {trainerSensor.connecting ? '搜索中...' : '搜索配对'}
                  </button>
                )}
              </div>
            </div>
          </div>

          {/* Tile 2: Heart Rate Monitor (HRS) */}
          <div
            className={`relative flex flex-col justify-between rounded-2xl border-2 p-4 transition ${
              hrConnected
                ? 'border-rose-500 bg-rose-50/40'
                : 'border-slate-200 bg-slate-50/60 hover:border-slate-300'
            }`}
          >
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <div
                  className={`flex h-10 w-10 items-center justify-center rounded-xl ${
                    hrConnected ? 'bg-rose-500 text-white' : 'bg-slate-200 text-slate-500'
                  }`}
                >
                  <Heart className={`h-5 w-5 ${hrConnected ? 'fill-white animate-pulse' : ''}`} />
                </div>
                <div>
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                    心率带 · HRS
                  </div>
                  <div className="mt-0.5 text-sm font-bold text-slate-900">
                    {hrSensor.connecting ? '正在搜索心率带...' : hrName || '未配对心率带'}
                  </div>
                </div>
              </div>
              {liveHr != null && (
                <div className="text-right font-mono">
                  <span className="text-2xl font-bold tabular-nums text-rose-600">{liveHr}</span>
                  <span className="ml-0.5 text-[10px] text-slate-500">bpm</span>
                </div>
              )}
            </div>

            <div className="mt-4 flex items-center justify-between">
              <div className="flex items-center gap-2 font-mono text-xs text-slate-500">
                {hrSensor.battery != null ? (
                  <span className="inline-flex items-center gap-1 text-emerald-700">
                    <Battery className="h-3.5 w-3.5" /> 电量 {hrSensor.battery}%
                  </span>
                ) : (
                  <span>标准 BLE 胸带 / 臂带</span>
                )}
              </div>
              <div>
                {hrSensor.connected ? (
                  <button
                    type="button"
                    onClick={() => onDisconnect('hr')}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:border-rose-400 hover:text-rose-600"
                  >
                    <Unplug className="h-3.5 w-3.5" /> 断开
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={!bleSupported || hrSensor.connecting}
                    onClick={onConnectHr}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-rose-500 px-3 py-1.5 text-xs font-semibold text-white shadow-sm transition hover:bg-rose-600 disabled:opacity-40"
                  >
                    <Bluetooth className="h-3.5 w-3.5" /> {hrSensor.connecting ? '搜索中...' : '搜索配对'}
                  </button>
                )}
              </div>
            </div>
          </div>

          {/* Tile 3: Power Source (CPS or Trainer built-in) */}
          <div
            className={`relative flex flex-col justify-between rounded-2xl border-2 p-4 transition ${
              powerConnected
                ? 'border-sky-500 bg-sky-50/40'
                : 'border-slate-200 bg-slate-50/60 hover:border-slate-300'
            }`}
          >
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <div
                  className={`flex h-10 w-10 items-center justify-center rounded-xl ${
                    powerConnected ? 'bg-sky-500 text-white' : 'bg-slate-200 text-slate-500'
                  }`}
                >
                  <Zap className="h-5 w-5" />
                </div>
                <div>
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                    功率源 · CPS / FTMS
                  </div>
                  <div className="mt-0.5 text-sm font-bold text-slate-900">
                    {powerSensor.connecting ? '正在搜索功率计...' : powerDeviceName || '未配对功率计'}
                  </div>
                </div>
              </div>
              {livePower != null && (
                <div className="text-right font-mono">
                  <span className="text-2xl font-bold tabular-nums text-sky-600">{livePower}</span>
                  <span className="ml-0.5 text-[10px] text-slate-500">W</span>
                </div>
              )}
            </div>

            <div className="mt-4 flex items-center justify-between gap-2">
              {trainerSensor.connected && powerSensor.connected ? (
                <button
                  type="button"
                  onClick={onTogglePowerMatch}
                  className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-semibold transition ${
                    powerMatch
                      ? 'bg-emerald-500/15 text-emerald-700 ring-1 ring-emerald-500/35'
                      : 'bg-slate-200 text-slate-600'
                  }`}
                >
                  <CheckCircle2 className="h-3 w-3" /> PowerMatch {powerMatch ? '已开启' : '关闭'}
                </button>
              ) : (
                <span className="text-xs text-slate-500">可连独立曲柄/脚踏功率计</span>
              )}
              <div>
                {powerSensor.connected ? (
                  <button
                    type="button"
                    onClick={() => onDisconnect('power')}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:border-rose-400 hover:text-rose-600"
                  >
                    <Unplug className="h-3.5 w-3.5" /> 断开
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={!bleSupported || powerSensor.connecting}
                    onClick={onConnectPower}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-sky-500/50 bg-white px-3 py-1.5 text-xs font-semibold text-sky-700 transition hover:bg-sky-50 disabled:opacity-40"
                  >
                    <Bluetooth className="h-3.5 w-3.5" /> {powerSensor.connecting ? '搜索中...' : '配对功率计'}
                  </button>
                )}
              </div>
            </div>
          </div>

          {/* Tile 4: Cadence Sensor (CSC or Auto-linked) */}
          <div
            className={`relative flex flex-col justify-between rounded-2xl border-2 p-4 transition ${
              cadenceConnected
                ? 'border-amber-500 bg-amber-50/40'
                : 'border-slate-200 bg-slate-50/60 hover:border-slate-300'
            }`}
          >
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <div
                  className={`flex h-10 w-10 items-center justify-center rounded-xl ${
                    cadenceConnected ? 'bg-amber-500 text-white' : 'bg-slate-200 text-slate-500'
                  }`}
                >
                  <Gauge className="h-5 w-5" />
                </div>
                <div>
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                    踏频源 · CSC / 自动联动
                  </div>
                  <div className="mt-0.5 text-sm font-bold text-slate-900">
                    {cadenceName || '未配对踏频器'}
                  </div>
                </div>
              </div>
              {liveCadence != null && (
                <div className="text-right font-mono">
                  <span className="text-2xl font-bold tabular-nums text-amber-600">{liveCadence}</span>
                  <span className="ml-0.5 text-[10px] text-slate-500">rpm</span>
                </div>
              )}
            </div>

            <div className="mt-4 flex items-center justify-between">
              <span className="text-xs text-slate-500">
                {trainerSensor.connected || powerSensor.connected
                  ? '已自动从骑行台/功率计获取踏频'
                  : '支持独立蓝牙踏频传感器'}
              </span>
              {!powerSensor.connected && (
                <button
                  type="button"
                  disabled={!bleSupported || powerSensor.connecting}
                  onClick={onConnectPower}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-amber-500/50 bg-white px-3 py-1.5 text-xs font-semibold text-amber-700 transition hover:bg-amber-50 disabled:opacity-40"
                >
                  <Bluetooth className="h-3.5 w-3.5" /> 独立踏频
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Footer: Demo Simulator + Zwift-style "Let's Go" Primary Button */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 bg-slate-50/90 px-5 py-3.5">
          <button
            type="button"
            onClick={onToggleDemoMode}
            className={`inline-flex items-center gap-1.5 rounded-xl border px-3.5 py-2 text-xs font-medium transition ${
              demoMode
                ? 'border-emerald-500 bg-emerald-500/15 text-emerald-700'
                : 'border-slate-300 bg-white text-slate-600 hover:border-slate-400'
            }`}
          >
            <FlaskConical className="h-3.5 w-3.5" />
            {demoMode ? '模拟传感器已开启（点击关闭）' : '无硬件？开启模拟传感器体验'}
          </button>

          <button
            type="button"
            onClick={onClose}
            className="inline-flex items-center gap-2 rounded-xl bg-[#FC4C02] px-6 py-2.5 text-xs font-bold text-white shadow-sm transition hover:bg-[#E34402]"
          >
            <BluetoothConnected className="h-4 w-4" />
            {connectedCount > 0 ? '完成配对 · 进入驾驶舱' : '先进入驾驶舱'}
          </button>
        </div>
      </div>
    </div>
  )
}
