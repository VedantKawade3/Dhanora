import { BookOpen, CircleUserRound, RefreshCw, ScanLine, ShieldCheck, Sparkles, TriangleAlert } from 'lucide-react'
import { type Detail, type Lang, evidenceMr, rupeesPlain } from './copy'

type Props = { detail: Detail; lang: Lang }

const fields: Record<string, [string, string]> = {
  invoiceNumber: ['Invoice', 'बिल क्रमांक'],
  purchaseOrderId: ['Order', 'खरेदी आदेश'],
  'purchase order reference': ['Order', 'खरेदी आदेश'],
  issueDate: ['Issue date', 'बिलाची तारीख'],
  documentDestinationRef: ['Destination', 'खाते'],
  amountPaise: ['Amount', 'रक्कम']
}

const ownerActions: Record<string, string> = {
  owner_clarify: 'Owner supplied missing details',
  owner_approve: 'Owner approved payment',
  owner_reject: 'Owner rejected the bill'
}

const skipReasons: Record<string, [string, string]> = {
  instruction: ['Suspicious instructions', 'संशयास्पद सूचना'],
  order_present: ['Order reference already read', 'आदेश क्रमांक आधीच वाचला'],
  conflicts: ['Conflicting fields', 'विसंगत माहिती'],
  disabled: ['Model disabled', 'मॉडेल बंद आहे'],
  timeout: ['The model took too long. Check the bill manually.', 'मॉडेलने वेळेत उत्तर दिले नाही. बिल स्वतः तपासा.'],
  typed: ['Typed bill', 'टाइप केलेले बिल']
}

function VisionStep({ info, mr, mismatch }: {
  info: NonNullable<Detail['investigation']>
  mr: boolean
  mismatch: boolean
}) {
  // Older invoices have no outcome. Only a stored quote from the model path proves a match.
  const quote = info.evidence.find(item => item.field === 'purchase order reference')?.quote
  const state = info.visionOutcome ?? (info.visionConsulted && quote ? 'matched' : undefined)
  if (!state && info.visionConsulted == null) return null
  const title = state === 'matched' && quote
    ? mr ? 'मॉडेलचा अंदाज छापील आदेशाशी जुळला' : 'Vision matched a printed order reference'
    : state === 'unavailable'
      ? mr ? 'व्हिजन मॉडेल उपलब्ध नव्हते' : 'Vision request failed'
      : info.visionConsulted
        ? mr ? 'व्हिजनने क्रमांकाची पुष्टी केली नाही' : 'Vision attempted · no confirmed reference'
        : mr ? 'व्हिजन मॉडेल वापरले नाही' : 'Vision skipped'
  const reason = info.visionReason && skipReasons[info.visionReason]?.[mr ? 1 : 0]
  const elapsed = info.visionTrace?.elapsedMs
  return (
    <li>
      <Sparkles aria-hidden="true" />
      <div>
        <strong>{title}</strong>
        {reason && <small>{reason}</small>}
        {info.visionConsulted && info.model && <small>
          <span>{info.model}</span>
          {elapsed != null && info.visionTrace?.generatedTokens && (
            <span> · {mr ? 'प्रतिसाद' : 'Response'} {(elapsed / 1000).toFixed(1)} {mr ? 'से.' : 's'}</span>
          )}
        </small>}
        {state === 'matched' && quote && <q>{quote}</q>}
        {state === 'matched' && quote && mismatch && (
          <small>{mr ? 'दुकानातील आदेशाशी तपशील जुळले नाहीत, त्यामुळे मंजुरी देता येत नाही.' :
            'Order checks failed, so approval is unavailable.'}</small>
        )}
      </div>
    </li>
  )
}

