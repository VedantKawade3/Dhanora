'use client'

import { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import {
  Budget,
  Detail,
  Invoice,
  Lang,
  Supplier,
  View,
  avatarBg,
  copy,
  deriveTrailFromInvoice,
  initials,
  marathi,
  rupeesPlain,
  trailCaption
} from './ui/copy'
import {
  BrandLogo,
  IconBills,
  IconBudget,
  IconCheck,
  IconChevronRight,
  IconClose,
  IconHome,
  IconKey,
  IconPause,
  IconPlus,
  IconQueue,
  IconRefresh,
  IconSearch,
  IconSettings,
  IconShield,
  IconSignOut,
  IconSuppliers
} from './ui/icons'
import {
  AnimatedMoney,
  CheckTrail,
  MoneyAmount,
  SegmentedControl,
  StatusChip,
  ease
} from './ui/primitives'
import { BillDetailSheet, UploadModal } from './ui/sheets'

class RequestError extends Error {
  constructor(message: string, readonly status: number, readonly code: string) {
    super(message)
  }
}

async function request<T>(url: string, settings?: RequestInit): Promise<T> {
  const response = await fetch(url, { cache: 'no-store', ...settings })
  const result = await response.json()
  if (!response.ok) throw new RequestError(result.message ?? response.statusText, response.status, result.code)
  return result as T
}

const navigation: View[] = ['overview', 'bills', 'review', 'suppliers', 'budget']

export default function Workspace() {
  const [language, setLanguage] = useState<Lang>('en')
  const [csrf, setCsrf] = useState<string | null>(null)
  const [ready, setReady] = useState(false)
  const [settings, setSettings] = useState(false)
  const [view, setView] = useState<View>('overview')
  const [budget, setBudget] = useState<Budget | null>(null)
  const [invoices, setInvoices] = useState<Invoice[]>([])
  const [suppliers, setSuppliers] = useState<Supplier[]>([])
  const [cursor, setCursor] = useState<string | null>(null)
  const [detail, setDetail] = useState<Detail | null>(null)
  const [search, setSearch] = useState('')
  const [filter, setFilter] = useState('')
  const [error, setError] = useState('')
  const [showUpload, setShowUpload] = useState(false)
  const [file, setFile] = useState<File | null>(null)
  const [preview, setPreview] = useState('')
  const [busy, setBusy] = useState(false)
  const [refreshing, setRefreshing] = useState(false)
  const [note, setNote] = useState('')
  const [toast, setToast] = useState('')
  const [hasAnimatedOverview, setHasAnimatedOverview] = useState(false)

  const uploadKey = useRef('')
  const reviewKey = useRef({ signature: '', key: '' })
  const reduced = useReducedMotion()

  useEffect(() => {
    if (!file) {
      setPreview('')
      return
    }
    const url = URL.createObjectURL(file)
    setPreview(url)
    return () => URL.revokeObjectURL(url)
  }, [file])

  const showToast = useCallback((msg: string) => {
    setToast(msg)
  }, [])

  useEffect(() => {
    if (!toast) return
    const t = setTimeout(() => setToast(''), 4000)
    return () => clearTimeout(t)
  }, [toast])

  const wording = copy[language]

  const message = useCallback((issue: unknown) => {
    if (issue instanceof RequestError && issue.status === 401) setCsrf(null)
    setError(issue instanceof Error ? issue.message : String(issue))
  }, [])

  const refresh = useCallback(async () => {
    setRefreshing(true)
    try {
      const [balance, list, directory] = await Promise.all([
        request<Budget>('/api/v1/budget'),
        request<{ items: Invoice[]; nextCursor: string | null }>('/api/v1/invoices'),
        request<{ items: Supplier[] }>('/api/v1/suppliers')
      ])
      setBudget(balance)
      setInvoices(list.items)
      setCursor(list.nextCursor)
      setSuppliers(directory.items)
    } finally {
      setRefreshing(false)
    }
  }, [])

  useEffect(() => {
    const stored = localStorage.getItem('dhanora-language')
    if (stored === 'mr') setLanguage('mr')
    request<{ csrf: string }>('/api/session')
      .then(session => setCsrf(session.csrf))
      .catch(issue => {
        if (!(issue instanceof RequestError && issue.status === 401)) message(issue)
      })
      .finally(() => setReady(true))
  }, [message])

  useEffect(() => {
    document.documentElement.lang = language
    localStorage.setItem('dhanora-language', language)
  }, [language])

  useEffect(() => {
    if (csrf) refresh().catch(message)
  }, [csrf, refresh, message])

  useEffect(() => {
    if (budget && view === 'overview' && !hasAnimatedOverview) {
      const t = setTimeout(() => setHasAnimatedOverview(true), 800)
      return () => clearTimeout(t)
    }
  }, [budget, view, hasAnimatedOverview])

  const sortedSuppliers = useMemo(
    () => [...suppliers].sort((a, b) => a.name.localeCompare(b.name)),
    [suppliers]
  )

  const activeId = detail?.invoice.id
  const activeStatus = detail?.invoice.status

  useEffect(() => {
    if (!activeId || activeStatus !== 'processing' || !csrf) return
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout>
    function poll(delay: number, attempts: number) {
      timer = setTimeout(async () => {
        try {
          const next = await request<Detail>('/api/v1/invoices/' + encodeURIComponent(activeId!), {
            signal: controller.signal
          })
          if (controller.signal.aborted) return
          setDetail(next)
          if (next.invoice.status !== 'processing') await refresh()
          else if (attempts > 1) poll(Math.min(8000, delay * 2), attempts - 1)
        } catch (issue) {
          if (!controller.signal.aborted) message(issue)
        }
      }, delay)
    }
    poll(1200, 6)
    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [activeId, activeStatus, csrf, refresh, message])

  async function login(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError('')
    const form = new FormData(event.currentTarget)
    try {
      const session = await request<{ csrf: string }>('/api/session', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: form.get('token') })
      })
      setCsrf(session.csrf)
    } catch (issue) {
      message(issue)
    }
  }

  async function openBill(id: string) {
    setError('')
    try {
      setDetail(await request<Detail>('/api/v1/invoices/' + encodeURIComponent(id)))
      setNote('')
      reviewKey.current = { signature: '', key: '' }
      await refresh()
    } catch (issue) {
      message(issue)
    }
  }

  async function upload(event: FormEvent) {
    event.preventDefault()
    if (!file || !csrf || busy) return
    setBusy(true)
    setError('')
    uploadKey.current ||= crypto.randomUUID()
    const form = new FormData()
    form.append('file', file)
    try {
      const bill = await request<Detail>('/api/v1/invoices', {
        method: 'POST',
        headers: { 'X-CSRF-Token': csrf, 'Idempotency-Key': uploadKey.current },
        body: form
      })
      setFile(null)
      uploadKey.current = ''
      setShowUpload(false)
      setDetail(bill)
      setNote('')
      showToast(wording.toastSubmitted)
      await refresh()
    } catch (issue) {
      if (issue instanceof RequestError) message(issue)
      else {
        setError(
          language === 'mr'
            ? 'बिल मिळाल्याची पुष्टी नाही. हेच बिल पुन्हा पाठवा.'
            : 'Receipt unconfirmed. Retry this bill to check the same submission.'
        )
      }
    } finally {
      setBusy(false)
    }
  }

  async function review(action: 'approve' | 'reject') {
    if (!detail || !csrf || busy) return
    const bill = detail.invoice
    const label = action === 'approve' ? wording.approve : wording.reject
    const outcome =
      action === 'approve'
        ? language === 'mr'
          ? 'देयकाची पुन्हा पडताळणी होईल.'
          : 'Payment checks will run again.'
        : language === 'mr'
        ? 'बिल नाकारल्यास देयक दिले जाणार नाही.'
        : 'Rejecting closes this bill without payment.'
    if (
      !window.confirm(
        [
          label,
          bill.supplierName,
          bill.invoiceNumber,
          bill.amountPaise === null ? '' : rupeesPlain(bill.amountPaise),
          outcome
        ]
          .filter(Boolean)
          .join(' · ')
      )
    ) {
      return
    }
    const body = JSON.stringify({ action, expectedVersion: bill.version, note })
    const signature = bill.id + body
    if (reviewKey.current.signature !== signature) {
      reviewKey.current = { signature, key: crypto.randomUUID() }
    }
    setBusy(true)
    setError('')
    try {
      await request<Detail>('/api/v1/invoices/' + encodeURIComponent(bill.id) + '/review', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-CSRF-Token': csrf,
          'Idempotency-Key': reviewKey.current.key
        },
        body
      })
      setNote('')
      setDetail(null)
      showToast(action === 'approve' ? wording.toastApproved : wording.toastRejected)
      await refresh()
    } catch (issue) {
      if (issue instanceof RequestError && issue.code === 'stale_review') await openBill(bill.id)
      message(issue)
    } finally {
      setBusy(false)
    }
  }

  async function more() {
    if (!cursor) return
    try {
      const next = await request<{ items: Invoice[]; nextCursor: string | null }>(
        '/api/v1/invoices?cursor=' + encodeURIComponent(cursor)
      )
      setInvoices(previous => [
        ...previous,
        ...next.items.filter(item => !previous.some(old => item.id === old.id))
      ])
      setCursor(next.nextCursor)
    } catch (issue) {
      message(issue)
    }
  }

  const selectTab = (name: View) => {
    setView(name)
    setSettings(false)
    setShowUpload(false)
    setFilter('')
    setSearch('')
    setDetail(null)
    setError('')
  }

  const signOut = async () => {
    try {
      await request('/api/session', { method: 'DELETE' })
      selectTab('overview')
      setFile(null)
      uploadKey.current = ''
      setCsrf(null)
      setInvoices([])
      setDetail(null)
      setBudget(null)
      setSuppliers([])
      setError('')
    } catch (issue) {
      message(issue)
    }
  }

  const openUpload = () => {
    setSettings(false)
    setDetail(null)
    setShowUpload(true)
    setError('')
  }

  const langToggle = (
    <div className="lang" role="group" aria-label="Language">
      <button type="button" className={language === 'en' ? 'on' : ''} onClick={() => setLanguage('en')}>
        English
      </button>
      <button type="button" className={language === 'mr' ? 'on' : ''} onClick={() => setLanguage('mr')}>
        मराठी
      </button>
    </div>
  )

  const langToggleCompact = (
    <div className="lang" role="group" aria-label="Language">
      <button type="button" className={language === 'en' ? 'on' : ''} onClick={() => setLanguage('en')}>
        EN
      </button>
      <button type="button" className={language === 'mr' ? 'on' : ''} onClick={() => setLanguage('mr')}>
        मराठी
      </button>
    </div>
  )

  // Sign-in screen
  if (!ready || !csrf) {
    return (
      <main className="login-wrap">
        <section className="pitch">
          <BrandLogo size={24} />
          <h1>{wording.signinPitchTitle}</h1>
          <p>{wording.signinPitchBody}</p>
          <div className="pitch-stack" aria-hidden="true">
            <div
              className="pitch-mini glass"
              style={{ left: 120, top: 0, opacity: 0.9, transform: 'scale(.94)', transformOrigin: 'left top' }}
            >
              <div className="av">MP</div>
              <div>
                <b>Market Provisions</b>
                <CheckTrail segments={['pass', 'pass', 'fail', 'skip', 'skip', 'skip', 'skip']} lang={language} />
              </div>
              <div className="right">
                <StatusChip status="blocked" lang={language} />
              </div>
            </div>
            <div
              className="pitch-mini glass"
              style={{ left: 60, top: 72, transform: 'scale(.97)', transformOrigin: 'left top' }}
            >
              <div className="av">SW</div>
              <div>
                <b>Sahyog Wholesale</b>
                <CheckTrail segments={['pass', 'pass', 'pass', 'pass', 'hold', 'skip', 'skip']} lang={language} />
              </div>
              <div className="right">
                <StatusChip status="held" lang={language} />
              </div>
            </div>
            <div className="pitch-mini glass-strong" style={{ left: 0, top: 146 }}>
              <div className="av">DF</div>
              <div>
                <b>Deshmukh Foods</b>
                <CheckTrail segments={['pass', 'pass', 'pass', 'pass', 'pass', 'pass', 'pass']} lang={language} />
              </div>
              <div className="right">
                <MoneyAmount paise={1850000} size="m" />
                <StatusChip status="paid" lang={language} />
              </div>
            </div>
          </div>
        </section>

        <section className="login-card glass-strong">
          <div className="row1">
            <span className="sandbox">{wording.sandbox}</span>
            {langToggle}
          </div>
          <h2>{ready ? wording.signin : wording.loading}</h2>
          {ready && (
            <>
              <p className="t-sub">{wording.signinHelp}</p>
              <form onSubmit={login} style={{ marginTop: 24 }}>
                <label className="label" htmlFor="session-token">
                  {wording.token}
                </label>
                <div className={`token-inp${error ? ' err' : ''}`}>
                  <IconKey />
                  <input id="session-token" name="token" type="password" autoComplete="off" required />
                </div>
                {error && (
                  <p role="alert" className="field-err">
                    {error}
                  </p>
                )}
                <button className="btn btn-primary" type="submit">
                  {wording.open}
                </button>
              </form>
              <div className="help">
                <IconShield />
                <span>{wording.signinDemoNote}</span>
              </div>
            </>
          )}
        </section>
      </main>
    )
  }

  const heldInvoices = invoices.filter(i => i.status === 'held')
  const heldCount = heldInvoices.length

  const baseList =
    view === 'review'
      ? heldInvoices
      : invoices

  const statusCounts = {
    all: baseList.length,
    paid: baseList.filter(i => i.status === 'paid').length,
    held: baseList.filter(i => i.status === 'held').length,
    blocked: baseList.filter(i => i.status === 'blocked' || i.status === 'rejected').length
  }

  const records = baseList.filter(invoice => {
    const matchesFilter =
      !filter ||
      (filter === 'blocked'
        ? invoice.status === 'blocked' || invoice.status === 'rejected'
        : invoice.status === filter)
    const q = search.trim().toLowerCase()
    const matchesSearch =
      !q ||
      `${invoice.supplierName ?? ''} ${invoice.invoiceNumber ?? ''} ${invoice.id}`
        .toLowerCase()
        .includes(q)
    return matchesFilter && matchesSearch
  })

  const weekDates = budget
    ? new Intl.DateTimeFormat(language === 'mr' ? 'mr-IN' : 'en-IN', {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
        timeZone: 'UTC'
      }).formatRange(new Date(budget.weekStart), new Date(Date.parse(budget.weekEndExclusive) - 86400000))
    : ''

  const usage = budget ? Math.min(100, Math.round((budget.spentPaise / (budget.limitPaise || 1)) * 100)) : 0

  const summary = (invoice: Invoice) =>
    language === 'mr' ? marathi[invoice.reasonCode] ?? invoice.summary : invoice.summary

  const queueReason = (bill: Invoice) => {
    if (bill.reasonCode === 'po_mismatch' && bill.amountPaise != null && bill.expectedPaise != null) {
      const diff = bill.amountPaise - bill.expectedPaise
      if (diff !== 0) {
        const amt = rupeesPlain(Math.abs(diff))
        return language === 'mr'
          ? `बिल आदेशापेक्षा ${amt} ${diff > 0 ? 'जास्त' : 'कमी'} आहे`
          : diff > 0
          ? `Bill is ${amt} more than the order`
          : `Bill is ${amt} below the order`
      }
    }
    if (bill.reasonCode === 'payee_changed') {
      return language === 'mr'
        ? 'बँक खाते पडताळलेल्या खात्यापेक्षा वेगळे आहे'
        : 'Bank account differs from the verified one'
    }
    return summary(bill)
  }

  const navIcon = (name: View) => {
    switch (name) {
      case 'overview':
        return <IconHome />
      case 'bills':
        return <IconBills />
      case 'review':
        return <IconQueue />
      case 'suppliers':
        return <IconSuppliers />
      case 'budget':
        return <IconBudget />
    }
  }

  const mobileLabels =
    language === 'mr'
      ? { overview: 'मुख्यपृष्ठ', bills: 'बिले', suppliers: wording.suppliers, settings: 'सेटिंग्ज', add: wording.addMobile }
      : { overview: 'Home', bills: 'Bills', suppliers: wording.suppliers, settings: 'Settings', add: wording.addMobile }

  const selectedMobileTab = settings ? 'settings' : view === 'budget' ? 'overview' : view === 'review' ? 'bills' : view
  const pageTitle = settings ? mobileLabels.settings : view === 'overview' ? wording.title : wording[view]

  const segOptions = [
    { value: '', label: wording.all, count: statusCounts.all },
    { value: 'paid', label: language === 'mr' ? 'पैसे दिले' : 'Paid', count: statusCounts.paid },
    { value: 'held', label: language === 'mr' ? 'तपासणी' : 'Needs review', count: statusCounts.held },
    { value: 'blocked', label: language === 'mr' ? 'थांबवले' : 'Blocked', count: statusCounts.blocked }
  ]

  const isLoadingInitial = budget === null && invoices.length === 0

  return (
    <>
      <div className={`shell${detail ? ' sheet-open' : ''}`}>
        {/* Floating glass sidebar (Desktop & Tablet rail) */}
        <aside className="side glass">
          <div className="brand">
            <BrandLogo />
          </div>
          <div className="shop-card">
            <div className="av" style={{ background: '#fff', boxShadow: 'inset 0 0 0 1px rgba(16,33,27,.08)' }}>
              PK
            </div>
            <div>
              <b>{wording.shop}</b>
              <small>{wording.sandboxShop}</small>
            </div>
          </div>
          <nav className="nav" aria-label={wording.title}>
            {navigation.map(name => (
              <button
                key={name}
                type="button"
                className={view === name && !settings ? 'on' : ''}
                aria-current={view === name && !settings ? 'page' : undefined}
                onClick={() => selectTab(name)}
              >
                {navIcon(name)}
                <span>{wording[name]}</span>
                {name === 'review' && heldCount > 0 && <span className="count">{heldCount}</span>}
              </button>
            ))}
          </nav>
          <div className="bottom">
            {langToggle}
            <button type="button" className="signout-btn" onClick={signOut}>
              <IconSignOut />
              <span>{wording.signout}</span>
            </button>
          </div>
        </aside>

        {/* Main content */}
        <main className="main">
          {/* Mobile top bar */}
          <div className="phone-top">
            <div className="phone-shop">
              <div className="av" style={{ background: '#fff', boxShadow: 'inset 0 0 0 1px rgba(16,33,27,.08)' }}>
                PK
              </div>
              <div>
                <b>{wording.shop}</b>
                <small>{wording.sandboxShop}</small>
              </div>
            </div>
            {langToggleCompact}
          </div>

          {/* Header row */}
          <header className="top">
            <div>
              <h1 className="t-large">{pageTitle}</h1>
              {!settings && (view === 'overview' || view === 'budget') && weekDates && (
                <p className="t-sub" style={{ marginTop: 4, display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                  <span>{weekDates}</span>
                </p>
              )}
              {!settings && view === 'review' && (
                <p className="t-sub" style={{ marginTop: 4 }}>{wording.reviewBlurb}</p>
              )}
            </div>
            <div className="acts">
              <span className="sandbox">{wording.sandboxPill}</span>
              <button type="button" className="btn btn-primary" onClick={openUpload}>
                <IconPlus />
                {wording.add}
              </button>
            </div>
          </header>

          {error && (
            <div role="alert" className="notice-banner">
              <span>{error}</span>
              <button type="button" className="icon-btn" style={{ width: 32, height: 32, minWidth: 32 }} onClick={() => setError('')}>
                <IconClose />
              </button>
            </div>
          )}

          {/* Mobile Settings View */}
          {settings && (
            <section className="bills glass" style={{ marginTop: 18, padding: 20 }}>
              <div className="shop-card" style={{ margin: '0 0 16px' }}>
                <div className="av" style={{ background: '#fff', boxShadow: 'inset 0 0 0 1px rgba(16,33,27,.08)' }}>
                  PK
                </div>
                <div>
                  <b>{wording.shop}</b>
                  <small>{wording.sandboxShop}</small>
                </div>
              </div>
              <div style={{ marginBottom: 16 }}>
                <span className="label">{language === 'mr' ? 'भाषा' : 'Language'}</span>
                <div style={{ display: 'flex' }}>{langToggle}</div>
              </div>
              <p className="t-sub" style={{ marginBottom: 18 }}>{wording.sandboxPill}</p>
              <button type="button" className="btn btn-danger" style={{ width: '100%' }} disabled={busy} onClick={signOut}>
                <IconSignOut />
                {wording.signout}
              </button>
            </section>
          )}

          {/* View transitions */}
          {!settings && (
            <AnimatePresence mode="wait">
              <motion.div
                key={view}
                initial={reduced ? { opacity: 0 } : { opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={reduced ? { opacity: 0 } : { opacity: 0, y: -4 }}
                transition={{ duration: reduced ? 0.15 : 0.2, ease }}
              >
                {/* Overview & Budget Hero */}
                {(view === 'overview' || view === 'budget') && (
                  <>
                    {isLoadingInitial ? (
                      <section className="hero-row">
                        <div className="hero glass-dark" style={{ minHeight: 220 }}>
                          <div className="skel" style={{ width: 160, height: 16, opacity: 0.25 }} />
                          <div className="skel" style={{ width: 220, height: 56, marginTop: 14, opacity: 0.25 }} />
                          <div className="skel" style={{ width: '100%', height: 12, marginTop: 28, opacity: 0.25 }} />
                        </div>
                        {view === 'overview' && (
                          <div className="needs glass" style={{ minHeight: 220 }}>
                            <div className="skel" style={{ width: 180, height: 20 }} />
                            <div className="skel" style={{ width: '100%', height: 74, marginTop: 14 }} />
                          </div>
                        )}
                      </section>
                    ) : budget && (
                      <>
                        <section
                          className="hero-row"
                          style={view === 'budget' ? { gridTemplateColumns: '1fr' } : undefined}
                        >
                          <motion.div
                            className="hero glass-dark"
                            initial={!hasAnimatedOverview && !reduced ? { opacity: 0, y: 8 } : false}
                            animate={{ opacity: 1, y: 0 }}
                            transition={{ duration: 0.24, ease }}
                          >
                            <div className="lbl">{wording.available}</div>
                            <AnimatedMoney paise={budget.remainingPaise} animateOnMount={!hasAnimatedOverview} size="xl" />
                            <div className="of">
                              {language === 'mr'
                                ? `${rupeesPlain(budget.limitPaise)} साप्ताहिक मर्यादेपैकी`
                                : `of your ${rupeesPlain(budget.limitPaise)} weekly limit`}
                            </div>
                            <div className="meter" aria-label={`${usage}%`}>
                              <motion.i
                                initial={!hasAnimatedOverview && !reduced ? { width: '0%' } : { width: `${usage}%` }}
                                animate={{ width: `${usage}%` }}
                                transition={{ duration: reduced ? 0 : 0.7, delay: hasAnimatedOverview ? 0 : 0.1, ease }}
                              />
                            </div>
                            <div className="legend">
                              <div style={{ ['--c' as string]: '#7DE8B6' }}>
                                <span className="lg">{wording.paidShort}</span>
                                <MoneyAmount paise={budget.spentPaise} size="m" />
                              </div>
                              <div style={{ ['--c' as string]: 'rgba(255,255,255,.35)' }}>
                                <span className="lg">{wording.reserved}</span>
                                <MoneyAmount paise={budget.reservedPaise} size="m" />
                              </div>
                              <div style={{ ['--c' as string]: 'rgba(255,255,255,.12)' }}>
                                <span className="lg">{wording.leftShort}</span>
                                <MoneyAmount paise={budget.remainingPaise} size="m" />
                              </div>
                            </div>
                          </motion.div>

                          {view === 'overview' && (
                            <div className="needs glass">
                              <div className="panel-h">
                                <h2 className="t-head">{wording.needsDecision}</h2>
                                <span className="n">{heldCount}</span>
                                {heldCount > 0 && (
                                  <button type="button" className="link" onClick={() => selectTab('review')}>
                                    {wording.openQueue}
                                  </button>
                                )}
                              </div>
                              {heldCount === 0 ? (
                                <p className="needs-empty">{wording.nothingNeedsDecision}</p>
                              ) : (
                                heldInvoices.slice(0, 3).map((bill, idx) => (
                                  <motion.button
                                    key={bill.id}
                                    type="button"
                                    className="nitem"
                                    initial={!hasAnimatedOverview && !reduced ? { opacity: 0, y: 6 } : false}
                                    animate={{ opacity: 1, y: 0 }}
                                    transition={{ duration: 0.22, delay: hasAnimatedOverview ? 0 : 0.12 + idx * 0.06, ease }}
                                    onClick={() => openBill(bill.id)}
                                  >
                                    <span className="ico" aria-hidden="true">
                                      <IconPause />
                                    </span>
                                    <div>
                                      <b>{bill.supplierName ?? wording.unknown}</b>
                                      <p>{queueReason(bill)}</p>
                                      <div style={{ marginTop: 8 }}>
                                        <CheckTrail segments={deriveTrailFromInvoice(bill)} lang={language} />
                                      </div>
                                    </div>
                                    <MoneyAmount paise={bill.amountPaise} size="m" />
                                  </motion.button>
                                ))
                              )}
                            </div>
                          )}
                        </section>

                        {view === 'budget' && (
                          <div className="budget-tiles">
                            <div className="budget-tile glass">
                              <div className="t-sub">{wording.spent}</div>
                              <MoneyAmount paise={budget.spentPaise} size="l" />
                            </div>
                            <div className="budget-tile glass">
                              <div className="t-sub">{wording.reserved}</div>
                              <MoneyAmount paise={budget.reservedPaise} size="l" />
                            </div>
                            <div className="budget-tile glass">
                              <div className="t-sub">{wording.limit}</div>
                              <MoneyAmount paise={budget.limitPaise} size="l" />
                            </div>
                          </div>
                        )}
                      </>
                    )}
                  </>
                )}

                {/* Bills list (Overview, Supplier bills, Review queue) */}
                {(view === 'overview' || view === 'bills' || view === 'review') && (
                  <section className="bills glass">
                    <div className="bh">
                      <h2 className="t-title">{view === 'overview' ? wording.recent : wording[view]}</h2>
                      <div className="field-wrap">
                        <IconSearch />
                        <input
                          aria-label={wording.search}
                          placeholder={wording.search}
                          value={search}
                          onChange={e => setSearch(e.target.value)}
                        />
                        {search && (
                          <button
                            type="button"
                            className="clear-x"
                            aria-label={wording.clearSearch}
                            onClick={() => setSearch('')}
                          >
                            <IconClose />
                          </button>
                        )}
                      </div>
                      {view !== 'review' && (
                        <SegmentedControl
                          options={segOptions}
                          value={filter}
                          onChange={setFilter}
                          layoutId={`seg-${view}`}
                        />
                      )}
                      <button
                        type="button"
                        className={`icon-btn${refreshing ? ' spinning' : ''}`}
                        title={wording.refresh}
                        aria-label={wording.refresh}
                        onClick={() => refresh().catch(message)}
                      >
                        <IconRefresh />
                      </button>
                    </div>

                    {records.length > 0 && (
                      <div className="cols" aria-hidden="true">
                        <span>{wording.supplier}</span>
                        <span>{wording.checks}</span>
                        <span>{wording.status}</span>
                        <span>{wording.amount}</span>
                        <span />
                      </div>
                    )}

                    {isLoadingInitial ? (
                      <div>
                        {[0, 1, 2, 3].map(i => (
                          <div key={i} className="bill-row" style={{ pointerEvents: 'none' }}>
                            <div className="sup">
                              <div className="skel" style={{ width: 36, height: 36, borderRadius: 12 }} />
                              <div>
                                <div className="skel" style={{ width: 130, height: 16 }} />
                                <div className="skel" style={{ width: 64, height: 12, marginTop: 6 }} />
                              </div>
                            </div>
                            <div className="desk-checks">
                              <CheckTrail segments={['skip', 'skip', 'skip', 'skip', 'skip', 'skip', 'skip']} lang={language} />
                            </div>
                            <div className="desk-status"><div className="skel" style={{ width: 76, height: 24, borderRadius: 999 }} /></div>
                            <div className="amt"><div className="skel" style={{ width: 68, height: 18, marginLeft: 'auto' }} /></div>
                          </div>
                        ))}
                      </div>
                    ) : records.length === 0 ? (
                      <div className="empty-state">
                        {search ? (
                          <>
                            <p>
                              {language === 'mr'
                                ? `"${search}" शी जुळणारे बिल नाही.`
                                : `No bills match "${search}".`}
                            </p>
                            <button type="button" className="btn btn-glass btn-sm" onClick={() => setSearch('')}>
                              {wording.clearSearch}
                            </button>
                          </>
                        ) : view === 'review' ? (
                          <p>{wording.nothingNeedsDecision}</p>
                        ) : (
                          <p>{wording.empty}</p>
                        )}
                      </div>
                    ) : (
                      <div>
                        {records.map(bill => {
                          const cap = trailCaption(bill, language)
                          const segs = deriveTrailFromInvoice(bill)
                          const isSelected = detail?.invoice.id === bill.id
                          return (
                            <motion.button
                              key={bill.id}
                              type="button"
                              layout={!reduced}
                              transition={{ duration: 0.2, ease }}
                              className={`bill-row${isSelected ? ' active' : ''}`}
                              onClick={() => openBill(bill.id)}
                            >
                              <div className="sup">
                                <div className="av" style={{ background: avatarBg(bill.supplierName) }}>
                                  {initials(bill.supplierName)}
                                </div>
                                <div style={{ minWidth: 0 }}>
                                  <b>{bill.supplierName ?? wording.unknown}</b>
                                  <small>{bill.invoiceNumber ?? bill.id.slice(0, 8)}</small>
                                  <div className="mob-checks">
                                    <CheckTrail segments={segs} lang={language} />
                                    <div className={`trail-cap ${cap.tone}`}>{cap.text}</div>
                                  </div>
                                </div>
                              </div>

                              <div className="desk-checks">
                                <CheckTrail segments={segs} lang={language} />
                                <div className={`trail-cap ${cap.tone}`}>{cap.text}</div>
                              </div>

                              <div className="desk-status">
                                <StatusChip status={bill.status} lang={language} />
                              </div>

                              <div className="amt">
                                <MoneyAmount paise={bill.amountPaise} size="m" />
                              </div>

                              <span className="chev" aria-hidden="true">
                                <IconChevronRight />
                              </span>

                              <div className="mob-right">
                                <MoneyAmount paise={bill.amountPaise} size="m" />
                                <StatusChip status={bill.status} lang={language} />
                              </div>
                            </motion.button>
                          )
                        })}
                      </div>
                    )}

                    {cursor && (
                      <div style={{ display: 'flex', justifyContent: 'center', padding: '14px 0 6px' }}>
                        <button type="button" className="btn btn-glass btn-sm" onClick={more}>
                          {wording.more}
                        </button>
                      </div>
                    )}
                  </section>
                )}

                {/* Suppliers view */}
                {view === 'suppliers' && (
                  <section className="bills glass" style={{ marginTop: 22 }}>
                    <div className="bh">
                      <h2 className="t-title">{wording.suppliers}</h2>
                    </div>
                    <div className="sup-list">
                      {sortedSuppliers.map(item => (
                        <div key={item.id} className="sup-row">
                          <div className="av" style={{ background: avatarBg(item.name) }}>
                            {initials(item.name)}
                          </div>
                          <b>{item.name}</b>
                          <span className="sup-verified">
                            {item.verified && <IconShield />}
                            <span>{item.maskedDestination}</span>
                          </span>
                        </div>
                      ))}
                    </div>
                  </section>
                )}
              </motion.div>
            </AnimatePresence>
          )}
        </main>
      </div>

      {/* Mobile Floating Glass Tab Bar */}
      <div className="phone-fade" aria-hidden="true" />
      <nav className="phone-dock glass" aria-label={wording.title}>
        <button
          type="button"
          className={`phone-tab${selectedMobileTab === 'overview' ? ' on' : ''}`}
          aria-current={selectedMobileTab === 'overview' ? 'page' : undefined}
          onClick={() => selectTab('overview')}
        >
          <IconHome />
          <span>{mobileLabels.overview}</span>
        </button>
        <button
          type="button"
          className={`phone-tab${selectedMobileTab === 'bills' ? ' on' : ''}`}
          aria-current={selectedMobileTab === 'bills' ? 'page' : undefined}
          onClick={() => selectTab('bills')}
        >
          <IconBills />
          <span>{mobileLabels.bills}</span>
        </button>
        <button
          type="button"
          className="btn btn-primary phone-add"
          aria-label={mobileLabels.add}
          title={mobileLabels.add}
          disabled={busy}
          onClick={openUpload}
        >
          <IconPlus />
        </button>
        <button
          type="button"
          className={`phone-tab${selectedMobileTab === 'suppliers' ? ' on' : ''}`}
          aria-current={selectedMobileTab === 'suppliers' ? 'page' : undefined}
          onClick={() => selectTab('suppliers')}
        >
          <IconSuppliers />
          <span>{mobileLabels.suppliers}</span>
        </button>
        <button
          type="button"
          className={`phone-tab${selectedMobileTab === 'settings' ? ' on' : ''}`}
          aria-current={selectedMobileTab === 'settings' ? 'page' : undefined}
          onClick={() => {
            selectTab('overview')
            setSettings(true)
          }}
        >
          <IconSettings />
          <span>{mobileLabels.settings}</span>
        </button>
      </nav>

      {/* Bill Detail Sheet */}
      <AnimatePresence>
        {detail && (
          <BillDetailSheet
            key={detail.invoice.id}
            detail={detail}
            suppliers={suppliers}
            budget={budget}
            lang={language}
            note={note}
            setNote={setNote}
            busy={busy}
            onClose={() => setDetail(null)}
            onReview={review}
            onOpenBill={openBill}
            onRefreshBill={openBill}
            onCopyReceipt={id => {
              navigator.clipboard?.writeText(id).catch(() => {})
              showToast(wording.toastCopied)
            }}
          />
        )}
      </AnimatePresence>

      {/* Upload / Checking Modal */}
      <AnimatePresence>
        {showUpload && (
          <UploadModal
            lang={language}
            file={file}
            preview={preview}
            busy={busy}
            onSelectFile={f => {
              setFile(f)
              uploadKey.current = ''
            }}
            onClearFile={() => {
              setFile(null)
              uploadKey.current = ''
            }}
            onSubmit={upload}
            onClose={() => setShowUpload(false)}
          />
        )}
      </AnimatePresence>

      {/* Toast */}
      <AnimatePresence>
        {toast && (
          <motion.div
            role="status"
            aria-live="polite"
            className="toast glass-strong"
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 8 }}
            transition={{ duration: 0.2, ease }}
          >
            <IconCheck />
            <span>{toast}</span>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  )
}
