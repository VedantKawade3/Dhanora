'use client'

import { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import { Budget, Detail, Invoice, Lang, Supplier, View, copy, initials, trailCaption } from './ui/copy'
import {
  ArrowRight,
  CalendarDays,
  Check,
  ChevronDown,
  ChevronRight,
  FilePlus2,
  Globe,
  House,
  KeyRound,
  ListFilter,
  LogOut,
  Plus,
  ReceiptText,
  RefreshCw,
  Search,
  ShieldCheck,
  Store,
  Users,
  Wallet,
  X
} from 'lucide-react'
import { ShopPicker, type Directory, type Shop } from './ui/shops'
import './ui/desk.css'
import { Assistant } from './ui/assistant'
import { BrandLogo, Storefront, SupplierIcon } from './ui/icons'
import { BudgetMeter, MoneyAmount, SegmentedControl, StatusChip, ease } from './ui/primitives'
import { useSwipe } from './ui/use-swipe'
import { BillDetailSheet, UploadModal } from './ui/sheets'

import { api, RequestError } from './ui/request'

const navigation: View[] = ['overview', 'bills', 'review', 'suppliers', 'budget']

const dock = ['overview', 'bills', 'upload', 'suppliers', 'budget'] as const
const pages = dock.filter((item) => item !== 'upload')

export default function Workspace() {
  const [language, setLanguage] = useState<Lang>('en')
  const [method,setMethod] = useState("Token")
  const [session, setSession] = useState<{ csrf: string; shop: Shop; role:string } | null>(null)
  const [ready, setReady] = useState(false)
  const [error, setError] = useState('')
  const wording = copy[language]
  const exit = useCallback(() => {
    sessionStorage.removeItem('dhanora-shop')
    sessionStorage.removeItem('dhanora-open-bill')
    setSession(null)
  }, [])

  const enter = useCallback(async ({ csrf }: { csrf: string }) => {
    const directory = await api<Directory>('/api/v1/shops')
    const preferred = sessionStorage.getItem('dhanora-shop')
    const shop = directory.items.find(item => item.id === preferred) ?? directory.items[0]
    sessionStorage.setItem('dhanora-shop', shop.id)
    if(directory.role==='supplier'){ location.replace('/desk');return }
    setSession({ csrf, shop, role:directory.role })
  }, [])

  useEffect(() => {
    if (localStorage.getItem('dhanora-language') === 'mr') setLanguage('mr')
    api<{ csrf: string }>('/api/session').then(enter)
      .catch(issue => {
        if (!(issue instanceof RequestError && issue.status === 401)) setError(issue.message)
      })
      .finally(() => setReady(true))
  }, [enter])

  useEffect(() => {
    document.documentElement.lang = language
    localStorage.setItem('dhanora-language', language)
  }, [language])

  async function login(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError('')
    const form = new FormData(event.currentTarget)
    try {
      const session = await api<{ csrf: string; recovered?:boolean }>('/api/session', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(Object.fromEntries(form))
      })
      if(session.recovered){setMethod('Team');setError('Password reset. Sign in with your authenticator.');return}
      await enter(session)
    } catch (issue) {
      setError(issue instanceof Error ? issue.message : String(issue))
    }
  }

  const mr = language === 'mr'
  const languagePicker = (
    <label className="language">
      <Globe />
      {mr ? 'मराठी' : 'English'}
      <ChevronDown />
      <select aria-label="Language" value={language} onChange={(e) => setLanguage(e.target.value as Lang)}>
        <option value="en">English</option>
        <option value="mr">मराठी</option>
      </select>
    </label>
  )

  if (!ready || !session) {
    return (
      <main className="login">
        <section className="pitch">
          <BrandLogo />
          <div>
            <h1>{wording.signinPitchTitle}</h1>
            <p>{wording.signinPitchBody}</p>
          </div>
          <Storefront />
        </section>
        <section className="login-card">
          <div className="between">
            <b>{wording.sandbox}</b>
            {languagePicker}
          </div>
          <h2>{ready ? wording.signin : wording.loading}</h2>
          {ready && (
            <>
              <div className="signin-tabs">{['Token','Team','Recover'].map(v=><button key={v} aria-pressed={method===v} onClick={()=>{setMethod(v);setError('')}}>{v}</button>)}</div>
              <p>{method==='Token'?wording.signinHelp:method==='Team'?'Enter your team credentials and current authenticator code.':'Use the one-time recovery code to reset your password. Keep your authenticator.'}</p>
              <form key={method} onSubmit={login}>
                {method==="Token"?<>
                <label htmlFor="session-token">{wording.token}</label>
                <div className="field">
                  <KeyRound />
                  <input id="session-token" name="token" type="password" autoComplete="off" required />
                </div>
                </>:<>
                  <label>Team username<input className="field" name="login" autoComplete="username" required/></label>
                  <label>{method==='Recover'?'New password':'Password'}<input className="field" type="password" name="password" minLength={12} required/></label>
                  <label>{method==='Recover'?'Recovery code':'Authenticator code'}<input className="field" name={method==='Recover'?'recovery':'otp'} autoComplete="one-time-code" required/></label>
                </>}
                {error && (
                  <p role="alert" className="field-err">
                    {error}
                  </p>
                )}
                <button className="btn btn-primary">
                  {method==='Recover'?'Reset password':wording.open}
                  <ArrowRight />
                </button>
              </form>
              <footer>
                <ShieldCheck />
                {wording.signinDemoNote}
              </footer>
            </>
          )}
        </section>
      </main>
    )
  }

  // Remount the entire workspace so pending reads, previews and conversations
  // from one shop cannot update the next shop's screen.
  return <ShopWorkspace key={session.shop.id} {...session} language={language} languagePicker={languagePicker}
    exit={exit} selectShop={shop => {
      sessionStorage.setItem('dhanora-shop', shop.id)
      setSession({ ...session, shop })
      window.scrollTo(0, 0)
    }} />
}

