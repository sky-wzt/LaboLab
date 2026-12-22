/**
 * Web Bluetooth Cycling Protocol Layer (FTMS 0x1826, HRS 0x180D, CPS 0x1818, CSC 0x1816)
 * Referenced from Bluetooth SIG GATT Specs & open-source cycling engines (Auuki/Flux & Incyclist).
 */

export const BLE_UUID = {
  // Services
  HRS: 0x180d, // Heart Rate Service
  FTMS: 0x1826, // Fitness Machine Service
  CPS: 0x1818, // Cycling Power Service
  CSC: 0x1816, // Cycling Speed and Cadence Service
  BATTERY: 0x180f,

  // Characteristics
  HR_MEASUREMENT: 0x2a37,
  INDOOR_BIKE_DATA: 0x2ad2,
  FTMS_CONTROL_POINT: 0x2ad9,
  FTMS_STATUS: 0x2ada,
  CPS_MEASUREMENT: 0x2a63,
  CSC_MEASUREMENT: 0x2a5b,
  BATTERY_LEVEL: 0x2a19,
} as const

export const FTMS_OPCODE = {
  REQUEST_CONTROL: 0x00,
  RESET: 0x01,
  SET_TARGET_RESISTANCE: 0x04,
  SET_TARGET_POWER: 0x05,
  START_OR_RESUME: 0x07,
  STOP_OR_PAUSE: 0x08,
  SET_INDOOR_BIKE_SIM: 0x11,
  RESPONSE_CODE: 0x80,
} as const

// Minimal Web Bluetooth typings so TypeScript compiles cleanly without @types/web-bluetooth
export interface BleCharacteristicLike extends EventTarget {
  value?: DataView
  startNotifications(): Promise<BleCharacteristicLike>
  stopNotifications(): Promise<BleCharacteristicLike>
  readValue(): Promise<DataView>
  writeValueWithResponse?(value: ArrayBufferView | ArrayBuffer): Promise<void>
  writeValue(value: ArrayBufferView | ArrayBuffer): Promise<void>
}

export interface BleServiceLike {
  getCharacteristic(uuid: number | string): Promise<BleCharacteristicLike>
}

export interface BleServerLike {
  connected: boolean
  connect(): Promise<BleServerLike>
  disconnect(): void
  getPrimaryService(uuid: number | string): Promise<BleServiceLike>
}

export interface BleDeviceLike extends EventTarget {
  id: string
  name?: string
  gatt?: BleServerLike
}

export function isWebBluetoothSupported(): boolean {
  return typeof navigator !== 'undefined' && Boolean((navigator as any).bluetooth?.requestDevice)
}

export async function requestBleDevice(options: {
  filters?: Array<{ services?: number[] }>
  optionalServices?: number[]
  acceptAllDevices?: boolean
}): Promise<BleDeviceLike> {
  const bt = (navigator as any).bluetooth
  if (!bt?.requestDevice) {
    throw new Error('当前浏览器不支持 Web Bluetooth，请使用 Chrome / Edge 或 LABOLAB 桌面客户端。')
  }
  return bt.requestDevice(options)
}

/** Parse HRS 0x2A37 Heart Rate Measurement */
export function parseHeartRateMeasurement(dv: DataView): {
  hr: number
  contactDetected: boolean | null
  rrMs: number[]
} {
  const flags = dv.getUint8(0)
  const hr16Bit = (flags & 0x01) !== 0
  const contactSupported = (flags & 0x04) !== 0
  const contactDetected = contactSupported ? (flags & 0x02) !== 0 : null
  const energyPresent = (flags & 0x08) !== 0
  const rrPresent = (flags & 0x10) !== 0

  let offset = 1
  const hr = hr16Bit ? dv.getUint16(offset, true) : dv.getUint8(offset)
  offset += hr16Bit ? 2 : 1
  if (energyPresent) offset += 2

  const rrMs: number[] = []
  if (rrPresent) {
    while (offset + 1 < dv.byteLength) {
      const rrRaw = dv.getUint16(offset, true)
      rrMs.push(Math.round((rrRaw / 1024) * 1000))
      offset += 2
    }
  }
  return { hr, contactDetected, rrMs }
}

