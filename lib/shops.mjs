import { randomBytes, randomUUID } from 'node:crypto'
import { ApiError } from './errors.mjs'
import { digest } from './extraction.mjs'

function denied() {
  throw new ApiError(403, 'shop_forbidden', 'This shop is not available to this session.')
}

function summary(profile) {
  return {
    id: profile.merchant.id,
    name: profile.merchant.name,
    weeklyLimitPaise: profile.sandboxMandate.weeklyLimitPaise,
    paused: profile.paused ?? false,
    notice: profile.notice ?? ''
  }
}

function selection(input, template) {
  const name = typeof input?.name === 'string' ? input.name.normalize('NFKC').trim().replace(/ +/g, ' ') : ''
  if (!name || name.length > 60 || /[\p{Cc}\u202a-\u202e\u2066-\u2069]/u.test(name) || !/[\p{L}\p{N}]/u.test(name))
    throw new ApiError(400, 'invalid_shop_name', 'Enter a shop name of up to 60 characters.')
  const limit = input.weeklyLimitPaise
  if (!Number.isSafeInteger(limit) || limit < 100 || limit > 10_000_000_000)
    throw new ApiError(400, 'invalid_shop_budget', 'Enter a weekly limit between ₹1 and ₹10,00,00,000.')
  const allowed = template.sandboxMandate.verifiedSupplierIds
  const ids = input.supplierIds === undefined ? allowed : input.supplierIds
  if (!Array.isArray(ids) || !ids.length || ids.length > allowed.length ||
      new Set(ids).size !== ids.length || ids.some(id => !allowed.includes(id)))
    throw new ApiError(400, 'invalid_shop_suppliers', 'Select at least one known supplier.')
  return { name, limit, ids: allowed.filter(id => ids.includes(id)) }
}

// Freeze the chosen synthetic records at creation. Never clone bills, claims,
// answers or authorizations from the original shop's ledger.
function newProfile(template, { name, limit, ids }, id = 'merchant-' + randomUUID()) {
  const suppliers = template.trustedSeed.suppliers.filter(s => ids.includes(s.id))
  const purchaseOrders = template.trustedSeed.purchaseOrders.filter(po => ids.includes(po.supplierId))
  return {
    merchant: { ...template.merchant, id, name },
    initialBudget: { ...template.initialBudget, merchantId: id, limitPaise: limit, remainingPaise: limit },
    sandboxMandate: { ...template.sandboxMandate, id: 'mandate-' + id, weeklyLimitPaise: limit, verifiedSupplierIds: ids },
    trustedSeed: { suppliers, purchaseOrders }
  }
}

const stale = () => new ApiError(409, 'shop_changed', 'Shop settings changed. Refresh and try again.')
const expired = () => new ApiError(401, 'unauthenticated', 'Reconnect with the current shop token.')

function loadProfile(row, merchant, template) {
  if (row) return { ...JSON.parse(row.profile), revision: row.revision }
  if (merchant === template.merchant.id) return template
  denied()
}

// Recheck under the same merchant lock as payment. OCR can finish long after
// an administrator changed a limit, removed a supplier or rotated a token.
export async function checkWrite(tx, actor, profile, reject = false) {
  const row = await tx.get('SELECT access_hash, revision FROM dhanora.shops WHERE merchant=?', actor.merchant)
  if (actor.shopOnly && row?.access_hash !== actor.accessHash) throw expired()
  if ((row?.revision ?? 0) !== (profile.revision ?? 0)) throw stale()
  if (profile.paused && !reject) throw new ApiError(423, 'shop_paused', 'New payments are paused for this shop.')
}

function requireAdmin(actor) {
  if (actor?.admin !== true || actor.shopOnly) denied()
}

