import {
  PUQU_DETAILS_QUERY, PUQU_STATE_QUERY, parsePuquDetailsDpi, parsePuquStates, puquPrintJob, puquStateError,
} from "./puqu-protocol.mjs"

// Service lists differ between PUQU generations: Q00/P1L expose AE30 with
// AE01 (write) / AE02 (notify); other series reuse common serial profiles.
const PUQU_SERVICES = [
  "0000ae30-0000-1000-8000-00805f9b34fb",
  "0000ffe0-0000-1000-8000-00805f9b34fb",
  "000018f0-0000-1000-8000-00805f9b34fb",
  "0000ae3a-0000-1000-8000-00805f9b34fb",
  "0000fe01-0000-1000-8000-00805f9b34fb",
  "0000ff00-0000-1000-8000-00805f9b34fb",
  "49535343-fe7d-4ae5-8fa9-9fafd205e455",
]
export const PUQU_OPTIONAL_SERVICES = [...PUQU_SERVICES, "0000af30-0000-1000-8000-00805f9b34fb"]
const WRITE_HINTS = ["ae01", "ffe1", "ff02"]
const NOTIFY_HINTS = ["ae02", "ffe2", "ff01"]

export type PuquPrinterInfo = { name: string; dpi: 203; printheadPx: number }

type Characteristic = {
  uuid: string
  properties?: { write?: boolean; writeWithoutResponse?: boolean; notify?: boolean; indicate?: boolean }
  startNotifications(): Promise<unknown>
  writeValueWithResponse?(data: Uint8Array): Promise<unknown>
  writeValueWithoutResponse?(data: Uint8Array): Promise<unknown>
  writeValue?(data: Uint8Array): Promise<unknown>
  addEventListener(type: string, listener: (event: unknown) => void): void
  removeEventListener(type: string, listener: (event: unknown) => void): void
}
type GattService = { uuid: string; getCharacteristics(): Promise<Characteristic[]> }
type PuquDevice = {
  id: string
  name?: string
  gatt?: {
    connected: boolean
    connect(): Promise<unknown>
    disconnect(): void
    getPrimaryService?(uuid: string): Promise<GattService>
    getPrimaryServices?(): Promise<GattService[]>
  } | null
  addEventListener(type: string, listener: () => void): void
  removeEventListener(type: string, listener: () => void): void
}
type PuquState = ReturnType<typeof parsePuquStates>[number]

const delay = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))
const CHUNK_SIZE = 180
const SMALL_CHUNK_SIZE = 20
const CHUNK_DELAY_MS = 10
const Q00_PRINTHEAD_PX = 384

function normUuid(uuid: string): string {
  const u = String(uuid || "").toLowerCase()
  if (/^[0-9a-f]{4}$/.test(u)) return `0000${u}-0000-1000-8000-00805f9b34fb`
  if (/^[0-9a-f]{8}$/.test(u)) return `${u}-0000-1000-8000-00805f9b34fb`
  return u
}
const shortUuid = (uuid: string) => normUuid(uuid).slice(4, 8)

async function bounded<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error(message)), ms) }),
    ])
  } finally {
    if (timer) clearTimeout(timer)
  }
}

function connectionError(stage: string, cause: unknown): Error {
  const detail = cause instanceof Error ? cause.message : String(cause)
  const error = new Error(`PUQU — ${stage}. ${detail}`)
  error.name = "PuquConnectionError"
  return error
}

class PuquSession {
  readonly device: PuquDevice
  readonly tx: Characteristic
  readonly rx: Characteristic
  info: PuquPrinterInfo | null = null
  closed = false
  chunkSize = CHUNK_SIZE
  lastNotificationAt = 0
  private stateWaiters: Array<(state: PuquState) => void> = []
  private rawWaiters: Array<(chunk: Uint8Array) => void> = []

  constructor(device: PuquDevice, tx: Characteristic, rx: Characteristic) {
    this.device = device
    this.tx = tx
    this.rx = rx
    rx.addEventListener("characteristicvaluechanged", this.receive)
    device.addEventListener("gattserverdisconnected", this.disconnected)
  }

  receive = (event: unknown) => {
    const value = (event as { target?: { value?: DataView } }).target?.value
    if (!value || this.closed) return
    const chunk = new Uint8Array(value.buffer, value.byteOffset, value.byteLength).slice()
    this.lastNotificationAt = Date.now()
    for (const waiter of this.rawWaiters.splice(0)) waiter(chunk)
    const states = parsePuquStates(chunk)
    if (states.length) for (const waiter of this.stateWaiters.splice(0)) waiter(states[states.length - 1])
  }
  disconnected = () => this.dispose()

