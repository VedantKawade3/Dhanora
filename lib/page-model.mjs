// Small local classifier. Pixel projections measure line alignment without trusting
// OCR text. Text coverage distinguishes a clear incomplete bill from a blank page.
import { weights } from './page-weights.mjs'

export const actions = ['report', 'read_again', 'ask_owner']
export const size = 192
export function features(gray, missing, text, measurement = {}) {
  if (gray.length !== size * size) throw new Error('Invalid page dimensions')
  let variance = 0,
    mean = 0
  for (const v of gray) mean += v / gray.length
  for (const v of gray) variance += (v - mean) ** 2 / gray.length
  const ink = []
  for (let i = 0; i < gray.length; i++) {
    if (gray[i] < mean - 12) ink.push([i % size, Math.floor(i / size)])
  }
  // Peak horizontal projection energy relative to the unrotated page.
  let peak = 0,
    straight = 0
  for (let degree = -12; degree <= 12; degree++) {
    const bins = new Uint16Array(size * 2)
    const slope = Math.tan((degree * Math.PI) / 180)
    for (const [x, y] of ink) bins[Math.round(y + x * slope) + 64]++
    const energy = bins.reduce((sum, n) => sum + n * n, 0)
    if (!degree) straight = energy
    if (energy > peak) {
      peak = energy
      measurement.angle = degree
    }
  }
  return [
    1,
    Math.min(1, Math.sqrt(variance) / 20),
    Math.min(1, ink.length / 300),
    peak ? 1 - straight / peak : 0,
    Math.min(1, missing),
    missing / 6,
    Math.min(1, text.replace(/\s/g, '').length / 90)
  ]
}
export function predict(input, matrix = weights) {
  const scores = matrix.map((row) => row.reduce((sum, w, i) => sum + w * input[i], 0))
  return actions[scores.indexOf(Math.max(...scores))]
}