export function shopDirectory(db, template, operation, bind) {
  const originalId = template.merchant.id
  const supplierOptions = template.trustedSeed.suppliers.map(({ id, name }) => ({ id, name }))

  async function profileFor(actor) {
    if (!actor?.merchant || (actor.shopOnly && actor.shopOnly !== actor.merchant)) denied()
    const row = await db.get('SELECT * FROM dhanora.shops WHERE merchant=?', actor.merchant)
    if (actor.shopOnly && actor.accessHash !== row?.access_hash) throw expired()
    return loadProfile(row, actor.merchant, template)
  }

  async function profiles(reader = db) {
    const rows = await reader.all('SELECT merchant, profile, revision, access_hash IS NOT NULL AS linked FROM dhanora.shops ORDER BY name_key')
    const all = new Map([[originalId, template]])
    for (const row of rows) all.set(row.merchant, { ...loadProfile(row, row.merchant, template), linked: !!row.linked })
    return [...all.values()]
  }

  async function persist(tx, profile, revision, accessHash = null) {
    const { name, id } = profile.merchant
    const key = name.toLowerCase()
    if (id !== originalId && key === template.merchant.name.toLowerCase())
      throw new ApiError(409, 'shop_exists', 'This shop name is reserved.')
    try {
      await tx.run(`INSERT INTO dhanora.shops (merchant, name_key, profile, access_hash, revision)
        VALUES (?, ?, ?, ?, ?) ON CONFLICT (merchant) DO UPDATE SET name_key=excluded.name_key,
        profile=excluded.profile, access_hash=excluded.access_hash, revision=excluded.revision`,
        id, key, JSON.stringify(profile), accessHash, revision)
    } catch (error) {
      if (error.code === '23505' || error.errcode === 2067)
        throw new ApiError(409, 'shop_exists', 'A shop with this name already exists.')
      throw error
    }
  }

  return {
    async forShop(actor) {
      return bind(await profileFor(actor))
    },
    async identify(accessHash) {
      const row = await db.get('SELECT merchant FROM dhanora.shops WHERE access_hash=?', accessHash)
      if (!row) throw expired()
      return { id: 'shop-owner', role: 'owner', merchant: row.merchant, shopOnly: row.merchant, accessHash }
    },
    async shops(actor) {
      const current = await profileFor(actor)
      if (actor.shopOnly) return { items: [summary(current)], canCreate: false, supplierOptions: [] }
      return { items: (await profiles()).map(summary), canCreate: actor.role === 'owner', supplierOptions }
    },
    async createShop(actor, key, input) {
      if (actor?.role !== 'owner' || actor.shopOnly) denied()
      await profileFor(actor)
      const selected = selection(input, template)
      const hash = digest(JSON.stringify(selected))
      const owner = { ...actor, merchant: originalId }
      return db.transaction(originalId, tx => operation(tx, owner, 'create-shop', key, hash, async () => {
        const profile = newProfile(template, selected)
        await persist(tx, profile, 1)
        return { ...summary(profile), at: new Date().toISOString(), action: 'create' }
      }))
    },
    async adminDashboard(actor) {
      requireAdmin(actor)
      return db.snapshot(async tx => {
        const week = template.initialBudget.weekStart
        const totals = await tx.all(`SELECT merchant,
          SUM(CASE WHEN state='paid' THEN amount ELSE 0 END) AS paid,
          SUM(CASE WHEN state='reserved' THEN amount ELSE 0 END) AS reserved
          FROM dhanora.payments WHERE week=? GROUP BY merchant`, week)
        const shops = (await profiles(tx)).map(p => {
          const total = totals.find(t => t.merchant === p.merchant.id)
          return {
            ...summary(p), revision: p.revision ?? 0, linked: !!p.linked,
            paid: Number(total?.paid ?? 0), reserved: Number(total?.reserved ?? 0),
            approvalAbovePaise: p.sandboxMandate.perPaymentOwnerApprovalAbovePaise,
            supplierIds: p.sandboxMandate.verifiedSupplierIds
          }
        })
        const rows = await tx.all('SELECT merchant, detail FROM dhanora.invoices WHERE week=? ORDER BY received DESC, id DESC', week)
        const bills = rows.map(row => {
          const { invoice, sandboxPaymentId } = JSON.parse(row.detail)
          return { ...invoice, shop: row.merchant, receipt: sandboxPaymentId }
        })
        const history = await tx.all("SELECT merchant, actor, result FROM dhanora.operations WHERE operation IN ('configure-shop','shop-access','create-shop')")
        const events = history.map(row => ({ actor: row.actor, ...JSON.parse(row.result) }))
          .sort((a, b) => b.at.localeCompare(a.at)).slice(0, 100)
        return { shops, bills, events, week, supplierOptions }
      })
    },
    async manageShop(actor, key, input) {
      requireAdmin(actor)
      const id = actor.merchant
      const action = input?.action
      if (!['save', 'rotate', 'revoke'].includes(action) || input.id !== id)
        throw new ApiError(400, 'invalid_shop_action', 'Check the shop and action.')
      const type = action === 'save' ? 'configure-shop' : 'shop-access'
      let secret
      const result = await db.transaction(id, tx => operation(tx, actor, type, key, digest(JSON.stringify(input)), async () => {
        const row = await tx.get('SELECT * FROM dhanora.shops WHERE merchant=?', id)
        const current = loadProfile(row, id, template)
        if (input.revision !== (row?.revision ?? 0)) throw stale()
        const revision = input.revision + 1
        let profile
        if (action === 'save') {
          const selected = selection(input, template)
          const threshold = input.approvalAbovePaise
          if ((threshold !== null && (!Number.isSafeInteger(threshold) || threshold < 0 || threshold > selected.limit)) ||
              typeof input.paused !== 'boolean' || typeof input.notice !== 'string' || input.notice.length > 160)
            throw new ApiError(400, 'invalid_settings', 'Check the approval threshold and shop message.')
          const used = await tx.get('SELECT COALESCE(SUM(amount),0) AS committed FROM dhanora.payments WHERE merchant=? AND week=?',
            id, template.initialBudget.weekStart)
          if (selected.limit < Number(used.committed))
            throw new ApiError(409, 'below_committed', 'The limit cannot be lower than paid and reserved funds.')
          profile = newProfile(template, selected, id)
          profile.sandboxMandate.perPaymentOwnerApprovalAbovePaise = threshold
          profile.paused = input.paused
          profile.notice = input.notice.trim()
          await persist(tx, profile, revision, row?.access_hash)
        } else {
          const { merchant, initialBudget, sandboxMandate, trustedSeed, paused, notice } = current
          profile = { merchant, initialBudget, sandboxMandate, trustedSeed, paused, notice }
          if (action === 'rotate') secret = 'shop_' + randomBytes(32).toString('hex')
          await persist(tx, profile, revision, secret ? digest(secret) : null)
        }
        return { ...summary(profile), action, revision, at: new Date().toISOString(),
          approvalAbovePaise: profile.sandboxMandate.perPaymentOwnerApprovalAbovePaise,
          supplierIds: profile.sandboxMandate.verifiedSupplierIds }
      }))
      // Only the first response contains plaintext. The retry log never stores it.
      return { ...result, secret }
    }
  }
}