  dispose() {
    if (this.closed) return
    this.closed = true
    this.rx.removeEventListener("characteristicvaluechanged", this.receive)
    this.device.removeEventListener("gattserverdisconnected", this.disconnected)
    this.stateWaiters = []
    this.rawWaiters = []
    try { this.device.gatt?.disconnect() } catch { /* Already disconnected. */ }
  }

  async write(data: Uint8Array, onProgress?: (fraction: number) => void) {
    // No retries of a partially sent job: it could print a duplicate label.
    const tx = this.tx
    const send = (chunk: Uint8Array): Promise<unknown> => {
      if (tx.properties?.writeWithoutResponse && tx.writeValueWithoutResponse) return tx.writeValueWithoutResponse(chunk)
      if (tx.writeValueWithResponse) return tx.writeValueWithResponse(chunk)
      if (tx.writeValue) return tx.writeValue(chunk)
      return Promise.reject(new Error("PUQU: характеристика не поддерживает запись"))
    }
    for (let offset = 0; offset < data.length;) {
      if (this.closed || !this.device.gatt?.connected) throw new Error("PUQU: принтер отключён")
      const chunk = data.slice(offset, offset + this.chunkSize)
      let rejected = false
      try {
        await bounded(send(chunk).catch((error: unknown) => { rejected = true; throw error }),
          5000, "PUQU: принтер не подтвердил Bluetooth-запись")
      } catch (error) {
        // Some firmware rejects writes above the default ATT payload. Only an
        // explicitly rejected first chunk was not accepted, so only that one
        // is resent in smaller pieces; a timeout may already have printed.
        if (rejected && offset === 0 && chunk.length > SMALL_CHUNK_SIZE && !this.closed && this.device.gatt?.connected) {
          this.chunkSize = SMALL_CHUNK_SIZE
          continue
        }
        this.dispose()
        throw error
      }
      offset += chunk.length
      if (offset < data.length) await delay(CHUNK_DELAY_MS)
      onProgress?.(offset / data.length)
    }
  }

  async queryState(timeoutMs = 3000): Promise<PuquState> {
    const reply = new Promise<PuquState>((resolve) => this.stateWaiters.push(resolve))
    await this.write(PUQU_STATE_QUERY)
    return bounded(reply, timeoutMs, "PUQU: принтер не ответил на запрос состояния")
  }

  /** Q00/P1L stay silent here; models that answer report their head resolution. */
  async queryDpi(): Promise<number | null> {
    const reply = new Promise<number | null>((resolve) => {
      this.rawWaiters.push((chunk) => resolve(parsePuquDetailsDpi(chunk)))
    })
    await this.write(PUQU_DETAILS_QUERY)
    try {
      return await bounded(reply, 1500, "timeout")
    } catch {
      return null
    } finally {
      this.rawWaiters = []
    }
  }

  async waitReady() {
    const deadline = Date.now() + 30000
    while (Date.now() < deadline) {
      const state = await this.queryState()
      const problem = puquStateError(state)
      if (problem) throw new Error(`PUQU: ${problem}`)
      if (!state.printing) return
      await delay(300)
    }
    throw new Error("PUQU: принтер занят более 30 секунд")
  }

  /** The printer streams status while feeding; silence means the label is out. */
  async waitPrinted(rows: number) {
    const started = Date.now()
    const minimum = Math.max(3000, rows / 8 * 100)
    while (Date.now() - started < 15000) {
      await delay(200)
      if (this.closed) throw new Error("PUQU: Bluetooth-соединение прервано во время печати")
      if (Date.now() - started >= minimum && Date.now() - this.lastNotificationAt >= 800) return
    }
  }
}

let activeSession: PuquSession | null = null

