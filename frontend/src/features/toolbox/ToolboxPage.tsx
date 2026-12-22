import { useMemo, useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useNavigate } from 'react-router-dom'
import {
  Cog,
  Gauge,
  Mountain,
  Droplets,
  Stethoscope,
  Route,
  Upload,
  CheckCircle2,
  AlertTriangle,
  Info,
  XCircle,
  ArrowUp,
  ArrowDown,
  Trash2,
  Download,
  Database,
  Eye,
} from 'lucide-react'
import { api } from '@/lib/api'
import { formatDuration } from '@/lib/format'
import { CompositeRouteMap, type CompositeRouteItem } from '@/features/geo/CompositeRouteMap'

type ToolTab = 'gearing' | 'tire' | 'climb' | 'nutrition' | 'fitdoctor' | 'routecombine'

const DRIVETRAIN_PRESETS = [
  { id: 'sh12-5236', label: 'Shimano 12s · 52/36 × 11-34', rings: [52, 36], cogs: [11, 12, 13, 14, 15, 17, 19, 21, 24, 27, 30, 34] },
  { id: 'sh12-5034', label: 'Shimano 12s · 50/34 × 11-30', rings: [50, 34], cogs: [11, 12, 13, 14, 15, 16, 17, 19, 21, 24, 27, 30] },
  { id: 'sh12-5440', label: 'Pro 12s · 54/40 × 11-34', rings: [54, 40], cogs: [11, 12, 13, 14, 15, 17, 19, 21, 24, 27, 30, 34] },
  { id: 'sram-4835', label: 'SRAM AXS · 48/35 × 10-33', rings: [48, 35], cogs: [10, 11, 12, 13, 14, 15, 17, 19, 21, 24, 28, 33] },
  { id: 'gravel-1x', label: 'Gravel 1x · 42 × 10-44', rings: [42], cogs: [10, 11, 13, 15, 17, 19, 21, 24, 28, 32, 38, 44] },
]

const TIRE_CIRC_MM: Record<string, { label: string; circ: number }> = {
  '25c': { label: '700×25c (2105mm)', circ: 2105 },
  '28c': { label: '700×28c (2136mm)', circ: 2136 },
  '30c': { label: '700×30c (2146mm)', circ: 2146 },
  '32c': { label: '700×32c (2155mm)', circ: 2155 },
  '40c': { label: '700×40c (2200mm)', circ: 2200 },
}

const SURFACE_FACTORS = [
  { id: 'track', label: '木质赛道 / 极平整柏油', factor: 1.05 },
  { id: 'smooth', label: '新铺良好柏油路', factor: 1.0 },
  { id: 'worn', label: '常见磨损柏油路', factor: 0.94 },
  { id: 'rough', label: '粗糙破损路面 / 水泥路', factor: 0.87 },
  { id: 'gravel', label: '压实砾石 / 鹅卵石', factor: 0.78 },
]

/** Solve cubic cycling physics equation for steady speed v (m/s) given power P (W) */
function solveSpeedMps(
  powerW: number,
  massKg: number,
  gradePct: number,
  cda: number,
  crr: number,
  rho: number,
  windMps: number,
  drivetrainEff = 0.975
): number {
  const pWheel = Math.max(1, powerW * drivetrainEff)
  const theta = Math.atan(gradePct / 100)
  const fGrav = massKg * 9.80665 * Math.sin(theta)
  const fRoll = massKg * 9.80665 * crr * Math.cos(theta)
  let lo = 0.2
  let hi = 30.0
  for (let i = 0; i < 45; i++) {
    const mid = (lo + hi) * 0.5
    const vAir = mid + windMps
    const fAero = 0.5 * rho * cda * vAir * Math.abs(vAir)
    const pReq = (fGrav + fRoll + fAero) * mid
    if (pReq < pWheel) lo = mid
    else hi = mid
  }
  return (lo + hi) * 0.5
}

