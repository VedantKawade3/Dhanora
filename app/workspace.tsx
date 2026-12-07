'use client'

import { FormEvent, useCallback, useEffect, useRef, useState } from 'react'

type Invoice = { expectedPaise?: number | null; id: string; supplierId: string | null; supplierName: string | null; invoiceNumber: string | null; amountPaise: number | null; status: string; reasonCode: string; summary: string; version: number; receivedAt: string }
type Detail = { submittedDestination?: string | null; invoice: Invoice; purchaseOrder: { id: string; expectedPaise: number; invoicedPaise: number } | null; checks: { code: string; outcome: string; explanation: string }[]; audit: { id: string; at: string; actor: string; code: string; message: string }[]; duplicateOfId: string | null; sandboxPaymentId: string | null; hasSourceDocument: boolean }
type Budget = { limitPaise: number; spentPaise: number; remainingPaise: number; reservedPaise: number; weekStart: string; weekEndExclusive: string }
type Supplier = { id: string; name: string; maskedDestination: string; verified: boolean }
type View = 'overview' | 'bills' | 'review' | 'suppliers' | 'budget'
type Lang = 'en' | 'mr'

const copy = {
  en: {
    shop: 'Patil Kirana', sandbox: 'Sandbox', overview: 'Overview', bills: 'Supplier bills', review: 'Review queue', suppliers: 'Suppliers', budget: 'Weekly budget',
    title: 'Supplier payments', lead: 'Check supplier bills, track payments and see what needs your attention.',
    available: 'Available this week', spent: 'Paid this week', limit: 'Weekly limit', reserved: 'Reserved', add: 'Upload bill', refresh: 'Refresh',
    recent: 'Recent bills', search: 'Search supplier or bill number', all: 'All statuses', supplier: 'Supplier / bill', amount: 'Amount', status: 'Status', unknown: 'Unknown',
    empty: 'No bills match this view.', detail: 'Bill details', order: 'Purchase order', orderTotal: 'Order total', invoiceTotal: 'Bill total', verify: 'Verification checks',
    history: 'Audit history', original: 'Download original', duplicate: 'Open earlier bill', receipt: 'Sandbox receipt', approve: 'Approve payment', reject: 'Reject bill',
    note: 'Review note (optional)', token: 'Sandbox session token', open: 'Open workspace', signout: 'Sign out', loading: 'Loading workspace…',
    signin: 'Open your sandbox workspace', signinHelp: 'Use the session token provided for this demo shop.', noMoney: 'No real money is moved.', reviewBlurb: 'Bills that need an owner decision.',
    select: 'Choose a PDF, JPEG or PNG up to 10 MiB.', upload: 'Submit bill', cancel: 'Cancel', uploading: 'Uploading…', more: 'Load more', fallback: 'Detailed server evidence is shown in English.',
    pending: 'Awaiting sandbox confirmation'
  },
  mr: {
    shop: 'Patil Kirana', sandbox: 'चाचणी', overview: 'आढावा', bills: 'पुरवठादारांची बिले', review: 'तपासणीची बिले', suppliers: 'पुरवठादार', budget: 'साप्ताहिक मर्यादा',
    title: 'पुरवठादारांना देयके', lead: 'पुरवठादारांची बिले तपासा आणि कोणत्या बिलाकडे लक्ष द्यायचे ते पहा.',
    available: 'या आठवड्यात शिल्लक', spent: 'या आठवड्यात दिले', limit: 'साप्ताहिक मर्यादा', reserved: 'राखीव', add: 'बिल जोडा', refresh: 'पुन्हा पहा',
    recent: 'अलीकडील बिले', search: 'पुरवठादार किंवा बिल क्रमांक शोधा', all: 'सर्व स्थिती', supplier: 'पुरवठादार / बिल', amount: 'रक्कम', status: 'स्थिती', unknown: 'माहिती उपलब्ध नाही',
    empty: 'या यादीत बिले नाहीत.', detail: 'बिलाचा तपशील', order: 'खरेदी आदेश', orderTotal: 'आदेशाची रक्कम', invoiceTotal: 'बिलाची रक्कम', verify: 'पडताळणी',
    history: 'नोंदींचा इतिहास', original: 'मूळ बिल डाउनलोड करा', duplicate: 'आधीचे बिल पहा', receipt: 'चाचणी पावती', approve: 'देयक मंजूर करा', reject: 'बिल नाकारा',
    note: 'तपासणीची नोंद (ऐच्छिक)', token: 'चाचणी सत्राचा टोकन', open: 'कार्यस्थळ उघडा', signout: 'बाहेर पडा', loading: 'कार्यस्थळ उघडत आहे…',
    signin: 'चाचणी कार्यस्थळ उघडा', signinHelp: 'या दुकानासाठी दिलेला चाचणी टोकन वापरा.', noMoney: 'खरे पैसे पाठवले जात नाहीत.', reviewBlurb: 'मालकाच्या निर्णयाची वाट पाहणारी बिले.',
    select: '१० MiB पर्यंत PDF, JPEG किंवा PNG निवडा.', upload: 'बिल पाठवा', cancel: 'रद्द करा', uploading: 'बिल पाठवत आहे…', more: 'आणखी पहा', fallback: 'सर्व्हरवरील तपशील इंग्रजीत दिले आहेत.',
    pending: 'चाचणी पुष्टीची प्रतीक्षा आहे'
  }
}

