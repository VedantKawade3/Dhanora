'use client'

import { useEffect, useState, type FormEvent } from 'react'
import { ArrowUpRight, Check, Download, KeyRound, LogOut, Plus, RefreshCw, ShieldCheck } from 'lucide-react'
import { BrandLogo, Storefront } from '../ui/icons'
import { initials, type Invoice } from '../ui/copy'
import { api, RequestError } from '../ui/request'
import { ShopPicker, type Shop } from '../ui/shops'
import './admin.css'

type Managed = Shop & {
  revision: number
  linked: boolean
  paid: number
  reserved: number
  approvalAbovePaise: number | null
  supplierIds: string[]
}
type Bill = Invoice & { shop: string; receipt: string | null }
type Snapshot = {
  shops: Managed[]
  bills: Bill[]
  week: string
  events: (Managed & { actor: string; action: string; at: string })[]
  supplierOptions: { id: string; name: string }[]
}
type Session = { csrf: string; admin: boolean }

const money = (amount: number) => '₹' + (amount / 100).toLocaleString('en-IN')
const failure = (error: unknown) => error instanceof Error ? error.message : 'Please retry.'
const actions: Record<string, string> = {
  create: 'Created shop', save: 'Updated controls', rotate: 'Issued shop token', revoke: 'Revoked shop token'
}

function openShop(id: string, bill?: string) {
  sessionStorage.setItem('dhanora-shop', id)
  if (bill) sessionStorage.setItem('dhanora-open-bill', bill)
  else sessionStorage.removeItem('dhanora-open-bill')
  window.location.assign('/')
}

function exportLog(bills: Bill[], shopName: (id: string) => string) {
  const rows = [
    ['Shop', 'Bill', 'Supplier', 'INR', 'Status', 'Reason', 'Explanation', 'Received', 'Sandbox receipt'],
    ...bills.map(b => [shopName(b.shop), b.invoiceNumber, b.supplierName,
      b.amountPaise == null ? '' : (b.amountPaise / 100).toFixed(2), b.status, b.reasonCode, b.summary, b.receivedAt, b.receipt])
  ]
  const csv = rows.map(row => row.map(value => {
    const text = (value ?? '').replace(/[\r\n]/g, ' ')
    const safe = /^[\s]*[=+@-]/.test(text) ? "'" + text : text
    return '"' + safe.replaceAll('"', '""') + '"'
  }).join(',')).join('\r\n')
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob(['\uFEFF', csv], { type: 'text/csv;charset=utf-8' }))
  a.download = 'dhanora-week.csv'
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 5000)
}

export default function Administration() {
  const [csrf, setCsrf] = useState('')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  useEffect(() => {
    api<Session>('/api/session').then(s => { if (s.admin) setCsrf(s.csrf) })
      .catch(e => { if (e.status !== 401) setError(failure(e)) }).finally(() => setLoading(false))
  }, [])

  async function login(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const token = new FormData(e.currentTarget).get('token')
    setError('')
    try {
      const session = await api<Session>('/api/session', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token, adminOnly: true })
      })
      setCsrf(session.csrf)
    } catch (e) { setError(failure(e)) }
  }

  if (csrf) return <ConsoleView csrf={csrf} exit={() => setCsrf('')} />
  return <main className="login">
    <section className="pitch"><BrandLogo /><div>
      <h1>All your shops in one place.</h1>
      <p>Manage payment limits, shop access and supplier permissions.</p>
    </div><Storefront /></section>
    <section className="login-card">
      <b>Administration</b>
      <h2>{loading ? 'Checking session…' : 'Admin sign in'}</h2>
      {!loading && <form onSubmit={login}>
        <label htmlFor="admin-token">Administrator token</label>
        <div className="field"><KeyRound /><input type="password" name="token" id="admin-token" autoComplete="off" required /></div>
        {error && <p role="alert" className="field-err">{error}</p>}
        <button className="btn btn-primary">Open admin panel</button>
        <p><a href="/">Return to shop</a></p>
      </form>}
    </section>
  </main>
}