export function ToolboxPage() {
  const navigate = useNavigate()
  const qc = useQueryClient()
  const [tab, setTab] = useState<ToolTab>('gearing')

  const { data: profiles } = useQuery({
    queryKey: ['profiles'],
    queryFn: () => api.listProfiles(),
  })
  const latestProfile = profiles && profiles.length > 0 ? profiles[0] : null
  const defaultRiderKg = Number(latestProfile?.weight_kg || 68)
  const defaultFtp = Number(latestProfile?.ftp || 250)

  // 1. Gear Ratio State
  const [presetId, setPresetId] = useState('sh12-5236')
  const [tireSize, setTireSize] = useState('28c')
  const [cadence, setCadence] = useState(90)
  const activePreset = DRIVETRAIN_PRESETS.find((p) => p.id === presetId) || DRIVETRAIN_PRESETS[0]
  const circMm = TIRE_CIRC_MM[tireSize]?.circ || 2136

  // 2. Tire Pressure State (Silca / SRAM AXS model)
  const [tpRiderKg, setTpRiderKg] = useState(defaultRiderKg)
  const [tpBikeKg, setTpBikeKg] = useState(7.5)
  const [tpWidthMm, setTpWidthMm] = useState(28)
  const [tpRimMm, setTpRimMm] = useState(21)
  const [tpSetup, setTpSetup] = useState<'tubeless' | 'tpu' | 'butyl'>('tubeless')
  const [tpSurface, setTpSurface] = useState('worn')
  const [tpWet, setTpWet] = useState(false)
  const [tpHookless, setTpHookless] = useState(false)

  const tireResult = useMemo(() => {
    const totalKg = Math.max(40, tpRiderKg + tpBikeKg)
    const effectiveWidth = tpWidthMm + (tpRimMm - 19) * 0.35
    // Silca-inspired empirical base pressure in PSI for 28mm @ 75kg = ~74 PSI rear
    const baseRearPsi = (totalKg / 75) * 74 * Math.pow(28 / Math.max(20, effectiveWidth), 1.55)
    const surf = SURFACE_FACTORS.find((s) => s.id === tpSurface)?.factor ?? 0.94
    const setupMult = tpSetup === 'tubeless' ? 0.94 : tpSetup === 'tpu' ? 0.98 : 1.03
    const wetMult = tpWet ? 0.93 : 1.0
    let rearPsi = baseRearPsi * surf * setupMult * wetMult
    let frontPsi = rearPsi * 0.935 // 48/52 road weight split
    const maxCap = tpHookless ? 72.5 : 115
    const hooklessClamped = tpHookless && rearPsi > 72.5
    rearPsi = Math.max(28, Math.min(maxCap, rearPsi))
    frontPsi = Math.max(26, Math.min(maxCap, frontPsi))
    return {
      frontPsi: Math.round(frontPsi),
      rearPsi: Math.round(rearPsi),
      frontBar: (frontPsi / 14.5038).toFixed(2),
      rearBar: (rearPsi / 14.5038).toFixed(2),
      hooklessClamped,
    }
  }, [tpRiderKg, tpBikeKg, tpWidthMm, tpRimMm, tpSetup, tpSurface, tpWet, tpHookless])

  // 3. Climb Power Simulator State
  const [clRiderKg, setClRiderKg] = useState(defaultRiderKg)
  const [clBikeKg, setClBikeKg] = useState(7.5)
  const [clDistKm, setClDistKm] = useState(8.5)
  const [clGradePct, setClGradePct] = useState(6.8)
  const [clPowerW, setClPowerW] = useState(Math.round(defaultFtp * 0.95))
  const [clAltM, setClAltM] = useState(400)
  const [clWindKph, setClWindKph] = useState(0)
  const [clCda, setClCda] = useState(0.34)
  const [clCrr, setClCrr] = useState(0.004)

  const climbResult = useMemo(() => {
    const totalKg = Math.max(40, clRiderKg + clBikeKg)
    const rho = 1.225 * Math.exp(-clAltM / 8500)
    const windMps = clWindKph / 3.6
    const vMps = solveSpeedMps(clPowerW, totalKg, clGradePct, clCda, clCrr, rho, windMps)
    const speedKph = vMps * 3.6
    const timeSec = Math.round((clDistKm * 1000) / Math.max(0.1, vMps))
    const elevGainM = Math.round(clDistKm * 1000 * (clGradePct / 100))
    const vam = Math.round((elevGainM / Math.max(1, timeSec)) * 3600)
    const wpkg = (clPowerW / Math.max(35, clRiderKg)).toFixed(2)

    const theta = Math.atan(clGradePct / 100)
    const pGrav = totalKg * 9.80665 * Math.sin(theta) * vMps
    const pRoll = totalKg * 9.80665 * clCrr * Math.cos(theta) * vMps
    const pAero = 0.5 * rho * clCda * Math.pow(vMps + windMps, 2) * vMps
    const pSum = Math.max(1, pGrav + pRoll + pAero)

    const deltas = [-20, -10, 0, +10, +20, +40].map((d) => {
      const pw = Math.max(80, clPowerW + d)
      const vm = solveSpeedMps(pw, totalKg, clGradePct, clCda, clCrr, rho, windMps)
      const ts = Math.round((clDistKm * 1000) / Math.max(0.1, vm))
      return {
        deltaW: d,
        watts: pw,
        wpkg: (pw / Math.max(35, clRiderKg)).toFixed(2),
        speedKph: (vm * 3.6).toFixed(1),
        timeSec: ts,
        savedSec: timeSec - ts,
      }
    })

    return {
      speedKph: speedKph.toFixed(1),
      timeSec,
      elevGainM,
      vam,
      wpkg,
      pctGrav: Math.round((pGrav / pSum) * 100),
      pctRoll: Math.round((pRoll / pSum) * 100),
      pctAero: Math.max(0, 100 - Math.round((pGrav / pSum) * 100) - Math.round((pRoll / pSum) * 100)),
      deltas,
    }
  }, [clRiderKg, clBikeKg, clDistKm, clGradePct, clPowerW, clAltM, clWindKph, clCda, clCrr])

  // 4. Nutrition & Hydration Planner State
  const [nuHours, setNuHours] = useState(3.0)
  const [nuIntensity, setNuIntensity] = useState<'z2' | 'tempo' | 'race'>('tempo')
  const [nuTemp, setNuTemp] = useState<'cool' | 'mild' | 'hot' | 'extreme'>('mild')
  const [nuSweat, setNuSweat] = useState<'low' | 'mid' | 'high'>('mid')

  const nutritionResult = useMemo(() => {
    const carbPerHr =
      nuHours <= 1.0
        ? nuIntensity === 'race' ? 45 : 30
        : nuIntensity === 'z2'
        ? 55
        : nuIntensity === 'tempo'
        ? 75
        : 95
    const totalCarbs = Math.round(carbPerHr * nuHours)
    const baseFluidMl = nuTemp === 'cool' ? 450 : nuTemp === 'mild' ? 620 : nuTemp === 'hot' ? 820 : 1000
    const sweatMult = nuSweat === 'low' ? 0.85 : nuSweat === 'high' ? 1.2 : 1.0
    const fluidPerHr = Math.round(baseFluidMl * sweatMult)
    const totalFluidMl = Math.round(fluidPerHr * nuHours)
    const sodiumPerHr = Math.round((nuSweat === 'low' ? 450 : nuSweat === 'high' ? 950 : 700) * (nuTemp === 'hot' || nuTemp === 'extreme' ? 1.2 : 1.0))
    const totalSodiumMg = Math.round(sodiumPerHr * nuHours)

    // Practical packing suggestion (650mL bottle with 30g mix + 25g gels + 250mg salt caps)
    const bottles = Math.max(1, Math.round(totalFluidMl / 650))
    const carbsFromDrink = Math.min(totalCarbs, bottles * 30)
    const gelsNeeded = Math.max(0, Math.ceil((totalCarbs - carbsFromDrink) / 25))
    const saltCaps = Math.max(0, Math.round((totalSodiumMg - bottles * 300) / 250))

    return {
      carbPerHr,
      totalCarbs,
      fluidPerHr,
      totalFluidMl,
      sodiumPerHr,
      totalSodiumMg,
      bottles,
      gelsNeeded,
      saltCaps,
    }
  }, [nuHours, nuIntensity, nuTemp, nuSweat])

  // 5. FIT Doctor State
  const fitInputRef = useRef<HTMLInputElement>(null)
  const fitDoctorMut = useMutation({
    mutationFn: (file: File) => api.inspectFitFile(file),
  })

  // 6. Route Combiner State (GOTOES / gpx.studio inspired)
  const routeInputRef = useRef<HTMLInputElement>(null)
  const [routeFiles, setRouteFiles] = useState<File[]>([])
  const [routeTitle, setRouteTitle] = useState('多段整合骑行路线')
  const [routeMode, setRouteMode] = useState<'stitch_continuous' | 'preserve_time'>('stitch_continuous')
  const [routePreview, setRoutePreview] = useState<any | null>(null)
  const [routeMsg, setRouteMsg] = useState<{ text: string; ok: boolean } | null>(null)

  const routePreviewMut = useMutation({
    mutationFn: () => api.combineRoutes(routeFiles, { title: routeTitle, mode: routeMode, action: 'preview' }),
    onSuccess: (res) => {
      setRoutePreview(res)
      setRouteMsg({ text: `已生成 ${res.segment_count} 段轨迹预览：共 ${res.summary.distance_km} km / +${res.summary.elevation_gain_m} m`, ok: true })
    },
    onError: (e: any) => setRouteMsg({ text: `预览失败：${e?.message}`, ok: false }),
  })

  const routeExportMut = useMutation({
    mutationFn: () => api.combineRoutes(routeFiles, { title: routeTitle, mode: routeMode, action: 'export_gpx' }),
    onSuccess: (blob: Blob) => {
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = `${routeTitle.trim() || 'combined_route'}.gpx`
      document.body.appendChild(a)
      a.click()
      a.remove()
      URL.revokeObjectURL(url)
      setRouteMsg({ text: '已导出 Strava 兼容 GPX 文件（含心率/踏频/功率扩展）', ok: true })
    },
    onError: (e: any) => setRouteMsg({ text: `导出失败：${e?.message}`, ok: false }),
  })

  const routeIngestMut = useMutation({
    mutationFn: () => api.combineRoutes(routeFiles, { title: routeTitle, mode: routeMode, action: 'ingest' }),
    onSuccess: (res) => {
      qc.invalidateQueries({ queryKey: ['activities'] })
      qc.invalidateQueries({ queryKey: ['geo-routes'] })
      qc.invalidateQueries({ queryKey: ['overview'] })
      setRouteMsg({ text: `已整合入库「${res.title}」（${res.distance_km} km），即将跳转详情页...`, ok: true })
      setTimeout(() => navigate(`/data/${res.activity_id}`), 900)
    },
    onError: (e: any) => setRouteMsg({ text: `入库失败：${e?.message}`, ok: false }),
  })

  const previewMapRoutes = useMemo<CompositeRouteItem[]>(() => {
    if (!routePreview?.segments?.length) return []
    return routePreview.segments
      .filter((s: any) => Array.isArray(s.polyline) && s.polyline.length >= 2)
      .map((s: any, idx: number) => ({
        id: idx + 1,
        title: s.filename,
        date: String(s.start_time || '').slice(0, 10),
        distance_m: (s.distance_km || 0) * 1000,
        elevation_gain_m: 0,
        points: s.polyline.map(([lng, lat]: [number, number]) => [lat, lng] as [number, number]),
      }))
  }, [routePreview])

  const moveRouteFile = (idx: number, dir: -1 | 1) => {
    setRouteFiles((prev) => {
      const next = [...prev]
      const target = idx + dir
      if (target < 0 || target >= next.length) return prev
      ;[next[idx], next[target]] = [next[target], next[idx]]
      return next
    })
  }

  return (
    <div className="w-full space-y-5 p-5">
      {/* Top 5-Tool Segmented Bar */}
      <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-slate-800/80 bg-[#0f131b] p-2">
        {(
          [
            { id: 'gearing', label: '齿比速度矩阵', icon: Cog },
            { id: 'tire', label: 'Silca 级胎压推荐', icon: Gauge },
            { id: 'climb', label: '爬坡功率模拟器', icon: Mountain },
            { id: 'nutrition', label: '碳水与补给规划', icon: Droplets },
            { id: 'routecombine', label: '路线整合拼接', icon: Route },
            { id: 'fitdoctor', label: 'FIT 文件诊断修复', icon: Stethoscope },
          ] as const
        ).map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            type="button"
            onClick={() => setTab(id)}
            className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-medium transition ${
              tab === id
                ? 'bg-[#FC4C02] text-white shadow-sm'
                : 'text-slate-400 hover:bg-slate-800/40 hover:text-white'
            }`}
          >
            <Icon className="h-3.5 w-3.5" />
            {label}
          </button>
        ))}
      </div>

      {/* TOOL 1: Gear Ratio & Speed Matrix */}
      {tab === 'gearing' && (
        <div className="space-y-4 rounded-2xl border border-slate-800/80 bg-[#0f131b] p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2.5">
              <select
                value={presetId}
                onChange={(e) => setPresetId(e.target.value)}
                className="rounded-lg border border-slate-700/80 bg-[#090b10] px-3 py-1.5 text-xs text-white focus:border-[#FC4C02] focus:outline-none"
              >
                {DRIVETRAIN_PRESETS.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.label}
                  </option>
                ))}
              </select>
              <select
                value={tireSize}
                onChange={(e) => setTireSize(e.target.value)}
                className="rounded-lg border border-slate-700/80 bg-[#090b10] px-3 py-1.5 text-xs text-white focus:border-[#FC4C02] focus:outline-none"
              >
                {Object.entries(TIRE_CIRC_MM).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v.label}
                  </option>
                ))}
              </select>
            </div>
            <label className="inline-flex items-center gap-2.5 text-xs text-slate-400">
              <span>目标踏频</span>
              <input
                type="range"
                min={60}
                max={120}
                step={5}
                value={cadence}
                onChange={(e) => setCadence(Number(e.target.value))}
                className="w-32 accent-[#FC4C02]"
              />
              <span className="w-16 font-mono text-sm font-bold text-[#FC4C02]">{cadence} rpm</span>
            </label>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-center font-mono text-xs tabular-nums">
              <thead>
                <tr className="border-b border-slate-800 text-[11px] text-slate-400">
                  <th className="px-3 py-2 text-left font-sans">牙盘 \ 飞轮</th>
                  {activePreset.cogs.map((cog) => (
                    <th key={cog} className="px-2 py-2">
                      {cog}T
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60">
                {activePreset.rings.map((ring, rIdx) => (
                  <tr key={ring}>
                    <td className="px-3 py-3 text-left font-bold text-white">{ring}T</td>
                    {activePreset.cogs.map((cog, cIdx) => {
                      const ratio = ring / cog
                      const speedKph = (ratio * (circMm / 1000) * cadence * 60) / 1000
                      const devM = ratio * (circMm / 1000)
                      // Flag extreme cross-chaining on 2x setups
                      const isCross =
                        activePreset.rings.length === 2 &&
                        ((rIdx === 0 && cIdx >= activePreset.cogs.length - 2) ||
                          (rIdx === 1 && cIdx <= 1))
                      return (
                        <td
                          key={cog}
                          title={`齿比 ${ratio.toFixed(2)} · 每圈行进 ${devM.toFixed(2)}m${isCross ? '（极端斜链，建议换盘）' : ''}`}
                          className={`px-2 py-2.5 ${isCross ? 'bg-amber-500/10' : ''}`}
                        >
                          <div className={`text-sm font-bold ${isCross ? 'text-amber-500' : 'text-white'}`}>
                            {speedKph.toFixed(1)}
                          </div>
                          <div className="text-[10px] text-slate-400">{ratio.toFixed(2)}x</div>
                        </td>
                      )
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="flex items-center justify-between text-[11px] text-slate-400">
            <span>单元格主数值为 {cadence} rpm 时的巡航速度 (km/h)，下方为传动齿比。</span>
            <span className="text-amber-500">浅琥珀色格：2x 极端交叉斜链档位，建议切换大小盘。</span>
          </div>
        </div>
      )}

      {/* TOOL 2: Pro Tire Pressure Calculator */}
      {tab === 'tire' && (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
          <div className="space-y-4 rounded-2xl border border-slate-800/80 bg-[#0f131b] p-5 lg:col-span-7">
            <div className="grid grid-cols-2 gap-3 text-xs sm:grid-cols-3">
              <label className="block">
                <span className="text-slate-400">车手体重 (kg)</span>
                <input
                  type="number"
                  value={tpRiderKg}
                  onChange={(e) => setTpRiderKg(Number(e.target.value))}
                  className="mt-1 w-full rounded-lg border border-slate-700/80 bg-[#090b10] px-3 py-2 font-mono text-white"
                />
              </label>
              <label className="block">
                <span className="text-slate-400">整车+水壶 (kg)</span>
                <input
                  type="number"
                  step="0.5"
                  value={tpBikeKg}
                  onChange={(e) => setTpBikeKg(Number(e.target.value))}
                  className="mt-1 w-full rounded-lg border border-slate-700/80 bg-[#090b10] px-3 py-2 font-mono text-white"
                />
              </label>
              <label className="block">
                <span className="text-slate-400">外胎实测宽度 (mm)</span>
                <input
                  type="number"
                  value={tpWidthMm}
                  onChange={(e) => setTpWidthMm(Number(e.target.value))}
                  className="mt-1 w-full rounded-lg border border-slate-700/80 bg-[#090b10] px-3 py-2 font-mono text-white"
                />
              </label>
              <label className="block">
                <span className="text-slate-400">轮圈内宽 (mm)</span>
                <input
                  type="number"
                  value={tpRimMm}
                  onChange={(e) => setTpRimMm(Number(e.target.value))}
                  className="mt-1 w-full rounded-lg border border-slate-700/80 bg-[#090b10] px-3 py-2 font-mono text-white"
                />
              </label>
              <label className="block">
                <span className="text-slate-400">内胎 / 真空系统</span>
                <select
                  value={tpSetup}
                  onChange={(e) => setTpSetup(e.target.value as any)}
                  className="mt-1 w-full rounded-lg border border-slate-700/80 bg-[#090b10] px-3 py-2 text-white"
                >
                  <option value="tubeless">真空胎 (Tubeless)</option>
                  <option value="tpu">乳胶 / TPU 超轻内胎</option>
                  <option value="butyl">普通丁基橡胶内胎</option>
                </select>
              </label>
              <label className="block">
                <span className="text-slate-400">路面状况</span>
                <select
                  value={tpSurface}
                  onChange={(e) => setTpSurface(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-700/80 bg-[#090b10] px-3 py-2 text-white"
                >
                  {SURFACE_FACTORS.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.label}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <div className="flex flex-wrap items-center gap-4 pt-1 text-xs text-slate-300">
              <label className="inline-flex cursor-pointer items-center gap-2">
                <input type="checkbox" checked={tpWet} onChange={(e) => setTpWet(e.target.checked)} className="accent-[#FC4C02]" />
                雨天 / 湿滑路面（自动降压增抓地）
              </label>
              <label className="inline-flex cursor-pointer items-center gap-2">
                <input type="checkbox" checked={tpHookless} onChange={(e) => setTpHookless(e.target.checked)} className="accent-[#FC4C02]" />
                无钩轮圈 Hookless（强制 72.5 PSI 安全上限）
              </label>
            </div>
          </div>

          <div className="flex flex-col justify-between rounded-2xl border border-slate-800/80 bg-[#0f131b] p-5 lg:col-span-5">
            <div className="grid grid-cols-2 gap-3">
              <div className="rounded-xl border border-slate-800 bg-[#141923] p-4 text-center">
                <div className="text-xs text-slate-400">前轮推荐胎压 (48%)</div>
                <div className="mt-2 font-mono text-4xl font-bold text-[#FC4C02]">{tireResult.frontPsi}</div>
                <div className="mt-1 font-mono text-xs text-slate-400">PSI · {tireResult.frontBar} Bar</div>
              </div>
              <div className="rounded-xl border border-slate-800 bg-[#141923] p-4 text-center">
                <div className="text-xs text-slate-400">后轮推荐胎压 (52%)</div>
                <div className="mt-2 font-mono text-4xl font-bold text-white">{tireResult.rearPsi}</div>
                <div className="mt-1 font-mono text-xs text-slate-400">PSI · {tireResult.rearBar} Bar</div>
              </div>
            </div>
            {tireResult.hooklessClamped && (
              <div className="mt-3 flex items-center gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-500">
                <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                已触发 Hookless 无钩圈 72.5 PSI (5.0 Bar) 安全限压，建议换装更宽外胎。
              </div>
            )}
            <p className="mt-3 text-[11px] leading-relaxed text-slate-400">
              基于 Silca 断点阻力模型与 48/52 公路前后配重计算：过高胎压会在粗糙路面上引发高频弹跳反而增加滚阻。
            </p>
          </div>
        </div>
      )}

      {/* TOOL 3: Climbing Power & Time Simulator */}
      {tab === 'climb' && (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
          <div className="space-y-4 rounded-2xl border border-slate-800/80 bg-[#0f131b] p-5 lg:col-span-5">
            <div className="grid grid-cols-2 gap-3 text-xs">
              <label className="block">
                <span className="text-slate-400">车手体重 (kg)</span>
                <input type="number" value={clRiderKg} onChange={(e) => setClRiderKg(Number(e.target.value))} className="mt-1 w-full rounded-lg border border-slate-700/80 bg-[#090b10] px-3 py-1.5 font-mono text-white" />
              </label>
              <label className="block">
                <span className="text-slate-400">整车重量 (kg)</span>
                <input type="number" step="0.5" value={clBikeKg} onChange={(e) => setClBikeKg(Number(e.target.value))} className="mt-1 w-full rounded-lg border border-slate-700/80 bg-[#090b10] px-3 py-1.5 font-mono text-white" />
              </label>
              <label className="block">
                <span className="text-slate-400">爬坡距离 (km)</span>
                <input type="number" step="0.5" value={clDistKm} onChange={(e) => setClDistKm(Number(e.target.value))} className="mt-1 w-full rounded-lg border border-slate-700/80 bg-[#090b10] px-3 py-1.5 font-mono text-white" />
              </label>
              <label className="block">
                <span className="text-slate-400">平均坡度 (%)</span>
                <input type="number" step="0.2" value={clGradePct} onChange={(e) => setClGradePct(Number(e.target.value))} className="mt-1 w-full rounded-lg border border-slate-700/80 bg-[#090b10] px-3 py-1.5 font-mono text-white" />
              </label>
              <label className="block">
                <span className="text-slate-400">目标输出功率 (W)</span>
                <input type="number" step="5" value={clPowerW} onChange={(e) => setClPowerW(Number(e.target.value))} className="mt-1 w-full rounded-lg border border-slate-700/80 bg-[#090b10] px-3 py-1.5 font-mono text-[#FC4C02] font-bold" />
              </label>
              <label className="block">
                <span className="text-slate-400">骑行姿势 (CdA)</span>
                <select value={clCda} onChange={(e) => setClCda(Number(e.target.value))} className="mt-1 w-full rounded-lg border border-slate-700/80 bg-[#090b10] px-3 py-1.5 text-white">
                  <option value={0.28}>气动下把 (0.28)</option>
                  <option value={0.34}>常规上把 (0.34)</option>
                  <option value={0.4}>摇车爬坡 (0.40)</option>
                </select>
              </label>
              <label className="block">
                <span className="text-slate-400">平均海拔 (m)</span>
                <input type="number" step="100" value={clAltM} onChange={(e) => setClAltM(Number(e.target.value))} className="mt-1 w-full rounded-lg border border-slate-700/80 bg-[#090b10] px-3 py-1.5 font-mono text-white" />
              </label>
              <label className="block">
                <span className="text-slate-400">逆风(+)/顺风(-) km/h</span>
                <input type="number" value={clWindKph} onChange={(e) => setClWindKph(Number(e.target.value))} className="mt-1 w-full rounded-lg border border-slate-700/80 bg-[#090b10] px-3 py-1.5 font-mono text-white" />
              </label>
            </div>
            <div className="flex items-center gap-1.5 text-[11px]">
              <span className="text-slate-400">快捷功率：</span>
              {[80, 90, 100, 110].map((pct) => (
                <button
                  key={pct}
                  type="button"
                  onClick={() => setClPowerW(Math.round((defaultFtp * pct) / 100))}
                  className="rounded-md border border-slate-700 px-2 py-0.5 font-mono text-slate-300 hover:border-[#FC4C02] hover:text-[#FC4C02]"
                >
                  {pct}% FTP
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-4 rounded-2xl border border-slate-800/80 bg-[#0f131b] p-5 lg:col-span-7">
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <div className="rounded-xl bg-[#141923] p-3">
                <div className="text-[11px] text-slate-400">预计爬坡用时</div>
                <div className="mt-1 font-mono text-2xl font-bold text-[#FC4C02]">{formatDuration(climbResult.timeSec)}</div>
              </div>
              <div className="rounded-xl bg-[#141923] p-3">
                <div className="text-[11px] text-slate-400">爬坡均速</div>
                <div className="mt-1 font-mono text-2xl font-bold text-white">{climbResult.speedKph} <span className="text-xs font-normal text-slate-400">kph</span></div>
              </div>
              <div className="rounded-xl bg-[#141923] p-3">
                <div className="text-[11px] text-slate-400">VAM 爬升率</div>
                <div className="mt-1 font-mono text-2xl font-bold text-emerald-400">{climbResult.vam} <span className="text-xs font-normal text-slate-400">m/h</span></div>
              </div>
              <div className="rounded-xl bg-[#141923] p-3">
                <div className="text-[11px] text-slate-400">功体比</div>
                <div className="mt-1 font-mono text-2xl font-bold text-cyan-400">{climbResult.wpkg} <span className="text-xs font-normal text-slate-400">W/kg</span></div>
              </div>
            </div>

            {/* Resistance Breakdown */}
            <div>
              <div className="mb-1.5 flex justify-between text-[11px] text-slate-400">
                <span>重力 {climbResult.pctGrav}% · 滚阻 {climbResult.pctRoll}% · 空气阻力 {climbResult.pctAero}%</span>
                <span className="font-mono">总爬升 +{climbResult.elevGainM} m</span>
              </div>
              <div className="flex h-2.5 w-full overflow-hidden rounded-full bg-slate-800">
                <div style={{ width: `${climbResult.pctGrav}%` }} className="bg-[#FC4C02]" />
                <div style={{ width: `${climbResult.pctRoll}%` }} className="bg-amber-400" />
                <div style={{ width: `${climbResult.pctAero}%` }} className="bg-sky-500" />
              </div>
            </div>

            {/* Multi-Power Delta Table */}
            <div className="overflow-x-auto">
              <table className="w-full text-right font-mono text-xs tabular-nums">
                <thead>
                  <tr className="border-b border-slate-800 text-[11px] text-slate-400">
                    <th className="py-1.5 text-left font-sans">功率方案</th>
                    <th className="py-1.5">W/kg</th>
                    <th className="py-1.5">均速</th>
                    <th className="py-1.5">预计用时</th>
                    <th className="py-1.5">相对变化</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/60">
                  {climbResult.deltas.map((row) => (
                    <tr key={row.deltaW} className={row.deltaW === 0 ? 'bg-[#FC4C02]/10 font-bold' : ''}>
                      <td className="py-1.5 text-left text-white">
                        {row.watts}W ({row.deltaW === 0 ? '当前' : row.deltaW > 0 ? `+${row.deltaW}W` : `${row.deltaW}W`})
                      </td>
                      <td className="py-1.5 text-slate-300">{row.wpkg}</td>
                      <td className="py-1.5 text-slate-300">{row.speedKph} kph</td>
                      <td className="py-1.5 text-white">{formatDuration(row.timeSec)}</td>
                      <td className={`py-1.5 ${row.savedSec > 0 ? 'text-emerald-400' : row.savedSec < 0 ? 'text-rose-400' : 'text-slate-400'}`}>
                        {row.savedSec === 0 ? '--' : row.savedSec > 0 ? `快 ${formatDuration(row.savedSec)}` : `慢 ${formatDuration(-row.savedSec)}`}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* TOOL 4: Carb & Hydration Planner */}
      {tab === 'nutrition' && (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
          <div className="space-y-4 rounded-2xl border border-slate-800/80 bg-[#0f131b] p-5 lg:col-span-5">
            <div className="space-y-3 text-xs">
              <label className="block">
                <div className="flex justify-between">
                  <span className="text-slate-400">计划骑行时长</span>
                  <span className="font-mono font-bold text-[#FC4C02]">{nuHours.toFixed(1)} 小时</span>
                </div>
                <input
                  type="range"
                  min={0.5}
                  max={8}
                  step={0.5}
                  value={nuHours}
                  onChange={(e) => setNuHours(Number(e.target.value))}
                  className="mt-2 w-full accent-[#FC4C02]"
                />
              </label>
              <label className="block">
                <span className="text-slate-400">目标训练强度</span>
                <select value={nuIntensity} onChange={(e) => setNuIntensity(e.target.value as any)} className="mt-1 w-full rounded-lg border border-slate-700/80 bg-[#090b10] px-3 py-2 text-white">
                  <option value="z2">Z2 轻松耐力 (50–60g 碳水/h)</option>
                  <option value="tempo">节奏 / 甜区爬坡 (70–80g 碳水/h)</option>
                  <option value="race">高强度团练 / 赛事 (90–100g 碳水/h)</option>
                </select>
              </label>
              <label className="block">
                <span className="text-slate-400">环境温度</span>
                <select value={nuTemp} onChange={(e) => setNuTemp(e.target.value as any)} className="mt-1 w-full rounded-lg border border-slate-700/80 bg-[#090b10] px-3 py-2 text-white">
                  <option value="cool">凉爽 (&lt;15°C)</option>
                  <option value="mild">舒适 (15–25°C)</option>
                  <option value="hot">炎热 (25–32°C)</option>
                  <option value="extreme">酷暑 (&gt;32°C)</option>
                </select>
              </label>
              <label className="block">
                <span className="text-slate-400">个人出汗率</span>
                <select value={nuSweat} onChange={(e) => setNuSweat(e.target.value as any)} className="mt-1 w-full rounded-lg border border-slate-700/80 bg-[#090b10] px-3 py-2 text-white">
                  <option value="low">偏低（不易出汗）</option>
                  <option value="mid">中等（标准出汗）</option>
                  <option value="high">偏高（盐霜明显/大汗）</option>
                </select>
              </label>
            </div>
          </div>

          <div className="space-y-4 rounded-2xl border border-slate-800/80 bg-[#0f131b] p-5 lg:col-span-7">
            <div className="grid grid-cols-3 gap-3">
              <div className="rounded-xl bg-[#141923] p-4">
                <div className="text-[11px] text-slate-400">碳水化合物目标</div>
                <div className="mt-1 font-mono text-2xl font-bold text-[#FC4C02]">{nutritionResult.totalCarbs}g</div>
                <div className="mt-0.5 font-mono text-[11px] text-slate-400">{nutritionResult.carbPerHr} g / 小时</div>
              </div>
              <div className="rounded-xl bg-[#141923] p-4">
                <div className="text-[11px] text-slate-400">总补水量</div>
                <div className="mt-1 font-mono text-2xl font-bold text-sky-400">{(nutritionResult.totalFluidMl / 1000).toFixed(2)}L</div>
                <div className="mt-0.5 font-mono text-[11px] text-slate-400">{nutritionResult.fluidPerHr} mL / 小时</div>
              </div>
              <div className="rounded-xl bg-[#141923] p-4">
                <div className="text-[11px] text-slate-400">电解质钠总量</div>
                <div className="mt-1 font-mono text-2xl font-bold text-emerald-400">{nutritionResult.totalSodiumMg}mg</div>
                <div className="mt-0.5 font-mono text-[11px] text-slate-400">{nutritionResult.sodiumPerHr} mg / 小时</div>
              </div>
            </div>

            <div className="rounded-xl border border-slate-800 bg-[#141923] p-4">
              <div className="text-xs font-semibold text-white">建议出发装包清单（实操方案）</div>
              <div className="mt-3 grid grid-cols-3 gap-3 font-mono text-xs">
                <div className="rounded-lg border border-slate-800 bg-[#0f131b] p-3">
                  <div className="font-sans text-[11px] text-slate-400">650mL 含碳水运动水壶</div>
                  <div className="mt-1 text-lg font-bold text-white">{nutritionResult.bottles} 壶</div>
                  <div className="text-[10px] text-slate-500">每壶约 30g 碳水 + 300mg 钠</div>
                </div>
                <div className="rounded-lg border border-slate-800 bg-[#0f131b] p-3">
                  <div className="font-sans text-[11px] text-slate-400">能量胶 / 软糖 (25g/支)</div>
                  <div className="mt-1 text-lg font-bold text-[#FC4C02]">{nutritionResult.gelsNeeded} 支</div>
                  <div className="text-[10px] text-slate-500">建议每 30–35 分钟补 1 支</div>
                </div>
                <div className="rounded-lg border border-slate-800 bg-[#0f131b] p-3">
                  <div className="font-sans text-[11px] text-slate-400">盐丸 (250mg 钠/颗)</div>
                  <div className="mt-1 text-lg font-bold text-emerald-400">{nutritionResult.saltCaps} 颗</div>
                  <div className="text-[10px] text-slate-500">防抽筋，随饮水吞服</div>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TOOL 6: Route Stitcher & Combiner (GOTOES / gpx.studio inspired) */}
      {tab === 'routecombine' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
            {/* Left 5 cols: Upload, Reorder, Options & Actions */}
            <div className="space-y-4 rounded-2xl border border-slate-800/80 bg-[#0f131b] p-5 lg:col-span-5">
              <div>
                <h3 className="text-sm font-semibold text-white">路线整合与多段拼接（GOTOES / gpx.studio 风格）</h3>
                <p className="mt-1 text-[11px] text-slate-400">
                  支持拖入 2–20 个 `.fit` / `.gpx` 文件，自由调整分段顺序，无缝拼接为一条完整的 Strava 兼容 GPX 或直接存入 LABOLAB。
                </p>
              </div>

              <div
                role="button"
                tabIndex={0}
                onClick={() => routeInputRef.current?.click()}
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault()
                  const added = Array.from(e.dataTransfer.files || []).filter((f) =>
                    /\.(fit|gpx)$/i.test(f.name)
                  )
                  if (added.length) {
                    setRouteFiles((prev) => [...prev, ...added].slice(0, 20))
                    setRoutePreview(null)
                  }
                }}
                className="cursor-pointer rounded-xl border border-dashed border-slate-700 bg-[#090b10] px-4 py-5 text-center transition hover:border-[#FC4C02]"
              >
                <input
                  ref={routeInputRef}
                  type="file"
                  accept=".fit,.gpx"
                  multiple
                  className="hidden"
                  onChange={(e) => {
                    const added = Array.from(e.target.files || [])
                    if (added.length) {
                      setRouteFiles((prev) => [...prev, ...added].slice(0, 20))
                      setRoutePreview(null)
                    }
                    e.target.value = ''
                  }}
                />
                <Upload className="mx-auto h-5 w-5 text-[#FC4C02]" />
                <div className="mt-1.5 text-xs font-medium text-white">点击或拖入多段 .fit / .gpx 轨迹文件</div>
                <div className="mt-0.5 text-[10px] text-slate-500">已添加 {routeFiles.length} 个文件（至少 2 个）</div>
              </div>

              {/* Segment Reorder List */}
              {routeFiles.length > 0 && (
                <div className="max-h-48 space-y-1.5 overflow-y-auto pr-1">
                  {routeFiles.map((f, idx) => (
                    <div
                      key={`${f.name}-${idx}`}
                      className="flex items-center justify-between gap-2 rounded-lg border border-slate-800 bg-[#141923] px-3 py-2 text-xs"
                    >
                      <div className="min-w-0 flex-1">
                        <span className="mr-2 font-mono text-[10px] text-[#FC4C02]">#{idx + 1}</span>
                        <span className="truncate text-slate-200">{f.name}</span>
                      </div>
                      <div className="flex shrink-0 items-center gap-1">
                        <button
                          type="button"
                          disabled={idx === 0}
                          onClick={() => moveRouteFile(idx, -1)}
                          className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-white disabled:opacity-30"
                        >
                          <ArrowUp className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={idx === routeFiles.length - 1}
                          onClick={() => moveRouteFile(idx, 1)}
                          className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-white disabled:opacity-30"
                        >
                          <ArrowDown className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setRouteFiles((prev) => prev.filter((_, i) => i !== idx))
                            setRoutePreview(null)
                          }}
                          className="rounded p-1 text-slate-400 hover:bg-rose-500/15 hover:text-rose-400"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {/* Title & Mode */}
              <div className="space-y-2.5 text-xs">
                <label className="block">
                  <span className="text-[11px] text-slate-400">整合后路线 / 活动标题</span>
                  <input
                    type="text"
                    value={routeTitle}
                    onChange={(e) => setRouteTitle(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-700/80 bg-[#090b10] px-3 py-1.5 text-white focus:border-[#FC4C02] focus:outline-none"
                  />
                </label>

                <div>
                  <span className="text-[11px] text-slate-400">时间轴拼接模式</span>
                  <div className="mt-1 grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => setRouteMode('stitch_continuous')}
                      className={`rounded-lg border px-2.5 py-2 text-left text-[11px] transition ${
                        routeMode === 'stitch_continuous'
                          ? 'border-[#FC4C02] bg-[#FC4C02]/10 text-[#FC4C02]'
                          : 'border-slate-800 bg-[#090b10] text-slate-400'
                      }`}
                    >
                      <div className="font-semibold">无缝连续拼接</div>
                      <div className="mt-0.5 text-[10px] opacity-80">自动消除段间停顿（适合拼路书）</div>
                    </button>
                    <button
                      type="button"
                      onClick={() => setRouteMode('preserve_time')}
                      className={`rounded-lg border px-2.5 py-2 text-left text-[11px] transition ${
                        routeMode === 'preserve_time'
                          ? 'border-[#FC4C02] bg-[#FC4C02]/10 text-[#FC4C02]'
                          : 'border-slate-800 bg-[#090b10] text-slate-400'
                      }`}
                    >
                      <div className="font-semibold">保留原始时间轴</div>
                      <div className="mt-0.5 text-[10px] opacity-80">按真实时间顺序合并（适合码表重启）</div>
                    </button>
                  </div>
                </div>
              </div>

              {/* Action Buttons */}
              <div className="flex flex-wrap items-center gap-2 pt-1">
                <button
                  type="button"
                  disabled={routeFiles.length < 2 || routePreviewMut.isPending}
                  onClick={() => routePreviewMut.mutate()}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 px-3 py-2 text-xs font-medium text-slate-200 transition hover:border-[#FC4C02] hover:text-[#FC4C02] disabled:opacity-40"
                >
                  <Eye className="h-3.5 w-3.5" /> {routePreviewMut.isPending ? '解析中...' : '地图预览'}
                </button>
                <button
                  type="button"
                  disabled={routeFiles.length < 2 || routeExportMut.isPending}
                  onClick={() => routeExportMut.mutate()}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-[#FC4C02] px-3.5 py-2 text-xs font-semibold text-white shadow-sm transition hover:bg-[#E34402] disabled:opacity-40"
                >
                  <Download className="h-3.5 w-3.5" /> {routeExportMut.isPending ? '生成中...' : '导出 Strava GPX'}
                </button>
                <button
                  type="button"
                  disabled={routeFiles.length < 2 || routeIngestMut.isPending}
                  onClick={() => routeIngestMut.mutate()}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3 py-2 text-xs font-semibold text-white shadow-sm transition hover:bg-emerald-700 disabled:opacity-40"
                >
                  <Database className="h-3.5 w-3.5" /> {routeIngestMut.isPending ? '入库中...' : '直接入库'}
                </button>
              </div>

              {routeMsg && (
                <div
                  className={`rounded-lg border px-3 py-2 text-xs ${
                    routeMsg.ok
                      ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-500'
                      : 'border-rose-500/40 bg-rose-500/10 text-rose-500'
                  }`}
                >
                  {routeMsg.text}
                </div>
              )}
            </div>

            {/* Right 7 cols: Live Map Preview + Combined Summary */}
            <div className="flex flex-col space-y-3 rounded-2xl border border-slate-800/80 bg-[#0f131b] p-4 lg:col-span-7">
              {routePreview?.summary && (
                <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4 font-mono text-xs">
                  <div className="rounded-xl bg-[#141923] p-2.5">
                    <div className="font-sans text-[10px] text-slate-400">整合总距离</div>
                    <div className="mt-0.5 text-base font-bold text-[#FC4C02]">{routePreview.summary.distance_km} km</div>
                  </div>
                  <div className="rounded-xl bg-[#141923] p-2.5">
                    <div className="font-sans text-[10px] text-slate-400">累计爬升</div>
                    <div className="mt-0.5 text-base font-bold text-emerald-400">+{routePreview.summary.elevation_gain_m} m</div>
                  </div>
                  <div className="rounded-xl bg-[#141923] p-2.5">
                    <div className="font-sans text-[10px] text-slate-400">总时长</div>
                    <div className="mt-0.5 text-base font-bold text-white">{formatDuration(routePreview.summary.duration_sec)}</div>
                  </div>
                  <div className="rounded-xl bg-[#141923] p-2.5">
                    <div className="font-sans text-[10px] text-slate-400">均功 / 均心率</div>
                    <div className="mt-0.5 text-base font-bold text-white">
                      {routePreview.summary.avg_power ? `${Math.round(routePreview.summary.avg_power)}W` : '--'} /{' '}
                      {routePreview.summary.avg_hr ?? '--'}
                    </div>
                  </div>
                </div>
              )}

              <div className="relative h-[380px] w-full overflow-hidden rounded-xl border border-slate-800/80">
                {previewMapRoutes.length > 0 ? (
                  <CompositeRouteMap
                    routes={previewMapRoutes}
                    mapStyle="city-nordic"
                    showLabels
                    renderMode="lines"
                    heatScheme="hot"
                    opacity={0.9}
                    selectedId={null}
                  />
                ) : (
                  <div className="flex h-full flex-col items-center justify-center bg-[#090b10] text-center text-xs text-slate-500">
                    <Route className="h-8 w-8 text-slate-600" />
                    <p className="mt-2">在左侧添加至少 2 个 .fit 或 .gpx 文件后，点击「地图预览」即可查看拼接后的完整轨迹。</p>
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TOOL 5: Real Backend FIT Doctor */}
      {tab === 'fitdoctor' && (
        <div className="space-y-4 rounded-2xl border border-slate-800/80 bg-[#0f131b] p-5">
          <div
            role="button"
            tabIndex={0}
            onClick={() => fitInputRef.current?.click()}
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault()
              const f = e.dataTransfer.files?.[0]
              if (f) fitDoctorMut.mutate(f)
            }}
            className="cursor-pointer rounded-xl border border-dashed border-slate-700 bg-[#090b10] px-6 py-8 text-center transition hover:border-[#FC4C02]"
          >
            <input
              ref={fitInputRef}
              type="file"
              accept=".fit"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0]
                if (f) fitDoctorMut.mutate(f)
                e.target.value = ''
              }}
            />
            <Upload className="mx-auto h-7 w-7 text-[#FC4C02]" />
            <div className="mt-2 text-xs font-medium text-white">
              {fitDoctorMut.isPending ? '正在深度扫描 FIT 二进制帧结构...' : '点击选择或拖入 .fit 文件进行底层健康体检'}
            </div>
            <div className="mt-1 text-[11px] text-slate-500">
              检测 CRC 完整性 · 时间戳倒流/断流 · GPS 飞点 · 功率/心率异常尖峰 · 全传感器覆盖率
            </div>
          </div>

          {fitDoctorMut.isError && (
            <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-2.5 text-xs text-rose-500">
              诊断失败：{(fitDoctorMut.error as Error)?.message}
            </div>
          )}

          {fitDoctorMut.data && (
            <div className="space-y-4">
              {/* Metadata Strip */}
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-5 font-mono text-xs">
                <div className="rounded-xl bg-[#141923] p-3">
                  <div className="font-sans text-[10px] text-slate-400">设备 / 文件大小</div>
                  <div className="mt-1 truncate font-sans font-semibold text-white">{fitDoctorMut.data.device_name}</div>
                  <div className="text-[10px] text-slate-500">{fitDoctorMut.data.file_size_kb} KB</div>
                </div>
                <div className="rounded-xl bg-[#141923] p-3">
                  <div className="font-sans text-[10px] text-slate-400">运动 / 子类型</div>
                  <div className="mt-1 font-semibold text-white">{fitDoctorMut.data.raw_sport}</div>
                  <div className="text-[10px] text-slate-500">{fitDoctorMut.data.raw_sub_sport}</div>
                </div>
                <div className="rounded-xl bg-[#141923] p-3">
                  <div className="font-sans text-[10px] text-slate-400">总时长</div>
                  <div className="mt-1 text-base font-bold text-white">{formatDuration(fitDoctorMut.data.duration_sec)}</div>
                </div>
                <div className="rounded-xl bg-[#141923] p-3">
                  <div className="font-sans text-[10px] text-slate-400">原始 / 1Hz 采样点</div>
                  <div className="mt-1 text-base font-bold text-cyan-400">
                    {fitDoctorMut.data.raw_record_count} / {fitDoctorMut.data.resampled_1hz_count}
                  </div>
                </div>
                <div className="rounded-xl bg-[#141923] p-3">
                  <div className="font-sans text-[10px] text-slate-400">CRC 校验</div>
                  <div className={`mt-1 text-base font-bold ${fitDoctorMut.data.crc_ok ? 'text-emerald-400' : 'text-amber-400'}`}>
                    {fitDoctorMut.data.crc_ok ? 'PASS' : 'WARN'}
                  </div>
                </div>
              </div>

              {/* Coverage Bars */}
              <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-6">
                {[
                  ['GPS 定位', fitDoctorMut.data.coverage.gps],
                  ['功率流', fitDoctorMut.data.coverage.power],
                  ['心率流', fitDoctorMut.data.coverage.heart_rate],
                  ['踏频流', fitDoctorMut.data.coverage.cadence],
                  ['气压海拔', fitDoctorMut.data.coverage.altitude],
                  ['环境温度', fitDoctorMut.data.coverage.temperature],
                ].map(([label, pct]) => (
                  <div key={String(label)} className="rounded-xl border border-slate-800 bg-[#141923] p-2.5">
                    <div className="flex justify-between text-[11px]">
                      <span className="text-slate-400">{label}</span>
                      <span className="font-mono font-semibold text-white">{pct}%</span>
                    </div>
                    <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
                      <div className="h-full rounded-full bg-[#FC4C02]" style={{ width: `${Number(pct)}%` }} />
                    </div>
                  </div>
                ))}
              </div>

              {/* Issues List */}
              <div className="space-y-2">
                {fitDoctorMut.data.issues.map((iss: any, idx: number) => (
                  <div
                    key={idx}
                    className={`flex items-start gap-2.5 rounded-xl border px-3.5 py-2.5 text-xs ${
                      iss.level === 'ok'
                        ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-500'
                        : iss.level === 'error'
                        ? 'border-rose-500/40 bg-rose-500/10 text-rose-500'
                        : iss.level === 'warn'
                        ? 'border-amber-500/40 bg-amber-500/10 text-amber-500'
                        : 'border-sky-500/35 bg-sky-500/10 text-sky-400'
                    }`}
                  >
                    {iss.level === 'ok' ? (
                      <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
                    ) : iss.level === 'error' ? (
                      <XCircle className="mt-0.5 h-4 w-4 shrink-0" />
                    ) : iss.level === 'warn' ? (
                      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                    ) : (
                      <Info className="mt-0.5 h-4 w-4 shrink-0" />
                    )}
                    <div>
                      <div className="font-semibold">{iss.title}</div>
                      <div className="mt-0.5 opacity-85">{iss.detail}</div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