const statuses: Record<string, [string, string]> = { paid: ['Paid', 'पैसे दिले'], held: ['Needs review', 'तपासणी आवश्यक'], blocked: ['Blocked', 'थांबवले'], processing: ['Processing', 'प्रक्रिया सुरू'], rejected: ['Rejected', 'नाकारले'] }
const marathi: Record<string, string> = {
  verified: 'चाचणी देयकाची पुष्टी झाली. बिल आणि खरेदी आदेश जुळला.',
  duplicate_invoice: 'या बिलाची नोंद आधीच आहे. पुन्हा पैसे पाठवले नाहीत.',
  payee_changed: 'या बिलातील बँकेचे तपशील आधी पडताळलेल्या तपशिलांपेक्षा वेगळे आहेत. पैसे पाठवलेले नाहीत.',
  po_mismatch: 'बिल आणि खरेदी आदेश जुळले नाहीत. पैसे पाठवलेले नाहीत.',
  budget_exceeded: 'हे पैसे दिल्यास तुमची साप्ताहिक मर्यादा ओलांडली जाईल. पैसे पाठवलेले नाहीत.',
  extraction_uncertain: 'बिलाची आवश्यक माहिती स्पष्ट वाचता आली नाही. मूळ बिल तपासा.',
  unverified_supplier: 'पुरवठादाराची पडताळणी करता आली नाही.',
  owner_approval_required: 'या देयकासाठी मालकाची मंजुरी आवश्यक आहे.',
  owner_rejected: 'मालकाने बिल नाकारले. पैसे पाठवले नाहीत.',
  mandate_missing: 'या पुरवठादारासाठी सक्रिय परवानगी नाही.',
  payment_unconfirmed: 'चाचणी देयकाची पुष्टी बाकी आहे.',
  checks_pending: 'बिल मिळाले. तपासणी सुरू आहे.'
}
const evidenceMr: Record<string, string> = {
  "extraction": "बिलातील माहिती",
  "supplier": "पुरवठादार",
  "duplicate": "दुबार बिल",
  "destination": "बँक खाते",
  "purchase_order": "खरेदी आदेश",
  "permission": "देयकाची परवानगी",
  "budget": "साप्ताहिक शिल्लक",
  "skipped": "तपासले नाही",
  "hold": "तपासणी आवश्यक",
  "block": "थांबवले",
  "received": "बिल मिळाले",
  "fields_extracted": "बिलातील माहिती वाचली",
  "budget_reserved": "रक्कम राखीव ठेवली",
  "payment_confirmed": "देयकाची पुष्टी झाली",
  "duplicate_invoice": "दुबार बिल आढळले",
  "payee_changed": "खाते जुळले नाही",
  "po_mismatch": "खरेदी आदेश जुळला नाही",
  "budget_exceeded": "साप्ताहिक मर्यादा ओलांडली",
  "pass": "पडताळले"
}
const icons: Record<string, string> = { overview: '▦', bills: '▤', review: '◷', suppliers: '◉', budget: '◫' }
const format = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', minimumFractionDigits: 0, maximumFractionDigits: 2 })
const rupees = (paise: number) => format.format(paise / 100)

