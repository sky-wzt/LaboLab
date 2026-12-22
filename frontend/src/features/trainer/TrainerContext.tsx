import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { useQuery } from '@tanstack/react-query'
import { api, type WorkoutTemplate } from '@/lib/api'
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

export type ControlMode = 'erg' | 'resistance' | 'slope'

export interface SensorSlot {
  connected: boolean
  connecting: boolean
  name: string | null
  battery: number | null
  device: BleDeviceLike | null
}

export interface RecordedSample {
  elapsed_sec: number
  power: number | null
  heart_rate: number | null
  cadence: number | null
  speed_mps: number | null
  distance_m: number
}

export interface ElectronBleItem {
  deviceId: string
  deviceName: string
}

interface TrainerContextValue {
  bleSupported: boolean
  ftp: number
  lthr: number
  workouts: WorkoutTemplate[]

  hrSensor: SensorSlot
  trainerSensor: SensorSlot
  powerSensor: SensorSlot
  anySensorActive: boolean

  livePower: number | null
  livePower3s: number | null
  shownPower: number | null
  liveHr: number | null
  liveCadence: number | null
  liveSpeedKph: number
  use3sPower: boolean
  setUse3sPower: React.Dispatch<React.SetStateAction<boolean>>
  powerMatch: boolean
  setPowerMatch: React.Dispatch<React.SetStateAction<boolean>>

  controlMode: ControlMode
  setControlMode: React.Dispatch<React.SetStateAction<ControlMode>>
  targetWatts: number
  setTargetWatts: React.Dispatch<React.SetStateAction<number>>
  resistancePct: number
  setResistancePct: React.Dispatch<React.SetStateAction<number>>
  slopePct: number
  setSlopePct: React.Dispatch<React.SetStateAction<number>>
  intensityBias: number
  setIntensityBias: React.Dispatch<React.SetStateAction<number>>

  selectedWorkoutId: string
  setSelectedWorkoutId: React.Dispatch<React.SetStateAction<string>>
  selectedWorkout: WorkoutTemplate | null

  demoMode: boolean
  setDemoMode: React.Dispatch<React.SetStateAction<boolean>>

  sessionState: 'idle' | 'running' | 'paused'
  setSessionState: React.Dispatch<React.SetStateAction<'idle' | 'running' | 'paused'>>
  elapsedSec: number
  distanceM: number
  workKj: number
  lapCount: number
  setLapCount: React.Dispatch<React.SetStateAction<number>>
  samples: RecordedSample[]
  sessionStartIso: string | null

  notice: { text: string; type: 'ok' | 'err' } | null
  showNotice: (text: string, type?: 'ok' | 'err') => void
  electronDevices: ElectronBleItem[] | null
  setElectronDevices: React.Dispatch<React.SetStateAction<ElectronBleItem[] | null>>

  connectHr: () => Promise<void>
  connectTrainer: () => Promise<void>
  connectPowerMeter: () => Promise<void>
  disconnectSlot: (slot: 'hr' | 'trainer' | 'power') => void
  handleStartResume: () => void
  handleReset: () => void
}

const TrainerContext = createContext<TrainerContextValue | null>(null)