function ShopWorkspace({ shop, role, csrf, language, languagePicker, exit, selectShop }: {
  shop: Shop
  role: string
  csrf: string
  language: Lang
  languagePicker: React.ReactNode
  exit: () => void
  selectShop: (shop: Shop) => void
}) {
  const mr = language === 'mr'
  const [activeShop, setActiveShop] = useState(shop)
  const [picking, setPicking] = useState(false)
  const request = useCallback(<T,>(url: string, options?: RequestInit) => {
    const headers = new Headers(options?.headers)
    headers.set('X-Dhanora-Shop', shop.id)
    return api<T>(url, { ...options, headers })
  }, [shop.id])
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

  const [searchOpen, setSearchOpen] = useState(false)
  const [sort, setSort] = useState('priority')
  const opening = useRef(0)
  const initialSelection = useRef(true)
  const closeBill = useCallback(() => {
    opening.current++
    setDetail(null)
  }, [])

  const searchToggle = useRef<HTMLButtonElement>(null)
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
    if (issue instanceof RequestError && issue.status === 401) exit()
    if (issue instanceof RequestError && issue.code === 'shop_paused') {
      setActiveShop(current => ({ ...current, paused: true }))
    }
    setError(issue instanceof Error ? issue.message : String(issue))
  }, [exit])

  const refresh = useCallback(async () => {
    setRefreshing(true)
    try {
      const [balance, list, directory, shops] = await Promise.all([
        request<Budget>('/api/v1/budget'),
        request<{ items: Invoice[]; nextCursor: string | null }>('/api/v1/invoices'),
        request<{ items: Supplier[] }>('/api/v1/suppliers'),
        request<Directory>('/api/v1/shops')
      ])
      const active = shops.items.find(item => item.id === shop.id)
      if (!active) throw new Error('Refresh your shop session.')
      setActiveShop(active)
      setBudget(balance)
      setInvoices(list.items)
      setCursor(list.nextCursor)
      setSuppliers(directory.items)
    } finally {
      setRefreshing(false)
    }
  }, [request, shop.id])

  useEffect(() => {
    refresh().catch(message)
  }, [csrf, refresh, message])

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

  async function openBill(id: string) {
    const requestId = ++opening.current
    setError('')
    try {
      const next = await request<Detail>('/api/v1/invoices/' + encodeURIComponent(id))
      if (requestId !== opening.current) return
      setDetail(next)
      setNote('')
      reviewKey.current = { signature: '', key: '' }
      if (invoices.find((item) => item.id === id)?.status === 'processing') await refresh()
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
      selectTab('overview')
      setDetail(bill)
      window.scrollTo(0, 0)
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

  async function review(action: 'approve' | 'reject' | 'clarify', answer?: string) {
    if (!detail || !csrf || busy || (activeShop.paused && action !== 'reject')) return
    const bill = detail.invoice
    const body = JSON.stringify({ action, expectedVersion: bill.version, note: answer ?? note })
    const signature = bill.id + body
    if (reviewKey.current.signature !== signature) {
      reviewKey.current = { signature, key: crypto.randomUUID() }
    }
    setBusy(true)
    setError('')
    try {
      const result = await request<Detail>('/api/v1/invoices/' + encodeURIComponent(bill.id) + '/review', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-CSRF-Token': csrf,
          'Idempotency-Key': reviewKey.current.key
        },
        body
      })
      setNote('')
      setDetail(action === 'clarify' ? result : null)
      if (action !== 'clarify')
        showToast(action === 'approve' ? wording.toastApproved : wording.toastRejected)
      await refresh()
    } catch (issue) {
      if (issue instanceof RequestError && issue.code === 'stale_review') await openBill(bill.id)
      if (mr && issue instanceof RequestError && issue.code === 'cash_reserve') {
        setError('राखीव रक्कम अपुरी आहे. देयक पुढे ढकला किंवा पेमेंट लॉगमध्ये कमी रक्कम तपासा. ' + issue.message)
      } else message(issue)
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
      setInvoices((previous) => [
        ...previous,
        ...next.items.filter((item) => !previous.some((old) => item.id === old.id))
      ])
      setCursor(next.nextCursor)
    } catch (issue) {
      message(issue)
    }
  }

  const selectTab = (name: View) => {
    initialSelection.current = false
    setView(name)
    setSearchOpen(false)
    setSort(name === 'overview' ? 'priority' : 'recent')
    window.scrollTo(0, 0)
    setSettings(false)
    setShowUpload(false)
    setFilter('')
    setSearch('')
    closeBill()
    setError('')
  }

  const activePage = view === 'review' ? 'bills' : view
  const swipe = useSwipe({
    enabled: !picking && !detail && !showUpload && !settings && !busy,
    reduced: !!reduced,
    index: pages.indexOf(activePage),
    count: pages.length,
    select: (index) => selectTab(pages[index])
  })

  const signOut = async () => {
    try {
      await api('/api/session', { method: 'DELETE' })
      exit()
    } catch (issue) {
      message(issue)
    }
  }

  const openUpload = () => {
    if(role==='auditor'){setError('This is a read-only account.');return}
    if (activeShop.paused) {
      setError(mr ? 'नवीन पेमेंट थांबवले आहेत.' : 'New payments are paused for this shop.')
      return
    }
    setSettings(false)
    initialSelection.current = false
    closeBill()
    setShowUpload(true)
    setError('')
  }

  // Preview only a held bill. Opening a processing invoice can reconcile a payment.
  useEffect(() => {
    if (!budget || !csrf || !initialSelection.current) return
    initialSelection.current = false
    const target = sessionStorage.getItem('dhanora-open-bill')
    if (target) {
      sessionStorage.removeItem('dhanora-open-bill')
      setView('bills')
      void openBill(target)
      return
    }
    const held = invoices.find((item) => item.status === 'held')
    if (held && window.matchMedia('(min-width: 1000px)').matches) void openBill(held.id)
  }, [budget, invoices, csrf])

  const heldInvoices = invoices.filter((i) => i.status === 'held')
  const heldCount = heldInvoices.length

  const baseList = view === 'review' ? heldInvoices : invoices

  const statusCounts = {
    all: baseList.length,
    paid: baseList.filter((i) => i.status === 'paid').length,
    held: baseList.filter((i) => i.status === 'held').length,
    blocked: baseList.filter((i) => i.status === 'blocked' || i.status === 'rejected').length
  }

  const records = baseList.filter((invoice) => {
    const matchesFilter =
      !filter ||
      (filter === 'blocked'
        ? invoice.status === 'blocked' || invoice.status === 'rejected'
        : invoice.status === filter)
    const q = search.trim().toLowerCase()
    const matchesSearch =
      !q ||
      `${invoice.supplierName ?? ''} ${invoice.invoiceNumber ?? ''} ${invoice.id}`.toLowerCase().includes(q)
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

  if (sort === 'priority') records.sort((a, b) => Number(b.status === 'held') - Number(a.status === 'held'))
  if (sort === 'amount') records.sort((a, b) => (b.amountPaise ?? -1) - (a.amountPaise ?? -1))

  const labels = {
    overview: wording.overview,
    bills: mr ? 'बिले' : 'Bills',
    review: mr ? 'तपासणी' : 'Review',
    suppliers: wording.suppliers,
    budget: mr ? 'मर्यादा' : 'Budget'
  }
  const tabs = [
    { value: '', label: mr ? 'सर्व बिले' : 'All bills', count: statusCounts.all },
    { value: 'held', label: mr ? 'तपासणी' : 'Needs review', count: statusCounts.held },
    { value: 'blocked', label: mr ? 'थांबवले' : 'Blocked', count: statusCounts.blocked },
    { value: 'paid', label: mr ? 'दिले' : 'Paid', count: statusCounts.paid }
  ]
  const dockIcons = { overview: House, bills: ReceiptText, suppliers: Users, budget: Wallet }
  const isList = view !== 'budget' && view !== 'suppliers'
  const sortLabel = mr ? 'क्रम' : 'Sort'
  return (
    <>
      <header>
        <div className="wrap bar">
          <button onClick={() => selectTab('overview')}>
            <BrandLogo />
          </button>
          <nav aria-label={wording.title}>
            {navigation.map((name) => (
              <button
                key={name}
                aria-current={view === name ? 'page' : undefined}
                onClick={() => selectTab(name)}
              >
                {view === name && (
                  <motion.span
                    className="nav-mark"
                    layoutId={reduced ? undefined : 'desktop-page'}
                    transition={{ duration: 0.24, ease }}
                  />
                )}
                {labels[name]}
                {name === 'review' && heldCount > 0 && <b>{heldCount}</b>}
              </button>
            ))}
          </nav>
          {languagePicker}
          <div className="profile">
            <button title={activeShop.name} aria-expanded={settings} onClick={() => setSettings(!settings)}>
              <b>{initials(activeShop.name)}</b>
              <span className="shop-name">{activeShop.name}</span>
              <ChevronDown />
            </button>
            {settings && (
              <>
                <button className="dismiss" aria-label={wording.cancel} onClick={() => setSettings(false)} />
                <div
                  className="account"
                  onKeyDown={(e) => {
                    if (e.key === 'Escape') setSettings(false)
                  }}
                >
                  <b>{activeShop.name}</b>
                  <small>{wording.sandboxShop}</small>
                  <button autoFocus disabled={busy} onClick={() => { setSettings(false); setPicking(true) }}>
                    <Store />
                    {mr ? 'दुकान बदला' : 'Switch shop'}
                  </button>
                  <button onClick={() => selectTab('review')}>
                    <ReceiptText />
                    {wording.review} ({heldCount})
                  </button>
                  <button disabled={busy} onClick={() => window.location.assign('/admin')}>
                    <ShieldCheck />
                    {mr ? 'प्रशासन' : 'Administration'}
                  </button>
                  <button onClick={signOut} disabled={busy}>
                    <LogOut />
                    {wording.signout}
                  </button>
                </div>
              </>
            )}
          </div>
          <button className="btn btn-primary upload" onClick={openUpload} disabled={busy || activeShop.paused}>
            <Plus />
            {wording.add}
          </button>
        </div>
      </header>
      {(activeShop.notice || activeShop.paused) && <div className="wrap shop-notice" role="status">
        {activeShop.paused && <strong>{mr ? 'नवीन पेमेंट थांबवले आहेत. ' : 'New payments are paused. '}</strong>}
        {activeShop.notice}
      </div>}
      {picking && <ShopPicker active={activeShop} mr={mr} csrf={csrf} request={request}
        select={item => { setPicking(false); selectShop(item) }} close={() => setPicking(false)} />}
      {error && (
        <div role="alert" className="notice">
          {error}
          <button aria-label={wording.cancel} onClick={() => setError('')}>
            <X />
          </button>
        </div>
      )}
      <motion.main className="workspace" {...swipe}>
        {(view === 'overview' || view === 'budget') && budget && (
          <section className="gold">
            <div className="wrap banner">
              <div className="balance">
                <div className="balance-shop"><span title={activeShop.name}>{activeShop.name}</span>{wording.available}</div>
                <motion.div
                  key={budget.remainingPaise}
                  className="balance-amount"
                  initial={reduced ? false : { opacity: 0, y: 5 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.24, ease }}
                >
                  <MoneyAmount
                    paise={budget.remainingPaise}
                    size="xl"
                    className={budget.remainingPaise % 100 ? 'with-paise' : ''}
                  />
                </motion.div>
                <div className="date">
                  <CalendarDays />
                  {weekDates}
                </div>
              </div>
              <BudgetMeter budget={budget} lang={language} />
              <Storefront />
            </div>
          </section>
        )}
        {(view === 'overview' || view === 'budget') && csrf && (
          <><div className="wrap desk-links">
            <a href="/desk"><Store/>{mr?'व्यवस्थापन':'Operations'}</a>
            <a href="/demo">{mr?'प्रात्यक्षिक':'Simulation'}<ChevronRight/></a>
          </div>
          <Assistant mr={mr} open={openBill} ask={(message,context,voice)=>request('/api/v1/assistant',{
            method:'POST', headers:{'Content-Type':'application/json','X-CSRF-Token':csrf},
            body:JSON.stringify({message,context,language:voice||language})
          })}/></>
        )}
        <motion.div
          key={view}
          className="wrap content"
          initial={reduced ? false : { opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.22, ease }}
        >
          {view === 'budget' && budget && (
            <section>
              <h1>{wording.budget}</h1>
              <div className="tiles">
                {[
                  [wording.spent, budget.spentPaise],
                  [wording.reserved, budget.reservedPaise],
                  [wording.limit, budget.limitPaise]
                ].map(([label, amount]) => (
                  <div key={label}>
                    {label}
                    <MoneyAmount paise={Number(amount)} size="l" />
                  </div>
                ))}
              </div>
            </section>
          )}
          {view === 'suppliers' && (
            <section>
              <h1>{wording.suppliers}</h1>
              {sortedSuppliers.map((item) => (
                <div className="sup-row" key={item.id}>
                  <SupplierIcon id={item.id} />
                  <b>{item.name}</b>
                  <span>
                    {item.verified && <ShieldCheck />}
                    {item.maskedDestination}
                  </span>
                </div>
              ))}
            </section>
          )}
          {isList && (
            <div className={detail ? 'ledger split' : 'ledger'}>
              <section>
                <div className="between title">
                  <h1>{view === 'review' ? wording.review : wording.bills}</h1>
                  <div className="tools">
                    <button
                      className="btn"
                      aria-label={wording.search}
                      ref={searchToggle}
                      aria-expanded={searchOpen}
                      onClick={() => {
                        setSearchOpen(!searchOpen)
                        setSearch('')
                      }}
                    >
                      {searchOpen ? <X /> : <Search />}
                    </button>
                    <label className="btn sort">
                      <ListFilter />
                      <span>{sortLabel}</span>
                      <select aria-label={sortLabel} value={sort} onChange={(e) => setSort(e.target.value)}>
                        <option value="priority">{mr ? 'आधी तपासणी' : 'Needs review first'}</option>
                        <option value="recent">{mr ? 'नवीन प्रथम' : 'Newest first'}</option>
                        <option value="amount">{mr ? 'मोठी रक्कम प्रथम' : 'Highest amount first'}</option>
                      </select>
                    </label>
                    <button
                      className="btn"
                      aria-label={wording.refresh}
                      title={wording.refresh}
                      disabled={refreshing}
                      onClick={() => {
                        closeBill()
                        refresh().catch(message)
                      }}
                    >
                      <RefreshCw />
                    </button>
                  </div>
                </div>
                <AnimatePresence initial={false}>
                  {searchOpen && (
                    <motion.div
                      className="expansion"
                      key="search"
                      initial={{ height: 0, opacity: 0 }}
                      animate={{ height: 'auto', opacity: 1 }}
                      exit={{ height: 0, opacity: 0 }}
                      transition={{ duration: reduced ? 0 : 0.2, ease }}
                    >
                      <div className="field">
                        <Search />
                        <input
                          autoFocus
                          type="search"
                          onKeyDown={(e) => {
                            if (e.key === 'Escape') {
                              setSearch('')
                              setSearchOpen(false)
                              searchToggle.current?.focus()
                            }
                          }}
                          value={search}
                          placeholder={wording.search}
                          aria-label={wording.search}
                          onChange={(e) => {
                            setSearch(e.target.value)
                            closeBill()
                          }}
                        />
                      </div>
                    </motion.div>
                  )}
                </AnimatePresence>
                {view === 'review' ? (
                  <p>{wording.reviewBlurb}</p>
                ) : (
                  <SegmentedControl
                    label={wording.status}
                    options={tabs}
                    value={filter}
                    onChange={(v) => {
                      setFilter(v)
                      closeBill()
                    }}
                  />
                )}
                {!budget && !error ? (
                  <p>{wording.loading}</p>
                ) : (
                  !records.length && (
                    <div className="empty">
                      <p>{view === 'review' && !search ? wording.nothingNeedsDecision : wording.empty}</p>
                      {search && (
                        <button className="btn" onClick={() => setSearch('')}>
                          {wording.clearSearch}
                        </button>
                      )}
                    </div>
                  )
                )}
                <div className="rows">
                  {records.map((bill) => {
                    const selected = activeId === bill.id
                    return (
                      <motion.button
                        key={bill.id}
                        initial={reduced ? false : { opacity: 0 }}
                        animate={{ opacity: 1 }}
                        layout={reduced ? false : 'position'}
                        transition={{ duration: 0.2, ease }}
                        className="bill-row"
                        aria-pressed={selected}
                        disabled={busy}
                        onClick={() => openBill(bill.id)}
                      >
                        <SupplierIcon id={bill.supplierId} />
                        <span className="supplier">
                          <b>{bill.supplierName ?? wording.unknown}</b>
                          <small>
                            {bill.invoiceNumber ?? bill.id.slice(0, 8)} · {trailCaption(bill, language).text}
                          </small>
                        </span>
                        <StatusChip status={bill.status} lang={language} />
                        <MoneyAmount paise={bill.amountPaise} />
                        {selected ? <ArrowRight /> : <ChevronRight />}
                      </motion.button>
                    )
                  })}
                </div>
                {cursor && (
                  <button className="btn more" onClick={more}>
                    {wording.more}
                  </button>
                )}
              </section>
              {detail && (
                <BillDetailSheet
                  key={detail.invoice.id}
                  shopId={shop.id}
                  canReview={['admin','owner'].includes(role)}
                  paused={activeShop.paused}
                  detail={detail}
                  suppliers={suppliers}
                  budget={budget}
                  lang={language}
                  note={note}
                  setNote={setNote}
                  busy={busy}
                  onClose={closeBill}
                  onReview={review}
                  onOpenBill={openBill}
                  onRefreshBill={openBill}
                  onCopyReceipt={(id) => {
                    navigator.clipboard
                      .writeText(id)
                      .then(() => showToast(wording.toastCopied))
                      .catch(message)
                  }}
                />
              )}
            </div>
          )}
        </motion.div>
      </motion.main>
      <footer>
        <ShieldCheck />
        {wording.sandboxPill}
      </footer>
      <nav className="dock" aria-label={wording.title}>
        {dock.map((name) => {
          if (name === 'upload')
            return (
              <button className="phone-add" disabled={busy} key={name} onClick={openUpload}>
                <FilePlus2 />
                {wording.addMobile}
              </button>
            )
          const Icon = dockIcons[name]
          return (
            <button
              key={name}
              aria-current={activePage === name ? 'page' : undefined}
              onClick={() => selectTab(name)}
            >
              {activePage === name && (
                <motion.span
                  className="nav-mark"
                  layoutId={reduced ? undefined : 'mobile-page'}
                  transition={{ duration: 0.24, ease }}
                />
              )}
              <Icon />
              {labels[name]}
            </button>
          )
        })}
      </nav>

      {/* Upload / Checking Modal */}
      <AnimatePresence>
        {showUpload && (
          <UploadModal
            lang={language}
            file={file}
            preview={preview}
            busy={busy}
            onSelectFile={(f) => {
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
            className="toast"
            initial={reduced ? false : { opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 8 }}
            transition={{ duration: reduced ? 0 : 0.2, ease }}
          >
            <Check />
            <span>{toast}</span>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  )
}