class RequestError extends Error {
  constructor(message: string, readonly status: number, readonly code: string) { super(message) }
}
async function request<T>(url: string, settings?: RequestInit): Promise<T> {
  const response = await fetch(url, { cache: 'no-store', ...settings })
  const result = await response.json()
  if (!response.ok) throw new RequestError(result.message ?? response.statusText, response.status, result.code)
  return result as T
}

export default function Workspace() {
  const [language, setLanguage] = useState<Lang>('en')
  const [csrf, setCsrf] = useState<string | null>(null)
  const [ready, setReady] = useState(false)
  const [settings, setSettings] = useState(false)
  const mobileScroll = useRef<HTMLElement>(null)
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
  useEffect(() => {
    if (!file) { setPreview(''); return }
    const url = URL.createObjectURL(file)
    setPreview(url)
    return () => URL.revokeObjectURL(url)
  }, [file])
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState('')
  const uploadKey = useRef('')
  const reviewKey = useRef({ signature: '', key: '' })
  const wording = copy[language]
  const stateLabel = (status: string) => statuses[status]?.[language === 'mr' ? 1 : 0] ?? status
  const status = (invoice: Invoice) => <span className={'status ' + invoice.status}><i />{stateLabel(invoice.status)}</span>
  const message = useCallback((issue: unknown) => {
    if (issue instanceof RequestError && issue.status === 401) setCsrf(null)
    setError(issue instanceof Error ? issue.message : String(issue))
  }, [])

  const refresh = useCallback(async () => {
    const [balance, list, directory] = await Promise.all([
      request<Budget>('/api/v1/budget'),
      request<{ items: Invoice[]; nextCursor: string | null }>('/api/v1/invoices'),
      request<{ items: Supplier[] }>('/api/v1/suppliers')
    ])
    setBudget(balance)
    setInvoices(list.items)
    setCursor(list.nextCursor)
    setSuppliers(directory.items)
  }, [])

  useEffect(() => {
    const stored = localStorage.getItem('dhanora-language')
    if (stored === 'mr') setLanguage('mr')
    request<{ csrf: string }>('/api/session')
      .then(session => setCsrf(session.csrf))
      .catch(issue => { if (!(issue instanceof RequestError && issue.status === 401)) message(issue) })
      .finally(() => setReady(true))
  }, [message])

  useEffect(() => {
    document.documentElement.lang = language
    localStorage.setItem('dhanora-language', language)
  }, [language])

  useEffect(() => {
    if (csrf) refresh().catch(message)
  }, [csrf, refresh, message])

  const activeId = detail?.invoice.id
  useEffect(() => {
    mobileScroll.current?.scrollTo(0, 0)
  }, [view, settings, showUpload, activeId])
  const activeStatus = detail?.invoice.status
  useEffect(() => {
    if (!activeId || activeStatus !== 'processing' || !csrf) return
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout>
    function poll(delay: number, attempts: number) {
      timer = setTimeout(async () => {
        try {
          const next = await request<Detail>('/api/v1/invoices/' + encodeURIComponent(activeId!), { signal: controller.signal })
          if (controller.signal.aborted) return
          setDetail(next)
          if (next.invoice.status !== 'processing') await refresh()
          else if (attempts > 1) poll(Math.min(8000, delay * 2), attempts - 1)
        } catch (issue) { if (!controller.signal.aborted) message(issue) }
      }, delay)
    }
    poll(1200, 6)
    return () => { clearTimeout(timer); controller.abort() }
  }, [activeId, activeStatus, csrf, refresh, message])

  async function login(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError('')
    const form = new FormData(event.currentTarget)
    try {
      const session = await request<{ csrf: string }>('/api/session', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token: form.get('token') }) })
      setCsrf(session.csrf)
    } catch (issue) { message(issue) }
  }

  async function openBill(id: string) {
    setError('')
    try {
      setDetail(await request<Detail>('/api/v1/invoices/' + encodeURIComponent(id)))
      setNote('')
      reviewKey.current = { signature: '', key: '' }
      await refresh()
    } catch (issue) { message(issue) }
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
      const bill = await request<Detail>('/api/v1/invoices', { method: 'POST', headers: { 'X-CSRF-Token': csrf, 'Idempotency-Key': uploadKey.current }, body: form })
      setFile(null)
      uploadKey.current = ''
      setShowUpload(false)
      setDetail(bill)
      setNote('')
      await refresh()
    } catch (issue) {
      if (issue instanceof RequestError) message(issue)
      else setError(language === 'mr' ? 'बिल मिळाल्याची पुष्टी नाही. हेच बिल पुन्हा पाठवा.' : 'Receipt unconfirmed. Retry this bill to check the same submission.')
    }
    finally { setBusy(false) }
  }

  async function review(action: 'approve' | 'reject') {
    if (!detail || !csrf || busy) return
    const bill = detail.invoice
    const label = action === 'approve' ? wording.approve : wording.reject
    const outcome = action === 'approve'
      ? (language === 'mr' ? 'देयकाची पुन्हा पडताळणी होईल.' : 'Payment checks will run again.')
      : (language === 'mr' ? 'बिल नाकारल्यास देयक दिले जाणार नाही.' : 'Rejecting closes this bill without payment.')
    if (!window.confirm([label, bill.supplierName, bill.invoiceNumber, bill.amountPaise === null ? '' : rupees(bill.amountPaise), outcome].filter(Boolean).join(' · '))) return
    const body = JSON.stringify({ action, expectedVersion: bill.version, note })
    const signature = bill.id + body
    if (reviewKey.current.signature !== signature) reviewKey.current = { signature, key: crypto.randomUUID() }
    setBusy(true)
    setError('')
    try {
      setDetail(await request<Detail>('/api/v1/invoices/' + encodeURIComponent(bill.id) + '/review', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf, 'Idempotency-Key': reviewKey.current.key }, body }))
      setNote('')
      await refresh()
    } catch (issue) {
      if (issue instanceof RequestError && issue.code === 'stale_review') await openBill(bill.id)
      message(issue)
    } finally { setBusy(false) }
  }

  async function more() {
    if (!cursor) return
    try {
      const next = await request<{ items: Invoice[]; nextCursor: string | null }>('/api/v1/invoices?cursor=' + encodeURIComponent(cursor))
      setInvoices(previous => [...previous, ...next.items.filter(item => !previous.some(old => item.id === old.id))])
      setCursor(next.nextCursor)
    } catch (issue) { message(issue) }
  }

  const languagePicker = <select aria-label="Language" value={language} onChange={event => setLanguage(event.target.value as Lang)}><option value="en">English</option><option value="mr">मराठी</option></select>
  const banner = error && <p role="alert" className="notice">{error}</p>
  if (!ready || !csrf) return <main className="login"><div className="login-card"><div className="login-brand"><img src="/logo.svg" alt="Dhanora" width="158" />{languagePicker}</div>
    <p className="sandbox-tag">{wording.sandbox}</p><h1>{ready ? wording.signin : wording.loading}</h1>
    {ready && <><p>{wording.signinHelp} {wording.noMoney}</p>{banner}<form onSubmit={login}><label>{wording.token}<input name="token" type="password" autoComplete="off" required /></label><button className="primary" type="submit">{wording.open}</button></form></>}
    </div></main>

  const held = invoices.filter(invoice => invoice.status === 'held').length
  const records = invoices.filter(invoice => (view !== 'overview' || invoice.status !== 'held') && (view !== 'review' || invoice.status === 'held') &&
    (!filter || invoice.status === filter) && `${invoice.supplierName ?? ''} ${invoice.invoiceNumber ?? ''}`.toLowerCase().includes(search.toLowerCase()))
  const usage = budget ? Math.min(100, Math.round(budget.spentPaise / (budget.limitPaise || 1) * 100)) : 0
  const selectTab = (name: View) => { setView(name); setSettings(false); setShowUpload(false); setFilter(''); setSearch(''); setDetail(null); setError('') }
  const summary = (invoice: Invoice) => language === 'mr' ? marathi[invoice.reasonCode] ?? invoice.summary : invoice.summary

  const queueReason = (bill: Invoice) => {
    if (bill.reasonCode !== 'po_mismatch' || bill.amountPaise == null || bill.expectedPaise == null) return summary(bill)
    const difference = bill.amountPaise - bill.expectedPaise
    if (!difference) return summary(bill)
    const amount = rupees(Math.abs(difference))
    if (language === 'mr') return `बिल आदेशापेक्षा ${amount} ${difference > 0 ? 'जास्त' : 'कमी'}`
    return difference > 0 ? `Bill exceeds order by ${amount}` : `Bill is ${amount} below order`
  }
  const signOut = async () => { try { await request('/api/session', { method: 'DELETE' }); selectTab('overview'); setFile(null); uploadKey.current = ''; setCsrf(null); setInvoices([]); setDetail(null); setBudget(null); setSuppliers([]); setError('') } catch (issue) { message(issue) } }
  const openUpload = () => { setSettings(false); setDetail(null); setShowUpload(true); setError('') }
  const mobileLabels = language === 'mr'
    ? { overview: 'मुख्यपृष्ठ', bills: 'बिले', suppliers: wording.suppliers, settings: 'सेटिंग्ज', add: 'बिल जोडा' }
    : { overview: 'Home', bills: 'Bills', suppliers: wording.suppliers, settings: 'Settings', add: 'Add bill' }
  const mobileTabs = ['overview', 'bills', 'suppliers', 'settings'] as const
  const selectedTab = settings ? 'settings' : view === 'budget' ? 'overview' : view === 'review' ? 'bills' : view
  const pane = showUpload ? 'upload' : detail ? 'detail' : settings ? 'settings' : 'list'
  return <div className="shell" data-pane={pane}>
    <aside className="sidebar"><img src="/logo.svg" alt="Dhanora" width="146" height="25" />
      <div className="shop"><span className="shop-icon" aria-hidden="true">PK</span><div><strong>{wording.shop}</strong><span>{wording.sandbox}</span></div></div>
      <nav aria-label={wording.title}>{(Object.keys(icons) as View[]).map(name => <button key={name} className={view === name ? 'active' : ''} aria-current={view === name ? 'page' : undefined} onClick={() => selectTab(name)}><span aria-hidden="true">{icons[name]}</span>{wording[name]}{name === 'review' && held > 0 && <small>{held}</small>}</button>)}</nav>
      <button className="signout" onClick={signOut}>{wording.signout}</button>
    </aside>
    <main className="main" ref={mobileScroll}>
      <div className="topline"><div className="phone-brand"><strong>Dhanora</strong><small>{wording.shop}</small></div><span>{wording[view]}</span><div><span className="sandbox-tag">{wording.sandbox}</span>{languagePicker}</div></div>
      <header className="heading"><div><h1>{view === 'overview' ? wording.title : wording[view]}</h1><p>{view === 'review' ? wording.reviewBlurb : wording.lead}</p></div>
        <button className="primary" onClick={openUpload}>＋ {wording.add}</button></header>
      <section className="phone-settings"><h1>{mobileLabels.settings}</h1><p>{wording.shop} · {wording.sandbox}</p><button disabled={busy} onClick={signOut}>{wording.signout}</button></section>
      <h1 className="phone-title">{view === 'overview' ? mobileLabels.overview : wording[view]}</h1>
      {banner}
      {showUpload && <section className="panel upload"><h2>{wording.add}</h2><form onSubmit={upload}><label>{wording.select}<input type="file" accept="application/pdf,image/jpeg,image/png" disabled={busy} onChange={event => { const selected = event.target.files?.[0]; if (selected) { setFile(selected); uploadKey.current = '' } }} /></label>{file && <div className="draft-preview"><strong>{file.name}</strong>{preview && (file.type === 'application/pdf' ? <object data={preview} type="application/pdf" aria-label={file.name}><a href={preview} target="_blank" rel="noreferrer">{file.name}</a></object> : <img src={preview} alt={file.name} />)}<p>{wording.shop} · {wording.sandbox}</p><p>{language === 'mr' ? 'पात्र बिलाचे चाचणी देयक आपोआप होऊ शकते.' : 'Submitting starts verification. An eligible bill can be paid automatically in the sandbox.'}</p></div>}<div className="actions"><button className="primary" disabled={!file || busy}>{busy ? wording.uploading : wording.upload}</button><button type="button" disabled={busy} onClick={() => setShowUpload(false)}>{wording.cancel}</button></div></form></section>}
      {!detail && (view === 'overview' || view === 'budget') && budget && <section className="metrics" aria-label={wording.budget}>
        <div className="balance"><div className="metric-label">{wording.available}</div><strong>{rupees(budget.remainingPaise)}</strong><div className="track"><span style={{ width: usage + '%' }} /></div><div className="balance-meta"><span>{usage}%</span><span>{rupees(budget.limitPaise)} · {wording.limit}</span></div></div>
        <div className="phone-metrics">
          <span>{wording.spent} · {rupees(budget.spentPaise)}</span>
          <span>{budget.weekStart} – {new Date(Date.parse(budget.weekEndExclusive) - 86400000).toISOString().slice(0, 10)}</span>
          <span>{wording.reserved} · {rupees(budget.reservedPaise)}</span>
        </div>
        <div className="metric"><span className="metric-icon" aria-hidden="true">↗</span><div className="metric-label">{wording.spent}</div><strong>{rupees(budget.spentPaise)}</strong><span>{budget.weekStart} – {new Date(Date.parse(budget.weekEndExclusive) - 86400000).toISOString().slice(0, 10)}</span></div>
        <div className="metric"><span className="metric-icon orange" aria-hidden="true">{view === 'budget' ? '◫' : '◷'}</span><div className="metric-label">{view === 'budget' ? wording.reserved : wording.review}</div><strong>{view === 'budget' ? rupees(budget.reservedPaise) : held}</strong>{view !== 'budget' && <button className="link" onClick={() => selectTab('review')}>{wording.review} →</button>}</div>
      </section>}
      {!detail && (view === 'overview' || view === 'bills') && <div className="phone-shortcuts">
        {view === 'overview' && <button onClick={() => selectTab('budget')}>{wording.budget}</button>}
        <button onClick={() => selectTab('review')}>{wording.review} · {held}</button>
      </div>}
      {!detail && view === 'overview' && held > 0 && <section className="panel attention">
        <div className="panel-header"><h2>{wording.review} · {held}</h2></div>
        {invoices.filter(bill => bill.status === 'held').map(bill => <button key={bill.id} onClick={() => openBill(bill.id)}><span><strong>{bill.supplierName ?? wording.unknown}</strong><small>{queueReason(bill)}</small></span><b>{bill.amountPaise === null ? '—' : rupees(bill.amountPaise)}</b></button>)}
      </section>}
      {!detail && (view === 'overview' || view === 'bills' || view === 'review') && <section className="panel ledger">
        <div className="panel-header"><h2>{view === 'overview' ? wording.recent : wording[view]}</h2><button onClick={() => refresh().catch(message)}>{wording.refresh}</button></div>
        <div className="filters"><input aria-label={wording.search} placeholder={wording.search} value={search} onChange={event => setSearch(event.target.value)} />
        {view !== 'review' && <select aria-label={wording.status} value={filter} onChange={event => setFilter(event.target.value)}><option value="">{wording.all}</option>{Object.keys(statuses).map(name => <option key={name} value={name}>{stateLabel(name)}</option>)}</select>}</div>
        <div className="table-scroll"><table><thead><tr><th>{wording.supplier}</th><th>{wording.status}</th><th className="amount">{wording.amount}</th></tr></thead><tbody>
          {records.map(bill => <tr key={bill.id}><td><button className="supplier-button" onClick={() => openBill(bill.id)}><span className="avatar" aria-hidden="true">{(bill.supplierName ?? '?').split(' ').slice(0, 2).map(word => word[0]).join('')}</span><span><strong>{bill.supplierName ?? wording.unknown}</strong><small>{bill.invoiceNumber ?? bill.id.slice(0, 8)}</small></span></button></td><td>{status(bill)}</td><td className="amount">{bill.amountPaise === null ? '—' : rupees(bill.amountPaise)}</td></tr>)}
        </tbody></table></div>
        {!records.length && <p className="empty">{wording.empty}</p>}
        {cursor && <button className="more" onClick={more}>{wording.more}</button>}
      </section>}
      {view === 'suppliers' && <section className="panel"><div className="panel-header"><h2>{wording.suppliers}</h2></div><div className="directory">{suppliers.map(item => <div key={item.id}><strong>{item.name}</strong><span>{item.maskedDestination}</span></div>)}</div></section>}
      {detail && <section className="panel invoice-detail" aria-label={wording.detail}>
        <div className="panel-header"><h2>{wording.detail}</h2><button aria-label={wording.cancel} onClick={() => setDetail(null)}>×</button></div>
        <div className="detail-inner"><header><div><span>{detail.invoice.invoiceNumber}</span><h3>{detail.invoice.supplierName ?? wording.unknown}</h3></div>{status(detail.invoice)}</header>
        <div className="money-state"><strong>{detail.invoice.amountPaise === null ? '—' : rupees(detail.invoice.amountPaise)}</strong>{detail.invoice.status === 'held' && <span>{language === 'mr' ? 'पैसे पाठवलेले नाहीत' : 'No money sent'}</span>}</div>
        <p className="decision">{summary(detail.invoice)}</p>{detail.invoice.status === 'processing' && <button onClick={() => openBill(detail.invoice.id)}>{wording.refresh}</button>}
        <dl>{detail.submittedDestination && <div><dt>{language === 'mr' ? 'या बिलावरील खाते' : 'On this bill'}</dt><dd>{detail.submittedDestination}</dd></div>}
        <div><dt>{wording.order}</dt><dd>{detail.purchaseOrder ? `${detail.purchaseOrder.id} · ${rupees(detail.purchaseOrder.expectedPaise)}` : '—'}</dd></div>
        {detail.sandboxPaymentId && <div><dt>{wording.receipt}</dt><dd>{detail.sandboxPaymentId}</dd></div>}
        {suppliers.find(item => item.id === detail.invoice.supplierId) && <div><dt>{language === 'mr' ? 'पडताळलेले खाते' : 'Verified destination'}</dt><dd>{suppliers.find(item => item.id === detail.invoice.supplierId)?.maskedDestination}</dd></div>}</dl>
        <div className="actions">
          {detail.hasSourceDocument && <a href={'/api/v1/invoices/' + encodeURIComponent(detail.invoice.id) + '/document'}>{wording.original}</a>}
          {detail.duplicateOfId && <button onClick={() => openBill(detail.duplicateOfId!)}>{wording.duplicate}</button>}
        </div>
        {detail.invoice.status === 'held' && <div className="review"><label>{wording.note}<textarea maxLength={400} value={note} onChange={event => setNote(event.target.value)} /></label><div className="actions">
          {detail.invoice.reasonCode === 'owner_approval_required' && <button className="primary" disabled={busy} onClick={() => review('approve')}>{wording.approve}</button>}
          <button disabled={busy} onClick={() => review('reject')}>{wording.reject}</button></div></div>}
        <details key={detail.invoice.id}><summary>{wording.verify} · {wording.history}</summary>{language === 'mr' && <p className="muted">{wording.fallback}</p>}
        <h3>{wording.verify}</h3><ul className="evidence">{detail.checks.map(check => <li key={check.code}><strong>{language === 'mr' ? evidenceMr[check.outcome] ?? check.outcome : check.outcome}</strong><span>{language === 'mr' ? evidenceMr[check.code] ?? check.explanation : check.explanation}</span></li>)}</ul>
        <h3>{wording.history}</h3><ol className="evidence">{detail.audit.map(event => <li key={event.id}><time dateTime={event.at}>{new Date(event.at).toLocaleString(language === 'mr' ? 'mr-IN' : 'en-IN', { timeZone: 'Asia/Kolkata' })}</time><span>{language === 'mr' ? evidenceMr[event.code] ?? event.message : event.message} · {event.actor}</span></li>)}</ol></details>
        </div></section>}
      <footer>{wording.noMoney}</footer>
    </main>
    <div className="phone-dock">
      {!settings && !showUpload && <button className="primary" disabled={busy} onClick={openUpload}>{mobileLabels.add}</button>}
      {!detail && !showUpload && <nav aria-label={wording.title}>{mobileTabs.map(tab =>
        <button key={tab} aria-current={selectedTab === tab ? 'page' : undefined} onClick={() => {
          if (tab === 'settings') { selectTab('overview'); setSettings(true) } else selectTab(tab)
        }}><span className="phone-icon"><img src={'/navigation/' + tab + '.svg'} alt="" width="24" height="24" /></span>{mobileLabels[tab]}</button>
      )}</nav>}
    </div>
  </div>
}