export function TrainerSessionProvider({ children }: { children: ReactNode }) {
  const bleSupported = isWebBluetoothSupported()

  const { data: profiles } = useQuery({
    queryKey: ['profiles'],
    queryFn: () => api.listProfiles(),
  })
  const { data: workouts = [] } = useQuery({
    queryKey: ['workouts'],
    queryFn: () => api.listWorkouts(),
  })

  const latestProfile = profiles && profiles.length > 0 ? profiles[0] : null
  const ftp = Number(latestProfile?.ftp || 250)
  const lthr = Number(latestProfile?.lthr || 170)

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
  const devicesRef = useRef<{ hr: BleDeviceLike | null; trainer: BleDeviceLike | null; power: BleDeviceLike | null }>({
    hr: null,
    trainer: null,
    power: null,
  })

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

  const [controlMode, setControlMode] = useState<ControlMode>('erg')
  const [targetWatts, setTargetWatts] = useState<number>(() => Math.round(ftp * 0.72))
  const [resistancePct, setResistancePct] = useState<number>(25)
  const [slopePct, setSlopePct] = useState<number>(1.0)
  const [intensityBias, setIntensityBias] = useState<number>(100)

  const [selectedWorkoutId, setSelectedWorkoutId] = useState<string>('free')
  const selectedWorkout = useMemo(
    () => workouts.find((w) => String(w.id) === selectedWorkoutId) || null,
    [workouts, selectedWorkoutId]
  )

  const [demoMode, setDemoMode] = useState(false)
  const [sessionState, setSessionState] = useState<'idle' | 'running' | 'paused'>('idle')
  const [elapsedSec, setElapsedSec] = useState(0)
  const [distanceM, setDistanceM] = useState(0)
  const [workKj, setWorkKj] = useState(0)
  const [lapCount, setLapCount] = useState(1)
  const [samples, setSamples] = useState<RecordedSample[]>([])
  const [sessionStartIso, setSessionStartIso] = useState<string | null>(null)
  const distanceRef = useRef(0)

  const [notice, setNotice] = useState<{ text: string; type: 'ok' | 'err' } | null>(null)
  const [electronDevices, setElectronDevices] = useState<ElectronBleItem[] | null>(null)

  useEffect(() => {
    const btApi = (window as any).labolabDesktop?.bluetooth
    if (!btApi?.onDevices) return
    return btApi.onDevices((list: ElectronBleItem[]) => {
      setElectronDevices(list)
    })
  }, [])

  // Only disconnect BLE when the entire application/window actually closes
  useEffect(() => {
    const onUnload = () => {
      try {
        devicesRef.current.hr?.gatt?.disconnect()
        devicesRef.current.trainer?.gatt?.disconnect()
        devicesRef.current.power?.gatt?.disconnect()
      } catch {
        // ignore
      }
    }
    window.addEventListener('beforeunload', onUnload)
    return () => window.removeEventListener('beforeunload', onUnload)
  }, [])

  const showNotice = useCallback((text: string, type: 'ok' | 'err' = 'ok') => {
    setNotice({ text, type })
    setTimeout(() => setNotice((prev) => (prev?.text === text ? null : prev)), 5000)
  }, [])

  const sendFtmsCommand = useCallback(
    async (mode: ControlMode, watts: number, res: number, slope: number) => {
      const ctrl = ftmsCtrlRef.current
      if (!ctrl) return
      if (mode === 'erg') {
        await ctrl.setTargetPower(Math.round((watts * intensityBias) / 100))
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

  const connectHr = useCallback(async () => {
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
      devicesRef.current.hr = device
      device.addEventListener('gattserverdisconnected', () => {
        devicesRef.current.hr = null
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
  }, [showNotice])

  const connectTrainer = useCallback(async () => {
    setTrainerSensor((prev) => ({ ...prev, connecting: true }))
    try {
      const device = await requestBleDevice({
        filters: [{ services: [BLE_UUID.FTMS] }],
        optionalServices: [BLE_UUID.CPS, BLE_UUID.BATTERY],
      })
      const server = await device.gatt!.connect()
      const service = await server.getPrimaryService(BLE_UUID.FTMS)

      const bikeData = await service.getCharacteristic(BLE_UUID.INDOOR_BIKE_DATA)
      await bikeData.startNotifications()
      bikeData.addEventListener('characteristicvaluechanged', (ev: any) => {
        const dv: DataView | undefined = ev.target?.value
        if (!dv) return
        const parsed = parseIndoorBikeData(dv)
        if (parsed.powerWatts !== null) {
          latestRef.current.trainerPower = parsed.powerWatts
          if (!devicesRef.current.power) {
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
        if (parsed.hrBpm !== null && parsed.hrBpm > 0 && !devicesRef.current.hr) {
          latestRef.current.hr = parsed.hrBpm
          setLiveHr(parsed.hrBpm)
        }
      })

      try {
        const cp = await service.getCharacteristic(BLE_UUID.FTMS_CONTROL_POINT)
        try {
          await cp.startNotifications()
        } catch {
          // ignore
        }
        const ctrl = new FtmsController(cp)
        await ctrl.initControl()
        ftmsCtrlRef.current = ctrl
      } catch {
        ftmsCtrlRef.current = null
      }

      const battery = await readOptionalBattery(server)
      devicesRef.current.trainer = device
      device.addEventListener('gattserverdisconnected', () => {
        devicesRef.current.trainer = null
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
  }, [showNotice])

  const connectPowerMeter = useCallback(async () => {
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
      devicesRef.current.power = device
      device.addEventListener('gattserverdisconnected', () => {
        devicesRef.current.power = null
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
  }, [showNotice])

  const disconnectSlot = useCallback((slot: 'hr' | 'trainer' | 'power') => {
    if (slot === 'hr') {
      devicesRef.current.hr?.gatt?.disconnect()
      devicesRef.current.hr = null
      latestRef.current.hr = null
      setLiveHr(null)
      setHrSensor({ connected: false, connecting: false, name: null, battery: null, device: null })
    } else if (slot === 'trainer') {
      ftmsCtrlRef.current?.stop()
      ftmsCtrlRef.current = null
      devicesRef.current.trainer?.gatt?.disconnect()
      devicesRef.current.trainer = null
      latestRef.current.trainerPower = null
      setTrainerSensor({ connected: false, connecting: false, name: null, battery: null, device: null })
    } else {
      devicesRef.current.power?.gatt?.disconnect()
      devicesRef.current.power = null
      latestRef.current.extPower = null
      setPowerSensor({ connected: false, connecting: false, name: null, battery: null, device: null })
    }
  }, [])

  // Persistent 1Hz telemetry & recording loop (never pauses on page switch!)
  useEffect(() => {
    const timer = window.setInterval(() => {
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
          const spdMps =
            latestRef.current.speedKph > 0
              ? latestRef.current.speedKph / 3.6
              : activeP
              ? Math.pow(activeP / 2.4, 0.42) * 1.2
              : 0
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

  // Auto-step ERG target during structured workouts (works even when viewing other pages!)
  useEffect(() => {
    if (sessionState !== 'running' || !selectedWorkout?.steps?.steps?.length) return
    let cursor = 0
    for (const st of selectedWorkout.steps.steps) {
      const dur = Number(st.duration_sec || 0)
      if (elapsedSec >= cursor && elapsedSec < cursor + dur) {
        const pct =
          st.kind === 'ramp'
            ? Number(st.power_low || 60) +
              ((Number(st.power_high || 80) - Number(st.power_low || 60)) * (elapsedSec - cursor)) /
                Math.max(1, dur)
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

  const handleStartResume = useCallback(() => {
    if (sessionState === 'idle') {
      setSessionStartIso(new Date().toISOString())
      distanceRef.current = 0
      setElapsedSec(0)
      setDistanceM(0)
      setWorkKj(0)
      setLapCount(1)
      setSamples([])
    }
    setSessionState('running')
  }, [sessionState])

  const handleReset = useCallback(() => {
    setSessionState('idle')
    distanceRef.current = 0
    setElapsedSec(0)
    setDistanceM(0)
    setWorkKj(0)
    setLapCount(1)
    setSamples([])
    setSessionStartIso(null)
  }, [])

  const shownPower = use3sPower ? (livePower3s ?? livePower) : livePower
  const anySensorActive = hrSensor.connected || trainerSensor.connected || powerSensor.connected || demoMode

  return (
    <TrainerContext.Provider
      value={{
        bleSupported,
        ftp,
        lthr,
        workouts,
        hrSensor,
        trainerSensor,
        powerSensor,
        anySensorActive,
        livePower,
        livePower3s,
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
      }}
    >
      {children}
    </TrainerContext.Provider>
  )
}

export function useTrainerSession(): TrainerContextValue {
  const ctx = useContext(TrainerContext)
  if (!ctx) throw new Error('useTrainerSession must be used inside TrainerSessionProvider')
  return ctx
}