/** Parse FTMS 0x2AD2 Indoor Bike Data (Bluetooth SIG FTMS Spec Table 4.9) */
export function parseIndoorBikeData(dv: DataView): {
  speedKph: number | null
  cadenceRpm: number | null
  powerWatts: number | null
  hrBpm: number | null
  resistanceLevel: number | null
} {
  if (dv.byteLength < 2) {
    return { speedKph: null, cadenceRpm: null, powerWatts: null, hrBpm: null, resistanceLevel: null }
  }
  const flags = dv.getUint16(0, true)
  let offset = 2

  let speedKph: number | null = null
  let cadenceRpm: number | null = null
  let powerWatts: number | null = null
  let hrBpm: number | null = null
  let resistanceLevel: number | null = null

  // Bit 0 == 0 means Instantaneous Speed IS present (inverted flag in FTMS spec!)
  if ((flags & 0x0001) === 0 && offset + 2 <= dv.byteLength) {
    speedKph = dv.getUint16(offset, true) * 0.01
    offset += 2
  }
  // Bit 1: Average Speed
  if ((flags & 0x0002) !== 0) offset += 2
  // Bit 2: Instantaneous Cadence (0.5 rpm resolution)
  if ((flags & 0x0004) !== 0 && offset + 2 <= dv.byteLength) {
    cadenceRpm = Math.round(dv.getUint16(offset, true) * 0.5)
    offset += 2
  }
  // Bit 3: Average Cadence
  if ((flags & 0x0008) !== 0) offset += 2
  // Bit 4: Total Distance (uint24)
  if ((flags & 0x0010) !== 0) offset += 3
  // Bit 5: Resistance Level (sint16)
  if ((flags & 0x0020) !== 0 && offset + 2 <= dv.byteLength) {
    resistanceLevel = dv.getInt16(offset, true)
    offset += 2
  }
  // Bit 6: Instantaneous Power (sint16)
  if ((flags & 0x0040) !== 0 && offset + 2 <= dv.byteLength) {
    powerWatts = Math.max(0, dv.getInt16(offset, true))
    offset += 2
  }
  // Bit 7: Average Power
  if ((flags & 0x0080) !== 0) offset += 2
  // Bit 8: Expended Energy (uint16 + uint16 + uint8 = 5 bytes)
  if ((flags & 0x0100) !== 0) offset += 5
  // Bit 9: Heart Rate (uint8)
  if ((flags & 0x0200) !== 0 && offset + 1 <= dv.byteLength) {
    hrBpm = dv.getUint8(offset)
    offset += 1
  }

  return { speedKph, cadenceRpm, powerWatts, hrBpm, resistanceLevel }
}

export interface CrankRevState {
  lastRevs: number | null
  lastEventTime: number | null
  lastChangeAt: number
}

/** Parse CPS 0x2A63 Cycling Power Measurement */
export function parseCyclingPowerMeasurement(
  dv: DataView,
  crankState: CrankRevState
): { powerWatts: number; cadenceRpm: number | null; lrBalancePct: number | null } {
  const flags = dv.getUint16(0, true)
  const powerWatts = Math.max(0, dv.getInt16(2, true))
  let offset = 4

  let lrBalancePct: number | null = null
  if ((flags & 0x0001) !== 0 && offset + 1 <= dv.byteLength) {
    lrBalancePct = dv.getUint8(offset) * 0.5
    offset += 1
  }
  if ((flags & 0x0004) !== 0) offset += 2 // Accumulated Torque
  if ((flags & 0x0010) !== 0) offset += 6 // Wheel Revolution Data (uint32 + uint16)

  let cadenceRpm: number | null = null
  if ((flags & 0x0020) !== 0 && offset + 4 <= dv.byteLength) {
    const revs = dv.getUint16(offset, true)
    const eventTime = dv.getUint16(offset + 2, true) // 1/1024s
    const now = Date.now()
    if (crankState.lastRevs !== null && crankState.lastEventTime !== null) {
      const dRev = (revs - crankState.lastRevs + 65536) % 65536
      const dTime = (eventTime - crankState.lastEventTime + 65536) % 65536
      if (dRev > 0 && dTime > 0) {
        const rpm = Math.round((dRev / (dTime / 1024)) * 60)
        if (rpm >= 0 && rpm <= 220) {
          cadenceRpm = rpm
          crankState.lastChangeAt = now
        }
      } else if (now - crankState.lastChangeAt > 3000) {
        cadenceRpm = 0
      }
    }
    crankState.lastRevs = revs
    crankState.lastEventTime = eventTime
  }

  return { powerWatts, cadenceRpm, lrBalancePct }
}

