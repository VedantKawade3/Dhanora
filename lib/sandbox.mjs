import { ApiError } from './errors.mjs'
import { shopDirectory, checkWrite } from './shops.mjs'
export { ApiError } from './errors.mjs'
import { answer } from './assistant.mjs'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { postgresDatabase, sqliteDatabase } from './database.mjs'
import { digest, extract, mediaType } from './extraction.mjs'
import { clarification } from './invoice-agent.mjs'
import { coordinate, recall, recordCorrection } from './shop-agents.mjs'
import { evaluate, reasons } from './policy.mjs'

const shared = resolve('fixtures/dhanora/shared')
export const fixture = JSON.parse(readFileSync(resolve(shared, 'demo.json'), 'utf8'))
export const maxBytes = 10 * 1024 * 1024
export const demoActor = { merchant: fixture.merchant.id, id: 'demo-owner', role: 'owner' }
const masked = value => value ? '•••• ' + value.slice(-4) : 'unavailable'
const money = paise => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2 }).format(paise / 100)

export function sandbox(filename = process.env.DHANORA_DB ?? '.data/sandbox.sqlite', options = {}) {
  return ledger(sqliteDatabase(filename), options)
}

export async function postgresSandbox(url, options = {}) {
  return ledger(await postgresDatabase(url), options)
}

