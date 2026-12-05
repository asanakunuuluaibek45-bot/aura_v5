import { connectDejen, printDejenRaster, DEJEN_OPTIONAL_SERVICES, type DejenPrinterInfo, type DejenModelName } from "./dejen"
import { dejenContentLeftPx, dejenPageWidthPx } from "./dejen-protocol.mjs"
import { connectPuqu, printPuquRaster, PUQU_OPTIONAL_SERVICES, type PuquPrinterInfo } from "./puqu"
import { isStaleBluetoothLinkError } from "./printer-errors"

/**
 * Ювелирные форматы бирок.
 * Размеры в мм: T<ширина>*<высота>+<хвостик> или T<ш>*<в>-<прямоугольник>.
 * Пиксели рассчитаны по 203 dpi принтера Niimbot B1.
 */
export type JewelryLabelSizeKey =
  | "T25x30_45"    // T25*30+45 — бирка вертикальная
  | "T30x25_45"    // T30*25+45 — бирка с коротким хвостиком
  | "T30x25_50"    // T30*25+50 — бирка с длинным хвостиком
  | "T50x30_rect"  // T50*30-230 — прямоугольная бирка
  | "T12x30_d11"
  | "T12x50_d110"
  | "T25x30_horizontal"
  | "T30x25_horizontal"

// ---------------------------------------------------------------------------
// Профили Niimbot. B21, D11 и B3S используют совместимый протокол b1,
// но требуют проверки на конкретном устройстве.
// ---------------------------------------------------------------------------
type CommonPrinterProfile = {
  key: string
  displayName: string
  printheadPx: number
  /** Profile appears in the bundled driver's documented model table; this is not a physical test result. */
  driverDocumented: boolean
  supportsDirectBluetooth?: boolean
  /** Horizontal print placement correction in millimeters; negative moves content left. */
  printOffsetXmm?: number
  defaultLabelKey: JewelryLabelSizeKey
}

export type NiimbotPrinterProfile = NiimbotModel & CommonPrinterProfile & { driver?: "niimbot"; supportedIds: number[] }
export type DejenPrinterProfile = CommonPrinterProfile & {
  driver: "dejen"
  modelName: DejenModelName
  dpi: 300
  density: number
  maxWidthMm: number
  /** Printable page width; content is placed at the left edge of this page. */
  printableWidthMm?: number
}
export type PuquPrinterProfile = CommonPrinterProfile & {
  driver: "puqu"
  dpi: 203
  density: number
  maxWidthMm: number
}
export type PrinterProfile = NiimbotPrinterProfile | DejenPrinterProfile | PuquPrinterProfile
type IdentifiedPrinter = { profile: PrinterProfile; printer: NiimbotPrinterInfo | DejenPrinterInfo | PuquPrinterInfo }
/** Drivers in this app (not the external Niimbot bundle) that own their BLE session. */
const ownsBleSession = (profile: PrinterProfile): profile is DejenPrinterProfile | PuquPrinterProfile =>
  profile.driver === "dejen" || profile.driver === "puqu"

const makeProfile = (
  profile: Omit<NiimbotPrinterProfile, "label_type" | "speed"> & Partial<Pick<NiimbotPrinterProfile, "label_type" | "speed">>,
): NiimbotPrinterProfile => ({ label_type: 1, speed: 1, ...profile })

