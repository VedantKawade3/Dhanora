'use client'

import { FormEvent, useEffect, useRef, useState } from 'react'
import { motion, useReducedMotion } from 'motion/react'
import {
  Budget,
  Detail,
  Lang,
  SegmentState,
  Supplier,
  copy,
  evidenceMr,
  marathi,
  rupeesPlain,
  truncateMid
} from './copy'
import {
  IconCheck,
  IconClock,
  IconClose,
  IconCopy,
  IconDownload,
  IconPause,
  IconShield,
  IconUpload
} from './icons'
import { CheckStepper, CheckTrail, MoneyAmount, StatusChip, ease, spring } from './primitives'

function useIsMobile() {
  const [mobile, setMobile] = useState(false)
  useEffect(() => {
    const mq = window.matchMedia('(max-width: 639px)')
    setMobile(mq.matches)
    const onChange = (e: MediaQueryListEvent) => setMobile(e.matches)
    mq.addEventListener('change', onChange)
    return () => mq.removeEventListener('change', onChange)
  }, [])
  return mobile
}

function trapTabFocus(container: HTMLElement | null, e: React.KeyboardEvent) {
  if (e.key !== 'Tab' || !container) return
  const focusable = container.querySelectorAll<HTMLElement>(
    'button:not(:disabled), [href], input:not(:disabled), textarea:not(:disabled), select:not(:disabled), [tabindex]:not([tabindex="-1"])'
  )
  if (!focusable.length) return
  const first = focusable[0]
  const last = focusable[focusable.length - 1]
  if (e.shiftKey && document.activeElement === first) {
    e.preventDefault()
    last.focus()
  } else if (!e.shiftKey && document.activeElement === last) {
    e.preventDefault()
    first.focus()
  }
}

function checksToSegments(checks: { outcome: string }[]): SegmentState[] {
  if (!checks.length) return ['run', 'wait', 'wait', 'wait', 'wait', 'wait', 'wait']
  return checks.map(c => {
    if (c.outcome === 'pass') return 'pass'
    if (c.outcome === 'hold') return 'hold'
    if (c.outcome === 'block') return 'fail'
    if (c.outcome === 'run') return 'run'
    return 'skip'
  })
}

