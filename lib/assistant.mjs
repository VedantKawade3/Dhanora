// A bounded, read-only conversation. Resolve follow-ups against the latest shop
// snapshot on every turn. The client can carry IDs, never trusted amounts.
const money = (n) => '₹' + (n / 100).toLocaleString('en-IN')
const normal = (text) =>
  text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[०-९]/g, (d) => d.charCodeAt(0) - 2406)
const reasons = {
  payee_changed: [
    'The destination changed. Verify it by calling a saved supplier number.',
    'खाते बदलले आहे. जतन केलेल्या क्रमांकावरून खात्री करा.',
    'खाता बदल गया है। पुराने नंबर पर पुष्टि करें।'
  ],
  po_mismatch: [
    'The order does not match. Check the amount and order ID.',
    'ऑर्डर जुळत नाही. रक्कम आणि क्रमांक तपासा.',
    'ऑर्डर मेल नहीं खाता। राशि और नंबर जाँचें।'
  ],
  extraction_uncertain: [
    'The bill needs clearer evidence. Open it to answer the question.',
    'बिल उघडून माहिती तपासा.',
    'बिल खोलकर जानकारी जाँचें।'
  ],
  owner_approval_required: [
    'Awaiting separate owner approval.',
    'मालकाची मंजुरी हवी आहे.',
    'मालिक की मंजूरी चाहिए।'
  ],
  duplicate_invoice: ['A payment claim already exists.', 'या बिलाची नोंद आधीच आहे.', 'यह बिल पहले दर्ज है।'],
  budget_exceeded: [
    'This exceeded the weekly budget.',
    'साप्ताहिक मर्यादा ओलांडली.',
    'साप्ताहिक सीमा पार हुई।'
  ],
  verified: ['Sandbox payment confirmed.', 'चाचणी पेमेंट पूर्ण झाले.', 'परीक्षण भुगतान पूरा हुआ।']
}
export function answer({ message, language, context }, budget, bills) {
  const q = normal(message.trim())
  const hi = language === 'hi' || /कितन|है|हैं|क्यों|दिखाओ|हुआ|बचे|मेरा/.test(q)
  const lang = hi ? 2 : language === 'mr' || /किती|आहे|उरले|दाखवा|झाल|का थांब/.test(q) ? 1 : 0
  const t = (...s) => s[lang]
  const reply = (text, related = []) => ({
    answer: text,
    bills: related
      .slice(0, 6)
      .map((b) => ({ id: b.id, label: [b.supplierName, b.invoiceNumber].filter(Boolean).join(' · ') || b.id })),
    context: related.slice(0, 6).map((b) => b.id)
  })
  const readOnly = t(
    'I can explain bills and budgets. I cannot change or approve payments.',
    'मी बिल व बजेट समजावू शकतो. मी पेमेंट मंजूर करू शकत नाही.',
    'मैं बिल और बजट समझा सकता हूँ। मैं भुगतान मंजूर नहीं कर सकता।'
  )
  const left = budget.remainingPaise
  const prior = bills.filter((b) => context?.includes(b.id))
  const amount = q.match(
    /(?:₹\s*|inr\s*|rs\.?\s*|afford\s+|spend\s+|pay\s+)([\d,]+(?:\.\d{1,2})?)(?![\d.,a-z])/
  )
  const refersBack = /afford (it|them|that|those)|pay (it|them|that|those)|हे परवडेल|इसे चुका/.test(q)
  if ((amount || (prior.length && refersBack)) && /afford|if |room|can |शक|सकत|अगर|जर|परवडेल/.test(q)) {
    if (!amount && prior.some((b) => !b.amountPaise))
      return reply(t('An amount is missing.', 'रक्कम उपलब्ध नाही.', 'राशि उपलब्ध नहीं है।'), prior)
    const cost = amount
      ? Math.round(Number(amount[1].replaceAll(',', '')) * 100)
      : prior.reduce((sum, b) => sum + b.amountPaise, 0)
    if (!Number.isSafeInteger(cost) || cost <= 0) return reply(readOnly)
    const diff = money(Math.abs(left - cost))
    const estimate =
      cost <= left
        ? t(
            'That would leave ' + diff + ' this week. No payment was sent.',
            diff + ' शिल्लक राहतील. पेमेंट केले नाही.',
            diff + ' बचेंगे। भुगतान नहीं हुआ।'
          )
        : t('That would exceed this week’s limit by ' + diff + '.', diff + ' कमी पडतील.', diff + ' कम पड़ेंगे।')
    return reply(
      estimate +
        (amount
          ? ''
          : ' ' +
            t(
              'This is budget math only. All payment checks still apply.',
              'सर्व तपासण्या आवश्यक आहेत.',
              'सभी जाँच अभी भी आवश्यक हैं।'
            )),
      amount ? [] : prior
    )
  }
  if (/^(please )?(pay|approve|send|reject|transfer|delete|change)\b|मंजूर कर|भुगतान करो/.test(q))
    return reply(readOnly)
  if (
    /budget|available|remaining|left|spent|balance|how much (?:have (?:we|i) |did (?:we|i) )?(?:pay|paid|spend)|बजट|बजेट|उरले|शिल्लक|बाकी|बचे|खर्च/.test(
      q
    )
  ) {
    return reply(
      t('Available', 'शिल्लक', 'उपलब्ध') +
        ' ' +
        money(left) +
        ' / ' +
        money(budget.limitPaise) +
        '\n' +
        t('Paid', 'दिले', 'भुगतान') +
        ' ' +
        money(budget.spentPaise) +
        ' · ' +
        t('Reserved', 'राखीव', 'आरक्षित') +
        ' ' +
        money(budget.reservedPaise)
    )
  }
  const named = bills.filter((b) =>
    [b.invoiceNumber, b.supplierName?.split(' ')[0]].some((v) => v && v.length >= 3 && q.includes(normal(v)))
  )
  let group = named.length ? named : bills
  const status = /fraud|risk|changed|फसवणूक|धोखा/.test(q)
    ? 'payee_changed'
    : /duplicat|दुबार|दोबारा/.test(q)
      ? 'duplicate_invoice'
      : /blocked|रोके|ब्लॉक/.test(q)
        ? 'blocked'
        : /review|held|hold|unpaid|pending|थांब|तपास|मंजुरी|लंबित|रुके/.test(q)
          ? 'held'
          : /paid|दिले|भुगतान/.test(q)
            ? 'paid'
            : null
  const explain = /why|explain|details|कारण|क्यों|का थांब/.test(q)
  if (status) group = group.filter((b) => b.status === status || b.reasonCode === status)
  else if (!named.length && /why|those|that|them|it\b|explain|details|which one|का\??$|क्यों|कारण/.test(q)) {
    group = prior.length ? prior : bills.filter((b) => ['held', 'blocked'].includes(b.status))
  } else if (!named.length && !/bill|invoice|बिल/.test(q)) {
    return reply(
      readOnly +
        ' ' +
        t(
          'Try “What is left?” or “Can I afford ₹5,000?”',
          '“किती शिल्लक आहे?” विचारा.',
          '“कितना बाकी है?” पूछें।'
        )
    )
  }
  if (!group.length)
    return reply(
      t('No matching bills this week.', 'या आठवड्यात अशी बिले नाहीत.', 'इस सप्ताह ऐसे बिल नहीं हैं।')
    )
  const labels = {
    held: t('Needs review', 'तपासणी', 'समीक्षा'),
    rejected: t('Rejected', 'नाकारले', 'अस्वीकृत'),
    blocked: t('Blocked', 'थांबवले', 'रोका गया'),
    paid: t('Paid', 'दिले', 'भुगतान हुआ'),
    processing: t('Processing', 'प्रक्रिया सुरू', 'प्रक्रिया जारी')
  }
  const lines = group
    .slice(0, 6)
    .map((b) =>
      [
        b.invoiceNumber || b.supplierName,
        b.amountPaise != null ? money(b.amountPaise) : '—',
        explain || named.length || status === 'payee_changed'
          ? (reasons[b.reasonCode]?.[lang] ?? b.summary)
          : labels[b.status]
      ].join(' · ')
    )
  if (group.length === 1) return reply(lines[0], group)
  const total = group.reduce((sum, b) => sum + (b.amountPaise ?? 0), 0)
  return reply(
    group.length +
      ' ' +
      t('bills', 'जुळलेली बिले', 'मिले') +
      ' · ' +
      t('Total of known amounts', 'ज्ञात रक्कम', 'ज्ञात राशि') +
      ' ' +
      money(total) +
      '\n' +
      lines.join('\n') +
      (group.length > 6 ? '\n' + t('Showing the latest six.', 'नवीन सहा बिले.', 'नवीनतम छह बिल।') : ''),
    group
  )
}