export function Investigation({ detail, lang }: Props) {
  const mr = lang === 'mr'
  const { investigation: info, checks, audit, agents } = detail
  if (!info && !agents?.length) return null
  const reader = info?.reader ?? audit.find(e => e.code === 'fields_extracted')?.message.split(': ')[1]
  const source = reader === 'ocr' ? 'OCR' : reader === 'pdf_text' ? 'PDF' :
    reader === 'typed' ? (mr ? 'टाइप केलेले बिल' : 'Typed bill') : null
  const retried = info?.retried ?? info?.steps.includes('Rechecked page alignment and OCR.')
  const passed = checks.filter(c => c.outcome === 'pass').length
  const stopped = checks.find(c => c.outcome === 'hold' || c.outcome === 'block')
  const evidence = info?.evidence.filter(item => item.field !== 'purchase order reference') ?? []
  const actions = audit.filter(event => Object.hasOwn(ownerActions, event.code))
  const ownerEntry = (event: Detail['audit'][number]) => (
    <li key={event.id}><CircleUserRound aria-hidden="true" /><div>
      <strong>{mr ? evidenceMr[event.code] : ownerActions[event.code]}</strong>
      <time dateTime={event.at}>{new Date(event.at).toLocaleString(mr ? 'mr-IN' : 'en-IN', {
        day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata'
      })} IST</time>
    </div></li>
  )
  return (
    <section className="tile investigation" aria-labelledby="investigation-title">
      <h3 id="investigation-title">{mr ? 'एजंट तपासणी' : 'Agent checks'}</h3>
      <ol className="decision-trail" aria-label={mr ? 'बिलाची तपासणी' : 'Invoice investigation'}>
        {info && (
          <li>
            <ScanLine aria-hidden="true" />
            <div>
              <strong>{mr ? 'बिल वाचले' : 'Read bill'}{source && ' · ' + source}</strong>
              {!!evidence.length && (
                <details>
                  <summary>{mr ? 'बिलावरील पुरावे' : 'Printed evidence'} ({evidence.length})</summary>
                  <dl>{evidence.map(({ field, quote }) => (
                    <div key={field}>
                      <dt>{fields[field]?.[mr ? 1 : 0] ?? field}</dt>
                      <dd><q>{quote}</q></dd>
                    </div>
                  ))}</dl>
                </details>
              )}
            </div>
          </li>
        )}
        {retried && <li><RefreshCw aria-hidden="true" /><strong>
          {mr ? 'कोन तपासून बिल पुन्हा वाचले' : 'Retried OCR with page alignment'}
          {!!info?.rotation && ' · ' + info.rotation + '°'}
        </strong></li>}
        {info && <VisionStep info={info} mr={mr} mismatch={detail.invoice.reasonCode === 'po_mismatch'} />}
        {info?.memory && <li><BookOpen aria-hidden="true" /><div>
          <strong>{mr ? 'या पुरवठादाराच्या मागील बिलातील लेबल वापरले' : 'Reused an approved supplier label'}</strong>
          <small>{info.memory.label}</small>
        </div></li>}
        {actions.filter(e => e.code !== 'owner_reject').map(ownerEntry)}
        {checks.length > 0 && (
          <li className={stopped ? 'trail-stop' : 'trail-done'}>
            {stopped ? <TriangleAlert aria-hidden="true" /> : <ShieldCheck aria-hidden="true" />}
            <div>
              <strong>{mr ? `${checks.length} पैकी ${passed} तपासण्या उत्तीर्ण` : `${passed} of ${checks.length} policy checks passed`}</strong>
              {stopped && <small>{mr ? `तपासणी क्रमांक ${checks.indexOf(stopped) + 1} वर थांबले` : `Stopped at check ${checks.indexOf(stopped) + 1}`}</small>}
            </div>
          </li>
        )}
        {actions.filter(e => e.code === 'owner_reject').map(ownerEntry)}
      </ol>
      {!!agents?.length && (
        <details className="agent-report">
          <summary>{mr ? 'एजंटचा मूळ अहवाल (इंग्रजी)' : 'Full agent findings'}</summary>
          <dl lang="en">{agents.map(({ agent, message }) => (
            <div key={agent}><dt>{agent}</dt><dd>{message}</dd></div>
          ))}</dl>
        </details>
      )}
    </section>
  )
}

// These figures belong to the saved decision. A fresh approval always runs current checks.
export function SafetyNotice({ detail, lang }: Props) {
  const { invoice, purchaseOrder: order, cashProjection: cash } = detail
  const mr = lang === 'mr'
  if (invoice.reasonCode === 'order_balance_exceeded' && order && order.remainingPaise != null) {
    return <section className="tile funds-alert" aria-label={mr ? 'आदेशावरील शिल्लक' : 'Order balance'}>
      <strong>{mr ? 'आदेशावरील शिल्लक' : 'Order balance'} · {rupeesPlain(order.remainingPaise)}</strong>
      <p>{mr ? 'आधीच दिले' : 'Paid'} {rupeesPlain(order.paidPaise ?? 0)} · {mr ? 'राखीव' : 'Reserved'} {rupeesPlain(order.reservedPaise ?? 0)}</p>
      <p>{mr ? 'या आदेशासाठी आधीची देयके तपासा.' : 'Check earlier payments against this order.'}</p>
    </section>
  }
  if (invoice.status !== 'held' || !cash || cash.shortfallPaise <= 0) return null
  return (
    <section className="tile funds-alert" aria-label={mr ? 'राखीव रकमेची सूचना' : 'Cash reserve warning'}>
      <strong>{mr ? 'राखीव रकमेत तूट' : 'Projected shortfall'} · {rupeesPlain(cash.shortfallPaise)}</strong>
      <p>{mr ? 'तपासणीवेळी ७ दिवसांचा अंदाज' : '7-day estimate at review'}</p>
      <dl>
        <div><dt>{mr ? 'उपलब्ध' : 'Available'}</dt><dd>{rupeesPlain(cash.availablePaise)}</dd></div>
        <div><dt>{mr ? 'नियमित देयके' : 'Recurring payments'}</dt><dd>{rupeesPlain(cash.recurringPaise)}</dd></div>
        <div><dt>{mr ? 'इतर बिले' : 'Other bills'}</dt><dd>{rupeesPlain(cash.otherBillsPaise)}</dd></div>
        <div><dt>{mr ? 'हे देयक' : 'This payment'}</dt><dd>{rupeesPlain(cash.requestedPaise)}</dd></div>
        <div><dt>{mr ? 'उरेल' : 'Projected balance'}</dt><dd>{rupeesPlain(cash.projectedPaise)}</dd></div>
        <div><dt>{mr ? 'किमान राखीव' : 'Minimum reserve'}</dt><dd>{rupeesPlain(cash.floorPaise)}</dd></div>
      </dl>
      {invoice.reasonCode === 'owner_approval_required' && (
        <p>{mr ? 'देयक पुढे ढकला किंवा पेमेंट लॉगमध्ये कमी रक्कम तपासा.' : 'Defer payment or review a smaller instalment in Payment log.'}</p>
      )}
    </section>
  )
}
