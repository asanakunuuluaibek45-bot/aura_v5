import test from "node:test"
import assert from "node:assert/strict"
import { parsePuquDetailsDpi, parsePuquStates, puquPrintJob, puquStateError } from "../lib/puqu-protocol.mjs"

/** Builds an RGBA raster from rows of "#" (black) and "." (white). */
function raster(rows) {
  const width = rows[0].length
  const rgba = new Uint8ClampedArray(width * rows.length * 4)
  rows.forEach((row, y) => [...row].forEach((ch, x) => {
    const i = (y * width + x) * 4
    const v = ch === "#" ? 0 : 255
    rgba.set([v, v, v, 255], i)
  }))
  return { rgba, width, height: rows.length }
}

test("header carries bytes per row, height, body length and the 203-dpi command", () => {
  const { rgba, width, height } = raster(["#".padEnd(20, "."), "#".padEnd(20, ".")])
  const { header, body } = puquPrintJob(rgba, width, height)
  assert.deepEqual([...header], [0x3a, 3, 2, 0, body.length, 0, 0, 5])
})

test("identical rows are merged and zero bytes on both sides are trimmed", () => {
  const row = "........".repeat(1) + "#......." + "........"
  const { rgba, width, height } = raster([row, row, row])
  const { body } = puquPrintJob(rgba, width, height)
  // 3 repeats, 1 leading zero byte, 1 trailing zero byte, middle byte 0x80.
  assert.deepEqual([...body], [0x3c, 3, 0, 1, 1, 0x80])
})

test("blank rows send no data bytes", () => {
  const { rgba, width, height } = raster(["................", "#..............#"])
  const { body } = puquPrintJob(rgba, width, height)
  assert.deepEqual([...body], [0x3c, 1, 0, 0, 2, 0x3c, 1, 0, 0, 0, 0x80, 0x01])
})

test("width is padded to whole bytes with white and transparent pixels stay white", () => {
  const { rgba, width } = raster(["#########"])
  rgba[8 * 4 + 3] = 0 // last (9th) pixel transparent
  const { header, body } = puquPrintJob(rgba, width, 1)
  assert.equal(header[1], 2)
  assert.deepEqual([...body], [0x3c, 1, 0, 0, 1, 0xff])
})

test("rows longer than 65535 repeats start a new record", () => {
  const width = 8
  const height = 0xffff
  const rgba = new Uint8ClampedArray(width * height * 4).fill(0)
  for (let i = 3; i < rgba.length; i += 4) rgba[i] = 255
  const { body } = puquPrintJob(rgba, width, height)
  assert.deepEqual([...body], [0x3c, 0xff, 0xff, 0, 0, 0xff])
})

test("invalid rasters are rejected", () => {
  assert.throws(() => puquPrintJob(new Uint8ClampedArray(4), 2, 1), /Invalid PUQU/)
})

test("status frames are decoded from notifications, including with leading noise", () => {
  const states = parsePuquStates(Uint8Array.from([0x00, 0x3a, 0x80 | 0x08, 0, 0, 0, 0, 0, 0x0a]))
  assert.equal(states.length, 1)
  assert.equal(states[0].noPaper, true)
  assert.equal(states[0].printing, true)
  assert.equal(puquStateError(states[0]), "нет этикеток")
  assert.equal(puquStateError(parsePuquStates(Uint8Array.from([0x3a, 0x08, 0, 0, 0, 0, 0, 0x0a]))[0]), null)
})

test("details reply reports 300 dpi only when byte 7 says so", () => {
  const reply = new Uint8Array(16)
  reply[0] = 0x3a
  reply[15] = 0x5a
  reply[7] = 0x02
  assert.equal(parsePuquDetailsDpi(reply), 300)
  reply[7] = 0x01
  assert.equal(parsePuquDetailsDpi(reply), 203)
  assert.equal(parsePuquDetailsDpi(Uint8Array.from([0x3a, 0, 0, 0, 0, 0, 0, 0x0a])), null)
})
