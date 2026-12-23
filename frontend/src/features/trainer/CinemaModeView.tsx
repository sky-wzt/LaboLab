import { useEffect, useState } from 'react'
import {
  Activity,
  Bluetooth,
  BluetoothConnected,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  FlaskConical,
  Gauge,
  Globe,
  Heart,
  Maximize2,
  Minimize2,
  Minus,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Square,
  Tv,
  Zap,
} from 'lucide-react'
import { formatClock } from '@/lib/format'

const VIDEO_PRESETS = [
  { id: 'bilibili', label: '哔哩哔哩', url: 'https://www.bilibili.com', color: '#FB7299' },
  { id: 'youtube', label: 'YouTube', url: 'https://www.youtube.com', color: '#FF0000' },
  { id: 'tencent', label: '腾讯视频', url: 'https://v.qq.com', color: '#FF6A00' },
  { id: 'iqiyi', label: '爱奇艺', url: 'https://www.iqiyi.com', color: '#00BE06' },
  { id: 'youku', label: '优酷', url: 'https://www.youku.com', color: '#1482FF' },
  { id: 'douyin', label: '抖音网页版', url: 'https://www.douyin.com', color: '#E2E8F0' },
] as const

const CINEMA_URL_KEY = 'labolab_trainer_cinema_url_v1'
const CINEMA_HUD_HEIGHT_KEY = 'labolab_cinema_hud_height_v1'
const MIN_HUD_HEIGHT = 44
const DEFAULT_HUD_HEIGHT = 54
const MAX_HUD_HEIGHT = 144
const DEFAULT_WEB_DEMO_URL = 'https://player.bilibili.com/player.html?bvid=BV1GJ411x7h7&high_quality=1&danmaku=0&autoplay=0'

/** Convert pasted Bilibili / YouTube watch URLs into clean embeddable player URLs for web mode */
function toSmartEmbedUrl(raw: string): { url: string; embeddable: boolean; kind: 'bilibili' | 'youtube' | 'direct' } {
  const trimmed = raw.trim()
  if (!trimmed) return { url: DEFAULT_WEB_DEMO_URL, embeddable: true, kind: 'bilibili' }
  const withProto = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`

  // Bilibili BV link -> official clean player
  const bvMatch = withProto.match(/bilibili\.com\/video\/(BV[0-9A-Za-z]+)/i)
  if (bvMatch) {
    return {
      url: `https://player.bilibili.com/player.html?bvid=${bvMatch[1]}&high_quality=1&danmaku=0`,
      embeddable: true,
      kind: 'bilibili',
    }
  }
  if (/player\.bilibili\.com/i.test(withProto)) {
    return { url: withProto, embeddable: true, kind: 'bilibili' }
  }

  // YouTube watch / short link -> embed player
  const ytMatch =
    withProto.match(/youtube\.com\/watch\?v=([0-9A-Za-z_-]{6,})/i) ||
    withProto.match(/youtu\.be\/([0-9A-Za-z_-]{6,})/i)
  if (ytMatch) {
    return {
      url: `https://www.youtube.com/embed/${ytMatch[1]}?rel=0`,
      embeddable: true,
      kind: 'youtube',
    }
  }
  if (/youtube\.com\/embed\//i.test(withProto)) {
    return { url: withProto, embeddable: true, kind: 'youtube' }
  }

  return { url: withProto, embeddable: false, kind: 'direct' }
}

interface CinemaModeViewProps {
  shownPower: number | null
  liveHr: number | null
  liveCadence: number | null
  liveSpeedKph: number | null
  elapsedSec: number
  distanceM: number
  workKj: number
  pZone: { id: string; name: string; color: string; pct: number }
  hZone: { id: string; name: string; color: string; pct: number }
  controlMode: 'erg' | 'resistance' | 'slope'
  effectiveErgTarget: number
  onAdjustErg: (delta: number) => void
  anySensorActive: boolean
  demoMode: boolean
  onToggleDemo: () => void
  onOpenPairing: () => void
  sessionState: 'idle' | 'running' | 'paused'
  onStartResume: () => void
  onPause: () => void
  onSave: () => void
  onReset: () => void
  saving: boolean
  canSave: boolean
  activeStepInfo: {
    index: number
    total: number
    remainingSec: number
    cue: string
    cadence: string | null
    progressPct: number
  } | null
  onExitCinema: () => void
}

