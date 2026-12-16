import { clarification } from './invoice-agent.mjs'

const money = (n) => '₹' + (n / 100).toLocaleString('en-IN')
const normalized = (text) => text.trim().replace(/\s+/g, ' ').toLowerCase()
const learnable = ['purchaseOrderId', 'issueDate']

// Store candidate lines privately, never exposing arbitrary OCR text in the API.
// Only a label can transfer to a future bill, never a previous field value.
export function candidates(text) {
  const lines = new Map()
  for (const line of text.split(/\r?\n/)) {
    const match = /^\s*([\p{L}\p{M} ._-]{2,42})\s*[:：]\s*([\w./-]{1,100})\s*$/u.exec(line)
    if (!match) continue
    const label = normalized(match[1])
    const value = match[2]
    const key = label + ':' + value
    lines.set(key, { label, value, quote: line.trim() })
    if (lines.size > 64) return []
  }
  return [...lines.values()]
}

export function recordCorrection(fields, field, value) {
  if (!fields.supplierId || !learnable.includes(field)) return
  const matches = fields.printed?.filter((pair) => pair.value === value) ?? []
  if (matches.length !== 1 || fields.printed.some((p) => p.label === matches[0].label && p.value !== value))
    return
  fields.corrections ??= {}
  fields.corrections[field] = matches[0].label
}

// Retrieve examples from previously settled, owner-approved bills in this shop.
// No fitted label can bypass the independent permission check.
export async function recall(fields, investigation, history) {
  const field = investigation?.answerField
  if (!fields.supplierId || !learnable.includes(field) || !fields.printed?.length) return
  const labels = new Set()
  for (const row of await history()) {
    const old = JSON.parse(row.fields)
    if (old.supplierId !== fields.supplierId || !old.corrections?.[field]) continue
    if (JSON.parse(row.detail).invoice.status === 'paid') labels.add(old.corrections[field])
  }
  const matches = fields.printed.filter((p) => labels.has(p.label))
  if (matches.length !== 1) return
  const { label, value, quote } = matches[0]
  if (
    field === 'issueDate' &&
    (!/^\d{4}-\d\d-\d\d$/.test(value) ||
      !Number.isFinite(Date.parse(value)) ||
      new Date(value).toISOString().slice(0, 10) !== value)
  )
    return
  fields[field] = value
  fields.modelAssisted = true
  investigation.evidence.push({ field, quote })
  if (investigation.steps.at(-1) === 'Requested clearer source evidence from the owner.')
    investigation.steps.pop()
  investigation.steps.push(
    'Correction memory · Recognized “' +
      label +
      '” from a previously approved bill. Confirm the new printed value before payment.'
  )
  investigation.memory = { field, label }
  Object.assign(investigation, clarification(fields, investigation.conflicts))
}

// Agents receive capability-limited read tools. Only the policy engine may settle.
async function riskAgent(fields, tools) {
  const supplier = tools.lookupSupplier(fields.supplierId)
  const previous = fields.invoiceNumber && fields.supplierId ? await tools.findClaim() : null
  const order = fields.purchaseOrderId ? tools.lookupOrder(fields.purchaseOrderId) : null
  const flags = []
  if (previous) flags.push('Prior payment claim found. Do not pay again.')
  if (!supplier) flags.push('Verify the supplier before proceeding.')
  else if (fields.documentDestinationRef && fields.documentDestinationRef !== supplier.verifiedDestinationRef)
    flags.push('Destination changed. Call the supplier using a saved number.')
  if (
    fields.purchaseOrderId &&
    (!order || order.supplierId !== fields.supplierId || order.expectedPaise !== fields.amountPaise)
  )
    flags.push('Reconcile the order and the printed amount.')
  return { supplier, previous, order, flags }
}

async function cashAgent(amount, available, tools) {
  const left = available - amount
  if (left < 0) return 'Short by ' + money(-left) + ' against the weekly limit.'
  const waiting = await tools.approvalQueue()
  const pending = waiting.reduce((sum, bill) => sum + bill.amountPaise, 0)
  if (pending > left)
    return (
      'Paying this leaves ' +
      money(left) +
      '. Other bills awaiting approval would exceed that by ' +
      money(pending - left) +
      '.'
    )
  return 'If paid, ' + money(left) + ' would remain this week.'
}

export async function coordinate(fields, tools) {
  const risk = await riskAgent(fields, tools)
  const available = await tools.available()
  const complete = Boolean(
    fields.amountPaise &&
      fields.documentDestinationRef &&
      fields.issueDate &&
      fields.invoiceNumber &&
      risk.order
  )
  const activity = [
    {
      agent: 'Risk',
      message:
        risk.flags.join(' ') ||
        (complete
          ? 'Supplier, destination and order match. No prior claim found.'
          : 'Waiting for the missing fields before completing checks.')
    }
  ]
  if (!risk.flags.length && complete) {
    activity.push({ agent: 'Cash flow', message: await cashAgent(fields.amountPaise, available, tools) })
  }
  return { ...risk, available, activity }
}
