import { createHash } from 'node:crypto'
import { execFile } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { investigate, missingFields, modelSettings } from './invoice-agent.mjs'
import { features, predict, size } from './page-model.mjs'
import { candidates } from './shop-agents.mjs'

const run = promisify(execFile)
const limits = { timeout: 12_000, maxBuffer: 256 * 1024 }
export const digest = bytes => createHash('sha256').update(bytes).digest('hex')

export function mediaType(bytes) {
  if (bytes.subarray(0, 5).toString() === '%PDF-') return 'application/pdf'
  if (bytes.subarray(0, 3).equals(Buffer.from([255, 216, 255]))) return 'image/jpeg'
  if (bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))) return 'image/png'
  return null
}

function one(text, pattern, ambiguous, field) {
  const matches = [...new Set([...text.matchAll(pattern)].map(match => match[1].trim()))]
  if (matches.length > 1) ambiguous.add(field)
  return matches.length === 1 ? matches[0] : null
}

// PDFium may insert spaces between syllables. Collapse only known labels,
// never whitespace inside invoice numbers, payment destinations or amounts.
const labels = ['चालान संख्या','चालान दिनांक','भुगतान संदर्भ','क्रय आदेश','कुल देय',
  'बिल क्रमांक','बिल दिनांक','देयक संदर्भ','खरेदी आदेश','एकूण देय']
const printedLabels = new Map(labels.map(label=>[label.replaceAll(' ',''), label]))