function ConsoleView({ csrf, exit }: { csrf: string; exit: () => void }) {
  const [data, setData] = useState<Snapshot | null>(null)
  const [selected, setSelected] = useState('')
  const [tab, setTab] = useState('Shops')
  const [filter, setFilter] = useState('')
  const [status, setStatus] = useState('')
  const [search, setSearch] = useState('')
  const [busy, setBusy] = useState(false)
  const [adding, setAdding] = useState(false)
  const [error, setError] = useState('')
  const [info, setInfo] = useState('')
  const [secret, setSecret] = useState('')

  function report(e: unknown) {
    if (e instanceof RequestError && (e.status === 401 || e.status === 403)) exit()
    setError(failure(e))
  }
  async function load() {
    const snapshot = await api<Snapshot>('/api/v1/admin')
    setData(snapshot)
  }
  async function refresh() {
    setBusy(true)
    setError('')
    setInfo('')
    setSecret('')
    try { await load() } catch (e) { report(e) } finally { setBusy(false) }
  }
  useEffect(() => { void refresh() }, [])

  const current = data?.shops.find(s => s.id === selected) ?? data?.shops[0]
  function choose(id: string) {
    setSelected(id)
    setSecret('')
    setError('')
    setInfo('')
  }
  async function save(action: string, form?: FormData) {
    if (!current || busy) return
    if (!form && !window.confirm((action === 'revoke' ? 'Revoke access' : 'Issue a new token') +
      ' for ' + current.name + '? The previous shop token will stop working immediately.')) return
    if (form && !form.getAll('supplier').length) {
      setError('Select at least one supplier.')
      return
    }
    const threshold = form?.get('threshold')
    const settings = form ? {
      name: form.get('name'), weeklyLimitPaise: Math.round(Number(form.get('limit')) * 100),
      approvalAbovePaise: threshold === '' ? null : Math.round(Number(threshold) * 100),
      paused: form.has('paused'), notice: form.get('notice'), supplierIds: form.getAll('supplier')
    } : {}
    setBusy(true)
    setInfo('')
    setError('')
    setSecret('')
    try {
      const result = await api<{ secret?: string }>('/api/v1/admin', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Dhanora-Shop': current.id,
          'X-CSRF-Token': csrf, 'Idempotency-Key': crypto.randomUUID() },
        body: JSON.stringify({ id: current.id, revision: current.revision, action, ...settings })
      })
      setSecret(result.secret ?? '')
      setInfo(actions[action] + ' · ' + (settings.name ?? current.name))
      await load()
    } catch (e) { report(e) } finally { setBusy(false) }
  }
  function showBills(id: string, state: string) {
    setFilter(id)
    setStatus(state)
    setSearch('')
    setSecret('')
    setTab('Bills')
  }
  const shops = data?.shops ?? []
  const shopName = (id: string) => shops.find(s => s.id === id)?.name ?? id
  const bills = data?.bills ?? []
  const total = (field: 'paid' | 'reserved' | 'weeklyLimitPaise') => shops.reduce((sum, s) => sum + s[field], 0)
  const filtered = bills.filter(b => (!filter || b.shop === filter) && (!status || status === b.status) &&
    [b.supplierName, b.invoiceNumber, b.reasonCode, shopName(b.shop)].join(' ').toLowerCase().includes(search.toLowerCase().trim()))
  return <main className="admin">
    <div className="admin-head">
      <div className="wrap">
        <BrandLogo /><span>Administration</span><a href="/platform">Platform</a>
        <button disabled={busy} onClick={refresh}><RefreshCw />Refresh</button>
        <button disabled={busy} onClick={async () => {
          try { await api('/api/session', { method: 'DELETE' }); exit() } catch (e) { report(e) }
        }}><LogOut />Sign out</button>
      </div>
    </div>
    <div className="admin-hero"><div className="wrap">
      <div><h1>Shop operations</h1><p>{data ? shops.length + (shops.length === 1 ? ' shop' : ' shops') + ' · Week of ' + data.week : 'Loading shops…'} · Simulated payments</p></div>
      <button className="btn btn-primary" disabled={!current || busy} onClick={() => setAdding(true)}><Plus />Add shop</button>
    </div></div>
    <div className="wrap">
      {data && <div className="admin-metrics">
        <div>Paid this week<strong>{money(total('paid'))}</strong></div>
        <div>Reserved<strong>{money(total('reserved'))}</strong></div>
        <div>Available across shops<strong>{money(total('weeklyLimitPaise') - total('paid') - total('reserved'))}</strong></div>
        <button disabled={busy} onClick={() => showBills('', 'held')}>Needs review<strong>{bills.filter(b => b.status === 'held').length} <ArrowUpRight /></strong></button>
      </div>}
      <div className="admin-tabs">{['Shops', 'Bills', 'Activity'].map(name =>
        <button key={name} aria-pressed={tab === name} disabled={busy} onClick={() => {
          if (name === 'Bills') showBills('', '')
          else { setTab(name); setSecret('') }
        }}>{name}</button>)}</div>
      {error && <p className="admin-error" role="alert">{error}</p>}
      {info && <p role="status" className="admin-saved"><Check /> {info}</p>}
      {adding && current && <ShopPicker createOnly mr={false} active={current} csrf={csrf} request={api}
        close={() => setAdding(false)} select={shop => {
          choose(shop.id); setAdding(false); setTab('Shops'); void refresh()
        }} />}
      {tab === 'Shops' && current && data && <div className="admin-grid">
        <aside className="admin-card">
          <h2>All shops</h2>
          {shops.map(s => <button key={s.id} aria-current={s.id === current.id} className="shop-choice"
            disabled={busy} onClick={() => choose(s.id)}>
            <span>{initials(s.name)}</span><div><strong>{s.name}</strong>
              <small>{s.paused ? 'Paused' : money(s.weeklyLimitPaise - s.paid - s.reserved) + ' left'}</small>
            </div>
            {s.id === current.id && <Check />}
          </button>)}
        </aside>
        <article className="admin-card" key={current.id + '-' + current.revision}>
          <div className="admin-row">
            <h2>{current.name}</h2>
            <button disabled={busy} onClick={() => openShop(current.id)}>Open shop <ArrowUpRight /></button>
          </div>
          <p>{money(current.paid)} paid · {money(current.reserved)} reserved · <button disabled={busy} onClick={() => showBills(current.id, '')}>View bills</button></p>
          <form onSubmit={e => { e.preventDefault(); void save('save', new FormData(e.currentTarget)) }}>
            <fieldset disabled={busy}>
              <label>Shop name<input name="name" required maxLength={60} defaultValue={current.name} /></label>
              <div className="admin-fields">
                <label>Weekly limit (₹)<input type="number" required step="0.01" min="1" max="100000000" name="limit" defaultValue={current.weeklyLimitPaise / 100} /></label>
                <label>Approval above (₹)<input type="number" min="0" step="0.01" name="threshold" placeholder="No extra threshold"
                  defaultValue={current.approvalAbovePaise == null ? '' : current.approvalAbovePaise / 100} /></label>
              </div>
              <small>Enter 0 to require approval for every eligible bill. Evidence and budget checks always apply.</small>
              <label>Message for web and Android<input name="notice" maxLength={160} defaultValue={current.notice} placeholder="Shown when the shop refreshes" /></label>
              <h3>Trusted suppliers</h3>
              <div className="admin-fields">{data.supplierOptions.map(s =>
                <label className="admin-check" key={s.id}><input name="supplier" type="checkbox" value={s.id}
                  defaultChecked={current.supplierIds.includes(s.id)} />{s.name}</label>)}</div>
              <label className="admin-check pause"><input name="paused" type="checkbox" defaultChecked={current.paused} />Pause submissions and new payments</label>
              <small>Viewing history and rejecting held bills remain available. Existing reservations can still settle.</small>
              <div className="admin-row">
                <button className="btn btn-primary"><Check />Save changes</button>
                {info && !secret && <small>{info}</small>}
              </div>
              {error && <p className="admin-error">{error}</p>}
            </fieldset>
          </form>
          <section className="admin-access">
            <h3><ShieldCheck /> Shop access</h3>
            <p>One token for this shop only. Use it on the website or connected Android app. Replacing it signs out existing shop sessions on their next request.</p>
            <div className="admin-row">
              <button disabled={busy} onClick={() => save('rotate')}><KeyRound />{current.linked ? 'Replace token' : 'Issue shop token'}</button>
              {current.linked && <button disabled={busy} onClick={() => save('revoke')}>Revoke token</button>}
            </div>
            {secret && <div className="admin-secret"><b>Save this token now. It is shown once.</b>
              <code>{secret}</code><button onClick={() => setSecret('')}>Hide token</button>
            </div>}
          </section>
        </article>
      </div>}
      {tab === 'Bills' && data && <section className="admin-card">
        <div className="admin-row"><h2>Weekly bills ({filtered.length})</h2>
          <button disabled={!filtered.length} onClick={() => exportLog(filtered, shopName)}><Download />Export CSV</button></div>
        <div className="admin-filters">
          <input aria-label="Search bills" placeholder="Supplier or bill number" value={search} onChange={e => setSearch(e.target.value)} />
          <select aria-label="Filter shops" value={filter} onChange={e => setFilter(e.target.value)}>
            <option value="">All shops</option>{shops.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
          <select aria-label="Filter status" value={status} onChange={e => setStatus(e.target.value)}>
            <option value="">Every status</option>{['held','blocked','paid','processing','rejected'].map(s => <option value={s} key={s}>{s}</option>)}
          </select>
        </div>
        {!filtered.length && <p>No bills match these filters.</p>}
        {filtered.map(b => <button className="admin-bill" key={b.shop + b.id} onClick={() => openShop(b.shop, b.id)}>
          <div><strong>{b.supplierName ?? 'Unknown supplier'} · {b.invoiceNumber}</strong><small>{shopName(b.shop)} · {b.summary}</small></div>
          <b>{b.amountPaise == null ? '—' : money(b.amountPaise)}</b><span>{b.status}</span><ArrowUpRight />
        </button>)}
      </section>}
      {tab === 'Activity' && data && <section className="admin-card">
        <h2>Recent administration</h2>
        {!data.events.length && <p>Shop changes and token actions will appear here.</p>}
        {data.events.map(e => <div key={e.id + e.at} className="admin-event">
          <strong>{actions[e.action]} · {e.name}</strong>
          {e.action === 'save' && <small>{e.supplierIds.length} trusted suppliers · {e.approvalAbovePaise == null
            ? 'Standard approval rules' : 'Approval above ' + money(e.approvalAbovePaise)}{e.notice && ' · ' + e.notice}</small>}
          <small>{new Date(e.at).toLocaleString()} · {e.actor} · {money(e.weeklyLimitPaise)} weekly {e.paused ? '· Paused' : ''}</small>
        </div>)}
      </section>}
    </div>
  </main>
}