export async function connectPuqu(): Promise<PuquSession & { info: PuquPrinterInfo }> {
  if (typeof navigator === "undefined") throw new Error("PUQU: подключение доступно только в браузере")
  const bluetooth = (navigator as unknown as {
    bluetooth?: { requestDevice(options: unknown): Promise<PuquDevice> }
  }).bluetooth
  if (!bluetooth) throw new Error("PUQU: Bluetooth недоступен. На Android — Chrome и HTTPS, на iPhone — приложение GOLDUCHET, Bluefy или Web BLE Browser")
  let device: PuquDevice
  try {
    // Model names differ across the PUQU range, so the chooser lists all
    // nearby devices; the GATT profile check below rejects anything else.
    device = await bluetooth.requestDevice({ acceptAllDevices: true, optionalServices: PUQU_OPTIONAL_SERVICES })
  } catch (cause) {
    if (cause instanceof Error && cause.name === "NotFoundError") {
      const error = new Error("PUQU: устройство не выбрано в окне Bluetooth. Выберите принтер и повторите подключение.")
      error.name = "PrinterChooserCancelled"
      throw error
    }
    throw connectionError("выбор устройства", cause)
  }
  if (activeSession?.device.id === device.id && !activeSession.closed && device.gatt?.connected && activeSession.info) {
    return activeSession as PuquSession & { info: PuquPrinterInfo }
  }
  activeSession?.dispose()
  const gatt = device.gatt
  if (!gatt) throw new Error("PUQU: устройство не предоставляет BLE GATT")
  let session: PuquSession | null = null
  let stage = "подключение"
  try {
    await bounded(gatt.connect(), 10000, "истекло время подключения")
    stage = "поиск BLE-сервиса принтера"
    const services: GattService[] = []
    if (gatt.getPrimaryService) {
      for (const uuid of PUQU_SERVICES) {
        try {
          services.push(await bounded(gatt.getPrimaryService(uuid), 4000, "timeout"))
        } catch { /* Service absent on this model. */ }
      }
    }
    if (!services.length && gatt.getPrimaryServices) {
      try {
        services.push(...await bounded(gatt.getPrimaryServices(), 5000, "timeout"))
      } catch { /* Reported below. */ }
    }
    let selected: { tx: Characteristic; rx: Characteristic } | null = null
    for (const service of services) {
      stage = `чтение характеристик сервиса ${service.uuid}`
      const characteristics = await bounded(service.getCharacteristics(), 5000, "timeout")
      const writable = characteristics.filter((c) => c.properties?.write || c.properties?.writeWithoutResponse)
      const notifying = characteristics.filter((c) => c.properties?.notify || c.properties?.indicate)
      const tx = writable.find((c) => WRITE_HINTS.includes(shortUuid(c.uuid))) ?? writable[0]
      const rx = notifying.find((c) => NOTIFY_HINTS.includes(shortUuid(c.uuid))) ?? notifying[0]
      if (tx && rx) {
        selected = { tx, rx }
        break
      }
    }
    if (!selected) {
      const visible = services.map((item) => item.uuid).join(", ") || "нет известных сервисов"
      throw new Error(`это не похоже на принтер PUQU (сервисы: ${visible}). Выберите принтер PUQU и закройте приложение PUQU Printing.`)
    }
    session = new PuquSession(device, selected.tx, selected.rx)
    stage = "включение ответов принтера"
    await bounded(selected.rx.startNotifications(), 5000, "timeout")
    await delay(300)
    stage = "проверка состояния"
    const state = await session.queryState()
    const problem = puquStateError(state)
    if (problem) throw new Error(problem)
    stage = "проверка разрешения"
    const dpi = await session.queryDpi()
    if (dpi === 300) {
      throw new Error("принтер сообщил 300 dpi; этот драйвер печатает только 203 dpi. Печать заблокирована, чтобы не исказить размер.")
    }
    session.info = { name: device.name || "PUQU", dpi: 203, printheadPx: Q00_PRINTHEAD_PX }
    activeSession = session
    return session as PuquSession & { info: PuquPrinterInfo }
  } catch (error) {
    if (session) session.dispose()
    else { try { gatt.disconnect() } catch { /* Preserve the original failure. */ } }
    throw connectionError(stage, error)
  }
}

export async function printPuquRaster(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  options: { copies: number; onProgress?: (value: string) => void },
) {
  if (!Number.isInteger(options.copies) || options.copies < 1 || options.copies > 100) {
    throw new Error("PUQU: укажите от 1 до 100 копий")
  }
  const { header, body } = puquPrintJob(rgba, width, height)
  const session = await connectPuqu()
  if (width > session.info.printheadPx) throw new Error(`PUQU: макет ${width} px шире головки ${session.info.printheadPx} px`)
  let transmissionStarted = false
  try {
    for (let copy = 0; copy < options.copies; copy++) {
      await session.waitReady()
      transmissionStarted = true
      await session.write(header)
      await delay(3)
      let lastProgress = -1
      await session.write(body, (fraction) => {
        const current = Math.floor(fraction * 100)
        if (current !== lastProgress) {
          lastProgress = current
          options.onProgress?.(`Передача PUQU: ${current}% · ${copy + 1}/${options.copies}`)
        }
      })
      await session.waitPrinted(height)
    }
    const problem = puquStateError(await session.queryState())
    if (problem) throw new Error(`PUQU: ${problem}`)
    options.onProgress?.("Данные переданы PUQU. Проверьте напечатанную этикетку.")
  } catch (cause) {
    session.dispose()
    const outcome = transmissionStarted
      ? "Этикетка могла напечататься полностью или частично; проверьте принтер перед повтором."
      : "Данные этикетки не передавались; проверьте принтер и повторите подключение."
    const error = new Error(`Передача PUQU прервана: ${cause instanceof Error ? cause.message : "ошибка"}. ${outcome}`)
    error.name = "PuquPrintError"
    throw error
  }
}