export function readFields(text, suppliers, ambiguous = new Set()) {
  text = text.normalize('NFKC').replace(/[०-९]/g, digit => String(digit.codePointAt(0) - 0x0966))
  text = text.replace(/^[ \t]*([\u0900-\u097f \t]+)(?=:)/gm,
    (value,label)=>printedLabels.get(label.replace(/[ \t]/g,'')) ?? value)
  const lines = text.split(/\r?\n/).map(line => line.trim().toLowerCase())
  const matches = suppliers.filter(supplier => lines.includes(supplier.name.toLowerCase()))
  if (matches.length > 1) ambiguous.add('supplierName')
  const supplier = matches.length === 1 ? matches[0] : null
  const currencyAmount = one(text, /^[ \t]*(?:total\s+(?:due|payable)|एकूण देय|कु[ \t]*ल देय)\s*[: ]*\s*(?:INR|₹|रु\.?)\s*((?:\d+|\d{1,3}(?:,\d{2})*,\d{3})(?:\.\d{1,2})?)\s*$/gim, ambiguous, 'amountPaise')
  const [rupees, paise = ''] = (currencyAmount ?? '').replaceAll(',', '').split('.')
  const value = currencyAmount === null ? null : Number(rupees) * 100 + Number(paise.padEnd(2, '0'))
  return {
    supplierId: supplier?.id ?? null,
    supplierName: supplier?.name ?? null,
    invoiceNumber: one(text, /^\s*(?:(?:invoice\s*(?:number|no\.?|#)|बिल क्रमांक|चालान संख्या)\s*[: ]*|supplier invoice\s*\n\s*)([\w./-]+)\s*$/gim, ambiguous, 'invoiceNumber'),
    issueDate: one(text, /^\s*(?:invoice\s+date|date|बिल दिनांक|चालान दिनांक)\s*[: ]*\s*(\d{4}-\d{2}-\d{2})\s*$/gim, ambiguous, 'issueDate'),
    purchaseOrderId: one(text, /^\s*(?:purchase\s+order|po(?:\s+number)?|खरेदी आदेश|क्रय आदेश)\s*[: ]*\s*([\w./-]+)\s*$/gim, ambiguous, 'purchaseOrderId'),
    documentDestinationRef: one(text, /^\s*(?:payee reference|destination|देयक संदर्भ|भुगतान संदर्भ)\s*[: ]*\s*([\w./-]+)\s*$/gim, ambiguous, 'documentDestinationRef'),
    amountPaise: Number.isSafeInteger(value) && value > 0 ? value : null
  }
}

export async function extract(bytes, mime, fixture, mode) {
  const hash = digest(bytes)
  const sample = fixture.replayCases.find(item => item.files.some(file => file.sha256 === hash))
  const agentMode = mode === 'agent' || (mode === 'auto' && Boolean(process.env.DHANORA_VISION_MODEL))
  if (mode === 'fixture') return { adapter: 'fixture', fields: {...sample?.extractedFields} }
  const portable = process.env.DHANORA_DOCUMENT_RUNTIME === 'portable' || process.env.VERCEL === '1'

  const language = process.env.DHANORA_OCR_LANG ?? 'eng'
  const suppliers = fixture.trustedSeed.suppliers
  const folder = await mkdtemp(join(tmpdir(), 'dhanora-document-'))
  const source = join(folder, mime === 'application/pdf' ? 'bill.pdf' : 'bill-image')
  const preview = join(folder, 'page.png')
  const normalized = join(folder, 'normalized.png')
  const ambiguous = new Set()
  const observe = text => ({ text, fields: readFields(text, suppliers, ambiguous) })
  const ocr = async (path, args = []) => (await run('tesseract', [path, 'stdout', '-l', language, ...args], {
    ...limits, env: { ...process.env, OMP_THREAD_LIMIT: process.env.OMP_THREAD_LIMIT ?? '1' }
  })).stdout
  let page
  async function pixels() {
    if (!page) {
      if (mime === 'application/pdf') {
        await run('pdftoppm', ['-f', '1', '-l', '1', '-scale-to', '1800', '-singlefile', '-png', source, join(folder, 'page')], limits)
      } else {
        await run('convert', [source + '[0]', '-auto-orient', '-resize', '1800x1800>', preview], limits)
      }
      page = preview
    }
    return page
  }
  try {
    await writeFile(source, bytes, { mode: 0o600 })
    let adapter = 'pdf_text'
    let text = ''
    let packaged
    if (!portable && mime === 'application/pdf') {
      text = await run('pdftotext', ['-layout', '-l', '5', source, '-'], limits).then(r => r.stdout).catch(() => '')
    }
    if (!portable && !text.trim()) {
      adapter = 'ocr'
      try { text = await ocr(mime === 'application/pdf' ? await pixels() : source) }
      catch { adapter = 'document_unreadable' }
    }
    if (portable || adapter === 'document_unreadable') {
      try {
        const { portablePage } = await import('./portable.mjs')
        packaged = await portablePage(bytes,mime,language,folder)
        text = packaged.text
        adapter = packaged.adapter
      } catch { adapter = 'document_unreadable' }
    }
    const initial = { ...observe(text), adapter }
    let routing
    const measurement = {}
    try {
      if (portable && !packaged) throw new Error('No rendered page')
      const stdout = packaged?.gray ?? (await run('convert', [await pixels(), '-resize', size+'x'+size+'!', '-colorspace','Gray','-depth','8','gray:-'], {...limits,encoding:'buffer'})).stdout
      const input = features(stdout, missingFields(initial.fields).length, text, measurement)
      routing = { model: 'Dhanora Page v1', action: predict(input) }
    } catch { /* Text-only PDF processing can still work without raster tools. */ }
    if (!routing && !agentMode && !missingFields(initial.fields).length && !ambiguous.size) return {adapter,fields:initial.fields}
    const result = await investigate({
      initial, suppliers, ambiguous, routing, inspectComplete: agentMode,
      settings: agentMode ? modelSettings() : null,
      image: async () => packaged?.png ?? readFile(/* turbopackIgnore: true */ await pixels()),
      reread: async () => {
        try {
          if (packaged) return observe(await packaged.retry(measurement.angle ?? 0))
          if (portable) return null
          if (adapter === 'pdf_text') return observe(await ocr(await pixels()))
          await run('convert', [await pixels(), '-colorspace', 'Gray', '-deskew', '40%', '-contrast-stretch', '0x1%', normalized], limits)
          return observe(await ocr(normalized, ['--psm', '6']))
        } catch { return null }
      }
    })
    if (result.investigation.answerField) result.fields.printed = candidates(result.observations)
    return { adapter, fields:result.fields, investigation:result.investigation }
  } finally {
    await rm(folder, { recursive: true, force: true })
  }
}