function ledger(db, options, profile = fixture) {
  const budgetBase = profile.initialBudget
  const mandate = options.mandate ?? profile.sandboxMandate
  const catalog = { trustedSeed: profile.trustedSeed, replayCases: fixture.replayCases }
  const now = () => options.now?.() ?? new Date().toISOString()
  const use = (actor) => {
    if (!actor?.merchant) throw new ApiError(401, 'unauthenticated', 'Open a sandbox session first.')
    if (actor.merchant !== profile.merchant.id || (actor.shopOnly && actor.shopOnly !== actor.merchant)) throw new ApiError(403, 'forbidden', 'This sandbox session is not available.')
  }
  async function budget(actor, tx = db) {
    use(actor)
    const record = await tx.get(`SELECT COALESCE(SUM(CASE WHEN state='paid' THEN amount END),0) AS "spentPaise",
      COALESCE(SUM(CASE WHEN state='reserved' THEN amount END),0) AS "reservedPaise"
      FROM dhanora.payments WHERE merchant=? AND week=?`, actor.merchant, budgetBase.weekStart)
    record.spentPaise = Number(record.spentPaise)
    record.reservedPaise = Number(record.reservedPaise)
    const limitPaise = mandate.weeklyLimitPaise
    return { ...budgetBase, ...record, limitPaise, remainingPaise: limitPaise - record.spentPaise - record.reservedPaise }
  }
  async function weekly(tx,actor) {
    const rows = await tx.all('SELECT detail FROM dhanora.invoices WHERE merchant=? AND week=? ORDER BY received DESC,id DESC',actor.merchant,budgetBase.weekStart)
    return rows.map(row=>JSON.parse(row.detail).invoice)
  }
  async function invoice(tx, actor, id, document = false) {
    use(actor)
    const row = await tx.get(document
      ? 'SELECT mime, source FROM dhanora.invoices WHERE merchant=? AND id=?'
      : 'SELECT detail, fields FROM dhanora.invoices WHERE merchant=? AND id=?', actor.merchant, id)
    if (!row) throw new ApiError(404, 'not_found', 'Bill not found.')
    return row
  }
  function events(detail, at, actor, code, message) {
    detail.audit.push({ id: randomUUID(), at, actor, code, message })
  }
  async function save(tx, actor, id, detail) {
    await tx.run('UPDATE dhanora.invoices SET detail=? WHERE merchant=? AND id=?', JSON.stringify(detail), actor.merchant, id)
    return detail
  }
  async function operation(tx, actor, name, key, hash, callback, write = true) {
    if (typeof key !== 'string' || key.trim().length < 8 || key.length > 128) throw new ApiError(400, 'invalid_idempotency_key', 'Supply a valid Idempotency-Key.')
    const identity = [actor.merchant, actor.id, name, key]
    const previous = await tx.get('SELECT fingerprint, result FROM dhanora.operations WHERE merchant=? AND actor=? AND operation=? AND key=?', ...identity)
    if (previous) {
      if (previous.fingerprint !== hash) throw new ApiError(409, 'idempotency_conflict', 'This request key was used for different input.')
      return JSON.parse(previous.result)
    }
    if (!write) return null
    const result = await callback()
    await tx.run('INSERT INTO dhanora.operations VALUES (?, ?, ?, ?, ?, ?)', ...identity, hash, JSON.stringify(result))
    return result
  }
  function obligation(fields) {
    return fields.supplierId && fields.invoiceNumber
      ? JSON.stringify([fields.supplierId, fields.invoiceNumber.trim().replace(/\s+/g, ' ').toUpperCase()])
      : null
  }
  async function settle(tx, actor, detail, payment, at) {
    await tx.run("UPDATE dhanora.payments SET state='paid' WHERE merchant=? AND invoice=? AND state='reserved'", actor.merchant, detail.invoice.id)
    detail.sandboxPaymentId = payment.intent
    Object.assign(detail.invoice, { status: 'paid', reasonCode: 'verified', summary: reasons.verified })
    events(detail, at, 'sandbox_gateway', 'payment_confirmed', reasons.verified)
  }
  async function decide(tx, actor, detail, fields, at, approved = false) {
    const claim = obligation(fields)
    const {supplier,order,previous:payment,available,activity} = await coordinate(fields, {
      lookupSupplier: id => profile.trustedSeed.suppliers.find(item=>item.id===id),
      lookupOrder: id => profile.trustedSeed.purchaseOrders.find(item=>item.id===id),
      findClaim: () => tx.get('SELECT invoice FROM dhanora.payments WHERE merchant=? AND obligation=?', actor.merchant, claim),
      available: async () => (await budget(actor, tx)).remainingPaise,
      approvalQueue: async () => (await weekly(tx,actor)).filter(b=>b.id!==detail.invoice.id && b.reasonCode==='owner_approval_required')
    })
    detail.agents = activity
    for (const item of activity) events(detail,at,item.agent,'agent_assessment',item.message)
    const result = evaluate({ fields, supplier, order, previous: payment, available, approved, mandate })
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
    await tx.run('INSERT INTO dhanora.payments VALUES (?, ?, ?, ?, ?, ?, ?)', actor.merchant, claim, detail.invoice.id, budgetBase.weekStart, fields.amountPaise, intent, 'reserved')
    events(detail, at, 'system', 'budget_reserved', 'Reserved the bill amount against the weekly budget.')
    if (options.deferPayment ?? process.env.DHANORA_DEFER_PAYMENT === '1') {
      Object.assign(detail.invoice, { status: 'processing', reasonCode: 'payment_unconfirmed', summary: reasons.payment_unconfirmed })
      return detail
    }
    await settle(tx, actor, detail, { intent }, at)
    return detail
  }
  async function detail(actor, id) {
    const row = await invoice(db, actor, id)
    const result = JSON.parse(row.detail)
    if (!result.submittedDestination && row.fields) {
      const reference = JSON.parse(row.fields).documentDestinationRef
      if (reference) result.submittedDestination = masked(reference)
    }
    if (result.invoice.reasonCode !== 'payment_unconfirmed') return result
    return db.transaction(actor.merchant, async tx => {
      const fresh = JSON.parse((await invoice(tx, actor, id)).detail)
      const intent = await tx.get("SELECT intent FROM dhanora.payments WHERE merchant=? AND invoice=? AND state='reserved'", actor.merchant, id)
      if (intent) {
        await settle(tx, actor, fresh, intent, now())
        fresh.invoice.version++
        await save(tx, actor, id, fresh)
      }
      return fresh
    })
  }

  return {
    ...(profile === fixture && shopDirectory(db, fixture, operation, selected => ledger(db, options, selected))),
    close: () => db.close(),
    budget,
    async ask(actor,input) {
      use(actor)
      if (typeof input?.message !== 'string' || !input.message.trim() || input.message.length>500 ||
        (input.context != null && (!Array.isArray(input.context) || input.context.length>6 ||
          input.context.some(id=>typeof id!=='string' || id.length>128)))) {
        throw new ApiError(400,'invalid_question','Ask a question of up to 500 characters.')
      }
      return db.transaction(actor.merchant, async tx => answer(input,await budget(actor,tx),await weekly(tx,actor)))
    },
    suppliers(actor) {
      use(actor)
      return { items: profile.trustedSeed.suppliers.map(({ id, name, verifiedDestinationRef, recordVersion }) => ({
        id, name, recordVersion, verified: true, maskedDestination: masked(verifiedDestinationRef)
      })) }
    },
    async list(actor, limit = 50, cursor = '') {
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
      const rows = await db.all(`SELECT id, received, detail FROM dhanora.invoices WHERE merchant=? AND week=?
        AND (CAST(? AS TEXT) IS NULL OR (received,id) < (?,?)) ORDER BY received DESC, id DESC LIMIT ?`,
        actor.merchant, budgetBase.weekStart, boundary?.[0] ?? null, boundary?.[0] ?? '', boundary?.[1] ?? '', limit + 1)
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
    async document(actor, id) {
      const row = await invoice(db, actor, id, true)
      if (!row.source) throw new ApiError(404, 'source_unavailable', 'The original document is unavailable.')
      return { mime: row.mime, bytes: Buffer.from(row.source) }
    },
    async upload(actor, key, bytes, media, suppliedAt, suppliedId) {
      use(actor)
      if (bytes.length > maxBytes) throw new ApiError(413, 'file_too_large', 'Choose a file up to 10 MiB.')
      const mime = mediaType(bytes)
      if (!mime || (media && media !== mime)) throw new ApiError(415, 'unsupported_media_type', 'Choose a PDF, JPEG or PNG.')
      const hash = digest(bytes)
      const before = await operation(db, actor, 'upload', key, hash, null, false)
      if (before) return before
      const read = await extract(bytes, mime, catalog, options.extractor ?? process.env.DHANORA_EXTRACTOR ?? 'auto')
      return db.transaction(actor.merchant, tx => operation(tx, actor, 'upload', key, hash, async () => {
        await checkWrite(tx, actor, profile)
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
          await recall(fields,read.investigation,()=>tx.all('SELECT fields,detail FROM dhanora.invoices WHERE merchant=? AND fields LIKE ?',actor.merchant,'%"corrections":%'))
          value.investigation = read.investigation
          for (const step of read.investigation.steps) events(value, at, 'invoice_agent', 'document_investigation', step)
        }
        await tx.run('INSERT INTO dhanora.invoices VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)', actor.merchant, id, at, budgetBase.weekStart, obligation(fields), JSON.stringify(value), JSON.stringify(fields), mime, bytes)
        return save(tx, actor, id, await decide(tx, actor, value, fields, at))
      }))
    },
    async review(actor, id, key, input) {
      use(actor)
      if (actor.role !== 'owner') throw new ApiError(403, 'forbidden', 'An owner must review this bill.')
      if (!input || !['approve', 'reject', 'clarify'].includes(input.action) || !Number.isSafeInteger(input.expectedVersion) || input.expectedVersion < 1 ||
        (input.note !== undefined && (typeof input.note !== 'string' || input.note.length > 400))) {
        throw new ApiError(400, 'invalid_review', 'Enter a valid review and bill version.')
      }
      const hash = digest(JSON.stringify([input.action, input.expectedVersion, input.note?.trim() ?? '']))
      return db.transaction(actor.merchant, tx => operation(tx, actor, 'review:' + id, key, hash, async () => {
        await checkWrite(tx, actor, profile, input.action === 'reject')
        const row = await invoice(tx, actor, id)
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
          recordCorrection(fields,field,note)
          fields[field] = note
          fields.ownerClarified = true
          events(value, at, actor.id, 'owner_clarification', investigation.question + ' ' + note)
          Object.assign(investigation, clarification(fields, investigation.conflicts))
          await tx.run('UPDATE dhanora.invoices SET fields=? WHERE merchant=? AND id=?', JSON.stringify(fields), actor.merchant, id)
          return save(tx, actor, id, await decide(tx, actor, value, fields, at))
        }
        events(value, at, actor.id, 'owner_' + input.action, note || (input.action === 'approve' ? 'Owner requested approval.' : 'Owner rejected the bill.'))
        if (input.action === 'reject') {
          Object.assign(value.invoice, { status: 'rejected', reasonCode: 'owner_rejected', summary: reasons.owner_rejected, version: value.invoice.version + 1 })
        } else {
          const next = await decide(tx, actor, value, JSON.parse(row.fields), at, true)
          if (!['paid', 'processing'].includes(next.invoice.status)) throw new ApiError(422, next.invoice.reasonCode, next.invoice.summary)
        }
        return save(tx, actor, id, value)
      }))
    },
    seedHistory(reset = false) {
      if (profile !== fixture) throw new Error('Only the original demo shop can be seeded.')
      if (reset && !db.local) throw new Error('Reset is only available for local SQLite.')
      const actor = demoActor
      const id = fixture.trustedSeed.historicalPaidInvoiceId
      const old = fixture.completedSnapshot.invoiceDetailsById[id]
      const fields = fixture.replayCases[2].extractedFields
      const claim = obligation(fields)
      return db.transaction(actor.merchant, async tx => {
        if (reset) {
          await tx.run("DELETE FROM dhanora.operations WHERE merchant=? AND operation NOT IN ('create-shop','configure-shop','shop-access')", actor.merchant)
          for (const table of ['payments', 'invoices']) await tx.run('DELETE FROM ' + table + ' WHERE merchant=?', actor.merchant)
        }
        await tx.run('INSERT INTO dhanora.invoices VALUES (?, ?, ?, ?, ?, ?, ?, NULL, NULL) ON CONFLICT DO NOTHING', actor.merchant, id, old.invoice.receivedAt, '2026-11-30', claim, JSON.stringify(old), JSON.stringify(fields))
        await tx.run('INSERT INTO dhanora.payments VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING', actor.merchant, claim, id, '2026-11-30', old.invoice.amountPaise, old.sandboxPaymentId, 'paid')
      })
    }
  }
}

export async function replay(store) {
  for (const [index, sample] of fixture.replayCases.entries()) {
    const source = sample.files[0]
    const at = new Date(Date.parse(fixture.clockUtc) + index * 1000).toISOString()
    await store.upload(demoActor, 'seed-' + sample.id, readFileSync(resolve(shared, source.path)), source.mediaType, at, sample.resultInvoiceId)
    await store.detail(demoActor, sample.resultInvoiceId)
  }
}