export const PRINTER_PROFILES: PrinterProfile[] = [
  makeProfile({ key: "b1", displayName: "Niimbot B1", label: "Niimbot B1", id: 4096, supportedIds: [4096], dpi: 203, protocol: "v4", task: "b1", density: 3, name_prefixes: ["B1"], printheadPx: 384, driverDocumented: true, defaultLabelKey: "T25x30_45" }),
  makeProfile({ key: "b21", displayName: "Niimbot B21", label: "Niimbot B21", id: 768, supportedIds: [768], dpi: 203, protocol: "v4", task: "b1", density: 3, name_prefixes: ["B21"], printheadPx: 384, driverDocumented: false, defaultLabelKey: "T25x30_45" }),
  makeProfile({ key: "d11", displayName: "Niimbot D11", label: "Niimbot D11", id: 512, supportedIds: [512], dpi: 203, protocol: "v4", task: "b1", density: 3, name_prefixes: ["D11"], printheadPx: 96, driverDocumented: false, defaultLabelKey: "T12x30_d11" }),
  makeProfile({ key: "d11h", displayName: "Niimbot D11_H", label: "Niimbot D11_H", id: 528, supportedIds: [528], dpi: 300, protocol: "v4", task: "v4", density: 3, name_prefixes: ["D11"], printheadPx: 144, driverDocumented: true, defaultLabelKey: "T12x30_d11" }),
  makeProfile({ key: "d110", displayName: "Niimbot D110", label: "Niimbot D110", id: 2304, supportedIds: [2304, 2305], dpi: 203, protocol: "v4", task: "b1", density: 3, name_prefixes: ["D110"], printheadPx: 96, driverDocumented: true, defaultLabelKey: "T12x50_d110" }),
  makeProfile({ key: "b3s", displayName: "Niimbot B3S", label: "Niimbot B3S", id: 256, supportedIds: [256, 260, 262], dpi: 203, protocol: "v4", task: "b1", density: 3, name_prefixes: ["B3S"], printheadPx: 576, driverDocumented: false, supportsDirectBluetooth: true, printOffsetXmm: 0, defaultLabelKey: "T30x25_horizontal" }),
  makeProfile({ key: "b1pro", displayName: "Niimbot B1 Pro", label: "Niimbot B1 Pro", id: 4097, supportedIds: [4097], dpi: 300, protocol: "v4", task: "v4", density: 3, name_prefixes: ["B1"], printheadPx: 584, driverDocumented: true, defaultLabelKey: "T25x30_45" }),
  makeProfile({ key: "b2pro", displayName: "Niimbot B2 Pro", label: "Niimbot B2 Pro", id: 6912, supportedIds: [6912], dpi: 300, protocol: "v4", task: "v4", density: 3, name_prefixes: ["B2"], printheadPx: 576, driverDocumented: true, defaultLabelKey: "T25x30_45" }),
  makeProfile({ key: "m2h", displayName: "Niimbot M2-H", label: "Niimbot M2-H", id: 4608, supportedIds: [4608], dpi: 300, protocol: "v4", task: "b1", density: 3, name_prefixes: ["M2"], printheadPx: 567, driverDocumented: true, defaultLabelKey: "T25x30_45" }),
  makeProfile({ key: "n1", displayName: "Niimbot N1", label: "Niimbot N1", id: 3586, supportedIds: [3586], dpi: 203, protocol: "v4", task: "b1", density: 3, name_prefixes: ["N1"], printheadPx: 96, driverDocumented: true, defaultLabelKey: "T12x50_d110" }),
  // Conservative 300-dpi canvas limits from the advertised printable widths.
  // The BLE driver requires the actual DPI/head-width reply before printing.
  { driver: "dejen", key: "dejen-dp30p", modelName: "DP30P", displayName: "Dejen DP30P", dpi: 300, density: 3, printheadPx: 945, maxWidthMm: 80, printableWidthMm: 72, driverDocumented: false, supportsDirectBluetooth: true, defaultLabelKey: "T30x25_horizontal" },
  { driver: "dejen", key: "dejen-dp27p", modelName: "DP27P", displayName: "Dejen DP27P", dpi: 300, density: 3, printheadPx: 567, maxWidthMm: 48, driverDocumented: false, supportsDirectBluetooth: true, defaultLabelKey: "T25x30_45" },
  // Q00/P1L protocol (203 dpi, 384-dot head). Other PUQU series that answer
  // with 300 dpi are refused at connect time instead of printing mis-scaled.
  { driver: "puqu", key: "puqu", displayName: "PUQU (Q00 / P1L / Q-серия)", dpi: 203, density: 3, printheadPx: 384, maxWidthMm: 48, driverDocumented: false, supportsDirectBluetooth: true, defaultLabelKey: "T25x30_45" },
]

export const NIIMBOT_MODEL: PrinterProfile = PRINTER_PROFILES[0]
export const getPrinterProfile = (key: string): PrinterProfile =>
  PRINTER_PROFILES.find((profile) => profile.key === key) ?? PRINTER_PROFILES[0]

const PRINTER_MODEL_STORAGE_KEY = "sklad:printer-model"
const PRINTER_DEVICE_STORAGE_KEY = "sklad:printer-device-id"
const PRINTER_NAME_STORAGE_KEY = "sklad:printer-device-name"
const PRINTER_CONNECTION_EVENT = "aura:printer-connection-change"

export type PrinterConnectionStatus = "checking" | "connected" | "disconnected" | "unsupported" | "connecting"

export type PrinterConnectionSnapshot = {
  status: PrinterConnectionStatus
  modelKey: string
  deviceName: string | null
  hasRememberedDevice: boolean
  error: string | null
}

type BluetoothDeviceLike = {
  id: string
  name?: string | null
  gatt?: {
    connected: boolean
    connect: () => Promise<unknown>
    disconnect?: () => void
  } | null
  addEventListener?: (type: string, listener: () => void) => void
  removeEventListener?: (type: string, listener: () => void) => void
}

type BluetoothAccessLike = {
  requestDevice: (options?: unknown) => Promise<BluetoothDeviceLike>
  getDevices?: () => Promise<BluetoothDeviceLike[]>
}

type BluetoothRequestMode = "choose" | "remembered"

const initialPrinterSnapshot: PrinterConnectionSnapshot = {
  status: "disconnected",
  modelKey: NIIMBOT_MODEL.key,
  deviceName: null,
  hasRememberedDevice: false,
  error: null,
}

let printerSnapshot = initialPrinterSnapshot
let activePrinterDevice: BluetoothDeviceLike | null = null
let disconnectListener: (() => void) | null = null
let monitorStarted = false
let operationQueue: Promise<unknown> = Promise.resolve()
/**
 * True when the BLE link was dropped or re-opened outside the Niimbot driver.
 * The driver keeps its GATT characteristic between prints; iOS Web Bluetooth
 * browsers can invalidate those handles on reconnect and reject writes with a
 * bare native code such as "2" (the domain is not supplied). The next
 * print must rebuild the driver session from the remembered device first.
 */
let niimbotLinkStale = false
let intentionalDisconnect = false
const printerStateListeners = new Set<(snapshot: PrinterConnectionSnapshot) => void>()

function readStoredPrinterModel(): string {
  if (typeof window === "undefined") return NIIMBOT_MODEL.key
  try {
    const key = window.localStorage.getItem(PRINTER_MODEL_STORAGE_KEY)
    return key && PRINTER_PROFILES.some((profile) => profile.key === key) ? key : NIIMBOT_MODEL.key
  } catch {
    return NIIMBOT_MODEL.key
  }
}

