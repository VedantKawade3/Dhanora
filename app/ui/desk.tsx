'use client'
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { ArrowLeft, ArrowUpRight, RefreshCw, Download, Play, Check, ChevronDown } from 'lucide-react'
import { BrandLogo } from './icons'
import { api, RequestError } from './request'
import type { Directory } from './shops'
import './desk.css'
import { Outbox } from './outbox'

type Item = { label: string; message: string; bill?: string }
type Input = {
  name: string
  label: string
  kind: string
  value: string
  options: { value: string; label: string }[]
}
type Command = { action: string; title: string; fields: Input[] }
type Section = { title: string; rows: Item[]; forms: Command[] }
type Snapshot = { role: string; name: string; revision: number; metrics: Item[]; sections: Section[] }
type Outcome = {
  id: string
  label: string
  passed: boolean
  reason: string
  summary: string
  agents: { agent: string; message: string }[]
  evidence: { field: string; quote: string }[]
  receipt: string | null
}
type Report = {
  cases: Outcome[]
  passed: number
  checked: number
  caught: number
  threatsTotal: number
  labelledMetrics?: { documents: number; compliantDecisions: number; unsafeApprovals: number }
  matched: number
  labelled: number
  elapsedMs: number
}
type Session = { csrf: string; id: string; admin: boolean }
const base = '/api/v1/'
const problem = (e: unknown) => (e instanceof Error ? e.message : 'Request failed')
function InputField({ f }: { f: Input }) {
  const props = { name: f.name, defaultValue: f.value, required: f.kind !== 'optional' }
  return (
    <label>
      {f.label}
      {f.kind === 'select' ? (
        <select {...props}>
          {f.options.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      ) : f.kind === 'multiline' ? (
        <textarea rows={5} {...props} />
      ) : (
        <input
          type={f.kind === 'date' ? 'date' : ['money', 'number'].includes(f.kind) ? 'number' : 'text'}
          step={f.kind === 'money' ? '0.01' : undefined}
          autoComplete="off"
          {...props}
        />
      )}
    </label>
  )
}
function Metrics({ items }: { items: Item[] }) {
  return (
    <div className="desk-metrics">
      {items.map((m) => (
        <div key={m.label}>
          {m.label}
          <strong>{m.message}</strong>
        </div>
      ))}
    </div>
  )
}
function Simulation({
  send,
  busy
}: {
  send: (path: string, data: object) => Promise<Report | undefined>
  busy: boolean
}) {
  const [report, set] = useState<Report>()
  const [manual, baseline] = useState('')
  const labels: Record<string, string> = {
    all: 'All 12 scenarios',
    week: 'One week · 7 documents',
    E01: 'Marathi scan',
    E02: 'Hindi invoice',
    E03: 'Duplicate',
    E04: 'Changed payee',
    E05: 'Wrong amount',
    E06: 'Weekly limit',
    E07: 'Missing order',
    injection: 'Embedded instructions',
    reserve: 'Cash shortage',
    timeout: 'Reconciliation',
    branch: 'Separate shop',
    blur: 'Incomplete evidence'
  }
  return (
    <>
      <p>Run the actual checks on a fresh, isolated ledger. No changes reach your shops.</p>
      <form
        onSubmit={async (e) => {
          e.preventDefault()
          const scenario = new FormData(e.currentTarget).get('scenario')
          set(undefined)
          baseline('')
          set(await send('demo', { scenario }))
        }}
      >
        <select aria-label="Scenario" name="scenario">
          {Object.entries(labels).map(([k, v]) => (
            <option value={k} key={k}>
              {v}
            </option>
          ))}
        </select>
        <button className="btn btn-primary" disabled={busy}>
          <Play />
          {busy ? 'Checking…' : 'Run simulation'}
        </button>
        <button
          type="button"
          className="btn"
          onClick={() => {
            set(undefined)
            baseline('')
          }}
          disabled={busy}
        >
          Reset
        </button>
      </form>
      {report && (
        <>
          <Metrics
            items={[
              { label: 'Expected decisions', message: report.passed + ' / ' + report.checked },
              {
                label: 'Order matches',
                message: report.labelled ? report.matched + ' / ' + report.labelled : '—'
              },
              { label: 'Threats held or blocked', message: String(report.caught) },
              { label: 'Run time', message: (report.elapsedMs / 1000).toFixed(2) + ' s' }
            ]}
          />
          {report.labelledMetrics && (
            <p>
              Approval compliance on labelled documents · {report.labelledMetrics.compliantDecisions} / {report.labelledMetrics.documents}
              {' · '}Unsafe approvals · {report.labelledMetrics.unsafeApprovals}
            </p>
          )}
          {report.threatsTotal > 0 && (
            <label>
              Threats caught manually in this run (optional)
              <select value={manual} onChange={(e) => baseline(e.target.value)}>
                <option value="">No manual review recorded</option>
                {Array.from({ length: report.threatsTotal + 1 }, (_, n) => (
                  <option key={n} value={n}>{n} of {report.threatsTotal}</option>
                ))}
              </select>
            </label>
          )}
          {manual !== '' && (
            <p>Difference from your self-reported count · {report.caught - Number(manual)}</p>
          )}
          <button
            className="btn"
            onClick={() => {
              const a = document.createElement('a')
              a.download = 'Dhanora-simulation.json'
              a.href = URL.createObjectURL(
                new Blob(
                  [JSON.stringify({ ...report, manualCaught: manual === '' ? null : Number(manual) }, null, 2)],
                  { type: 'application/json' }
                )
              )
              a.click()
              setTimeout(() => URL.revokeObjectURL(a.href), 5000)
            }}
          >
            <Download />
            Save report
          </button>
          {report.cases.map((c) => (
            <details key={c.id}>
              <summary>
                {c.passed ? <Check color="#14734b" /> : '!'} {labels[c.id]} · {c.reason.replaceAll('_', ' ')}
                <ChevronDown />
              </summary>
              <p>
                {c.summary} {c.receipt}
              </p>
              {c.agents.map((a) => (
                <p key={a.agent}>
                  <b>{a.agent}</b> · {a.message}
                </p>
              ))}
              {c.evidence.map((a, i) => (
                <p key={i}>
                  {a.field} · {a.quote}
                </p>
              ))}
            </details>
          ))}
        </>
      )}
    </>
  )
}
export default function Desk({ initial }: { initial: string }) {
  const [session, enter] = useState<Session>()
  const [snap, update] = useState<Snapshot>()
  const [tab, select] = useState(initial)
  const [busy, working] = useState(false)
  const [error, fail] = useState('')
  const [info, tell] = useState('')
  const [secret, show] = useState('')
  const [live, poll] = useState(false)
  const retry = useRef({ body: '', key: '' })
  const failure = useCallback((e: unknown) => {
    if (e instanceof RequestError && e.status === 401) {
      enter(undefined)
      update(undefined)
      show('')
      location.replace('/')
      return
    }
    fail(problem(e))
  }, [])
  const refresh = useCallback(async (s: Session) => {
    const data = await api<Snapshot>(base + 'desk', { headers: { 'X-Dhanora-Shop': s.id } })
    update(data)
  }, [])
  useEffect(() => {
    async function start() {
      const user = await api<{ csrf: string; admin: boolean }>('/api/session')
      const shops = await api<Directory>(base + 'shops')
      const current = shops.items.find((x) => x.id === sessionStorage.getItem('dhanora-shop')) ?? shops.items[0]
      const s = { ...user, id: current.id }
      sessionStorage.setItem('dhanora-shop', s.id)
      enter(s)
      await refresh(s)
    }
    void start().catch(failure)
  }, [refresh, failure])
  useEffect(() => {
    if (!session || !live || tab !== 'Activity') return
    const controller = new AbortController()
    const { signal } = controller
    let pending = false
    const timer = setInterval(async () => {
      if (document.hidden || pending) return
      pending = true
      try {
        const r = await api<{ items: Item[] }>(base + 'activity', {
          headers: { 'X-Dhanora-Shop': session.id }, signal
        })
        if (!signal.aborted) {
          update((old) => old && {
            ...old,
            sections: old.sections.map((x) => (x.title === 'Activity' ? { ...x, rows: r.items } : x))
          })
        }
      } catch (error) {
        if (!signal.aborted) {
          poll(false)
          failure(error)
        }
      } finally {
        pending = false
      }
    }, 5000)
    const stop = setTimeout(() => poll(false), 120000)
    return () => {
      controller.abort()
      clearInterval(timer)
      clearTimeout(stop)
    }
  }, [session, live, tab, failure])
  async function send(path: string, data: object) {
    if (!session || busy) return
    working(true)
    fail('')
    tell('')
    show('')
    try {
      const form = data instanceof FormData
      const payload = form ? data : JSON.stringify(data)
      if (form || retry.current.body !== payload)
        retry.current = { body: form ? '' : String(payload), key: crypto.randomUUID() }
      const headers = new Headers({
        'X-Dhanora-Shop': session.id,
        'X-CSRF-Token': session.csrf,
        'Idempotency-Key': retry.current.key
      })
      if (!form) headers.set('Content-Type', 'application/json')
      const result = await api<Report & { message?: string; secret?: string }>(base + path, {
        method: 'POST',
        headers,
        body: payload
      })
      retry.current.body = ''
      tell(result.message ?? '')
      show(result.secret ?? '')
      if (path !== 'demo') await refresh(session)
      return result
    } catch (e) {
      failure(e)
    } finally {
      working(false)
    }
  }
  async function submit(e: FormEvent<HTMLFormElement>, f: Command) {
    e.preventDefault()
    const node = e.currentTarget
    const args = Object.fromEntries(new FormData(node))
    if (
      ['disable', 'revoke', 'system', 'stop', 'verify', 'partial', 'repeat', 'policy'].includes(f.action) &&
      !confirm(f.title + ' · ' + snap?.name + '?')
    )
      return
    if (await send(f.action === 'run' ? 'run' : 'desk', { ...args, action: f.action, revision: snap?.revision })) {
      node.reset()
      node.closest('details')?.removeAttribute('open')
    }
  }
  const sections = snap?.sections ?? []
  const current = sections.find((s) => s.title === tab) ?? sections[0]
  const demo = tab === 'Simulation' && snap?.role !== 'supplier'
  const canIntake = snap?.role !== 'auditor'
  function choose(name: string) {
    select(name)
    show('')
    tell('')
    fail('')
    poll(false)
  }
  return (
    <main className="desk">
      <header>
        <div className="wrap">
          <BrandLogo />
          <a href="/">
            <ArrowLeft />
            {snap?.role === 'supplier' ? 'Portal' : 'Workspace'}
          </a>
          {snap?.role === 'supplier' && (
            <button
              onClick={async () => {
                await api('/api/session', { method: 'DELETE' })
                location.replace('/')
              }}
            >
              Sign out
            </button>
          )}
          {session?.admin && <a href="/admin">Admin</a>}
          <button
            disabled={busy || !session}
            onClick={() => session && refresh(session).catch(failure)}
            aria-label="Refresh operations"
          >
            <RefreshCw />
          </button>
        </div>
      </header>
      <div className="wrap">
        <div className="desk-heading">
          <div>
            <small>
              {snap?.name} · {snap?.role} · Sandbox
            </small>
            <h1>{snap?.role === 'supplier' ? 'Supplier portal' : 'Operations'}</h1>
          </div>
          {snap?.role !== 'supplier' && (
            <a className="btn" href="/demo">
              <Play />
              Run demo
            </a>
          )}
        </div>
        {!!snap?.metrics.length && !demo && <Metrics items={snap.metrics} />}
        {error && (
          <p className="desk-error" role="alert">
            {error}
          </p>
        )}
        {snap && (
          <div className="desk-layout">
            <aside>
              {sections.map((s) => (
                <button
                  key={s.title}
                  disabled={busy}
                  aria-pressed={!demo && current === s}
                  onClick={() => choose(s.title)}
                >
                  {s.title}
                </button>
              ))}
              {snap.role !== 'supplier' && (
                <button disabled={busy} aria-pressed={demo} onClick={() => choose('Simulation')}>
                  Simulation
                </button>
              )}
            </aside>
            <article>
              <h2>{demo ? 'Simulation lab' : current?.title}</h2>
              {info && (
                <p className="desk-info" role="status">
                  {info}
                </p>
              )}
              {secret && (
                <div className="desk-secret">
                  <pre>{secret}</pre>
                  <button className="btn" onClick={() => show('')}>
                    Hide credentials
                  </button>
                </div>
              )}
              {demo ? (
                <Simulation busy={busy} send={send} />
              ) : (
                current && (
                  <>
                    {current.title === 'Activity' && (
                      <button className="btn" onClick={() => poll(!live)}>
                        {live ? 'Stop live updates' : 'Watch live for 2 min'}
                      </button>
                    )}
                    {current.title === 'Inbox' && canIntake && session && (
                      <Outbox session={session} refresh={() => refresh(session)} />
                    )}
                    {current.title === 'Payment log' && (
                      <div className="desk-exports">
                        {['csv', 'tally', 'zoho'].map((x) => (
                          <a key={x} className="btn" href={base + 'export?shop=' + session?.id + '&format=' + x}>
                            <Download />
                            {x.toUpperCase()}
                          </a>
                        ))}
                      </div>
                    )}
                    {current.forms.map((f) => (
                      <details key={f.action + '-' + snap.revision}>
                        <summary>
                          {f.title}
                          <ChevronDown />
                        </summary>
                        <form onSubmit={(e) => submit(e, f)}>
                          {f.fields.map((field) => (
                            <InputField f={field} key={field.name} />
                          ))}
                          <button disabled={busy} className="btn btn-primary">
                            {busy ? 'Working…' : f.title}
                          </button>
                        </form>
                      </details>
                    ))}
                    {current.rows.map((r, i) => {
                      const text = (
                        <span>
                          <strong>{r.label}</strong>
                          <small>{r.message}</small>
                        </span>
                      )
                      return r.bill ? (
                        <button
                          className="desk-item"
                          key={i}
                          onClick={() => {
                            sessionStorage.setItem('dhanora-open-bill', r.bill!)
                            location.assign('/')
                          }}
                        >
                          {text}
                          <ArrowUpRight />
                        </button>
                      ) : (
                        <div className="desk-item" key={i}>
                          {text}
                        </div>
                      )
                    })}
                    {!current.rows.length && <p>No entries yet for this shop.</p>}
                  </>
                )
              )}
            </article>
          </div>
        )}
      </div>
    </main>
  )
}