export function CinemaModeView({
  shownPower,
  liveHr,
  liveCadence,
  liveSpeedKph,
  elapsedSec,
  distanceM,
  workKj,
  pZone,
  hZone,
  controlMode,
  effectiveErgTarget,
  onAdjustErg,
  anySensorActive,
  demoMode,
  onToggleDemo,
  onOpenPairing,
  sessionState,
  onStartResume,
  onPause,
  onSave,
  onReset,
  saving,
  canSave,
  activeStepInfo,
  onExitCinema,
}: CinemaModeViewProps) {
  const isDesktop = Boolean((window as any).labolabDesktop?.isDesktopApp)
  const [fullscreen, setFullscreen] = useState(false)
  const [showAddressBar, setShowAddressBar] = useState(true)
  const [hudHeight, setHudHeight] = useState<number>(() => {
    try {
      const saved = Number(localStorage.getItem(CINEMA_HUD_HEIGHT_KEY))
      if (Number.isFinite(saved) && saved >= MIN_HUD_HEIGHT && saved <= MAX_HUD_HEIGHT) {
        return Math.round(saved)
      }
    } catch {
      // ignore
    }
    return DEFAULT_HUD_HEIGHT
  })
  const [resizing, setResizing] = useState(false)
  const [urlInput, setUrlInput] = useState<string>(() => {
    try {
      const saved = localStorage.getItem(CINEMA_URL_KEY)
      if (saved) return saved
    } catch {
      // ignore
    }
    return isDesktop ? 'https://www.bilibili.com' : DEFAULT_WEB_DEMO_URL
  })
  const [activeUrl, setActiveUrl] = useState<string>(urlInput)

  useEffect(() => {
    if (!fullscreen) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setFullscreen(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [fullscreen])

  const navigateTo = (nextRaw: string) => {
    const trimmed = nextRaw.trim()
    if (!trimmed) return
    const normalized = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`
    setUrlInput(normalized)
    setActiveUrl(normalized)
    try {
      localStorage.setItem(CINEMA_URL_KEY, normalized)
    } catch {
      // ignore
    }
  }

  const webResolved = toSmartEmbedUrl(activeUrl)

  const startResizeHud = (e: React.MouseEvent) => {
    e.preventDefault()
    const startY = e.clientY
    const startH = hudHeight
    setResizing(true)

    const onMove = (ev: MouseEvent) => {
      const next = Math.max(MIN_HUD_HEIGHT, Math.min(MAX_HUD_HEIGHT, Math.round(startH + (ev.clientY - startY))))
      setHudHeight(next)
    }
    const onUp = (ev: MouseEvent) => {
      const finalH = Math.max(MIN_HUD_HEIGHT, Math.min(MAX_HUD_HEIGHT, Math.round(startH + (ev.clientY - startY))))
      setHudHeight(finalH)
      setResizing(false)
      try {
        localStorage.setItem(CINEMA_HUD_HEIGHT_KEY, String(finalH))
      } catch {
        // ignore
      }
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
    }

    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
  }

  const resetHudHeight = () => {
    setHudHeight(DEFAULT_HUD_HEIGHT)
    try {
      localStorage.setItem(CINEMA_HUD_HEIGHT_KEY, String(DEFAULT_HUD_HEIGHT))
    } catch {
      // ignore
    }
  }

  // Smooth typographic scaling based on current HUD card height
  const hudScale = (hudHeight - MIN_HUD_HEIGHT) / (MAX_HUD_HEIGHT - MIN_HUD_HEIGHT)
  const numPx = Math.round(19 + hudScale * 27)
  const unitPx = Math.round(10 + hudScale * 5)
  const iconPx = Math.round(14 + hudScale * 10)
  const barPx = Math.round(20 + hudScale * 28)
  const clockPx = Math.round(12 + hudScale * 10)

  return (
    <div
      className={
        fullscreen
          ? 'fixed inset-0 z-[500] flex flex-col bg-[#090b10]'
          : 'flex h-[calc(100vh-118px)] min-h-[540px] flex-col overflow-hidden rounded-2xl border border-slate-800/80 bg-[#090b10] shadow-lg'
      }
    >
      {/* Top Resizable Single-Strip Telemetry HUD (drag bottom handle to scale card & typography) */}
      <div
        className="relative flex shrink-0 items-center bg-[#0d1118] px-4 text-slate-100 select-none"
        style={{ height: `${hudHeight}px` }}
      >
        <div className="flex w-full items-center justify-between gap-3">
          {/* Core Live Metrics Strip */}
          <div className="flex flex-wrap items-center gap-3.5 sm:gap-5">
            {/* Power + Zone + Quick ERG +/- */}
            <div className="flex items-center gap-2" title={`功率 (${pZone.id} ${pZone.name})`}>
              <span
                className="w-1 rounded-full transition-[height] duration-75"
                style={{ height: `${barPx}px`, backgroundColor: pZone.color }}
              />
              <Zap className="shrink-0 text-[#FC4C02]" style={{ width: iconPx, height: iconPx }} />
              <div className="flex items-baseline gap-1 font-mono tabular-nums">
                <span className="font-bold leading-none text-white" style={{ fontSize: `${numPx}px` }}>
                  {shownPower ?? '--'}
                </span>
                <span className="text-slate-400" style={{ fontSize: `${unitPx}px` }}>W</span>
              </div>
              <span
                className="rounded px-1.5 py-0.5 font-mono font-semibold"
                style={{
                  fontSize: `${Math.max(10, unitPx)}px`,
                  backgroundColor: `${pZone.color}22`,
                  color: pZone.color,
                }}
              >
                {pZone.id}
              </span>
              {controlMode === 'erg' && (
                <div className="flex items-center gap-0.5 rounded-lg border border-slate-700/80 bg-[#141923] px-1 py-0.5 font-mono text-[11px]">
                  <button
                    type="button"
                    onClick={() => onAdjustErg(-5)}
                    title="ERG -5W"
                    className="rounded p-0.5 text-slate-300 hover:bg-slate-700 hover:text-white"
                  >
                    <Minus className="h-3 w-3" />
                  </button>
                  <span className="px-1 text-cyan-300">{effectiveErgTarget}</span>
                  <button
                    type="button"
                    onClick={() => onAdjustErg(5)}
                    title="ERG +5W"
                    className="rounded p-0.5 text-slate-300 hover:bg-slate-700 hover:text-white"
                  >
                    <Plus className="h-3 w-3" />
                  </button>
                </div>
              )}
            </div>

            <div className="w-px bg-slate-800" style={{ height: `${Math.round(barPx * 0.78)}px` }} />

            {/* Heart Rate */}
            <div className="flex items-center gap-1.5" title={`心率 (${hZone.id})`}>
              <Heart className="shrink-0 fill-rose-500 text-rose-500" style={{ width: iconPx, height: iconPx }} />
              <div className="flex items-baseline gap-1 font-mono tabular-nums">
                <span className="font-bold leading-none text-rose-400" style={{ fontSize: `${numPx}px` }}>
                  {liveHr ?? '--'}
                </span>
                <span className="text-slate-400" style={{ fontSize: `${unitPx}px` }}>bpm</span>
              </div>
            </div>

            <div className="w-px bg-slate-800" style={{ height: `${Math.round(barPx * 0.78)}px` }} />

            {/* Cadence */}
            <div className="flex items-center gap-1.5" title="踏频">
              <Gauge className="shrink-0 text-amber-400" style={{ width: iconPx, height: iconPx }} />
              <div className="flex items-baseline gap-1 font-mono tabular-nums">
                <span className="font-bold leading-none text-amber-300" style={{ fontSize: `${numPx}px` }}>
                  {liveCadence ?? '--'}
                </span>
                <span className="text-slate-400" style={{ fontSize: `${unitPx}px` }}>rpm</span>
              </div>
            </div>

            <div className="w-px bg-slate-800" style={{ height: `${Math.round(barPx * 0.78)}px` }} />

            {/* Speed */}
            <div className="flex items-center gap-1.5" title="速度">
              <Activity className="shrink-0 text-sky-400" style={{ width: iconPx, height: iconPx }} />
              <div className="flex items-baseline gap-1 font-mono tabular-nums">
                <span className="font-bold leading-none text-sky-300" style={{ fontSize: `${numPx}px` }}>
                  {liveSpeedKph != null ? liveSpeedKph.toFixed(1) : '--'}
                </span>
                <span className="text-slate-400" style={{ fontSize: `${unitPx}px` }}>km/h</span>
              </div>
            </div>

            <div className="hidden w-px bg-slate-800 xl:block" style={{ height: `${Math.round(barPx * 0.78)}px` }} />

            {/* Clock / Distance / kJ */}
            <div
              className="hidden items-center gap-3 font-mono tabular-nums text-slate-300 xl:flex"
              style={{ fontSize: `${clockPx}px` }}
            >
              <span className="font-semibold text-white" title="计时">{formatClock(elapsedSec)}</span>
              <span title="距离">{(distanceM / 1000).toFixed(1)} km</span>
              <span className="text-slate-400" title="做功">{Math.round(workKj)} kJ</span>
            </div>

            {/* Active Workout Interval Pill */}
            {activeStepInfo && (
              <div className="hidden items-center gap-2 rounded-lg border border-[#FC4C02]/35 bg-[#FC4C02]/10 px-2.5 py-1 text-[11px] 2xl:flex">
                <span className="font-semibold text-[#FC4C02]">
                  {activeStepInfo.index}/{activeStepInfo.total}
                </span>
                <span className="max-w-[140px] truncate text-slate-200">{activeStepInfo.cue}</span>
                <span className="font-mono font-bold text-white">{formatClock(activeStepInfo.remainingSec)}</span>
              </div>
            )}
          </div>

          {/* Right Compact Controls */}
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={onOpenPairing}
              title="打开蓝牙设备配对中心"
              className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1.5 text-[11px] font-medium transition ${
                anySensorActive
                  ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                  : 'border-slate-700 bg-[#141923] text-slate-300 hover:border-[#FC4C02]'
              }`}
            >
              {anySensorActive ? <BluetoothConnected className="h-3.5 w-3.5" /> : <Bluetooth className="h-3.5 w-3.5" />}
              <span className="hidden sm:inline">{anySensorActive ? '已连' : '蓝牙'}</span>
            </button>

            <button
              type="button"
              onClick={onToggleDemo}
              title="切换模拟数据体验"
              className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1.5 text-[11px] transition ${
                demoMode
                  ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                  : 'border-slate-700 bg-[#141923] text-slate-400 hover:text-white'
              }`}
            >
              <FlaskConical className="h-3.5 w-3.5" />
            </button>

            {sessionState === 'running' ? (
              <button
                type="button"
                onClick={onPause}
                className="inline-flex items-center gap-1 rounded-lg bg-amber-500 px-2.5 py-1.5 text-[11px] font-semibold text-white hover:bg-amber-600"
              >
                <Pause className="h-3 w-3" /> 暂停
              </button>
            ) : (
              <button
                type="button"
                onClick={onStartResume}
                className="inline-flex items-center gap-1 rounded-lg bg-[#FC4C02] px-2.5 py-1.5 text-[11px] font-semibold text-white hover:bg-[#E34402]"
              >
                <Play className="h-3 w-3 fill-current" /> {sessionState === 'paused' ? '继续' : '开始'}
              </button>
            )}

            {sessionState !== 'idle' && (
              <>
                <button
                  type="button"
                  disabled={saving || !canSave}
                  onClick={onSave}
                  title="结束训练并保存到本地数据库"
                  className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-2 py-1.5 text-[11px] font-semibold text-white hover:bg-emerald-700 disabled:opacity-40"
                >
                  <Square className="h-2.5 w-2.5 fill-current" /> 入库
                </button>
                <button
                  type="button"
                  onClick={onReset}
                  title="清零"
                  className="rounded-lg border border-slate-700 p-1.5 text-slate-400 hover:border-rose-400 hover:text-rose-400"
                >
                  <RotateCcw className="h-3 w-3" />
                </button>
              </>
            )}

            <button
              type="button"
              onClick={() => setShowAddressBar((v) => !v)}
              title={showAddressBar ? '隐藏视频地址栏（纯净观影）' : '显示视频地址栏'}
              className="rounded-lg border border-slate-700 bg-[#141923] p-1.5 text-slate-300 hover:text-white"
            >
              {showAddressBar ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
            </button>

            <button
              type="button"
              onClick={() => setFullscreen((v) => !v)}
              title={fullscreen ? '退出全屏追剧 (Esc)' : '全屏追剧模式'}
              className="rounded-lg border border-slate-700 bg-[#141923] p-1.5 text-slate-300 hover:border-[#FC4C02] hover:text-white"
            >
              {fullscreen ? <Minimize2 className="h-3.5 w-3.5" /> : <Maximize2 className="h-3.5 w-3.5" />}
            </button>

            {fullscreen && (
              <button
                type="button"
                onClick={() => {
                  setFullscreen(false)
                  onExitCinema()
                }}
                className="rounded-lg border border-slate-700 px-2 py-1.5 text-[11px] text-slate-300 hover:text-white"
              >
                驾驶舱
              </button>
            )}
          </div>
        </div>

        {/* Ultra-thin workout progress hairline along bottom edge of HUD */}
        {activeStepInfo && (
          <div className="absolute bottom-0 left-0 right-0 h-[3px] bg-slate-800">
            <div
              className="h-full bg-[#FC4C02] transition-all duration-500"
              style={{ width: `${activeStepInfo.progressPct}%` }}
            />
          </div>
        )}
      </div>

      {/* Vertical Drag-to-Resize Handle (drag up/down to scale HUD card, double-click to reset) */}
      <div
        role="separator"
        aria-orientation="horizontal"
        onMouseDown={startResizeHud}
        onDoubleClick={resetHudHeight}
        title="上下拖动调整数据栏大小 · 双击恢复默认"
        className={`group flex h-2 shrink-0 cursor-row-resize items-center justify-center border-b border-slate-800/90 transition-colors ${
          resizing ? 'bg-[#FC4C02]/15' : 'bg-[#0d1118] hover:bg-slate-800/40'
        }`}
      >
        <span
          className={`h-[3px] w-10 rounded-full transition-colors ${
            resizing ? 'bg-[#FC4C02]' : 'bg-slate-700/80 group-hover:bg-[#FC4C02]'
          }`}
        />
      </div>

      {/* Collapsible Video Site Bar */}
      {showAddressBar && (
        <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-slate-800/80 bg-[#11151e] px-3 py-2 text-xs">
          <div className="flex flex-wrap items-center gap-1">
            {VIDEO_PRESETS.map((site) => {
              const active = activeUrl.startsWith(site.url)
              return (
                <button
                  key={site.id}
                  type="button"
                  onClick={() => navigateTo(site.url)}
                  className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-medium transition ${
                    active
                      ? 'bg-slate-700 text-white ring-1 ring-white/20'
                      : 'bg-[#171d29] text-slate-300 hover:bg-slate-800 hover:text-white'
                  }`}
                >
                  <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: site.color }} />
                  {site.label}
                </button>
              )
            })}
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault()
              navigateTo(urlInput)
            }}
            className="flex min-w-[220px] flex-1 items-center gap-1.5"
          >
            <div className="relative flex-1">
              <Globe className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-500" />
              <input
                type="text"
                value={urlInput}
                onChange={(e) => setUrlInput(e.target.value)}
                placeholder="输入视频网站网址，或直接粘贴 B站 BV / YouTube 视频链接回车..."
                className="w-full rounded-lg border border-slate-700/80 bg-[#090b10] py-1.5 pl-8 pr-3 font-mono text-[11px] text-slate-100 placeholder:text-slate-500 focus:border-[#FC4C02] focus:outline-none"
              />
            </div>
            <button
              type="submit"
              className="rounded-lg bg-slate-800 px-3 py-1.5 text-[11px] font-medium text-white hover:bg-slate-700"
            >
              前往
            </button>
            <a
              href={activeUrl}
              target="_blank"
              rel="noreferrer"
              title="在外部浏览器打开"
              className="rounded-lg border border-slate-700/80 p-1.5 text-slate-400 hover:text-white"
            >
              <ExternalLink className="h-3.5 w-3.5" />
            </a>
          </form>
        </div>
      )}

      {/* Main Merged Video Viewport */}
      <div className="relative min-h-0 flex-1 bg-black">
        {/* Transparent drag shield prevents webview/iframe from swallowing pointer events during resize */}
        {resizing && <div className="absolute inset-0 z-50 cursor-row-resize" />}
        {isDesktop ? (
          /* Electron native webview: full Chrome engine, supports Bilibili/YouTube/iQiyi/Tencent login & 4K playback */
          <webview
            src={activeUrl}
            partition="persist:labolab-media"
            allowpopups={true as any}
            style={{ width: '100%', height: '100%', display: 'flex' }}
          />
        ) : webResolved.embeddable ? (
          <iframe
            key={webResolved.url}
            src={webResolved.url}
            title="LABOLAB 骑行追剧播放器"
            allow="autoplay; fullscreen; encrypted-media; picture-in-picture"
            allowFullScreen
            className="h-full w-full border-0 bg-black"
          />
        ) : (
          <div className="flex h-full flex-col items-center justify-center gap-4 bg-[#0b0e14] p-8 text-center">
            <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-[#FC4C02]/15 text-[#FC4C02]">
              <Tv className="h-6 w-6" />
            </div>
            <div className="max-w-sm space-y-1">
              <h3 className="text-sm font-semibold text-white">桌面端支持直开全站 · 网页端请粘贴 B站/YouTube 视频链接</h3>
            </div>
            <div className="flex flex-wrap items-center justify-center gap-2">
              <button
                type="button"
                onClick={() => navigateTo(DEFAULT_WEB_DEMO_URL)}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#FC4C02] px-4 py-2 text-xs font-semibold text-white hover:bg-[#E34402]"
              >
                <Play className="h-3.5 w-3.5 fill-current" /> 演示播放器
              </button>
              <a
                href={activeUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 px-4 py-2 text-xs text-slate-200 hover:border-slate-500"
              >
                <ExternalLink className="h-3.5 w-3.5" /> 外部打开
              </a>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
