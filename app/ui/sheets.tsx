'use client'

import { FormEvent, useEffect, useRef, useState } from 'react'
import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import {
  Budget,
  Detail,
  Lang,
  Supplier,
  copy,
  evidenceMr,
  marathi,
  rupeesPlain,
  statuses,
  truncateMid
} from './copy'
import {
  ArrowLeft,
  ArrowUpRight,
  Check as IconCheck,
  ChevronDown,
  CircleCheck,
  Copy as IconCopy,
  FileText,
  History,
  PencilLine,
  ReceiptText,
  ShieldCheck as IconShield,
  TriangleAlert,
  Upload as IconUpload,
  X as IconClose
} from 'lucide-react'
import { BrandLogo } from './icons'
import { CheckStepper, CheckTrail, MoneyAmount, ease, spring } from './primitives'

function useIsMobile() {
  const [mobile, setMobile] = useState(() => window.matchMedia('(max-width: 999px)').matches)
  useEffect(() => {
    const mq = window.matchMedia('(max-width: 999px)')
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

function Disclosure({ open, children }: { open: boolean; children: React.ReactNode }) {
  const reduced = useReducedMotion()
  return (
    <AnimatePresence initial={false}>
      {open && (
        <motion.div
          className="expansion"
          initial={{ height: 0, opacity: 0 }}
          animate={{ height: 'auto', opacity: 1 }}
          exit={{ height: 0, opacity: 0 }}
          transition={{ duration: reduced ? 0 : 0.2, ease }}
        >
          {children}
        </motion.div>
      )}
    </AnimatePresence>
  )
}

export function BillDetailSheet({
  shopId,
  canReview,
  paused,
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
  canReview:boolean
  shopId: string
  paused: boolean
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

  const [showChecks, setShowChecks] = useState(isMobile)

  useEffect(() => {
    if (!isMobile) return
    const prev = document.activeElement as HTMLElement | null
    sheetRef.current?.focus({ preventScroll: true })
    return () => {
      prev?.focus({ preventScroll: true })
    }
  }, [isMobile])

  useEffect(() => {
    setAnswer('')
  }, [detail.invoice.version])
  const inv = detail.invoice
  const verifiedSupplier = suppliers.find((s) => s.id === inv.supplierId)
  const mr = lang === 'mr'
  const balance = (inv.amountPaise ?? 0) - (inv.paidPaise ?? 0)
  const isHeld = inv.status === 'held' && canReview
  const mismatch =
    inv.reasonCode === 'po_mismatch' && detail.purchaseOrder && inv.amountPaise !== null
      ? inv.amountPaise - detail.purchaseOrder.expectedPaise
      : 0
  const difference = rupeesPlain(Math.abs(mismatch))
  const summary = mr ? (marathi[inv.reasonCode] ?? inv.summary) : inv.summary
  const original = detail.hasSourceDocument && (
    <a
      className="btn btn-primary"
      target="_blank"
      rel="noopener noreferrer"
      href={'/api/v1/invoices/' + encodeURIComponent(inv.id) + '/document?shop=' + encodeURIComponent(shopId)}
    >
      <FileText />
      {wording.original}
      <ArrowUpRight />
    </a>
  )

  return (
    <motion.aside
      tabIndex={-1}
      ref={sheetRef}
      role="dialog"
      aria-modal={isMobile}
      aria-labelledby="sheet-supplier-title"
      className="sheet"
      initial={reduced ? false : { opacity: 0, x: isMobile ? 22 : 8 }}
      animate={{ opacity: 1, x: 0 }}
      transition={{ duration: 0.22, ease }}
      onKeyDown={(e) => {
        if (isMobile) trapTabFocus(sheetRef.current, e)
        if (e.key === 'Escape' && !busy) {
          if (confirmAction) setConfirmAction(null)
          else onClose()
        }
      }}
    >
      {isMobile && (
        <div className="back">
          <button onClick={onClose} disabled={busy}>
            <ArrowLeft />
            {wording.bills}
          </button>
          <BrandLogo />
        </div>
      )}
      <div className="paper">
        <div className="between top">
          <div className="eyebrow">
            <ReceiptText />
            {wording.detail}
          </div>
          {!isMobile && (
            <button aria-label={mr ? 'बंद करा' : 'Close bill'} onClick={onClose} disabled={busy}>
              <IconClose />
            </button>
          )}
        </div>
        <h2 id="sheet-supplier-title">{inv.supplierName ?? wording.unknown}</h2>
        <div className="sub">
          {inv.invoiceNumber ?? inv.id.slice(0, 8)} ·{' '}
          {new Date(inv.receivedAt).toLocaleDateString(mr ? 'mr-IN' : 'en-IN', {
            day: 'numeric',
            month: 'short',
            year: 'numeric',
            timeZone: 'Asia/Kolkata'
          })}
        </div>
        <div className="perforation" />
        <div className={'callout ' + inv.status}>
          {mismatch ? (
            <>
              <TriangleAlert />
              <div>
                <b>
                  {mr
                    ? 'आदेशापेक्षा ' + difference + (mismatch > 0 ? ' जास्त' : ' कमी')
                    : difference + (mismatch > 0 ? ' above' : ' below') + ' the order total'}
                </b>
                <span>
                  {mr ? 'देयक थांबवले आहे. पैसे पाठवलेले नाहीत.' : 'Payment is on hold. No money was sent.'}
                </span>
              </div>
            </>
          ) : (
            <>
              {inv.status === 'paid' ? <CircleCheck /> : <TriangleAlert />}
              <div>
                <b>{statuses[inv.status]?.[mr ? 1 : 0] ?? inv.status}</b>
                <span>{summary}</span>
              </div>
            </>
          )}
        </div>
        <div className="compare">
          <div>
            {wording.invoiceTotal}
            <MoneyAmount paise={inv.amountPaise} size="l" />
          </div>
          {detail.purchaseOrder && (
            <div>
              {mr ? 'आदेश' : 'Order'} {detail.purchaseOrder.id}
              <MoneyAmount paise={detail.purchaseOrder.expectedPaise} size="l" />
            </div>
          )}
        </div>
        {inv.status === 'processing' && (
          <div style={{ marginTop: 12 }}>
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => onRefreshBill(inv.id)}>
              {wording.refresh}
            </button>
          </div>
        )}

        {detail.agents?.length ? (
          <section className="tile">
            <h3>{mr ? 'एजंट तपासणी' : 'Agent checks'}</h3>
            {detail.agents.map(item=><p key={item.agent}><b>{item.agent}</b> · {item.message}</p>)}
          </section>
        ) : null}
        {detail.investigation && (
          <section className="tile">
            <h3>{lang === 'mr' ? 'बिलाची तपासणी' : 'Invoice investigation'}</h3>
            {detail.investigation.steps.map((step, index) => (
              <p key={index}>{step}</p>
            ))}
            {detail.investigation.evidence.map((item) => (
              <p key={item.field}>
                {item.field} · “{item.quote}”
              </p>
            ))}
            {inv.status === 'held' && detail.investigation.question && (
              <div>
                <p>
                  {lang === 'mr'
                    ? (detail.investigation.questionMr ?? detail.investigation.question)
                    : detail.investigation.question}
                </p>
                {canReview && inv.reasonCode === 'extraction_uncertain' && detail.investigation.answerField && (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault()
                      onReview('clarify', answer.trim())
                    }}
                  >
                    <input
                      className="textarea"
                      value={answer}
                      onChange={(e) => setAnswer(e.target.value)}
                      aria-label={detail.investigation.question}
                      maxLength={100}
                      required
                    />
                    <button className="btn btn-secondary" disabled={busy || paused || !answer.trim()}>
                      {lang === 'mr' ? 'उत्तर तपासा' : 'Check answer'}
                    </button>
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
            <div className="ne" aria-hidden="true">
              ≠
            </div>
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

        {inv.reasonCode === 'budget_exceeded' && budget && (
          <div className="tile">
            {wording.available} <MoneyAmount paise={budget.remainingPaise} />
          </div>
        )}
        {detail.sandboxPaymentId && (
          <div className="tile">
            {wording.receipt}
            <button className="receipt" onClick={() => onCopyReceipt(detail.sandboxPaymentId!)}>
              {truncateMid(detail.sandboxPaymentId)} <IconCopy />
            </button>
          </div>
        )}
        {detail.duplicateOfId && (
          <button className="btn" onClick={() => onOpenBill(detail.duplicateOfId!)}>
            {wording.duplicate}
          </button>
        )}
        <button className="line" aria-expanded={showChecks} onClick={() => setShowChecks(!showChecks)}>
          <IconShield />
          {wording.verify}
          <ChevronDown />
        </button>
        <Disclosure open={showChecks}>
          <CheckStepper checks={detail.checks} lang={lang} />
        </Disclosure>
        <button className="line" aria-expanded={showActivity} onClick={() => setShowActivity(!showActivity)}>
          <History />
          {wording.history}
          <ChevronDown />
        </button>
        <Disclosure open={showActivity}>
          <ol className="act-list">
            {[...detail.audit].reverse().map((ev) => (
              <li key={ev.id}>
                <span>
                  {lang === 'mr' ? (evidenceMr[ev.code] ?? ev.message) : ev.message} · {ev.actor}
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
        </Disclosure>
        {isHeld && paused && <p className="shop-notice">
          {mr ? 'नवीन पेमेंट थांबवले आहेत.' : 'New payments are paused. You can still reject this bill.'}
        </p>}
        {detail.hasEvidenceImage && (
          <a className="btn btn-sm" target="_blank" rel="noopener noreferrer"
            href={'/api/v1/invoices/' + encodeURIComponent(inv.id) + '/evidence?shop=' + encodeURIComponent(shopId)}>
            {mr ? 'बिलावर पुरावे पहा' : 'View highlighted evidence'} <ArrowUpRight />
          </a>
        )}
        {!isHeld && <div className="row2">{original}</div>}
        {isHeld && (
          <div className="foot">
            {confirmAction ? (
              <div
                className="confirm-box"
                role="alertdialog"
                aria-label={confirmAction === 'approve' ? wording.approve : wording.reject}
              >
                <p className="t-body" style={{ fontWeight: 580 }}>
                  {confirmAction === 'approve'
                    ? lang === 'mr'
                      ? `${inv.supplierName ?? wording.unknown} (${inv.amountPaise !== null ? rupeesPlain(balance) : ''}) — देयकाची पुन्हा पडताळणी होईल.`
                      : `Approve ${inv.supplierName ?? wording.unknown}${inv.amountPaise !== null ? ` (${rupeesPlain(balance)})` : ''}? Payment checks will run again.`
                    : lang === 'mr'
                      ? `${inv.supplierName ?? wording.unknown} (${inv.amountPaise !== null ? rupeesPlain(balance) : ''}) नाकारायचे? देयक दिले जाणार नाही.`
                      : `Reject ${inv.supplierName ?? wording.unknown}${inv.amountPaise !== null ? ` (${rupeesPlain(balance)})` : ''}? Nothing will be paid.`}
                </p>
                <div className="row2" style={{ marginTop: 12, justifyContent: 'flex-end' }}>
                  <button
                    type="button"
                    autoFocus
                    className="btn btn-sm"
                    disabled={busy}
                    onClick={() => setConfirmAction(null)}
                  >
                    {wording.cancel}
                  </button>
                  <button
                    type="button"
                    className={
                      confirmAction === 'approve' ? 'btn btn-primary btn-sm' : 'btn btn-danger btn-sm'
                    }
                    disabled={busy || (paused && confirmAction === 'approve')}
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
                <label className="note">
                  <PencilLine />
                  <textarea
                    aria-label={wording.note}
                    rows={1}
                    maxLength={400}
                    placeholder={wording.notePlaceholder}
                    value={note}
                    onChange={(e) => setNote(e.target.value)}
                  />
                </label>
                <div className="row2">
                  {original}
                  {inv.reasonCode === 'owner_approval_required' && (
                    <button
                      type="button"
                      className="btn btn-primary"
                      disabled={busy || paused}
                      onClick={() => setConfirmAction('approve')}
                    >
                      <IconCheck />
                      {wording.approve}
                    </button>
                  )}
                  <button
                    type="button"
                    className="btn btn-danger"
                    disabled={busy || !!inv.paidPaise}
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
      </div>
      {isMobile && (
        <footer>
          <IconShield />
          {wording.sandboxPill}
        </footer>
      )}
    </motion.aside>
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
      setFileError(
        lang === 'mr' ? 'कृपया PDF, JPEG किंवा PNG फाइल निवडा.' : 'Please choose a PDF, JPEG, or PNG file.'
      )
      return
    }
    if (selected.size > 4_000_000) {
      setFileError(lang === 'mr' ? 'फाइल ४ MB पेक्षा लहान असावी.' : 'File must be 4 MB or smaller.')
      return
    }
    setFileError('')
    onSelectFile(selected)
  }

  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null
    modalRef.current?.focus()
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('keydown', onKey)
      if (!document.querySelector('.sheet')) prev?.focus?.({ preventScroll: true })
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
        transition={{ duration: reduced ? 0 : 0.18 }}
        onClick={() => !busy && onClose()}
      />
      <div className="upload-modal">
        <motion.section
          ref={modalRef}
          tabIndex={-1}
          role="dialog"
          aria-modal="true"
          aria-labelledby="upload-modal-title"
          onKeyDown={(e) => trapTabFocus(modalRef.current, e)}
          className={`upload-card${busy ? '' : ' compact'}`}
          initial={reduced ? { opacity: 0 } : { opacity: 0, scale: 0.96, y: 12 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          exit={reduced ? { opacity: 0 } : { opacity: 0, scale: 0.96, y: 12 }}
          transition={reduced ? { duration: 0 } : spring}
        >
          <div className="upload-body">
            <div className="sh-top" style={{ marginBottom: 16 }}>
              <div>
                <h2 id="upload-modal-title" className="t-title">
                  {busy ? wording.checkingTitle : wording.add}
                </h2>
                {busy && <p className="t-sub">{wording.checkingSub}</p>}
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
                    {preview &&
                      (file.type === 'application/pdf' ? (
                        <object
                          data={preview}
                          type="application/pdf"
                          className="preview-paper"
                          aria-label={file.name}
                          style={{ width: '100%', height: 260 }}
                        />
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
                    <CheckTrail
                      segments={['run', 'wait', 'wait', 'wait', 'wait', 'wait', 'wait']}
                      lg
                      lang={lang}
                    />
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
                  onChange={(e) => {
                    const selected = e.target.files?.[0]
                    if (selected) validateAndSelect(selected)
                  }}
                />
                {fileError && (
                  <p role="alert" className="field-err" style={{ marginBottom: 10 }}>
                    {fileError}
                  </p>
                )}

                {!file ? (
                  <div
                    className={`drop-zone${dragOver ? ' drag' : ''}`}
                    role="button"
                    tabIndex={0}
                    onClick={() => inputRef.current?.click()}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault()
                        inputRef.current?.click()
                      }
                    }}
                    onDragOver={(e) => {
                      e.preventDefault()
                      setDragOver(true)
                    }}
                    onDragLeave={() => setDragOver(false)}
                    onDrop={(e) => {
                      e.preventDefault()
                      setDragOver(false)
                      const dropped = e.dataTransfer.files?.[0]
                      if (dropped) validateAndSelect(dropped)
                    }}
                  >
                    <div className="icon-btn" style={{ width: 48, height: 48, color: 'var(--ink)' }}>
                      <IconUpload />
                    </div>
                    <strong className="t-head">
                      <span className="drop-hint">{wording.dropHint}</span>
                      <span className="tap-hint">{lang === 'mr' ? 'बिल निवडा' : 'Choose a bill'}</span>
                    </strong>
                    <span className="t-sub">{wording.select}</span>
                  </div>
                ) : (
                  <>
                    <div className="preview-stage">
                      {preview &&
                        (file.type === 'application/pdf' ? (
                          <object
                            data={preview}
                            type="application/pdf"
                            className="preview-paper"
                            aria-label={file.name}
                            style={{ width: '100%', height: 240 }}
                          />
                        ) : (
                          <img src={preview} alt={file.name} className="preview-paper" />
                        ))}
                    </div>
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        marginTop: 12,
                        gap: 12
                      }}
                    >
                      <div>
                        <b className="t-body" style={{ fontWeight: 600 }}>
                          {file.name}
                        </b>
                        <div className="t-cap">{Math.max(1, Math.round(file.size / 1024))} KB</div>
                      </div>
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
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
                      <div className="next-step">
                        <span>1</span>
                        <p>{wording.step1}</p>
                      </div>
                      <div className="next-step">
                        <span>2</span>
                        <p>{wording.step2}</p>
                      </div>
                      <div className="next-step">
                        <span>3</span>
                        <p>{wording.step3}</p>
                      </div>
                    </div>
                  </>
                )}

                <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end', marginTop: 20 }}>
                  <button type="button" className="btn btn-secondary" disabled={busy} onClick={onClose}>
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
          <div
            className="foot"
            style={{ padding: '12px 28px', display: 'flex', alignItems: 'center', gap: 8 }}
          >
            <IconShield />
            <span className="t-cap">{wording.sandboxPill}</span>
          </div>
        </motion.section>
      </div>
    </>
  )
}
