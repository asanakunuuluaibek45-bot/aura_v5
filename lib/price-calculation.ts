/** Безопасно приводит ввод пользователя к числу. */
export function toNumber(value: unknown): number {
  if (typeof value === "number") return Number.isFinite(value) ? value : 0
  const n = Number(String(value ?? "").replace(",", ".").trim())
  return Number.isFinite(n) ? n : 0
}

export function round(value: number, digits = 0): number {
  const k = 10 ** digits
  return Math.round((value + Number.EPSILON) * k) / k
}

export function calculateTotalFromGram(weight: unknown, pricePerGram: unknown): number {
  return round(toNumber(weight) * toNumber(pricePerGram))
}

export function calculateGramFromTotal(weight: unknown, total: unknown): number {
  const normalizedWeight = toNumber(weight)
  if (normalizedWeight <= 0) return 0
  return round(toNumber(total) / normalizedWeight, 2)
}
