export type Lang = 'en' | 'mr'
export type View = 'overview' | 'bills' | 'review' | 'suppliers' | 'budget'

export type Invoice = {
  expectedPaise?: number | null
  id: string
  supplierId: string | null
  supplierName: string | null
  invoiceNumber: string | null
  amountPaise: number | null
  status: string
  reasonCode: string
  summary: string
  version: number
  receivedAt: string
}

export type Detail = {
  investigation?: {
    question: string | null
    questionMr?: string | null
    answerField: string | null
    missing: string[]
    steps: string[]
    evidence: { field: string; quote: string }[]
  }
  submittedDestination?: string | null
  invoice: Invoice
  purchaseOrder: { id: string; expectedPaise: number; invoicedPaise: number } | null
  checks: { code: string; outcome: string; explanation: string }[]
  audit: { id: string; at: string; actor: string; code: string; message: string }[]
  duplicateOfId: string | null
  sandboxPaymentId: string | null
  hasSourceDocument: boolean
}

export type Budget = {
  limitPaise: number
  spentPaise: number
  remainingPaise: number
  reservedPaise: number
  weekStart: string
  weekEndExclusive: string
}

export type Supplier = {
  id: string
  name: string
  maskedDestination: string
  verified: boolean
}

export const copy = {
  en: {
    shop: 'Patil Kirana',
    sandboxShop: 'Sandbox shop',
    sandbox: 'Sandbox',
    sandboxPill: 'Sandbox: no real money moves',
    overview: 'Overview',
    bills: 'Supplier bills',
    review: 'Review queue',
    suppliers: 'Suppliers',
    budget: 'Weekly budget',
    title: 'Supplier payments',
    available: 'You can still pay this week',
    spent: 'Paid this week',
    paidShort: 'Paid',
    leftShort: 'Left',
    limit: 'Weekly limit',
    reserved: 'Reserved',
    add: 'Upload bill',
    addMobile: 'Add bill',
    refresh: 'Refresh',
    recent: 'Recent bills',
    search: 'Search supplier or bill number',
    all: 'All',
    supplier: 'Supplier',
    checks: 'Checks',
    amount: 'Amount',
    status: 'Status',
    unknown: 'Unknown',
    empty: 'No bills match this view.',
    detail: 'Bill details',
    order: 'Purchase order',
    orderTotal: 'Order amount',
    invoiceTotal: 'Bill total',
    verify: 'Checks',
    history: 'Activity',
    original: 'Original bill',
    duplicate: 'Open earlier bill',
    receipt: 'Sandbox receipt',
    approve: 'Approve payment',
    reject: 'Reject bill',
    note: 'Review note (optional)',
    notePlaceholder: 'Why are you rejecting or keeping this bill?',
    noteFooter: 'Rejecting closes the bill. Nothing is paid.',
    token: 'Sandbox session token',
    open: 'Open workspace',
    signout: 'Sign out',
    loading: 'Loading workspace…',
    signin: 'Open your shop',
    signinHelp: 'Paste the session token for this demo shop. No real money is moved.',
    signinPitchTitle: 'Pay suppliers only when the bill checks out.',
    signinPitchBody: 'Dhanora reads each bill, matches it to your order and the supplier’s verified bank account, then pays it from your weekly budget.',
    signinDemoNote: 'A demo shop with sample bills from six suppliers.',
    noMoney: 'No real money is moved.',
    reviewBlurb: 'Bills that need your decision.',
    needsDecision: 'Needs your decision',
    openQueue: 'Open queue',
    seeAll: 'See all',
    nothingNeedsDecision: 'Nothing needs your decision. New bills that need you will show up here.',
    select: 'Choose a PDF, JPEG or PNG up to 10 MiB.',
    chooseAnother: 'Choose another',
    dropHint: 'Drop a bill here, or click to browse',
    whatHappensNext: 'What happens next',
    step1: 'We read the supplier, bill number, amount and bank account.',
    step2: 'We run 7 checks against your order, the supplier’s verified account and this week’s budget.',
    step3: 'If every check passes, the bill is paid. If not, it waits for you.',
    checkingTitle: 'Checking this bill',
    checkingSub: 'Reading it and running 7 checks.',
    billNumber: 'Bill number',
    upload: 'Submit bill',
    cancel: 'Cancel',
    uploading: 'Checking…',
    more: 'Load more',
    fallback: 'Detailed server evidence is shown in English.',
    pending: 'Awaiting sandbox confirmation',
    clearSearch: 'Clear search',
    toastRejected: 'Bill rejected',
    toastApproved: 'Payment approved',
    toastSubmitted: 'Bill submitted',
    toastCopied: 'Receipt ID copied'
  },
  mr: {
    shop: 'Patil Kirana',
    sandboxShop: 'चाचणी दुकान', // TODO: review Marathi
    sandbox: 'चाचणी',
    sandboxPill: 'चाचणी: खरे पैसे जात नाहीत', // TODO: review Marathi
    overview: 'आढावा',
    bills: 'पुरवठादारांची बिले',
    review: 'तपासणीची बिले',
    suppliers: 'पुरवठादार',
    budget: 'साप्ताहिक मर्यादा',
    title: 'पुरवठादारांना देयके',
    available: 'या आठवड्यात शिल्लक',
    spent: 'या आठवड्यात दिले',
    paidShort: 'दिले', // TODO: review Marathi
    leftShort: 'शिल्लक', // TODO: review Marathi
    limit: 'साप्ताहिक मर्यादा',
    reserved: 'राखीव',
    add: 'बिल जोडा',
    addMobile: 'बिल जोडा',
    refresh: 'पुन्हा पहा',
    recent: 'अलीकडील बिले',
    search: 'पुरवठादार किंवा बिल क्रमांक शोधा',
    all: 'सर्व', // TODO: review Marathi
    supplier: 'पुरवठादार',
    checks: 'तपासणी', // TODO: review Marathi
    amount: 'रक्कम',
    status: 'स्थिती',
    unknown: 'माहिती उपलब्ध नाही',
    empty: 'या यादीत बिले नाहीत.',
    detail: 'बिलाचा तपशील',
    order: 'खरेदी आदेश',
    orderTotal: 'आदेशाची रक्कम',
    invoiceTotal: 'बिलाची रक्कम',
    verify: 'पडताळणी',
    history: 'नोंदींचा इतिहास',
    original: 'मूळ बिल',
    duplicate: 'आधीचे बिल पहा',
    receipt: 'चाचणी पावती',
    approve: 'देयक मंजूर करा',
    reject: 'बिल नाकारा',
    note: 'तपासणीची नोंद (ऐच्छिक)',
    notePlaceholder: 'बिल नाकारण्याचे किंवा ठेवण्याचे कारण लिहा.', // TODO: review Marathi
    noteFooter: 'बिल नाकारल्यास देयक दिले जाणार नाही.', // TODO: review Marathi
    token: 'चाचणी सत्राचा टोकन',
    open: 'कार्यस्थळ उघडा',
    signout: 'बाहेर पडा',
    loading: 'कार्यस्थळ उघडत आहे…',
    signin: 'तुमचे कार्यस्थळ उघडा',
    signinHelp: 'या दुकानासाठी दिलेला चाचणी टोकन वापरा. खरे पैसे पाठवले जात नाहीत.',
    signinPitchTitle: 'बिल तपासल्यानंतरच पुरवठादाराला पैसे द्या.', // TODO: review Marathi
    signinPitchBody: 'धनोरा प्रत्येक बिल वाचते, खरेदी आदेश व पडताळलेल्या बँक खात्याशी जुळवते आणि साप्ताहिक मर्यादेतून पैसे देते.', // TODO: review Marathi
    signinDemoNote: 'सहा पुरवठादारांच्या नमुना बिलांसह चाचणी दुकान.', // TODO: review Marathi
    noMoney: 'खरे पैसे पाठवले जात नाहीत.',
    reviewBlurb: 'मालकाच्या निर्णयाची वाट पाहणारी बिले.',
    needsDecision: 'तुमच्या निर्णयासाठी', // TODO: review Marathi
    openQueue: 'सर्व पहा', // TODO: review Marathi
    seeAll: 'सर्व पहा', // TODO: review Marathi
    nothingNeedsDecision: 'निर्णयासाठी कोणतेही बिल नाही. नवीन बिले येथे दिसतील.', // TODO: review Marathi
    select: '१० MiB पर्यंत PDF, JPEG किंवा PNG निवडा.',
    chooseAnother: 'दुसरे निवडा', // TODO: review Marathi
    dropHint: 'बिल येथे सोडा किंवा निवडण्यासाठी क्लिक करा', // TODO: review Marathi
    whatHappensNext: 'पुढे काय होईल', // TODO: review Marathi
    step1: 'आम्ही पुरवठादार, बिल क्रमांक, रक्कम आणि बँक खाते वाचतो.', // TODO: review Marathi
    step2: 'तुमचा आदेश, पडताळलेले खाते आणि साप्ताहिक मर्यादेवर ७ तपासण्या होतात.', // TODO: review Marathi
    step3: 'सर्व तपासण्या यशस्वी झाल्यास पैसे दिले जातात, अन्यथा बिल थांबते.', // TODO: review Marathi
    checkingTitle: 'बिल तपासत आहे', // TODO: review Marathi
    checkingSub: 'बिल वाचून ७ तपासण्या सुरू आहेत.', // TODO: review Marathi
    billNumber: 'बिल क्रमांक', // TODO: review Marathi
    upload: 'बिल पाठवा',
    cancel: 'रद्द करा',
    uploading: 'तपासत आहे…',
    more: 'आणखी पहा',
    fallback: 'सर्व्हरवरील तपशील इंग्रजीत दिले आहेत.',
    pending: 'चाचणी पुष्टीची प्रतीक्षा आहे',
    clearSearch: 'शोध साफ करा', // TODO: review Marathi
    toastRejected: 'बिल नाकारले', // TODO: review Marathi
    toastApproved: 'देयक मंजूर केले', // TODO: review Marathi
    toastSubmitted: 'बिल पाठवले', // TODO: review Marathi
    toastCopied: 'पावती क्रमांक कॉपी केला' // TODO: review Marathi
  }
}