function readStoredDeviceId(): string | null {
  if (typeof window === "undefined") return null
  try {
    return window.localStorage.getItem(PRINTER_DEVICE_STORAGE_KEY)
  } catch {
    return null
  }
}

function readStoredDeviceName(): string | null {
  if (typeof window === "undefined") return null
  try {
    return window.localStorage.getItem(PRINTER_NAME_STORAGE_KEY)
  } catch {
    return null
  }
}

function publishPrinterSnapshot(update: Partial<PrinterConnectionSnapshot>) {
  printerSnapshot = {
    ...printerSnapshot,
    ...update,
    modelKey: readStoredPrinterModel(),
    deviceName: readStoredDeviceName(),
    hasRememberedDevice: Boolean(readStoredDeviceId()),
  }
  for (const listener of printerStateListeners) listener(printerSnapshot)
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(PRINTER_CONNECTION_EVENT, { detail: printerSnapshot }))
  }
}

export function getPrinterConnectionSnapshot(): PrinterConnectionSnapshot {
  return {
    ...printerSnapshot,
    modelKey: readStoredPrinterModel(),
    deviceName: readStoredDeviceName(),
    hasRememberedDevice: Boolean(readStoredDeviceId()),
  }
}

export function subscribeToPrinterConnection(listener: (snapshot: PrinterConnectionSnapshot) => void) {
  printerStateListeners.add(listener)
  return () => {
    printerStateListeners.delete(listener)
  }
}

export function savePrinterModelKey(key: string) {
  const profile = getPrinterProfile(key)
  const previous = getPrinterProfile(readStoredPrinterModel())
  const resetDevice = previous.key !== profile.key && (ownsBleSession(previous) || ownsBleSession(profile))
  if (resetDevice) {
    const old = activePrinterDevice
    if (old && disconnectListener) old.removeEventListener?.("gattserverdisconnected", disconnectListener)
    activePrinterDevice = null
    disconnectListener = null
    try { old?.gatt?.disconnect?.() } catch { /* Already disconnected. */ }
    clearSavedPrinterDevice()
  }
  try {
    window.localStorage.setItem(PRINTER_MODEL_STORAGE_KEY, profile.key)
  } catch {
    // The active selection still works for this page if storage is unavailable.
  }
  publishPrinterSnapshot({ modelKey: profile.key, error: null })
}

function savePrinterDevice(device: BluetoothDeviceLike, modelKey: string) {
  try {
    window.localStorage.setItem(PRINTER_DEVICE_STORAGE_KEY, device.id)
    if (device.name) window.localStorage.setItem(PRINTER_NAME_STORAGE_KEY, device.name)
    window.localStorage.setItem(PRINTER_MODEL_STORAGE_KEY, getPrinterProfile(modelKey).key)
  } catch {
    // Keep the live Bluetooth device usable even when local storage is blocked.
  }
  watchPrinterDevice(device)
  publishPrinterSnapshot({ status: "connecting", modelKey, error: null })
}

function clearSavedPrinterDevice() {
  try {
    window.localStorage.removeItem(PRINTER_DEVICE_STORAGE_KEY)
    window.localStorage.removeItem(PRINTER_NAME_STORAGE_KEY)
  } catch {
    // Device selection can still continue for this page.
  }
  publishPrinterSnapshot({ status: "disconnected", error: null })
}

function getBluetoothAccess(): BluetoothAccessLike {
  const connectionIsLive = Boolean(activePrinterDevice?.gatt?.connected) || printerSnapshot.status === "connected"
  const markUnavailable = () => {
    publishPrinterSnapshot({
      status: connectionIsLive ? "connected" : "unsupported",
      error: null,
    })
  }

  if (typeof navigator === "undefined") throw new Error("Bluetooth доступен только в браузере.")
  if (typeof window !== "undefined" && !window.isSecureContext) {
    markUnavailable()
    throw new Error("Web Bluetooth работает только по HTTPS или на localhost. Откройте GOLDUCHET в Chrome или Edge на устройстве с Bluetooth.")
  }
  const bluetooth = (navigator as Navigator & { bluetooth?: BluetoothAccessLike }).bluetooth
  if (!bluetooth?.requestDevice) {
    markUnavailable()
    throw new Error("Web Bluetooth недоступен. Откройте приложение в Chrome или Edge на устройстве с Bluetooth.")
  }
  return bluetooth
}

function enqueuePrinterOperation<T>(operation: () => Promise<T>): Promise<T> {
  const current = operationQueue.then(operation, operation)
  operationQueue = current.then(
    () => undefined,
    () => undefined,
  )
  return current
}

function watchPrinterDevice(device: BluetoothDeviceLike) {
  if (activePrinterDevice === device && disconnectListener) return
  if (activePrinterDevice && disconnectListener) {
    activePrinterDevice.removeEventListener?.("gattserverdisconnected", disconnectListener)
  }

  activePrinterDevice = device
  disconnectListener = () => {
    niimbotLinkStale = true
    if (intentionalDisconnect) return
    if (readStoredDeviceId() !== device.id) return
    publishPrinterSnapshot({ status: "disconnected", error: null })
    // iOS wrappers can keep invalid native handles after a disconnect. Let the
    // user reopen the chooser rather than reconnecting those handles in a loop.
    if (!isAppleBluetoothBrowser()) retryPrinterConnection(device, 0)
  }
  device.addEventListener?.("gattserverdisconnected", disconnectListener)
}

