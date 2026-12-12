import { randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { digest, extract, mediaType } from './extraction.mjs'
import { clarification } from './invoice-agent.mjs'
import { evaluate, reasons } from './policy.mjs'

const shared = resolve('fixtures/dhanora/shared')
export const fixture = JSON.parse(readFileSync(resolve(shared, 'demo.json'), 'utf8'))
export const maxBytes = 10 * 1024 * 1024
export const demoActor = { merchant: fixture.merchant.id, id: 'demo-owner', role: 'owner' }
const masked = value => value ? '•••• ' + value.slice(-4) : 'unavailable'
const money = paise => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2 }).format(paise / 100)

export class ApiError extends Error {
  constructor(status, code, message) {
    super(message)
    Object.assign(this, { status, code })
  }
}

export function sandbox(filename = process.env.DHANORA_DB ?? '.data/sandbox.sqlite', options = {}) {
  const file = resolve(filename)
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 })
  const db = new DatabaseSync(file)
  db.exec(`
    PRAGMA busy_timeout = 5000;
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS invoices (
      merchant TEXT NOT NULL, id TEXT NOT NULL, received TEXT NOT NULL,
      week TEXT NOT NULL, obligation TEXT, detail TEXT NOT NULL, fields TEXT,
      mime TEXT, source BLOB, PRIMARY KEY (merchant, id)
    );
    CREATE INDEX IF NOT EXISTS invoice_week ON invoices (merchant, week, received, id);
    CREATE TABLE IF NOT EXISTS payments (
      merchant TEXT NOT NULL, obligation TEXT NOT NULL, invoice TEXT NOT NULL,
      week TEXT NOT NULL, amount INTEGER NOT NULL CHECK (amount > 0),
      intent TEXT NOT NULL, state TEXT NOT NULL CHECK (state IN ('reserved','paid')),
      PRIMARY KEY (merchant, obligation), UNIQUE (merchant, invoice)
    );
    CREATE TABLE IF NOT EXISTS operations (
      merchant TEXT NOT NULL, actor TEXT NOT NULL, operation TEXT NOT NULL,
      key TEXT NOT NULL, fingerprint TEXT NOT NULL, result TEXT NOT NULL,
      PRIMARY KEY (merchant, actor, operation, key)
    );
    PRAGMA user_version = 1;
  `)
  const budgetBase = fixture.initialBudget
  const now = () => options.now?.() ?? new Date().toISOString()
  const use = (actor) => {
    if (!actor?.merchant) throw new ApiError(401, 'unauthenticated', 'Open a sandbox session first.')
    if (actor.merchant !== fixture.merchant.id) throw new ApiError(403, 'forbidden', 'This sandbox session is not available.')
  }
  function transaction(callback) {
    db.exec('BEGIN IMMEDIATE')
    try {
      const result = callback()
      db.exec('COMMIT')
      return result
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    }
  }
  function budget(actor) {
    use(actor)
    const record = db.prepare(`SELECT COALESCE(SUM(CASE WHEN state='paid' THEN amount END),0) AS spentPaise,
      COALESCE(SUM(CASE WHEN state='reserved' THEN amount END),0) AS reservedPaise
      FROM payments WHERE merchant=? AND week=?`).get(actor.merchant, budgetBase.weekStart)
    const limitPaise = (options.mandate ?? fixture.sandboxMandate).weeklyLimitPaise
    return { ...budgetBase, ...record, limitPaise, remainingPaise: limitPaise - record.spentPaise - record.reservedPaise }
  }
  function invoice(actor, id) {
    use(actor)
    const row = db.prepare('SELECT * FROM invoices WHERE merchant=? AND id=?').get(actor.merchant, id)
    if (!row) throw new ApiError(404, 'not_found', 'Bill not found.')
    return row
  }
  function events(detail, at, actor, code, message) {
    detail.audit.push({ id: randomUUID(), at, actor, code, message })
  }
  function save(actor, id, detail) {
    db.prepare('UPDATE invoices SET detail=? WHERE merchant=? AND id=?').run(JSON.stringify(detail), actor.merchant, id)
    return detail
  }
  function operation(actor, name, key, hash, callback, write = true) {
    if (typeof key !== 'string' || key.trim().length < 8 || key.length > 128) throw new ApiError(400, 'invalid_idempotency_key', 'Supply a valid Idempotency-Key.')
    const identity = [actor.merchant, actor.id, name, key]
    const previous = db.prepare('SELECT fingerprint, result FROM operations WHERE merchant=? AND actor=? AND operation=? AND key=?').get(...identity)
    if (previous) {
      if (previous.fingerprint !== hash) throw new ApiError(409, 'idempotency_conflict', 'This request key was used for different input.')
      return JSON.parse(previous.result)
    }
    if (!write) return null
    const result = callback()
    db.prepare('INSERT INTO operations VALUES (?, ?, ?, ?, ?, ?)').run(...identity, hash, JSON.stringify(result))
    return result
  }
  function obligation(fields) {
    return fields.supplierId && fields.invoiceNumber
      ? JSON.stringify([fields.supplierId, fields.invoiceNumber.trim().replace(/\s+/g, ' ').toUpperCase()])
      : null
  }
  function settle(actor, detail, payment, at) {
    db.prepare("UPDATE payments SET state='paid' WHERE merchant=? AND invoice=? AND state='reserved'").run(actor.merchant, detail.invoice.id)
    detail.sandboxPaymentId = payment.intent
    Object.assign(detail.invoice, { status: 'paid', reasonCode: 'verified', summary: reasons.verified })
    events(detail, at, 'sandbox_gateway', 'payment_confirmed', reasons.verified)
  }
  function decide(actor, detail, fields, at, approved = false) {
    const supplier = fixture.trustedSeed.suppliers.find(item => item.id === fields.supplierId)
    const order = fixture.trustedSeed.purchaseOrders.find(item => item.id === fields.purchaseOrderId)
    const claim = obligation(fields)
    const payment = claim && db.prepare('SELECT invoice FROM payments WHERE merchant=? AND obligation=?').get(actor.merchant, claim)
    const available = budget(actor).remainingPaise
    const result = evaluate({ fields, supplier, order, previous: payment, available, approved, mandate: options.mandate ?? fixture.sandboxMandate })
    detail.submittedDestination = fields.documentDestinationRef ? masked(fields.documentDestinationRef) : null
    detail.checks = result.checks.map(check => check.code === 'destination' && check.outcome !== 'skipped'
      ? { ...check, explanation: check.explanation + ' Bill ' + masked(fields.documentDestinationRef) + ' · Verified ' + masked(supplier?.verifiedDestinationRef) + '.' }
      : check)
    detail.purchaseOrder = order?.supplierId === supplier?.id && order && fields.amountPaise !== null
      ? { id: order.id, expectedPaise: order.expectedPaise, invoicedPaise: fields.amountPaise }
      : null
    detail.duplicateOfId = result.reasonCode === 'duplicate_invoice' ? payment.invoice : null
    const { status, reasonCode } = result
    let summary = reasons[reasonCode]
    if (reasonCode === 'budget_exceeded') summary = `This bill asks for ${money(fields.amountPaise)}. You have ${money(available)} left this week. No payment was sent.`
    if (reasonCode === 'po_mismatch' && detail.purchaseOrder) summary = `This bill is ${money(fields.amountPaise)} and the order is ${money(order.expectedPaise)}. Payment is on hold.`
    Object.assign(detail.invoice, { status, reasonCode, summary, version: detail.invoice.version + 1 })
    if (status !== 'paid') {
      events(detail, at, 'system', reasonCode, summary)
      return detail
    }

    const intent = 'sandbox-' + randomUUID()
    db.prepare('INSERT INTO payments VALUES (?, ?, ?, ?, ?, ?, ?)').run(actor.merchant, claim, detail.invoice.id, budgetBase.weekStart, fields.amountPaise, intent, 'reserved')
    events(detail, at, 'system', 'budget_reserved', 'Reserved the bill amount against the weekly budget.')
    if (options.deferPayment ?? process.env.DHANORA_DEFER_PAYMENT === '1') {
      Object.assign(detail.invoice, { status: 'processing', reasonCode: 'payment_unconfirmed', summary: reasons.payment_unconfirmed })
      return detail
    }
    settle(actor, detail, { intent }, at)
    return detail
  }
  function detail(actor, id) {
    const row = invoice(actor, id)
    const result = JSON.parse(row.detail)
    if (!result.submittedDestination && row.fields) {
      const reference = JSON.parse(row.fields).documentDestinationRef
      if (reference) result.submittedDestination = masked(reference)
    }
    if (result.invoice.reasonCode !== 'payment_unconfirmed') return result
    return transaction(() => {
      const fresh = JSON.parse(invoice(actor, id).detail)
      const intent = db.prepare("SELECT intent FROM payments WHERE merchant=? AND invoice=? AND state='reserved'").get(actor.merchant, id)
      if (intent) {
        settle(actor, fresh, intent, now())
        fresh.invoice.version++
        save(actor, id, fresh)
      }
      return fresh
    })
  }

  return {
    close: () => db.close(),
    budget,
    suppliers(actor) {
      use(actor)
      return fixture.completedSnapshot.suppliers
    },
    list(actor, limit = 50, cursor = '') {
      use(actor)
      if (!Number.isInteger(limit) || limit < 1 || limit > 100) throw new ApiError(400, 'invalid_limit', 'Limit must be between 1 and 100.')
      let boundary = null
      if (cursor !== '') {
        try {
          boundary = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'))
          if (!Array.isArray(boundary) || boundary.length !== 2 || boundary.some(value => typeof value !== 'string')) throw new Error()
        } catch {
          throw new ApiError(400, 'invalid_cursor', 'This page cursor is invalid.')
        }
      }
      const rows = db.prepare(`SELECT id, received, detail FROM invoices WHERE merchant=? AND week=?
        AND (? IS NULL OR (received,id) < (?,?)) ORDER BY received DESC, id DESC LIMIT ?`)
        .all(actor.merchant, budgetBase.weekStart, boundary?.[0] ?? null, boundary?.[0] ?? '', boundary?.[1] ?? '', limit + 1)
      const last = rows[limit - 1]
      return {
        items: rows.slice(0, limit).map(row => {
          const detail = JSON.parse(row.detail)
          return { ...detail.invoice, expectedPaise: detail.purchaseOrder?.expectedPaise ?? null }
        }),
        nextCursor: rows.length > limit ? Buffer.from(JSON.stringify([last.received, last.id])).toString('base64url') : null
      }
    },
    detail,
    document(actor, id) {
      const row = invoice(actor, id)
      if (!row.source) throw new ApiError(404, 'source_unavailable', 'The original document is unavailable.')
      return { mime: row.mime, bytes: Buffer.from(row.source) }
    },
    async upload(actor, key, bytes, media, suppliedAt, suppliedId) {
      use(actor)
      if (bytes.length > maxBytes) throw new ApiError(413, 'file_too_large', 'Choose a file up to 10 MiB.')
      const mime = mediaType(bytes)
      if (!mime || (media && media !== mime)) throw new ApiError(415, 'unsupported_media_type', 'Choose a PDF, JPEG or PNG.')
      const hash = digest(bytes)
      const before = operation(actor, 'upload', key, hash, null, false)
      if (before) return before
      const read = await extract(bytes, mime, fixture, options.extractor ?? process.env.DHANORA_EXTRACTOR ?? 'auto')
      return transaction(() => operation(actor, 'upload', key, hash, () => {
        const { fields, adapter } = read
        fields.amountPaise ??= null
        const id = suppliedId ?? randomUUID()
        const at = suppliedAt ?? now()
        const value = {
          invoice: { id, supplierId: fields.supplierId ?? null, supplierName: fields.supplierName ?? null, invoiceNumber: fields.invoiceNumber ?? null, amountPaise: fields.amountPaise, currency: 'INR', receivedAt: at, status: 'processing', reasonCode: 'checks_pending', summary: reasons.checks_pending, version: 1 },
          purchaseOrder: null, checks: [], audit: [], duplicateOfId: null, sandboxPaymentId: null, hasSourceDocument: true
        }
        events(value, at, actor.id, 'received', 'Bill received.')
        events(value, at, 'system', 'fields_extracted', 'Extraction adapter: ' + adapter)
        if (read.investigation) {
          value.investigation = read.investigation
          for (const step of read.investigation.steps) events(value, at, 'invoice_agent', 'document_investigation', step)
        }
        db.prepare('INSERT INTO invoices VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)').run(actor.merchant, id, at, budgetBase.weekStart, obligation(fields), JSON.stringify(value), JSON.stringify(fields), mime, bytes)
        return save(actor, id, decide(actor, value, fields, at))
      }))
    },
    review(actor, id, key, input) {
      use(actor)
      if (actor.role !== 'owner') throw new ApiError(403, 'forbidden', 'An owner must review this bill.')
      if (!input || !['approve', 'reject', 'clarify'].includes(input.action) || !Number.isSafeInteger(input.expectedVersion) || input.expectedVersion < 1 ||
        (input.note !== undefined && (typeof input.note !== 'string' || input.note.length > 400))) {
        throw new ApiError(400, 'invalid_review', 'Enter a valid review and bill version.')
      }
      const hash = digest(JSON.stringify([input.action, input.expectedVersion, input.note?.trim() ?? '']))
      return transaction(() => operation(actor, 'review:' + id, key, hash, () => {
        const row = invoice(actor, id)
        const value = JSON.parse(row.detail)
        if (value.invoice.version !== input.expectedVersion || value.invoice.status !== 'held') throw new ApiError(409, 'stale_review', 'Reload this bill before reviewing.')
        const at = now()
        const note = input.note?.trim()
        if (input.action === 'clarify') {
          const investigation = value.investigation
          const field = investigation?.answerField
          if (!['purchaseOrderId', 'issueDate'].includes(field) || value.invoice.reasonCode !== 'extraction_uncertain') {
            throw new ApiError(422, 'no_question', 'This bill has no open field question.')
          }
          const validDate = /^\d{4}-\d{2}-\d{2}$/.test(note ?? '') && !Number.isNaN(Date.parse(note)) &&
            new Date(note).toISOString().slice(0, 10) === note
          if (!note || !(field === 'issueDate' ? validDate : /^[\w./-]{1,100}$/.test(note))) {
            throw new ApiError(422, 'invalid_answer', field === 'issueDate' ? 'Enter the printed date as YYYY-MM-DD.' : 'Enter the printed purchase order reference.')
          }
          const fields = JSON.parse(row.fields)
          fields[field] = note
          fields.ownerClarified = true
          events(value, at, actor.id, 'owner_clarification', investigation.question + ' ' + note)
          Object.assign(investigation, clarification(fields, investigation.conflicts))
          db.prepare('UPDATE invoices SET fields=? WHERE merchant=? AND id=?').run(JSON.stringify(fields), actor.merchant, id)
          return save(actor, id, decide(actor, value, fields, at))
        }
        events(value, at, actor.id, 'owner_' + input.action, note || (input.action === 'approve' ? 'Owner requested approval.' : 'Owner rejected the bill.'))
        if (input.action === 'reject') {
          Object.assign(value.invoice, { status: 'rejected', reasonCode: 'owner_rejected', summary: reasons.owner_rejected, version: value.invoice.version + 1 })
        } else {
          const next = decide(actor, value, JSON.parse(row.fields), at, true)
          if (!['paid', 'processing'].includes(next.invoice.status)) throw new ApiError(422, next.invoice.reasonCode, next.invoice.summary)
        }
        return save(actor, id, value)
      }))
    },
    seedHistory(reset = false) {
      const actor = demoActor
      const id = fixture.trustedSeed.historicalPaidInvoiceId
      const old = fixture.completedSnapshot.invoiceDetailsById[id]
      const fields = fixture.replayCases[2].extractedFields
      const claim = obligation(fields)
      transaction(() => {
        if (reset) {
          for (const table of ['operations', 'payments', 'invoices']) db.prepare('DELETE FROM ' + table + ' WHERE merchant=?').run(actor.merchant)
        }
        db.prepare('INSERT OR IGNORE INTO invoices VALUES (?, ?, ?, ?, ?, ?, ?, NULL, NULL)').run(actor.merchant, id, old.invoice.receivedAt, '2026-11-30', claim, JSON.stringify(old), JSON.stringify(fields))
        db.prepare('INSERT OR IGNORE INTO payments VALUES (?, ?, ?, ?, ?, ?, ?)').run(actor.merchant, claim, id, '2026-11-30', old.invoice.amountPaise, old.sandboxPaymentId, 'paid')
      })
    }
  }
}

export async function replay(store) {
  for (const [index, sample] of fixture.replayCases.entries()) {
    const source = sample.files[0]
    const at = new Date(Date.parse(fixture.clockUtc) + index * 1000).toISOString()
    await store.upload(demoActor, 'seed-' + sample.id, readFileSync(resolve(shared, source.path)), source.mediaType, at, sample.resultInvoiceId)
    store.detail(demoActor, sample.resultInvoiceId)
  }
}