export function BillDetailSheet({
  detail,
  suppliers,
  budget,
  lang,
  note,
  setNote,
  busy,
  onClose,
  onReview,
  onOpenBill,
  onRefreshBill,
  onCopyReceipt
}: {
  detail: Detail
  suppliers: Supplier[]
  budget: Budget | null
  lang: Lang
  note: string
  setNote: (val: string) => void
  busy: boolean
  onClose: () => void
  onReview: (action: 'approve' | 'reject' | 'clarify', answer?: string) => void
  onOpenBill: (id: string) => void
  onRefreshBill: (id: string) => void
  onCopyReceipt: (id: string) => void
}) {
  const wording = copy[lang]
  const isMobile = useIsMobile()
  const reduced = useReducedMotion()
  const [answer, setAnswer] = useState('')
  const [showActivity, setShowActivity] = useState(false)
  const [confirmAction, setConfirmAction] = useState<'approve' | 'reject' | null>(null)
  const sheetRef = useRef<HTMLElement>(null)

  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null
    const prevOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    sheetRef.current?.focus()
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (confirmAction) setConfirmAction(null)
        else onClose()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('keydown', onKey)
      document.body.style.overflow = prevOverflow
      prev?.focus?.()
    }
  }, [onClose, confirmAction])

  useEffect(() => { setAnswer('') }, [detail.invoice.version])
  const inv = detail.invoice
  const verifiedSupplier = suppliers.find(s => s.id === inv.supplierId)
  const segments = checksToSegments(detail.checks)
  const passedCount = detail.checks.filter(c => c.outcome === 'pass').length
  const totalChecks = detail.checks.length || 7
  const stoppedAt = detail.checks.findIndex(c => c.outcome === 'hold' || c.outcome === 'block')

  const trailSummary = (() => {
    if (inv.status === 'paid') return lang === 'mr' ? `${totalChecks} पैकी ${totalChecks} पूर्ण` : `${totalChecks} of ${totalChecks} passed`
    if (stoppedAt >= 0) {
      const verb = detail.checks[stoppedAt].outcome === 'hold'
        ? (lang === 'mr' ? 'थांबवले' : 'Held')
        : (lang === 'mr' ? 'नाकारले' : 'Blocked')
      return lang === 'mr' ? `टप्पा ${stoppedAt + 1}/${totalChecks} वर ${verb}` : `${verb} at ${stoppedAt + 1} of ${totalChecks}`
    }
    return `${passedCount} of ${totalChecks}`
  })()

  const calloutPrefix =
    inv.status === 'paid'
      ? (lang === 'mr' ? 'पैसे दिले.' : 'Paid.')
      : inv.status === 'blocked' || inv.status === 'rejected'
      ? (lang === 'mr' ? 'थांबवले.' : 'Blocked.')
      : (lang === 'mr' ? 'पैसे पाठवलेले नाहीत.' : 'No money sent.')

  const calloutBody = (() => {
    if (lang === 'mr') return marathi[inv.reasonCode] ?? inv.summary
    if (inv.reasonCode === 'payee_changed') {
      return `The bank account on this bill is different from the one you verified for ${inv.supplierName ?? wording.unknown}.`
    }
    if (inv.reasonCode === 'po_mismatch' && detail.purchaseOrder && inv.amountPaise !== null) {
      const diff = inv.amountPaise - detail.purchaseOrder.expectedPaise
      if (diff > 0) {
        return `This bill is ${rupeesPlain(inv.amountPaise)} but the order was ${rupeesPlain(detail.purchaseOrder.expectedPaise)}. Payment is on hold.`
      }
    }
    return inv.summary
  })()

  // Amount comparison math
  const poExpected = detail.purchaseOrder?.expectedPaise ?? 0
  const billAmt = inv.amountPaise ?? 0
  const maxAmt = Math.max(poExpected, billAmt, 1)
  const orderPct = Math.round((poExpected / maxAmt) * 100)
  const billBasePct = Math.round((Math.min(billAmt, poExpected) / maxAmt) * 100)
  const billExtraPct = billAmt > poExpected ? Math.max(4, Math.round(((billAmt - poExpected) / maxAmt) * 100)) : 0

  // Over-budget math
  const budgetLeft = budget?.remainingPaise ?? 0
  const budgetMax = Math.max(billAmt, budgetLeft, 1)
  const budgetLeftPct = Math.round((Math.max(0, budgetLeft) / budgetMax) * 100)
  const budgetOverPct = billAmt > budgetLeft ? Math.max(5, 100 - budgetLeftPct) : 0

  return (
    <>
      <motion.div
        className="scrim"
        initial={reduced ? { opacity: 0 } : { opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        transition={{ duration: 0.2, ease }}
        onClick={onClose}
      />
      <motion.aside
        ref={sheetRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby="sheet-supplier-title"
        onKeyDown={e => trapTabFocus(sheetRef.current, e)}
        className="sheet glass-strong"
        initial={
          reduced
            ? { opacity: 0 }
            : isMobile
            ? { y: '100%' }
            : { x: 40, opacity: 0 }
        }
        animate={isMobile ? { y: 0, opacity: 1 } : { x: 0, opacity: 1 }}
        exit={
          reduced
            ? { opacity: 0 }
            : isMobile
            ? { y: '100%' }
            : { x: 40, opacity: 0 }
        }
        transition={reduced ? { duration: 0.15 } : spring}
        drag={isMobile && !reduced ? 'y' : false}
        dragConstraints={{ top: 0, bottom: 0 }}
        dragElastic={{ top: 0, bottom: 0.45 }}
        onDragEnd={(_, info) => {
          if (info.offset.y > 120 || info.velocity.y > 500) onClose()
        }}
      >
        <div className="sheet-grabber" aria-hidden="true" />
        <div className="body">
          <div className="sh-top">
            <StatusChip status={inv.status} lang={lang} />
            <span className="t-cap">
              {inv.invoiceNumber ? `Bill ${inv.invoiceNumber}` : inv.id.slice(0, 8)}
            </span>
            <button type="button" className="icon-btn" aria-label={wording.cancel} onClick={onClose}>
              <IconClose />
            </button>
          </div>

          <h2 id="sheet-supplier-title" className="sheet-title">
            {inv.supplierName ?? wording.unknown}
          </h2>
          <MoneyAmount paise={inv.amountPaise} size="l" className="sheet-amt" />

          <div className={`callout ${inv.status}`}>
            <span className="ci" aria-hidden="true">
              {inv.status === 'paid' ? <IconCheck /> : inv.status === 'held' ? <IconPause /> : <IconClose />}
            </span>
            <div>
              <b>{calloutPrefix}</b> {calloutBody}
            </div>
          </div>

          {inv.status === 'processing' && (
            <div style={{ marginTop: 12 }}>
              <button type="button" className="btn btn-glass btn-sm" onClick={() => onRefreshBill(inv.id)}>
                {wording.refresh}
              </button>
            </div>
          )}

          {detail.investigation && (
            <section className="tile">
              <h3>{lang === 'mr' ? 'बिलाची तपासणी' : 'Invoice investigation'}</h3>
              {detail.investigation.steps.map((step, index) => <p key={index}>{step}</p>)}
              {detail.investigation.evidence.map(item => <p key={item.field}>{item.field} · “{item.quote}”</p>)}
              {inv.status === 'held' && detail.investigation.question && (
                <div>
                  <p>{lang === 'mr' ? detail.investigation.questionMr ?? detail.investigation.question : detail.investigation.question}</p>
                  {detail.investigation.answerField && (
                    <form onSubmit={e => { e.preventDefault(); onReview('clarify', answer.trim()) }}>
                      <input className="textarea" value={answer} onChange={e => setAnswer(e.target.value)}
                        aria-label={detail.investigation.question} maxLength={100} required />
                      <button className="btn btn-glass" disabled={busy || !answer.trim()}>{lang === 'mr' ? 'उत्तर तपासा' : 'Check answer'}</button>
                    </form>
                  )}
                </div>
              )}
            </section>
          )}

          {/* Account comparison for payee_changed */}
          {inv.reasonCode === 'payee_changed' && (detail.submittedDestination || verifiedSupplier) && (
            <div className="cmp">
              <div className="tile warn">
                <div className="t-cap">{lang === 'mr' ? 'या बिलावरील खाते' : 'On this bill'}</div>
                <div className="acct">{detail.submittedDestination ?? '—'}</div>
              </div>
              <div className="ne" aria-hidden="true">≠</div>
              <div className="tile">
                <div className="t-cap">{lang === 'mr' ? 'पडताळलेले खाते' : 'Verified account'}</div>
                <div className="acct">
                  {verifiedSupplier?.maskedDestination ?? '—'}
                  <IconCheck />
                </div>
              </div>
            </div>
          )}

          {/* Single verified account tile for paid bills */}
          {inv.status === 'paid' && verifiedSupplier && (
            <div className="tile" style={{ marginTop: 14 }}>
              <div className="t-cap">{lang === 'mr' ? 'पडताळलेले खाते' : 'Verified account'}</div>
              <div className="acct">
                {verifiedSupplier.maskedDestination}
                <IconCheck />
              </div>
            </div>
          )}

          {/* Amount comparison for po_mismatch */}
          {inv.reasonCode === 'po_mismatch' && detail.purchaseOrder && inv.amountPaise !== null && (
            <div className="bar-cmp">
              <div>
                <div className="bar-row-head">
                  <span>{lang === 'mr' ? `आदेश ${detail.purchaseOrder.id}` : `Order ${detail.purchaseOrder.id}`}</span>
                  <MoneyAmount paise={detail.purchaseOrder.expectedPaise} size="m" />
                </div>
                <div className="bar-track">
                  <div className="bar-fill-ok" style={{ width: `${orderPct}%` }} />
                </div>
              </div>
              <div>
                <div className="bar-row-head">
                  <span>{lang === 'mr' ? 'हे बिल' : 'This bill'}</span>
                  <MoneyAmount paise={inv.amountPaise} size="m" />
                </div>
                <div className="bar-track">
                  <div className="bar-fill-ok" style={{ width: `${billBasePct}%` }} />
                  {billExtraPct > 0 && <div className="bar-fill-over" style={{ width: `${billExtraPct}%` }} />}
                </div>
              </div>
              {inv.amountPaise > detail.purchaseOrder.expectedPaise && (
                <div className="bar-note">
                  {lang === 'mr'
                    ? `आदेशापेक्षा ${rupeesPlain(inv.amountPaise - detail.purchaseOrder.expectedPaise)} जास्त`
                    : `${rupeesPlain(inv.amountPaise - detail.purchaseOrder.expectedPaise)} more than ordered`}
                </div>
              )}
            </div>
          )}

          {/* Over budget mini meter */}
          {inv.reasonCode === 'budget_exceeded' && budget && inv.amountPaise !== null && (
            <div className="bar-cmp">
              <div>
                <div className="bar-row-head">
                  <span>{lang === 'mr' ? 'या आठवड्यात शिल्लक' : 'Left this week'}</span>
                  <MoneyAmount paise={budget.remainingPaise} size="m" />
                </div>
                <div className="bar-track">
                  <div className="bar-fill-ok" style={{ width: `${budgetLeftPct}%` }} />
                  {budgetOverPct > 0 && <div className="bar-fill-stop" style={{ width: `${budgetOverPct}%` }} />}
                </div>
              </div>
              <div className="bar-note stop">
                {lang === 'mr'
                  ? `मर्यादेपेक्षा ${rupeesPlain(inv.amountPaise - budget.remainingPaise)} जास्त`
                  : `${rupeesPlain(inv.amountPaise - budget.remainingPaise)} over weekly limit`}
              </div>
            </div>
          )}

          {/* Meta row + Original bill / Duplicate bill */}
          <div className="meta">
            {detail.purchaseOrder && (
              <div>
                <div className="k">{wording.order}</div>
                <div className="v">{detail.purchaseOrder.id}</div>
              </div>
            )}
            {detail.purchaseOrder && (
              <div>
                <div className="k">{wording.orderTotal}</div>
                <div className="v">
                  <MoneyAmount paise={detail.purchaseOrder.expectedPaise} size="m" />
                </div>
              </div>
            )}
            {detail.sandboxPaymentId && (
              <div>
                <div className="k">{wording.receipt}</div>
                <div className="v">
                  <span>{truncateMid(detail.sandboxPaymentId)}</span>
                  <button
                    type="button"
                    className="icon-btn"
                    style={{ width: 34, height: 34, minWidth: 34 }}
                    aria-label="Copy receipt ID"
                    onClick={() => onCopyReceipt(detail.sandboxPaymentId!)}
                  >
                    <IconCopy />
                  </button>
                </div>
              </div>
            )}
            <div style={{ marginLeft: 'auto', display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              {detail.duplicateOfId && (
                <button type="button" className="btn btn-glass btn-sm" onClick={() => onOpenBill(detail.duplicateOfId!)}>
                  {wording.duplicate}
                </button>
              )}
              {detail.hasSourceDocument && (
                <a
                  className="btn btn-glass btn-sm"
                  href={'/api/v1/invoices/' + encodeURIComponent(inv.id) + '/document'}
                >
                  <IconDownload />
                  {wording.original}
                </a>
              )}
            </div>
          </div>

          {/* Checks */}
          <div className="sec-h">
            <h3 className="t-head">{wording.verify}</h3>
            <CheckTrail segments={segments} lg stagger pulse lang={lang} />
            <span
              className="t-cap"
              style={{
                color:
                  inv.status === 'paid'
                    ? 'var(--paid)'
                    : inv.status === 'held'
                    ? 'var(--review)'
                    : 'var(--stop)'
              }}
            >
              {trailSummary}
            </span>
          </div>

          <CheckStepper checks={detail.checks} lang={lang} stagger />

          {/* Activity (collapsed by default) */}
          <button
            type="button"
            className="act-toggle"
            aria-expanded={showActivity}
            onClick={() => setShowActivity(v => !v)}
          >
            <IconClock />
            <span>{wording.history}</span>
            <span className="t-cap">
              {detail.audit.length} {showActivity ? '▲' : '▼'}
            </span>
          </button>
          {showActivity && (
            <ol className="act-list">
              {[...detail.audit].reverse().map(ev => (
                <li key={ev.id}>
                  <span>
                    {lang === 'mr' ? evidenceMr[ev.code] ?? ev.message : ev.message} · {ev.actor}
                  </span>
                  <time dateTime={ev.at}>
                    {new Date(ev.at).toLocaleString(lang === 'mr' ? 'mr-IN' : 'en-IN', {
                      day: 'numeric',
                      month: 'short',
                      hour: 'numeric',
                      minute: '2-digit',
                      timeZone: 'Asia/Kolkata'
                    })}
                  </time>
                </li>
              ))}
            </ol>
          )}
        </div>

        {/* Sticky footer for held bills */}
        {inv.status === 'held' && (
          <div className="foot">
            {confirmAction ? (
              <div className="confirm-box" role="alertdialog" aria-label={confirmAction === 'approve' ? wording.approve : wording.reject}>
                <p className="t-body" style={{ fontWeight: 580 }}>
                  {confirmAction === 'approve'
                    ? (lang === 'mr'
                        ? `${inv.supplierName ?? wording.unknown} (${inv.amountPaise !== null ? rupeesPlain(inv.amountPaise) : ''}) — देयकाची पुन्हा पडताळणी होईल.`
                        : `Approve ${inv.supplierName ?? wording.unknown}${inv.amountPaise !== null ? ` (${rupeesPlain(inv.amountPaise)})` : ''}? Payment checks will run again.`)
                    : (lang === 'mr'
                        ? `${inv.supplierName ?? wording.unknown} (${inv.amountPaise !== null ? rupeesPlain(inv.amountPaise) : ''}) नाकारायचे? देयक दिले जाणार नाही.`
                        : `Reject ${inv.supplierName ?? wording.unknown}${inv.amountPaise !== null ? ` (${rupeesPlain(inv.amountPaise)})` : ''}? Nothing will be paid.`)}
                </p>
                <div className="row2" style={{ marginTop: 12, justifyContent: 'flex-end' }}>
                  <button
                    type="button"
                    className="btn btn-glass btn-sm"
                    disabled={busy}
                    onClick={() => setConfirmAction(null)}
                  >
                    {wording.cancel}
                  </button>
                  <button
                    type="button"
                    className={confirmAction === 'approve' ? 'btn btn-primary btn-sm' : 'btn btn-danger btn-sm'}
                    disabled={busy}
                    onClick={() => {
                      const act = confirmAction
                      setConfirmAction(null)
                      onReview(act)
                    }}
                  >
                    {confirmAction === 'approve' ? <IconCheck /> : <IconClose />}
                    {confirmAction === 'approve' ? wording.approve : wording.reject}
                  </button>
                </div>
              </div>
            ) : (
              <>
                <label className="label" htmlFor="review-note">
                  {wording.note}
                </label>
                <textarea
                  id="review-note"
                  className="textarea"
                  maxLength={400}
                  placeholder={wording.notePlaceholder}
                  value={note}
                  onChange={e => setNote(e.target.value)}
                />
                <div className="row2">
                  <span className="t-cap">{wording.noteFooter}</span>
                  {inv.reasonCode === 'owner_approval_required' && (
                    <button
                      type="button"
                      className="btn btn-primary"
                      disabled={busy}
                      onClick={() => setConfirmAction('approve')}
                    >
                      <IconCheck />
                      {wording.approve}
                    </button>
                  )}
                  <button
                    type="button"
                    className="btn btn-danger"
                    disabled={busy}
                    onClick={() => setConfirmAction('reject')}
                  >
                    <IconClose />
                    {wording.reject}
                  </button>
                </div>
              </>
            )}
          </div>
        )}
      </motion.aside>
    </>
  )
}

export function UploadModal({
  lang,
  file,
  preview,
  busy,
  onSelectFile,
  onClearFile,
  onSubmit,
  onClose
}: {
  lang: Lang
  file: File | null
  preview: string
  busy: boolean
  onSelectFile: (f: File) => void
  onClearFile: () => void
  onSubmit: (e: FormEvent) => void
  onClose: () => void
}) {
  const wording = copy[lang]
  const reduced = useReducedMotion()
  const [dragOver, setDragOver] = useState(false)
  const [fileError, setFileError] = useState('')
  const inputRef = useRef<HTMLInputElement>(null)
  const modalRef = useRef<HTMLElement>(null)

  const validateAndSelect = (selected: File) => {
    const allowed = ['application/pdf', 'image/jpeg', 'image/png']
    if (!allowed.includes(selected.type)) {
      setFileError(lang === 'mr' ? 'कृपया PDF, JPEG किंवा PNG फाइल निवडा.' : 'Please choose a PDF, JPEG, or PNG file.')
      return
    }
    if (selected.size > 10 * 1024 * 1024) {
      setFileError(lang === 'mr' ? 'फाइल १० MiB पेक्षा लहान असावी.' : 'File must be 10 MiB or smaller.')
      return
    }
    setFileError('')
    onSelectFile(selected)
  }

  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null
    const prevOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    modalRef.current?.focus()
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('keydown', onKey)
      document.body.style.overflow = prevOverflow
      prev?.focus?.()
    }
  }, [busy, onClose])

  const checkingChecks = [
    { code: 'extraction', outcome: 'run', explanation: '' },
    { code: 'supplier', outcome: 'wait', explanation: '' },
    { code: 'duplicate', outcome: 'wait', explanation: '' },
    { code: 'destination', outcome: 'wait', explanation: '' },
    { code: 'purchase_order', outcome: 'wait', explanation: '' },
    { code: 'permission', outcome: 'wait', explanation: '' },
    { code: 'budget', outcome: 'wait', explanation: '' }
  ]

  return (
    <>
      <motion.div
        className="scrim"
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        onClick={() => !busy && onClose()}
      />
      <div className="upload-modal">
        <motion.section
          ref={modalRef}
          tabIndex={-1}
          role="dialog"
          aria-modal="true"
          aria-labelledby="upload-modal-title"
          onKeyDown={e => trapTabFocus(modalRef.current, e)}
          className={`upload-card glass-strong${busy ? '' : ' compact'}`}
          initial={reduced ? { opacity: 0 } : { opacity: 0, scale: 0.96, y: 12 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          exit={reduced ? { opacity: 0 } : { opacity: 0, scale: 0.96, y: 12 }}
          transition={reduced ? { duration: 0.15 } : spring}
        >
          <div className="upload-body">
            <div className="sh-top" style={{ marginBottom: 16 }}>
              <div>
                <h2 id="upload-modal-title" className="t-title">
                  {busy ? wording.checkingTitle : wording.add}
                </h2>
                <p className="t-sub">{busy ? wording.checkingSub : wording.select}</p>
              </div>
              <button
                type="button"
                className="icon-btn"
                aria-label={wording.cancel}
                disabled={busy}
                onClick={onClose}
              >
                <IconClose />
              </button>
            </div>

            {busy && file ? (
              <div className="checking-grid">
                <div>
                  <div className="preview-stage">
                    {preview && (file.type === 'application/pdf' ? (
                      <object data={preview} type="application/pdf" className="preview-paper" aria-label={file.name} style={{ width: '100%', height: 260 }} />
                    ) : (
                      <img src={preview} alt={file.name} className="preview-paper" />
                    ))}
                  </div>
                  <p className="t-cap" style={{ marginTop: 10 }}>
                    {file.name} · {Math.max(1, Math.round(file.size / 1024))} KB
                  </p>
                </div>
                <div>
                  <div className="ext-tiles" aria-live="polite">
                    <div className="ext-tile">
                      <span className="t-cap">{wording.supplier}</span>
                      <b>{lang === 'mr' ? 'वाचत आहे…' : 'Reading…'}</b>
                    </div>
                    <div className="ext-tile">
                      <span className="t-cap">{wording.billNumber}</span>
                      <b>—</b>
                    </div>
                    <div className="ext-tile">
                      <span className="t-cap">{wording.amount}</span>
                      <b>—</b>
                    </div>
                    <div className="ext-tile">
                      <span className="t-cap">{wording.order}</span>
                      <b>—</b>
                    </div>
                  </div>
                  <div className="sec-h">
                    <h3 className="t-head">{wording.verify}</h3>
                    <CheckTrail segments={['run', 'wait', 'wait', 'wait', 'wait', 'wait', 'wait']} lg lang={lang} />
                  </div>
                  <CheckStepper checks={checkingChecks} lang={lang} />
                </div>
              </div>
            ) : (
              <form onSubmit={onSubmit}>
                <input
                  ref={inputRef}
                  type="file"
                  accept="image/*,application/pdf"
                  style={{ display: 'none' }}
                  disabled={busy}
                  onChange={e => {
                    const selected = e.target.files?.[0]
                    if (selected) validateAndSelect(selected)
                  }}
                />
                {fileError && <p role="alert" className="field-err" style={{ marginBottom: 10 }}>{fileError}</p>}

                {!file ? (
                  <div
                    className={`drop-zone${dragOver ? ' drag' : ''}`}
                    role="button"
                    tabIndex={0}
                    onClick={() => inputRef.current?.click()}
                    onKeyDown={e => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault()
                        inputRef.current?.click()
                      }
                    }}
                    onDragOver={e => {
                      e.preventDefault()
                      setDragOver(true)
                    }}
                    onDragLeave={() => setDragOver(false)}
                    onDrop={e => {
                      e.preventDefault()
                      setDragOver(false)
                      const dropped = e.dataTransfer.files?.[0]
                      if (dropped) validateAndSelect(dropped)
                    }}
                  >
                    <div className="icon-btn" style={{ width: 48, height: 48, color: 'var(--jade)' }}>
                      <IconUpload />
                    </div>
                    <strong className="t-head">{wording.dropHint}</strong>
                    <span className="t-sub">{wording.select}</span>
                  </div>
                ) : (
                  <>
                    <div className="preview-stage">
                      {preview && (file.type === 'application/pdf' ? (
                        <object data={preview} type="application/pdf" className="preview-paper" aria-label={file.name} style={{ width: '100%', height: 240 }} />
                      ) : (
                        <img src={preview} alt={file.name} className="preview-paper" />
                      ))}
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginTop: 12, gap: 12 }}>
                      <div>
                        <b className="t-body" style={{ fontWeight: 600 }}>{file.name}</b>
                        <div className="t-cap">{Math.max(1, Math.round(file.size / 1024))} KB</div>
                      </div>
                      <button
                        type="button"
                        className="btn btn-glass btn-sm"
                        onClick={() => {
                          onClearFile()
                          inputRef.current?.click()
                        }}
                      >
                        {wording.chooseAnother}
                      </button>
                    </div>
                    <div className="next-steps">
                      <b className="t-head">{wording.whatHappensNext}</b>
                      <div className="next-step"><span>1</span><p>{wording.step1}</p></div>
                      <div className="next-step"><span>2</span><p>{wording.step2}</p></div>
                      <div className="next-step"><span>3</span><p>{wording.step3}</p></div>
                    </div>
                  </>
                )}

                <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end', marginTop: 20 }}>
                  <button type="button" className="btn btn-glass" disabled={busy} onClick={onClose}>
                    {wording.cancel}
                  </button>
                  <button type="submit" className="btn btn-primary" disabled={!file || busy}>
                    <IconUpload />
                    {wording.upload}
                  </button>
                </div>
              </form>
            )}
          </div>
          <div className="foot" style={{ padding: '12px 28px', display: 'flex', alignItems: 'center', gap: 8 }}>
            <IconShield />
            <span className="t-cap">{wording.sandboxPill}</span>
          </div>
        </motion.section>
      </div>
    </>
  )
}