function retryPrinterConnection(device: BluetoothDeviceLike, attempt: number) {
  const delays = [500, 1200, 2500]
  if (attempt >= delays.length || typeof window === "undefined") return
  window.setTimeout(() => {
    void enqueuePrinterOperation(async () => {
      if (intentionalDisconnect || activePrinterDevice !== device || readStoredDeviceId() !== device.id || !device.gatt || device.gatt.connected) return
      publishPrinterSnapshot({ status: "connecting", error: null })
      try {
        await device.gatt.connect()
        niimbotLinkStale = true
        publishPrinterSnapshot({ status: "connected", error: null })
      } catch {
        publishPrinterSnapshot({ status: "disconnected", error: null })
        retryPrinterConnection(device, attempt + 1)
      }
    })
  }, delays[attempt])
}

async function restoreRememberedPrinter() {
  const deviceId = readStoredDeviceId()
  if (!deviceId) {
    const status = activePrinterDevice?.gatt?.connected ? "connected" : "disconnected"
    publishPrinterSnapshot({ status, error: null })
    return
  }

  const bluetooth = getBluetoothAccess()
  if (!bluetooth.getDevices) {
    const stillConnected = Boolean(activePrinterDevice?.gatt?.connected) || printerSnapshot.status === "connected"
    publishPrinterSnapshot({ status: stillConnected ? "connected" : "disconnected", error: null })
    return
  }
  // Restoring a raw GATT link on focus races the driver's service discovery.
  // iOS must reconnect through the explicit button and a fresh driver session.
  if (isAppleBluetoothBrowser()) {
    const connected = Boolean(activePrinterDevice?.gatt?.connected)
    if (!connected) niimbotLinkStale = true
    publishPrinterSnapshot({ status: connected ? "connected" : "disconnected", error: null })
    return
  }
  const devices = await bluetooth.getDevices().catch(() => [])
  const device =
    devices.find((item) => item.id === deviceId) ??
    (activePrinterDevice?.id === deviceId && activePrinterDevice.gatt?.connected ? activePrinterDevice : undefined)
  if (!device) {
    publishPrinterSnapshot({ status: "disconnected", error: null })
    return
  }

  watchPrinterDevice(device)
  if (device.gatt?.connected) {
    publishPrinterSnapshot({ status: "connected", error: null })
    return
  }

  publishPrinterSnapshot({ status: "connecting", error: null })
  try {
    await device.gatt?.connect()
    niimbotLinkStale = true
    publishPrinterSnapshot({ status: device.gatt?.connected ? "connected" : "disconnected", error: null })
  } catch {
    publishPrinterSnapshot({ status: "disconnected", error: null })
  }
}

export function startPrinterConnectionMonitor() {
  if (typeof window === "undefined" || monitorStarted) return
  monitorStarted = true
  publishPrinterSnapshot({ status: "checking", error: null })
  void enqueuePrinterOperation(restoreRememberedPrinter).catch(() => {
    if (printerSnapshot.status !== "unsupported") {
      publishPrinterSnapshot({ status: "disconnected", error: null })
    }
  })
  window.addEventListener("focus", () => {
    void enqueuePrinterOperation(restoreRememberedPrinter).catch(() => undefined)
  })
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") {
      void enqueuePrinterOperation(restoreRememberedPrinter).catch(() => undefined)
    }
  })
}

/**
 * Resolve the saved printer without opening the browser chooser.
 * Prefers the live device object from this page (works even where getDevices()
 * is missing, e.g. some iOS Bluetooth browsers), then the permitted-device list
 * by id, then by advertised name (iOS can hand out a new id for the same printer).
 */
async function findRememberedDevice(
  bluetooth: BluetoothAccessLike,
  deviceId: string,
): Promise<BluetoothDeviceLike | null> {
  if (activePrinterDevice?.id === deviceId) return activePrinterDevice
  if (!bluetooth.getDevices) return null
  const devices = await bluetooth.getDevices().catch(() => [] as BluetoothDeviceLike[])
  const byId = devices.find((item) => item.id === deviceId)
  if (byId) return byId
  const name = readStoredDeviceName()
  if (!name) return null
  const byName = devices.filter((item) => item.name === name)
  return byName.length === 1 ? byName[0] : null
}

