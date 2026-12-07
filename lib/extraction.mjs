import { createHash } from 'node:crypto'
import { execFile } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'

const run = promisify(execFile)
const limits = { timeout: 12_000, maxBuffer: 256 * 1024 }
export const digest = bytes => createHash('sha256').update(bytes).digest('hex')

export function mediaType(bytes) {
  if (bytes.subarray(0, 5).toString() === '%PDF-') return 'application/pdf'
  if (bytes.subarray(0, 3).equals(Buffer.from([255, 216, 255]))) return 'image/jpeg'
  if (bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))) return 'image/png'
  return null
}

function one(text, pattern) {
  const matches = [...new Set([...text.matchAll(pattern)].map(match => match[1].trim()))]
  return matches.length === 1 ? matches[0] : null
}

export function readFields(text, suppliers) {
  text = text.normalize('NFKC').replace(/[०-९]/g, digit => String(digit.codePointAt(0) - 0x0966))
  const lines = text.split(/\r?\n/).map(line => line.trim().toLowerCase())
  const matches = suppliers.filter(supplier => lines.includes(supplier.name.toLowerCase()))
  const supplier = matches.length === 1 ? matches[0] : null
  const currencyAmount = one(text, /^[ \t]*(?:total\s+(?:due|payable)|एकूण देय|कु[ \t]*ल देय)\s*[: ]*\s*(?:INR|₹|रु\.?)\s*((?:\d+|\d{1,3}(?:,\d{2})*,\d{3})(?:\.\d{1,2})?)\s*$/gim)
  const [rupees, paise = ''] = (currencyAmount ?? '').replaceAll(',', '').split('.')
  const value = currencyAmount === null ? null : Number(rupees) * 100 + Number(paise.padEnd(2, '0'))
  return {
    supplierId: supplier?.id ?? null,
    supplierName: supplier?.name ?? null,
    invoiceNumber: one(text, /^\s*(?:(?:invoice\s*(?:number|no\.?|#)|बिल क्रमांक|चालान संख्या)\s*[: ]*|supplier invoice\s*\n\s*)([\w./-]+)\s*$/gim),
    issueDate: one(text, /^\s*(?:invoice\s+date|date|बिल दिनांक|चालान दिनांक)\s*[: ]*\s*(\d{4}-\d{2}-\d{2})\s*$/gim),
    purchaseOrderId: one(text, /^\s*(?:purchase\s+order|po(?:\s+number)?|खरेदी आदेश|क्रय आदेश)\s*[: ]*\s*([\w./-]+)\s*$/gim),
    documentDestinationRef: one(text, /^\s*(?:payee reference|destination|देयक संदर्भ|भुगतान संदर्भ)\s*[: ]*\s*([\w./-]+)\s*$/gim),
    amountPaise: Number.isSafeInteger(value) && value > 0 ? value : null
  }
}

export async function extract(bytes, mime, fixture, mode) {
  const hash = digest(bytes)
  const sample = fixture.replayCases.find(item => item.files.some(file => file.sha256 === hash))
  if (sample && mode !== 'document') return { adapter: 'fixture', fields: sample.extractedFields }
  if (mode === 'fixture') return { adapter: 'fixture', fields: {} }

  const language = process.env.DHANORA_OCR_LANG ?? 'eng'
  const folder = await mkdtemp(join(tmpdir(), 'dhanora-document-'))
  try {
    const source = join(folder, mime === 'application/pdf' ? 'bill.pdf' : 'bill-image')
    await writeFile(source, bytes, { mode: 0o600 })
    if (mime === 'application/pdf') {
      const { stdout } = await run('pdftotext', ['-layout', '-l', '5', source, '-'], limits)
      if (stdout.trim()) return { adapter: 'pdf_text', fields: readFields(stdout, fixture.trustedSeed.suppliers) }
      const pages = join(folder, 'page')
      await run('pdftoppm', ['-f', '1', '-l', '1', '-scale-to', '1800', '-singlefile', '-png', source, pages], limits)
      const ocr = await run('tesseract', [pages + '.png', 'stdout', '-l', language], limits)
      return { adapter: 'ocr', fields: readFields(ocr.stdout, fixture.trustedSeed.suppliers) }
    }
    const { stdout } = await run('tesseract', [source, 'stdout', '-l', language], limits)
    return { adapter: 'ocr', fields: readFields(stdout, fixture.trustedSeed.suppliers) }
  } catch {
    return { adapter: 'document_unreadable', fields: {} }
  } finally {
    await rm(folder, { recursive: true, force: true })
  }
}
