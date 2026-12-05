/**
 * Independent implementation of the PUQU (Q00 / Reekon P1L family) BLE wire
 * format as documented by the MIT-licensed ha-puqu project
 * (https://github.com/randybb/ha-puqu, custom_components/puqu/protocol.py).
 * No manufacturer SDK code is bundled.
 */

/** 8-byte status query; the printer answers with 3A <flags> … 0A. */
export const PUQU_STATE_QUERY = Uint8Array.from([0x3a, 0x5a, 0, 0, 0, 0, 0, 0x0a])
/** Settings query; Q00/P1L firmware ignores it, newer models report their dpi. */
export const PUQU_DETAILS_QUERY = Uint8Array.from([0x3a, 0x5a, 0, 0, 0, 0, 0, 0x5a])

export const PUQU_MAX_WIDTH = 2048
export const PUQU_MAX_HEIGHT = 0xffff
const MAX_ROW_REPEAT = 0xffff

/**
 * @param {Uint8ClampedArray} rgba
 * @param {number} width
 * @param {number} height
 * @param {{ threshold?: number }} [options]
 * @returns {{ header: Uint8Array, body: Uint8Array }}
 */
export function puquPrintJob(rgba, width, height, options = {}) {
  if (!Number.isInteger(width) || width < 1 || width > PUQU_MAX_WIDTH
    || !Number.isInteger(height) || height < 1 || height > PUQU_MAX_HEIGHT
    || rgba.length !== width * height * 4) {
    throw new Error("Invalid PUQU print raster")
  }
  const threshold = options.threshold ?? 192
  if (!Number.isInteger(threshold) || threshold < 0 || threshold > 255) {
    throw new Error("Invalid PUQU threshold")
  }
  const lineBytes = Math.ceil(width / 8)
  if (lineBytes > 255) throw new Error("PUQU raster is wider than the header allows")

  // Black = 1, most-significant bit is the leftmost dot; transparency is white.
  const packRow = (y) => {
    const row = new Uint8Array(lineBytes)
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4
      const alpha = rgba[i + 3] / 255
      const gray = (rgba[i] * 0.299 + rgba[i + 1] * 0.587 + rgba[i + 2] * 0.114) * alpha + 255 * (1 - alpha)
      if (gray < threshold) row[x >> 3] |= 0x80 >> (x & 7)
    }
    return row
  }

  const body = []
  // Record: 3C, repeat count (LE16), leading zero bytes, trailing zero bytes, middle bytes.
  const appendRun = (row, repeats) => {
    let left = 0
    while (left < row.length && row[left] === 0) left++
    let right = 0
    if (left === row.length) {
      left = 0
      right = row.length
    } else {
      while (row[row.length - 1 - right] === 0) right++
    }
    body.push(0x3c, repeats & 0xff, repeats >> 8, left, right, ...row.subarray(left, row.length - right))
  }

  let previous = null
  let repeats = 0
  for (let y = 0; y < height; y++) {
    const row = packRow(y)
    if (previous && repeats < MAX_ROW_REPEAT && row.every((byte, index) => byte === previous[index])) {
      repeats++
      continue
    }
    if (previous) appendRun(previous, repeats)
    previous = row
    repeats = 1
  }
  if (previous) appendRun(previous, repeats)

  const length = body.length
  if (length > 0xffffff) throw new Error("PUQU print job is too large")
  const header = Uint8Array.from([
    0x3a, lineBytes, height & 0xff, height >> 8,
    length & 0xff, (length >> 8) & 0xff, length >> 16,
    5, // 203-dpi raster command; 300-dpi models are refused before printing.
  ])
  return { header, body: Uint8Array.from(body) }
}

/**
 * Finds 8-byte status frames (3A … 0A) in a notification chunk.
 * @param {Uint8Array} chunk
 */
export function parsePuquStates(chunk) {
  const states = []
  for (let i = 0; i + 8 <= chunk.length; i++) {
    if (chunk[i] !== 0x3a || chunk[i + 7] !== 0x0a) continue
    const flags = chunk[i + 1]
    states.push({
      noPaper: Boolean(flags & 0x80),
      coverOpen: Boolean(flags & 0x40),
      badData: Boolean(flags & 0x20),
      lowBattery: Boolean(flags & 0x10),
      printing: Boolean(flags & 0x08),
      printError: Boolean(flags & 0x04),
      cancelled: Boolean(flags & 0x02),
    })
    i += 7
  }
  return states
}

/**
 * Settings reply of models that answer the details query: the low nibble of
 * byte 7 is 2 for 300-dpi heads. Returns null for anything else.
 * @param {Uint8Array} chunk
 */
export function parsePuquDetailsDpi(chunk) {
  if (chunk.length < 8 || chunk[0] !== 0x3a || chunk[7] === 0x0a) return null
  if (chunk[7] !== 0x5a && chunk[15] !== 0x5a) return null
  return (chunk[7] & 0x0f) === 2 ? 300 : 203
}

/** @param {ReturnType<typeof parsePuquStates>[number]} state */
export function puquStateError(state) {
  if (state.noPaper) return "нет этикеток"
  if (state.coverOpen) return "крышка открыта"
  if (state.lowBattery) return "низкий заряд"
  if (state.printError) return "ошибка печати"
  if (state.badData) return "принтер отклонил данные"
  return null
}