function hasGetDevices(): boolean {
  if (typeof navigator === "undefined") return false
  const bluetooth = (navigator as Navigator & { bluetooth?: BluetoothAccessLike }).bluetooth
  return typeof bluetooth?.getDevices === "function"
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

function isAppleBluetoothBrowser(): boolean {
  if (typeof navigator === "undefined") return false
  const ua = navigator.userAgent || ""
  return /Bluefy|iPhone|iPad|iPod/i.test(ua) || (/Macintosh/i.test(ua) && navigator.maxTouchPoints > 1)
}

/**
 * Drop the driver's cached GATT session so the next call rediscovers fresh handles.
 * `freshDevice` also discards this page's device object (only when getDevices()
 * can hand out a new one), for browsers whose device wrapper itself goes stale.
 */
async function resetNiimbotLink(api: NiimbotApi, freshDevice = false) {
  const old = activePrinterDevice
  if (old && disconnectListener) old.removeEventListener?.("gattserverdisconnected", disconnectListener)
  disconnectListener = null
  intentionalDisconnect = true
  try {
    await api.disconnect()
  } catch {
    // The link may already be gone; the next connect starts from scratch anyway.
  } finally {
    try { old?.gatt?.disconnect?.() } catch { /* Already disconnected. */ }
    if (freshDevice && hasGetDevices()) activePrinterDevice = null
    intentionalDisconnect = false
  }
  niimbotLinkStale = true
  // CoreBluetooth needs a moment between disconnect and reconnect.
  await sleep(isAppleBluetoothBrowser() ? 900 : 400)
}

/** Must run directly in the click handler, before imports, queues or disconnects. */
function requestPrinterFromGesture(profileKey: string): Promise<BluetoothDeviceLike> {
  const profile = getPrinterProfile(profileKey)
  const bluetooth = getBluetoothAccess()
  const options = profile.driver === "dejen"
    ? { filters: [{ namePrefix: profile.modelName }], optionalServices: DEJEN_OPTIONAL_SERVICES }
    : profile.driver === "puqu"
      ? { acceptAllDevices: true, optionalServices: PUQU_OPTIONAL_SERVICES }
      : { filters: profile.name_prefixes.map((namePrefix) => ({ namePrefix })), optionalServices: ["e7810a71-73ae-499d-8c15-faa9aef0c3f2"] }
  const selection = bluetooth.requestDevice(options)
  // The operation queue may still be finishing a previous operation.
  void selection.catch(() => undefined)
  return selection
}

async function withPrinterDeviceSelection<T>(
  modelKey: string,
  mode: BluetoothRequestMode,
  action: () => Promise<T>,
  selection?: Promise<BluetoothDeviceLike>,
): Promise<T> {
  const bluetooth = getBluetoothAccess()
  const originalRequestDevice = bluetooth.requestDevice.bind(bluetooth)
  const previousDescriptor = Object.getOwnPropertyDescriptor(bluetooth, "requestDevice")

  const chooseAndRememberDevice = async (_options?: unknown) => {
    publishPrinterSnapshot({ status: "connecting", modelKey, error: null })
    const device = await (selection ?? originalRequestDevice(_options))
    savePrinterDevice(device, modelKey)
    return device
  }

  const requestRememberedDevice = async (_options?: unknown) => {
    if (mode === "choose") {
      return chooseAndRememberDevice(_options)
    }

    const deviceId = readStoredDeviceId()
    if (!deviceId) {
      // Printing is also the first-connect path: open the browser chooser from
      // the user's print click instead of requiring a separate settings dialog.
      return chooseAndRememberDevice(_options)
    }

    const device = await findRememberedDevice(bluetooth, deviceId)
    if (!device) return chooseAndRememberDevice(_options)
    if (device.id !== deviceId) savePrinterDevice(device, modelKey)
    watchPrinterDevice(device)
    return device
  }

  try {
    Object.defineProperty(bluetooth, "requestDevice", {
      configurable: true,
      writable: true,
      value: requestRememberedDevice,
    })
  } catch {
    throw new Error("Не удалось включить автоматический выбор сохранённого Bluetooth-принтера. Обновите Chrome или Edge.")
  }

  try {
    const result = await action()
    const deviceId = readStoredDeviceId()
    const devices = bluetooth.getDevices ? await bluetooth.getDevices().catch(() => []) : []
    const device = devices.find((item) => item.id === deviceId) ?? activePrinterDevice
    if (device && (!deviceId || device.id === deviceId)) {
      watchPrinterDevice(device)
      if (!device.gatt?.connected) {
        try {
          await device.gatt?.connect()
          niimbotLinkStale = true
        } catch {
          // Printing may have succeeded even if the printer powered down immediately afterwards.
        }
      }
      publishPrinterSnapshot({
        status: device.gatt?.connected ? "connected" : "disconnected",
        error: null,
      })
    }
    return result
  } catch (error) {
    const deviceStillConnected =
      activePrinterDevice?.id === readStoredDeviceId() && Boolean(activePrinterDevice.gatt?.connected)
    publishPrinterSnapshot({
      status: deviceStillConnected ? "connected" : "disconnected",
      error: error instanceof Error ? error.message : "Ошибка Bluetooth-подключения",
    })
    throw error
  } finally {
    if (previousDescriptor) {
      Object.defineProperty(bluetooth, "requestDevice", previousDescriptor)
    } else {
      Reflect.deleteProperty(bluetooth, "requestDevice")
    }
  }
}

async function identifyPrinterOperation(
  profileKey: string,
  mode: BluetoothRequestMode,
  selection?: Promise<BluetoothDeviceLike>,
): Promise<IdentifiedPrinter> {
  const selected = getPrinterProfile(profileKey)
  if (selected.supportsDirectBluetooth === false) {
    throw new Error(`${selected.displayName} не поддерживается прямым Bluetooth-драйвером в этой версии. Подготовьте PNG и отправьте его через приложение Niimbot.`)
  }

  if (selected.driver === "dejen") {
    return withPrinterDeviceSelection(selected.key, mode, async () => {
      const session = await connectDejen(selected.modelName)
      savePrinterModelKey(selected.key)
      publishPrinterSnapshot({ status: "connected", modelKey: selected.key, error: null })
      return { profile: selected, printer: session.info }
    }, selection)
  }
  if (selected.driver === "puqu") {
    return withPrinterDeviceSelection(selected.key, mode, async () => {
      const session = await connectPuqu()
      savePrinterModelKey(selected.key)
      publishPrinterSnapshot({ status: "connected", modelKey: selected.key, error: null })
      return { profile: selected, printer: session.info }
    }, selection)
  }
  const api = await loadNiimbot()
  return withPrinterDeviceSelection(selected.key, mode, async () => {
    if (mode === "choose" || niimbotLinkStale) await resetNiimbotLink(api)
    let info: NiimbotPrinterInfo
    try {
      info = await api.identify(selected)
    } catch (error) {
      if (!isStaleBluetoothLinkError(error)) throw error
      await resetNiimbotLink(api)
      info = await api.identify(selected)
    }
    niimbotLinkStale = false
    const printer = api.printer ?? info
    const matches = PRINTER_PROFILES.filter((profile): profile is NiimbotPrinterProfile => !ownsBleSession(profile) && profile.supportedIds.includes(printer.modelId))
    const profile = matches.find((item) => item.key === selected.key) ?? (matches.length === 1 ? matches[0] : undefined)
    if (!profile) {
      throw new Error(`Принтер ответил ID ${printer.modelId}, но модель неоднозначна или не входит в список. Выберите модель вручную.`)
    }
    const detectedProfile = { ...profile, id: printer.modelId }
    savePrinterModelKey(detectedProfile.key)
    publishPrinterSnapshot({ status: "connected", modelKey: detectedProfile.key, error: null })
    return { profile: detectedProfile, printer }
  }, selection)
}

export function identifyPrinter(profileKey: string): Promise<IdentifiedPrinter> {
  const selection = requestPrinterFromGesture(profileKey)
  return enqueuePrinterOperation(() => identifyPrinterOperation(profileKey, "choose", selection))
}

export function reconnectPrinter(profileKey: string): Promise<IdentifiedPrinter> {
  if (isAppleBluetoothBrowser()) return identifyPrinter(profileKey)
  return enqueuePrinterOperation(() => identifyPrinterOperation(profileKey, "remembered"))
}

export function changePrinterDevice(profileKey: string): Promise<IdentifiedPrinter> {
  const selection = requestPrinterFromGesture(profileKey)
  return enqueuePrinterOperation(async () => {
    // Do not discard a working selection if the user cancels the chooser.
    await selection
    clearSavedPrinterDevice()
    try {
      if (ownsBleSession(getPrinterProfile(profileKey))) {
        if (activePrinterDevice && disconnectListener) activePrinterDevice.removeEventListener?.("gattserverdisconnected", disconnectListener)
        disconnectListener = null
        activePrinterDevice?.gatt?.disconnect?.()
      }
    } catch {
      // Selecting another printer should still work if the old device is already gone.
    }
    return identifyPrinterOperation(profileKey, "choose", selection)
  })
}

// ---------------------------------------------------------------------------
// Реестр ювелирных форматов бирок (v15)
// ---------------------------------------------------------------------------
export type LabelSizeDef = NiimbotSize & {
  key: JewelryLabelSizeKey
  label: string
  /** Ширина рабочей области холста (печатная зона), px */
  w_px: number
  /** Высота рабочей области холста (печатная зона), px */
  h_px: number
}

export const LABEL_SIZES: Record<JewelryLabelSizeKey, LabelSizeDef> = {
  T25x30_45: {
    key: "T25x30_45",
    label: "T25*30+45",
    w_px: 200,
    h_px: 240,
  },
  T30x25_45: {
    key: "T30x25_45",
    label: "T30*25+45",
    w_px: 240,
    h_px: 200,
  },
  T30x25_50: {
    key: "T30x25_50",
    label: "T30*25+50",
    w_px: 240,
    h_px: 200,
  },
  T25x30_horizontal: {
    key: "T25x30_horizontal",
    label: "Горизонтальный T25*30+45",
    w_px: 240,
    h_px: 200,
  },
  T30x25_horizontal: {
    key: "T30x25_horizontal",
    label: "Горизонтальный T30*25+45",
    w_px: 200,
    h_px: 240,
  },
  T50x30_rect: {
    key: "T50x30_rect",
    label: "T50*30-230",
    w_px: 400,
    h_px: 240,
  },
  T12x30_d11: {
    key: "T12x30_d11",
    label: "T12×30 · D11",
    w_px: 96,
    h_px: 240,
  },
  T12x50_d110: {
    key: "T12x50_d110",
    label: "T12×50 · D110",
    w_px: 96,
    h_px: 400,
  },
}

/** Форматы, которые доступны в меню выбора макета. Старые и узкие варианты
 * остаются в реестре для загрузки ранее сохранённых шаблонов и принтерных профилей. */
export const LABEL_SIZE_SELECT_KEYS: JewelryLabelSizeKey[] = [
  "T25x30_45",
  "T30x25_45",
  "T30x25_50",
  "T25x30_horizontal",
  "T30x25_horizontal",
]

/** Размер по умолчанию */
export const DEFAULT_SIZE_KEY: JewelryLabelSizeKey = "T25x30_45"

/** Возвращает описание формата по ключу. */
export function getLabelSizeDef(key: JewelryLabelSizeKey): LabelSizeDef {
  return LABEL_SIZES[key] ?? LABEL_SIZES[DEFAULT_SIZE_KEY]
}

export const NIIMBOT_SIZE = LABEL_SIZES[DEFAULT_SIZE_KEY]
export const LABEL_WIDTH = NIIMBOT_SIZE.w_px
export const LABEL_HEIGHT = NIIMBOT_SIZE.h_px

// ---------------------------------------------------------------------------
// Загрузка CJS-драйвера Niimbot
// ---------------------------------------------------------------------------
export async function loadNiimbot(): Promise<NiimbotApi> {
  if (typeof window === "undefined") throw new Error("Печать доступна только в браузере")
  if (!window.Niimbot) await import("niimbot-web-bluetooth")
  const api = window.Niimbot
  if (!api) throw new Error("Не удалось загрузить драйвер Niimbot")
  if (!api.isSupported()) {
    throw new Error("Web Bluetooth не поддерживается браузером. Используйте Chrome, Edge или Opera.")
  }
  return api
}

// ---------------------------------------------------------------------------
// Утилиты холста
// ---------------------------------------------------------------------------
export function canvasToLabelDataUrl(
  source: HTMLCanvasElement,
  size: NiimbotSize = LABEL_SIZES[DEFAULT_SIZE_KEY],
  /**
   * Полная ширина страницы, которую ожидает принтер (ось печатающей головки).
   * Для task "b1" (B1/B21/D11) страница ВСЕГДА равна ширине головки, иначе
   * строки растра уходят с неверным stride и печатается только первая полоса.
   * Макет центрируется по горизонтали внутри этой страницы; содержимое этикетки
   * и его координаты при этом не меняются (ось подачи также не меняется).
   */
  pageW: number = size.w_px,
  /** Horizontal print correction in printer pixels; negative moves content left. */
  offsetXpx = 0,
): string {
  const contentW = size.w_px
  const targetH = size.h_px
  const targetW = Math.max(pageW, contentW)

  const out = document.createElement("canvas")
  out.width = targetW
  out.height = targetH
  const outCtx = out.getContext("2d", { willReadFrequently: true })
  if (!outCtx) throw new Error("Не удалось подготовить буфер масштабирования")
  outCtx.imageSmoothingEnabled = false

  // Заполнение белым фоном для исключения прозрачных пикселей
  outCtx.fillStyle = "#ffffff"
  outCtx.fillRect(0, 0, targetW, targetH)

  // При отсутствии/неизвестной ширине рулона B1 печатает по всей головке.
  // Белые поля центрируют этикетку на ленте, не сдвигая элементы внутри макета.
  const maxLeft = targetW - contentW
  const centeredLeft = Math.floor(maxLeft / 2)
  const left = Math.max(0, Math.min(maxLeft, centeredLeft + Math.round(offsetXpx)))
  outCtx.drawImage(source, left, 0, contentW, targetH)

  return out.toDataURL("image/png")
}

/**
 * Ширина страницы для SetPageSize.
 * task "b1": ширина печатающей головки, выровненная по 8 px — требование
 * протокола 3 (см. docs/protocol-v4.md драйвера). task "v4": ширина этикетки.
 */
export function getPageWidthPx(model: PrinterProfile, contentW: number): number {
  if (model.driver === "dejen" || model.driver === "puqu" || model.task !== "b1") return contentW
  const head = Math.floor(model.printheadPx / 8) * 8
  return Math.max(head, Math.ceil(contentW / 8) * 8)
}

// ---------------------------------------------------------------------------
// Функция печати с защитой от переполнения буфера Bluetooth
// ---------------------------------------------------------------------------
export async function printCanvas(
  source: HTMLCanvasElement,
  sizeDef: LabelSizeDef = LABEL_SIZES[DEFAULT_SIZE_KEY],
  opts: { model?: PrinterProfile; copies?: number; density?: number; onProgress?: (s: number | string) => void } = {},
) {
  const model = opts.model ?? NIIMBOT_MODEL
  if (model.supportsDirectBluetooth === false) {
    throw new Error(`${model.displayName}: прямое Bluetooth-подключение не поддерживается. Скачайте PNG и откройте его в приложении Niimbot.`)
  }
  if (model.driver === "dejen") {
    const contentWidth = Math.round(sizeDef.w_px * model.dpi / 203)
    const height = Math.round(sizeDef.h_px * model.dpi / 203)
    const width = dejenPageWidthPx(contentWidth, model.dpi, model.printableWidthMm)
    if (width > model.printheadPx) throw new Error("Печатная область шире печатающей головки " + model.displayName)
    const buffer = document.createElement("canvas")
    buffer.width = width
    buffer.height = height
    const context = buffer.getContext("2d", { willReadFrequently: true })
    if (!context) throw new Error("Не удалось подготовить растр Dejen")
    context.imageSmoothingEnabled = false
    context.fillStyle = "#fff"
    context.fillRect(0, 0, width, height)
    // Horizontal labels stay at the left edge; all other formats are centered on the head.
    const isHorizontal = sizeDef.key === "T25x30_horizontal" || sizeDef.key === "T30x25_horizontal"
    const left = dejenContentLeftPx(width, contentWidth, isHorizontal)
    context.drawImage(source, left, 0, contentWidth, height)
    const rgba = context.getImageData(0, 0, width, height).data
    await enqueuePrinterOperation(() => withPrinterDeviceSelection(model.key, "remembered", () =>
      printDejenRaster(rgba, width, height, {
        model: model.modelName, copies: opts.copies ?? 1, density: opts.density ?? model.density,
        onProgress: opts.onProgress,
      }),
    ))
    return
  }
  if (model.driver === "puqu") {
    // 203 dpi matches the canvas, so the label is sent 1:1 at its own width.
    const width = sizeDef.w_px
    const height = sizeDef.h_px
    if (width > model.printheadPx) throw new Error("Печатная область шире печатающей головки " + model.displayName)
    const buffer = document.createElement("canvas")
    buffer.width = width
    buffer.height = height
    const context = buffer.getContext("2d", { willReadFrequently: true })
    if (!context) throw new Error("Не удалось подготовить растр PUQU")
    context.imageSmoothingEnabled = false
    context.fillStyle = "#fff"
    context.fillRect(0, 0, width, height)
    context.drawImage(source, 0, 0, width, height)
    const rgba = context.getImageData(0, 0, width, height).data
    await enqueuePrinterOperation(() => withPrinterDeviceSelection(model.key, "remembered", () =>
      printPuquRaster(rgba, width, height, { copies: opts.copies ?? 1, onProgress: opts.onProgress }),
    ))
    return
  }
  const api = await loadNiimbot()
  const scale = model.dpi / 203
  const contentW = Math.round(sizeDef.w_px * scale)
  const contentSize: NiimbotSize = {
    w_px: contentW,
    h_px: Math.round(sizeDef.h_px * scale),
    dpi: model.dpi,
  }
  if (contentW > model.printheadPx) {
    throw new Error(
      `Макет шириной ${contentW} px превышает печатаемую ширину ${model.displayName} (${model.printheadPx} px). Выберите более узкий формат этикетки.`,
    )
  }

  // Растр и SetPageSize должны иметь одинаковую ширину страницы.
  const pageW = getPageWidthPx(model, contentW)
  const targetSize: NiimbotSize = { ...contentSize, w_px: pageW }

  // B1 требует paced-запись, но 10 мс — минимальный интервал, подтверждённый
  // драйвером как безопасный для этой модели. 50 мс заметно замедляли печать.
  api.WRITE_MODE = model.task === "b1" ? "paced" : null
  api.PACE_MS = 10

  const isHorizontalLabel = sizeDef.key === "T25x30_horizontal" || sizeDef.key === "T30x25_horizontal"
  const centeredLeftPx = Math.floor(Math.max(0, pageW - contentW) / 2)
  const alignLeftOffsetXpx = isHorizontalLabel ? -centeredLeftPx : 0
  const printerOffsetXpx = Math.round((model.printOffsetXmm ?? 0) * model.dpi / 25.4)
  const horizontalB3sMarginPx = isHorizontalLabel && model.key === "b3s"
    ? Math.round(1.2 * model.dpi / 25.4)
    : 0
  const offsetXpx = alignLeftOffsetXpx + printerOffsetXpx + horizontalB3sMarginPx
  const dataUrl = canvasToLabelDataUrl(source, contentSize, pageW, offsetXpx)

  const baseWriteMode: NiimbotApi["WRITE_MODE"] = model.task === "b1" ? "paced" : null
  const printOnce = () =>
    api.printImage(dataUrl, {
      model,
      size: targetSize,
      copies: Math.max(1, opts.copies ?? 1),
      density: opts.density ?? model.density,
      onProgress: (p: number | string) => {
        if (typeof p === "number") {
          opts.onProgress?.(`Печать: ${Math.round(p * 100)}%`)
        } else {
          opts.onProgress?.(String(p))
        }
      },
    })

  await enqueuePrinterOperation(() =>
    withPrinterDeviceSelection(model.key, "remembered", async () => {
      opts.onProgress?.(`Подключение к ${model.displayName}...`)
      // A link that dropped or was re-opened outside the driver leaves stale
      // GATT handles; rebuild the session before sending the first byte.
      if (niimbotLinkStale) await resetNiimbotLink(api)

      // Only retry connection/identification, before a print job has started.
      // A failed raster write may already have printed some labels.
      api.WRITE_MODE = baseWriteMode
      try {
        try {
          await api.connect(model)
        } catch (error) {
          if (!isStaleBluetoothLinkError(error)) throw error
          opts.onProgress?.("Переподключение к принтеру...")
          await resetNiimbotLink(api, true)
          await api.connect(model)
        }
        niimbotLinkStale = false
        await printOnce()
      } catch (error) {
        niimbotLinkStale = true
        throw error
      } finally {
        api.WRITE_MODE = baseWriteMode
      }
    }),
  )
}

export async function printPrinterTestLabel(profileKey: string) {
  if (typeof document === "undefined") throw new Error("Тестовая печать доступна только в браузере.")
  const profile = getPrinterProfile(profileKey)
  const size = profile.key === "b3s" || ownsBleSession(profile) ? LABEL_SIZES[profile.defaultLabelKey] : LABEL_SIZES.T12x30_d11
  if (profile.supportsDirectBluetooth === false) {
    throw new Error(`${profile.displayName}: прямое Bluetooth-подключение не поддерживается.`)
  }

  const canvas = document.createElement("canvas")
  canvas.width = size.w_px
  canvas.height = size.h_px
  const context = canvas.getContext("2d")
  if (!context) throw new Error("Не удалось подготовить тестовую этикетку.")

  context.fillStyle = "#fff"
  context.fillRect(0, 0, canvas.width, canvas.height)
  context.strokeStyle = "#111"
  context.lineWidth = 2
  context.strokeRect(2, 2, canvas.width - 4, canvas.height - 4)
  context.fillStyle = "#111"
  context.textAlign = "center"
  context.font = "bold 10px sans-serif"
  context.fillText("GOLDUCHET", canvas.width / 2, 88)
  context.font = "8px sans-serif"
  context.fillText("ТЕСТ ПЕЧАТИ", canvas.width / 2, 110)

  await printCanvas(canvas, size, { model: profile, copies: 1 })
}
