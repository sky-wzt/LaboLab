import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useNavigate } from 'react-router-dom'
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
  Battery,
  Radio,
  CheckCircle2,
  AlertCircle,
  FlaskConical,
  X,
} from 'lucide-react'
import { api } from '@/lib/api'
import { formatClock } from '@/lib/format'
import { EChartBox } from '@/components/EChartBox'
import {
  BLE_UUID,
  FtmsController,
  isWebBluetoothSupported,
  parseCscMeasurement,
  parseCyclingPowerMeasurement,
  parseHeartRateMeasurement,
  parseIndoorBikeData,
  readOptionalBattery,
  requestBleDevice,
  type BleDeviceLike,
  type CrankRevState,
} from './bleProtocols'

type ControlMode = 'erg' | 'resistance' | 'slope'

interface SensorSlot {
  connected: boolean
  connecting: boolean
  name: string | null
  battery: number | null
  device: BleDeviceLike | null
}

interface RecordedSample {
  elapsed_sec: number
  power: number | null
  heart_rate: number | null
  cadence: number | null
  speed_mps: number | null
  distance_m: number
}

interface ElectronBleItem {
  deviceId: string
  deviceName: string
}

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
  const qc = useQueryClient()
  const bleSupported = isWebBluetoothSupported()

  // Athlete profile (FTP & LTHR)
  const { data: profiles } = useQuery({
    queryKey: ['profiles'],
    queryFn: () => api.listProfiles(),
  })
  const { data: workouts } = useQuery({
    queryKey: ['workouts'],
    queryFn: () => api.listWorkouts(),
  })

  const latestProfile = profiles && profiles.length > 0 ? profiles[0] : null
  const ftp = Number(latestProfile?.ftp || 250)
  const lthr = Number(latestProfile?.lthr || 170)

  // Sensor slots
  const [hrSensor, setHrSensor] = useState<SensorSlot>({
    connected: false,
    connecting: false,
    name: null,
    battery: null,
    device: null,
  })
  const [trainerSensor, setTrainerSensor] = useState<SensorSlot>({
    connected: false,
    connecting: false,
    name: null,
    battery: null,
    device: null,
  })
  const [powerSensor, setPowerSensor] = useState<SensorSlot>({
    connected: false,
    connecting: false,
    name: null,
    battery: null,
    device: null,
  })

  const ftmsCtrlRef = useRef<FtmsController | null>(null)
  const cpsCrankRef = useRef<CrankRevState>({ lastRevs: null, lastEventTime: null, lastChangeAt: 0 })

  // Live telemetry refs + display state
  const [livePower, setLivePower] = useState<number | null>(null)
  const [livePower3s, setLivePower3s] = useState<number | null>(null)
  const [liveHr, setLiveHr] = useState<number | null>(null)
  const [liveCadence, setLiveCadence] = useState<number | null>(null)
  const [liveSpeedKph, setLiveSpeedKph] = useState<number>(0)
  const [use3sPower, setUse3sPower] = useState(true)
  const [powerMatch, setPowerMatch] = useState(false)

  const powerWindowRef = useRef<number[]>([])
  const latestRef = useRef({
    trainerPower: null as number | null,
    extPower: null as number | null,
    hr: null as number | null,
    cadence: null as number | null,
    speedKph: 0,
  })

  // FTMS Control state
  const [controlMode, setControlMode] = useState<ControlMode>('erg')
  const [targetWatts, setTargetWatts] = useState<number>(() => Math.round(ftp * 0.72))
  const [resistancePct, setResistancePct] = useState<number>(25)
  const [slopePct, setSlopePct] = useState<number>(1.0)
  const [intensityBias, setIntensityBias] = useState<number>(100)

  // Structured workout selection (optional)
  const [selectedWorkoutId, setSelectedWorkoutId] = useState<string>('free')
  const selectedWorkout = useMemo(
    () => (workouts || []).find((w) => String(w.id) === selectedWorkoutId) || null,
    [workouts, selectedWorkoutId]
  )

  // Demo Simulator toggle
  const [demoMode, setDemoMode] = useState(false)

  // Session recording state
  const [sessionState, setSessionState] = useState<'idle' | 'running' | 'paused'>('idle')
  const [elapsedSec, setElapsedSec] = useState(0)
  const [distanceM, setDistanceM] = useState(0)
  const [workKj, setWorkKj] = useState(0)
  const [lapCount, setLapCount] = useState(1)
  const [samples, setSamples] = useState<RecordedSample[]>([])
  const sessionStartRef = useRef<string | null>(null)
  const distanceRef = useRef(0)

  // Feedback / Errors
  const [notice, setNotice] = useState<{ text: string; type: 'ok' | 'err' } | null>(null)

  // Electron BLE device picker state
  const [electronDevices, setElectronDevices] = useState<ElectronBleItem[] | null>(null)

  useEffect(() => {
    const btApi = (window as any).labolabDesktop?.bluetooth
    if (!btApi?.onDevices) return
    return btApi.onDevices((list: ElectronBleItem[]) => {
      setElectronDevices(list)
    })
  }, [])

  const showNotice = useCallback((text: string, type: 'ok' | 'err' = 'ok') => {
    setNotice({ text, type })
    setTimeout(() => setNotice((prev) => (prev?.text === text ? null : prev)), 5000)
  }, [])

  // Push FTMS control commands when trainer is connected
  const sendFtmsCommand = useCallback(
    async (mode: ControlMode, watts: number, res: number, slope: number) => {
      const ctrl = ftmsCtrlRef.current
      if (!ctrl) return
      if (mode === 'erg') {
        const adjusted = Math.round((watts * intensityBias) / 100)
        await ctrl.setTargetPower(adjusted)
      } else if (mode === 'resistance') {
        await ctrl.setResistancePercent(res)
      } else {
        await ctrl.setSlopeGrade(slope)
      }
    },
    [intensityBias]
  )

  useEffect(() => {
    if (!trainerSensor.connected) return
    sendFtmsCommand(controlMode, targetWatts, resistancePct, slopePct)
  }, [trainerSensor.connected, controlMode, targetWatts, resistancePct, slopePct, intensityBias, sendFtmsCommand])

  // Connect Heart Rate Strap (HRS 0x180D)
  const connectHr = async () => {
    setHrSensor((prev) => ({ ...prev, connecting: true }))
    try {
      const device = await requestBleDevice({
        filters: [{ services: [BLE_UUID.HRS] }],
        optionalServices: [BLE_UUID.BATTERY],
      })
      const server = await device.gatt!.connect()
      const service = await server.getPrimaryService(BLE_UUID.HRS)
      const ch = await service.getCharacteristic(BLE_UUID.HR_MEASUREMENT)
      await ch.startNotifications()
      ch.addEventListener('characteristicvaluechanged', (ev: any) => {
        const dv: DataView | undefined = ev.target?.value
        if (!dv) return
        const parsed = parseHeartRateMeasurement(dv)
        if (parsed.hr > 0 && parsed.hr < 240) {
          latestRef.current.hr = parsed.hr
          setLiveHr(parsed.hr)
        }
      })
      const battery = await readOptionalBattery(server)
      device.addEventListener('gattserverdisconnected', () => {
        latestRef.current.hr = null
        setLiveHr(null)
        setHrSensor({ connected: false, connecting: false, name: null, battery: null, device: null })
        showNotice(`心率带「${device.name || 'HRS'}」已断开连接`, 'err')
      })
      setHrSensor({
        connected: true,
        connecting: false,
        name: device.name || '蓝牙心率带',
        battery,
        device,
      })
      showNotice(`已连接心率带：${device.name || '蓝牙心率带'}`, 'ok')
    } catch (err: any) {
      setHrSensor((prev) => ({ ...prev, connecting: false }))
      if (err?.name !== 'NotFoundError') {
        showNotice(`心率带连接失败：${err?.message || String(err)}`, 'err')
      }
    } finally {
      setElectronDevices(null)
    }
  }

  // Connect Smart Trainer (FTMS 0x1826)
  const connectTrainer = async () => {
    setTrainerSensor((prev) => ({ ...prev, connecting: true }))
    try {
      const device = await requestBleDevice({
        filters: [{ services: [BLE_UUID.FTMS] }],
        optionalServices: [BLE_UUID.CPS, BLE_UUID.BATTERY],
      })
      const server = await device.gatt!.connect()
      const service = await server.getPrimaryService(BLE_UUID.FTMS)

      // Subscribe Indoor Bike Data (0x2AD2)
      const bikeData = await service.getCharacteristic(BLE_UUID.INDOOR_BIKE_DATA)
      await bikeData.startNotifications()
      bikeData.addEventListener('characteristicvaluechanged', (ev: any) => {
        const dv: DataView | undefined = ev.target?.value
        if (!dv) return
        const parsed = parseIndoorBikeData(dv)
        if (parsed.powerWatts !== null) {
          latestRef.current.trainerPower = parsed.powerWatts
          if (!powerSensor.connected) {
            setLivePower(parsed.powerWatts)
          }
        }
        if (parsed.cadenceRpm !== null) {
          latestRef.current.cadence = parsed.cadenceRpm
          setLiveCadence(parsed.cadenceRpm)
        }
        if (parsed.speedKph !== null) {
          latestRef.current.speedKph = parsed.speedKph
          setLiveSpeedKph(parsed.speedKph)
        }
        if (parsed.hrBpm !== null && parsed.hrBpm > 0 && !hrSensor.connected) {
          latestRef.current.hr = parsed.hrBpm
          setLiveHr(parsed.hrBpm)
        }
      })

      // Setup FTMS Control Point (0x2AD9)
      try {
        const cp = await service.getCharacteristic(BLE_UUID.FTMS_CONTROL_POINT)
        try {
          await cp.startNotifications()
        } catch {
          // Some trainers don't require indications before write
        }
        const ctrl = new FtmsController(cp)
        await ctrl.initControl()
        ftmsCtrlRef.current = ctrl
      } catch {
        ftmsCtrlRef.current = null
      }

      const battery = await readOptionalBattery(server)
      device.addEventListener('gattserverdisconnected', () => {
        ftmsCtrlRef.current = null
        latestRef.current.trainerPower = null
        setTrainerSensor({ connected: false, connecting: false, name: null, battery: null, device: null })
        showNotice(`智能骑行台「${device.name || 'FTMS'}」已断开连接`, 'err')
      })

      setTrainerSensor({
        connected: true,
        connecting: false,
        name: device.name || 'FTMS 智能骑行台',
        battery,
        device,
      })
      showNotice(`已连接智能骑行台：${device.name || 'FTMS 智能骑行台'}`, 'ok')
    } catch (err: any) {
      setTrainerSensor((prev) => ({ ...prev, connecting: false }))
      if (err?.name !== 'NotFoundError') {
        showNotice(`骑行台连接失败：${err?.message || String(err)}`, 'err')
      }
    } finally {
      setElectronDevices(null)
    }
  }

  // Connect Power Meter / Cadence Sensor (CPS 0x1818 or CSC 0x1816)
  const connectPowerMeter = async () => {
    setPowerSensor((prev) => ({ ...prev, connecting: true }))
    try {
      const device = await requestBleDevice({
        filters: [{ services: [BLE_UUID.CPS] }, { services: [BLE_UUID.CSC] }],
        optionalServices: [BLE_UUID.CPS, BLE_UUID.CSC, BLE_UUID.BATTERY],
      })
      const server = await device.gatt!.connect()
      let subscribed = false
      try {
        const svc = await server.getPrimaryService(BLE_UUID.CPS)
        const ch = await svc.getCharacteristic(BLE_UUID.CPS_MEASUREMENT)
        await ch.startNotifications()
        ch.addEventListener('characteristicvaluechanged', (ev: any) => {
          const dv: DataView | undefined = ev.target?.value
          if (!dv) return
          const parsed = parseCyclingPowerMeasurement(dv, cpsCrankRef.current)
          latestRef.current.extPower = parsed.powerWatts
          setLivePower(parsed.powerWatts)
          if (parsed.cadenceRpm !== null) {
            latestRef.current.cadence = parsed.cadenceRpm
            setLiveCadence(parsed.cadenceRpm)
          }
        })
        subscribed = true
      } catch {
        // Fallback to CSC cadence sensor
        const svc = await server.getPrimaryService(BLE_UUID.CSC)
        const ch = await svc.getCharacteristic(BLE_UUID.CSC_MEASUREMENT)
        await ch.startNotifications()
        ch.addEventListener('characteristicvaluechanged', (ev: any) => {
          const dv: DataView | undefined = ev.target?.value
          if (!dv) return
          const parsed = parseCscMeasurement(dv, cpsCrankRef.current)
          if (parsed.cadenceRpm !== null) {
            latestRef.current.cadence = parsed.cadenceRpm
            setLiveCadence(parsed.cadenceRpm)
          }
        })
        subscribed = true
      }
      if (!subscribed) throw new Error('未发现 CPS/CSC 服务')

      const battery = await readOptionalBattery(server)
      device.addEventListener('gattserverdisconnected', () => {
        latestRef.current.extPower = null
        setPowerSensor({ connected: false, connecting: false, name: null, battery: null, device: null })
        showNotice(`功率计/踏频器「${device.name || 'Sensor'}」已断开`, 'err')
      })

      setPowerSensor({
        connected: true,
        connecting: false,
        name: device.name || '蓝牙功率计/踏频器',
        battery,
        device,
      })
      showNotice(`已连接传感器：${device.name || '蓝牙功率计/踏频器'}`, 'ok')
    } catch (err: any) {
      setPowerSensor((prev) => ({ ...prev, connecting: false }))
      if (err?.name !== 'NotFoundError') {
        showNotice(`功率计/踏频器连接失败：${err?.message || String(err)}`, 'err')
      }
    } finally {
      setElectronDevices(null)
    }
  }

  const disconnectSlot = (slot: 'hr' | 'trainer' | 'power') => {
    if (slot === 'hr') {
      hrSensor.device?.gatt?.disconnect()
      latestRef.current.hr = null
      setLiveHr(null)
      setHrSensor({ connected: false, connecting: false, name: null, battery: null, device: null })
    } else if (slot === 'trainer') {
      ftmsCtrlRef.current?.stop()
      ftmsCtrlRef.current = null
      trainerSensor.device?.gatt?.disconnect()
      latestRef.current.trainerPower = null
      setTrainerSensor({ connected: false, connecting: false, name: null, battery: null, device: null })
    } else {
      powerSensor.device?.gatt?.disconnect()
      latestRef.current.extPower = null
      setPowerSensor({ connected: false, connecting: false, name: null, battery: null, device: null })
    }
  }

  // Cleanup BLE on unmount
  useEffect(() => {
    return () => {
      hrSensor.device?.gatt?.disconnect()
      trainerSensor.device?.gatt?.disconnect()
      powerSensor.device?.gatt?.disconnect()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // 1Hz Main Telemetry & Recording Loop (handles Demo Simulator, 3s Power, PowerMatch, Workout ERG, and Recording)
  useEffect(() => {
    const timer = window.setInterval(() => {
      // Demo simulator generates realistic HR + Power + Cadence + Speed
      if (demoMode) {
        const effTarget =
          controlMode === 'erg'
            ? Math.round((targetWatts * intensityBias) / 100)
            : controlMode === 'resistance'
            ? Math.round(90 + resistancePct * 2.6)
            : Math.round(150 + slopePct * 18)
        const simP = Math.max(40, Math.round(effTarget + (Math.random() - 0.5) * 14))
        const simCad = Math.max(60, Math.min(110, Math.round(86 + (Math.random() - 0.5) * 6)))
        const simHr = Math.max(
          95,
          Math.min(192, Math.round(112 + (simP / Math.max(ftp, 150)) * 58 + (Math.random() - 0.5) * 3))
        )
        const simSpd = Number((Math.pow(simP / 2.2, 0.42) * 4.5).toFixed(1))
        latestRef.current.trainerPower = simP
        latestRef.current.hr = simHr
        latestRef.current.cadence = simCad
        latestRef.current.speedKph = simSpd
        setLivePower(simP)
        setLiveHr(simHr)
        setLiveCadence(simCad)
        setLiveSpeedKph(simSpd)
      }

      const activeP = latestRef.current.extPower ?? latestRef.current.trainerPower
      if (activeP !== null) {
        powerWindowRef.current = [...powerWindowRef.current.slice(-2), activeP]
        const avg3 = Math.round(
          powerWindowRef.current.reduce((acc, v) => acc + v, 0) / powerWindowRef.current.length
        )
        setLivePower3s(avg3)
      }

      // Gentle PowerMatch feedback loop (every tick when both ext power meter & FTMS trainer connected)
      if (
        powerMatch &&
        trainerSensor.connected &&
        powerSensor.connected &&
        controlMode === 'erg' &&
        latestRef.current.extPower !== null &&
        latestRef.current.trainerPower !== null
      ) {
        const diff = latestRef.current.trainerPower - latestRef.current.extPower
        if (Math.abs(diff) >= 4 && Math.abs(diff) <= 45) {
          const baseTarget = Math.round((targetWatts * intensityBias) / 100)
          ftmsCtrlRef.current?.setTargetPower(Math.max(40, baseTarget + Math.round(diff * 0.5)))
        }
      }

      if (sessionState === 'running') {
        setElapsedSec((prev) => {
          const next = prev + 1
          const spdMps = latestRef.current.speedKph > 0 ? latestRef.current.speedKph / 3.6 : activeP ? Math.pow(activeP / 2.4, 0.42) * 1.2 : 0
          distanceRef.current += spdMps
          setDistanceM(distanceRef.current)
          if (activeP && activeP > 0) {
            setWorkKj((k) => k + activeP / 1000)
          }
          setSamples((arr) => [
            ...arr,
            {
              elapsed_sec: next,
              power: activeP,
              heart_rate: latestRef.current.hr,
              cadence: latestRef.current.cadence,
              speed_mps: spdMps > 0 ? Number(spdMps.toFixed(2)) : null,
              distance_m: Number(distanceRef.current.toFixed(1)),
            },
          ])
          return next
        })
      }
    }, 1000)
    return () => window.clearInterval(timer)
  }, [
    demoMode,
    controlMode,
    targetWatts,
    resistancePct,
    slopePct,
    intensityBias,
    ftp,
    sessionState,
    powerMatch,
    trainerSensor.connected,
    powerSensor.connected,
  ])

  // Auto-step ERG target when running a selected structured workout
  useEffect(() => {
    if (sessionState !== 'running' || !selectedWorkout?.steps?.steps?.length) return
    let cursor = 0
    for (const st of selectedWorkout.steps.steps) {
      const dur = Number(st.duration_sec || 0)
      if (elapsedSec >= cursor && elapsedSec < cursor + dur) {
        const pct = st.kind === 'ramp'
          ? (Number(st.power_low || 60) + ((Number(st.power_high || 80) - Number(st.power_low || 60)) * (elapsedSec - cursor)) / Math.max(1, dur))
          : Number(st.power_low || 70)
        const w = Math.round((ftp * pct) / 100)
        if (controlMode === 'erg' && Math.abs(w - targetWatts) >= 2) {
          setTargetWatts(w)
        }
        break
      }
      cursor += dur
    }
  }, [elapsedSec, sessionState, selectedWorkout, ftp, controlMode, targetWatts])

  // Live session KPIs (Avg Power, Avg HR, est TSS)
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

  // Save recorded session to Labolab DB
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
        start_time: sessionStartRef.current || new Date().toISOString(),
        samples,
      })
    },
    onSuccess: (res) => {
      qc.invalidateQueries({ queryKey: ['activities'] })
      qc.invalidateQueries({ queryKey: ['overview'] })
      qc.invalidateQueries({ queryKey: ['calendar'] })
      qc.invalidateQueries({ queryKey: ['fitness'] })
      showNotice(`训练已保存入库（TSS ${res.tss ?? '--'}），即将跳转到活动分析页...`, 'ok')
      setSessionState('idle')
      setTimeout(() => navigate(`/data/${res.activity_id}`), 900)
    },
    onError: (e: any) => showNotice(`保存失败：${e?.message || String(e)}`, 'err'),
  })

  const handleStartResume = () => {
    if (sessionState === 'idle') {
      sessionStartRef.current = new Date().toISOString()
      distanceRef.current = 0
      setElapsedSec(0)
      setDistanceM(0)
      setWorkKj(0)
      setLapCount(1)
      setSamples([])
    }
    setSessionState('running')
  }

  const handleReset = () => {
    setSessionState('idle')
    distanceRef.current = 0
    setElapsedSec(0)
    setDistanceM(0)
    setWorkKj(0)
    setLapCount(1)
    setSamples([])
    sessionStartRef.current = null
  }

  // Rolling 5-minute live telemetry EChart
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

  const shownPower = use3sPower ? (livePower3s ?? livePower) : livePower
  const pZone = getPowerZone(shownPower, ftp)
  const hZone = getHrZone(liveHr, lthr)
  const effectiveErgTarget = Math.round((targetWatts * intensityBias) / 100)

  return (
    <div className="w-full space-y-4 p-5">
      {/* Top Sensor Connection Bar (Wahoo ELEMNT / SYSTM style) */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-800/80 bg-[#0f131b] px-4 py-3">
        <div className="flex flex-wrap items-center gap-2">
          {/* 1. Heart Rate Strap (Primary!) */}
          <button
            type="button"
            disabled={hrSensor.connecting}
            onClick={() => (hrSensor.connected ? disconnectSlot('hr') : connectHr())}
            className={`inline-flex items-center gap-2 rounded-xl border px-3 py-2 text-xs font-medium transition ${
              hrSensor.connected
                ? 'border-rose-500/40 bg-rose-500/10 text-rose-500'
                : 'border-slate-700/80 bg-slate-900/60 text-slate-300 hover:border-rose-400/60'
            }`}
          >
            <Heart className={`h-3.5 w-3.5 ${hrSensor.connected ? 'fill-rose-500 text-rose-500 animate-pulse' : 'text-rose-400'}`} />
            <span>{hrSensor.connecting ? '搜索心率带...' : hrSensor.connected ? hrSensor.name : '连接心率带 (HRS)'}</span>
            {hrSensor.battery != null && (
              <span className="inline-flex items-center gap-0.5 font-mono text-[10px] opacity-80">
                <Battery className="h-3 w-3" /> {hrSensor.battery}%
              </span>
            )}
          </button>

          {/* 2. Smart Trainer (FTMS) */}
          <button
            type="button"
            disabled={trainerSensor.connecting}
            onClick={() => (trainerSensor.connected ? disconnectSlot('trainer') : connectTrainer())}
            className={`inline-flex items-center gap-2 rounded-xl border px-3 py-2 text-xs font-medium transition ${
              trainerSensor.connected
                ? 'border-amber-500/50 bg-amber-500/10 text-amber-500'
                : 'border-slate-700/80 bg-slate-900/60 text-slate-300 hover:border-amber-400/60'
            }`}
          >
            {trainerSensor.connected ? (
              <BluetoothConnected className="h-3.5 w-3.5 text-[#FC4C02]" />
            ) : (
              <Bluetooth className="h-3.5 w-3.5 text-[#FC4C02]" />
            )}
            <span>
              {trainerSensor.connecting
                ? '搜索骑行台...'
                : trainerSensor.connected
                ? trainerSensor.name
                : '连接智能骑行台 (FTMS)'}
            </span>
          </button>

          {/* 3. Power Meter / Cadence Sensor (CPS / CSC) */}
          <button
            type="button"
            disabled={powerSensor.connecting}
            onClick={() => (powerSensor.connected ? disconnectSlot('power') : connectPowerMeter())}
            className={`inline-flex items-center gap-2 rounded-xl border px-3 py-2 text-xs font-medium transition ${
              powerSensor.connected
                ? 'border-cyan-500/40 bg-cyan-500/10 text-cyan-500'
                : 'border-slate-700/80 bg-slate-900/60 text-slate-300 hover:border-cyan-400/60'
            }`}
          >
            <Zap className="h-3.5 w-3.5 text-cyan-500" />
            <span>
              {powerSensor.connecting
                ? '搜索功率/踏频...'
                : powerSensor.connected
                ? powerSensor.name
                : '功率计 / 踏频器'}
            </span>
          </button>

          {/* Demo Simulator Toggle */}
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
            {demoMode ? '模拟数据中' : '模拟测试'}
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
            {(workouts || []).map((w) => (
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

      {/* Browser support / Status notification */}
      {!bleSupported && (
        <div className="flex items-center gap-2 rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-2.5 text-xs text-amber-700">
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span>当前浏览器未启用 Web Bluetooth API，请使用 Chrome / Edge 或 LABOLAB Windows 客户端直连蓝牙设备（也可先点击右上角「模拟测试」体验）。</span>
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

      {/* Wahoo-Style Big-Digit Primary Telemetry Grid */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-12">
        {/* Heart Rate Card (Front & Center for HR strap focus) */}
        <div className="relative overflow-hidden rounded-2xl border border-slate-800/80 bg-[#0f131b] p-5 md:col-span-4">
          <div className="flex items-center justify-between">
            <span className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-slate-400">
              <Heart className="h-4 w-4 text-rose-500" /> 心率 (HEART RATE)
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

        {/* Power Card (Wahoo Big Digit + Power Zone Ribbon) */}
        <div className="relative overflow-hidden rounded-2xl border border-slate-800/80 bg-[#0f131b] p-5 md:col-span-5">
          <div className="flex items-center justify-between">
            <span className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-slate-400">
              <Zap className="h-4 w-4 text-[#FC4C02]" /> 功率 (POWER)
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

          {/* Wahoo 7-Zone Indicator Bar */}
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

        {/* Cadence & Speed & Session Timer Column */}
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

      {/* Live Rolling Telemetry Strip Chart */}
      <div className="rounded-2xl border border-slate-800/80 bg-[#0f131b] p-4">
        <div className="mb-2 flex items-center justify-between text-xs">
          <span className="flex items-center gap-1.5 font-semibold text-white">
            <Radio className="h-3.5 w-3.5 text-[#FC4C02]" /> 实时功率 / 心率遥测曲线（近 5 分钟）
          </span>
          <span className="font-mono text-[11px] text-slate-400">
            采样点 {samples.length} · 1Hz
          </span>
        </div>
        {samples.length > 1 ? (
          <EChartBox option={chartOption} height={210} />
        ) : (
          <div className="flex h-[210px] flex-col items-center justify-center rounded-xl border border-dashed border-slate-800 text-center text-xs text-slate-500">
            <p>连接心率带或智能骑行台后，点击右上角「开始训练」即可实时绘制功率与心率曲线。</p>
            <p className="mt-1 text-[11px] text-slate-400">支持纯心率带单独训练记录，也支持 FTMS 智能骑行台 ERG / 阻力 / 坡度双向控制。</p>
          </div>
        )}
      </div>

      {/* Wahoo-Style Bottom FTMS Control Dock */}
      <div className="rounded-2xl border border-slate-800/80 bg-[#0f131b] p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          {/* Mode Switcher */}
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

          {/* Mode-Specific Controls */}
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

          {/* Intensity Bias & PowerMatch */}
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