export const statuses: Record<string, [string, string]> = {
  paid: ['Paid', 'पैसे दिले'],
  held: ['Needs review', 'तपासणी आवश्यक'],
  blocked: ['Blocked', 'थांबवले'],
  processing: ['Processing', 'प्रक्रिया सुरू'],
  rejected: ['Rejected', 'नाकारले']
}

export const marathi: Record<string, string> = {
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

export const evidenceMr: Record<string, string> = {
  extraction: 'बिलातील माहिती वाचली',
  supplier: 'पुरवठादार पडताळलेल्या यादीत आहे',
  duplicate: 'या बिलाचा आधीचा दावा नाही',
  destination: 'बँक खाते जुळते',
  purchase_order: 'खरेदी आदेश आणि रक्कम जुळते',
  permission: 'मालकाची परवानगी आहे',
  budget: 'साप्ताहिक मर्यादेत आहे',
  skipped: 'तपासले नाही',
  hold: 'तपासणी आवश्यक',
  block: 'थांबवले',
  received: 'बिल मिळाले',
  fields_extracted: 'बिलातील माहिती वाचली',
  budget_reserved: 'रक्कम राखीव ठेवली',
  payment_confirmed: 'देयकाची पुष्टी झाली',
  duplicate_invoice: 'दुबार बिल आढळले',
  payee_changed: 'खाते जुळले नाही',
  po_mismatch: 'खरेदी आदेश जुळला नाही',
  budget_exceeded: 'साप्ताहिक मर्यादा ओलांडली',
  pass: 'पडताळले'
}

export const checkTitlesEn: Record<string, { pass: string; hold: string; block: string }> = {
  extraction: { pass: 'Bill details read', hold: 'Could not read all bill details', block: 'Could not read bill details' },
  supplier: { pass: 'Supplier is in your trusted list', hold: 'Supplier not in your trusted list', block: 'Supplier not verified' },
  duplicate: { pass: 'No earlier claim for this bill', hold: 'Earlier claim found', block: 'Already claimed on an earlier bill' },
  destination: { pass: 'Bank account matches', hold: 'Bank account doesn’t match', block: 'Bank account doesn’t match' },
  purchase_order: { pass: 'Matches purchase order', hold: 'Bill doesn’t match the order', block: 'Bill doesn’t match the order' },
  permission: { pass: 'Owner mandate covers payment', hold: 'Needs owner approval', block: 'No active mandate' },
  budget: { pass: 'Within this week’s budget', hold: 'Budget check held', block: 'Over this week’s budget' }
}

export const format = new Intl.NumberFormat('en-IN', {
  minimumFractionDigits: 0,
  maximumFractionDigits: 2
})

export const rupeesPlain = (paise: number) => '₹' + format.format(paise / 100)
export const formatNumberOnly = (paise: number) => format.format(paise / 100)

export const initials = (name: string | null | undefined) => {
  if (!name) return '?'
  const parts = name.trim().split(/\s+/)
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase()
  return (parts[0][0] + parts[1][0]).toUpperCase()
}

export const avatarBg = (_name: string | null | undefined) => '#F2F5F3'

export const truncateMid = (value: string, head = 10, tail = 6) => {
  if (value.length <= head + tail + 3) return value
  return `${value.slice(0, head)}…${value.slice(-tail)}`
}

export type SegmentState = 'pass' | 'hold' | 'fail' | 'skip' | 'run' | 'wait'

export function deriveTrailFromInvoice(invoice: Invoice): SegmentState[] {
  if (invoice.status === 'paid') return ['pass', 'pass', 'pass', 'pass', 'pass', 'pass', 'pass']
  if (invoice.status === 'processing') return ['pass', 'pass', 'run', 'wait', 'wait', 'wait', 'wait']
  switch (invoice.reasonCode) {
    case 'extraction_uncertain':
      return ['hold', 'skip', 'skip', 'skip', 'skip', 'skip', 'skip']
    case 'unverified_supplier':
      return ['pass', 'hold', 'skip', 'skip', 'skip', 'skip', 'skip']
    case 'duplicate_invoice':
      return ['pass', 'pass', 'fail', 'skip', 'skip', 'skip', 'skip']
    case 'payee_changed':
      return ['pass', 'pass', 'pass', 'hold', 'skip', 'skip', 'skip']
    case 'po_mismatch':
      return ['pass', 'pass', 'pass', 'pass', 'hold', 'skip', 'skip']
    case 'owner_approval_required':
    case 'mandate_missing':
      return ['pass', 'pass', 'pass', 'pass', 'pass', 'hold', 'skip']
    case 'budget_exceeded':
      return ['pass', 'pass', 'pass', 'pass', 'pass', 'pass', 'fail']
    case 'owner_rejected':
      return ['pass', 'pass', 'pass', 'fail', 'skip', 'skip', 'skip']
    default:
      return invoice.status === 'blocked'
        ? ['pass', 'pass', 'fail', 'skip', 'skip', 'skip', 'skip']
        : ['pass', 'pass', 'pass', 'hold', 'skip', 'skip', 'skip']
  }
}

export function trailCaption(invoice: Invoice, lang: Lang): { text: string; tone: 'pass' | 'hold' | 'fail' | 'run' } {
  if (invoice.status === 'paid') {
    return { text: lang === 'mr' ? 'सर्व ७ तपासण्या पूर्ण' : 'All 7 checks passed', tone: 'pass' }
  }
  if (invoice.status === 'processing') {
    return { text: lang === 'mr' ? 'तपासणी सुरू आहे' : 'Running checks…', tone: 'run' }
  }
  if (invoice.reasonCode === 'po_mismatch' && invoice.amountPaise != null && invoice.expectedPaise != null) {
    const diff = invoice.amountPaise - invoice.expectedPaise
    if (diff !== 0) {
      const amt = rupeesPlain(Math.abs(diff))
      return {
        text: lang === 'mr'
          ? `आदेशापेक्षा ${amt} ${diff > 0 ? 'जास्त' : 'कमी'}`
          : diff > 0 ? `${amt} more than the order` : `${amt} below the order`,
        tone: 'hold'
      }
    }
  }
  const map: Record<string, { en: string; mr: string; tone: 'hold' | 'fail' }> = {
    payee_changed: { en: 'Bank account changed', mr: 'बँक खाते बदलले आहे', tone: 'hold' },
    duplicate_invoice: { en: 'Already claimed on an earlier bill', mr: 'या बिलाची नोंद आधीच आहे', tone: 'fail' },
    budget_exceeded: { en: 'Over this week’s budget', mr: 'साप्ताहिक मर्यादेपेक्षा जास्त', tone: 'fail' },
    extraction_uncertain: { en: 'Bill details unclear', mr: 'बिलाची माहिती अस्पष्ट', tone: 'hold' },
    unverified_supplier: { en: 'Supplier not verified', mr: 'पुरवठादार पडताळलेला नाही', tone: 'hold' },
    owner_approval_required: { en: 'Needs your approval', mr: 'मंजुरी आवश्यक', tone: 'hold' },
    mandate_missing: { en: 'Mandate missing', mr: 'परवानगी नाही', tone: 'hold' },
    owner_rejected: { en: 'Rejected by owner', mr: 'मालकाने नाकारले', tone: 'fail' }
  }
  const entry = map[invoice.reasonCode]
  if (entry) return { text: lang === 'mr' ? entry.mr : entry.en, tone: entry.tone }
  return {
    text: lang === 'mr' ? marathi[invoice.reasonCode] ?? invoice.summary : invoice.summary,
    tone: invoice.status === 'blocked' || invoice.status === 'rejected' ? 'fail' : 'hold'
  }
}