/** Parse CSC 0x2A5B Cycling Speed and Cadence Measurement */
export function parseCscMeasurement(
  dv: DataView,
  crankState: CrankRevState
): { cadenceRpm: number | null } {
  const flags = dv.getUint8(0)
  let offset = 1
  if ((flags & 0x01) !== 0) offset += 6 // Wheel rev data
  if ((flags & 0x02) !== 0 && offset + 4 <= dv.byteLength) {
    const revs = dv.getUint16(offset, true)
    const eventTime = dv.getUint16(offset + 2, true)
    const now = Date.now()
    let cadenceRpm: number | null = null
    if (crankState.lastRevs !== null && crankState.lastEventTime !== null) {
      const dRev = (revs - crankState.lastRevs + 65536) % 65536
      const dTime = (eventTime - crankState.lastEventTime + 65536) % 65536
      if (dRev > 0 && dTime > 0) {
        const rpm = Math.round((dRev / (dTime / 1024)) * 60)
        if (rpm >= 0 && rpm <= 220) {
          cadenceRpm = rpm
          crankState.lastChangeAt = now
        }
      } else if (now - crankState.lastChangeAt > 3000) {
        cadenceRpm = 0
      }
    }
    crankState.lastRevs = revs
    crankState.lastEventTime = eventTime
    return { cadenceRpm }
  }
  return { cadenceRpm: null }
}

/** Serialized FTMS Control Point Writer (prevents overlapping GATT write rejections) */
export class FtmsController {
  private cp: BleCharacteristicLike
  private queue: Promise<void> = Promise.resolve()

  constructor(controlPoint: BleCharacteristicLike) {
    this.cp = controlPoint
  }

  private enqueue(bytes: Uint8Array): Promise<void> {
    const task = async () => {
      try {
        if (this.cp.writeValueWithResponse) {
          await this.cp.writeValueWithResponse(bytes)
        } else {
          await this.cp.writeValue(bytes)
        }
      } catch {
        // Swallow transient GATT busy errors to keep queue flowing
      }
    }
    this.queue = this.queue.then(task, task)
    return this.queue
  }

  async initControl(): Promise<void> {
    await this.enqueue(new Uint8Array([FTMS_OPCODE.REQUEST_CONTROL]))
    await this.enqueue(new Uint8Array([FTMS_OPCODE.START_OR_RESUME]))
  }

  /** Set ERG Target Power in Watts (sint16 LE) */
  async setTargetPower(watts: number): Promise<void> {
    const clamped = Math.max(0, Math.min(2000, Math.round(watts)))
    const buf = new ArrayBuffer(3)
    const dv = new DataView(buf)
    dv.setUint8(0, FTMS_OPCODE.SET_TARGET_POWER)
    dv.setInt16(1, clamped, true)
    await this.enqueue(new Uint8Array(buf))
  }

  /** Set Target Resistance Level (0-100%, encoded in 0.1 steps -> 0..1000 or 0..100 depending on trainer) */
  async setResistancePercent(pct: number): Promise<void> {
    const clamped = Math.max(0, Math.min(100, Math.round(pct)))
    const buf = new ArrayBuffer(2)
    const dv = new DataView(buf)
    dv.setUint8(0, FTMS_OPCODE.SET_TARGET_RESISTANCE)
    dv.setUint8(1, clamped)
    await this.enqueue(new Uint8Array(buf))
  }

  /** Set Indoor Bike Simulation (Slope grade in %, e.g. -5.0 .. +15.0) */
  async setSlopeGrade(gradePct: number, crr = 0.004, cw = 0.51): Promise<void> {
    const clamped = Math.max(-10, Math.min(20, gradePct))
    const buf = new ArrayBuffer(7)
    const dv = new DataView(buf)
    dv.setUint8(0, FTMS_OPCODE.SET_INDOOR_BIKE_SIM)
    dv.setInt16(1, 0, true) // wind speed (0.001 m/s)
    dv.setInt16(3, Math.round(clamped * 100), true) // grade (0.01%)
    dv.setUint8(5, Math.round(crr * 10000)) // rolling resistance (0.0001)
    dv.setUint8(6, Math.round(cw * 100)) // wind resistance (0.01 kg/m)
    await this.enqueue(new Uint8Array(buf))
  }

  async stop(): Promise<void> {
    await this.enqueue(new Uint8Array([FTMS_OPCODE.STOP_OR_PAUSE, 0x01]))
  }
}

export async function readOptionalBattery(server: BleServerLike): Promise<number | null> {
  try {
    const svc = await server.getPrimaryService(BLE_UUID.BATTERY)
    const ch = await svc.getCharacteristic(BLE_UUID.BATTERY_LEVEL)
    const dv = await ch.readValue()
    return dv.getUint8(0)
  } catch {
    return null
  }
}
