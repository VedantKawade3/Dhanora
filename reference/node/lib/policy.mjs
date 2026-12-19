export const reasons = {
  verified: 'Sandbox payment confirmed. The bill and purchase order matched.',
  duplicate_invoice: 'This supplier bill already has a payment claim. No new payment was sent.',
  payee_changed: 'The payment destination on this bill differs from the verified supplier record.',
  po_mismatch: 'The bill and purchase order could not be matched.',
  budget_exceeded: 'This payment would exceed the available weekly budget. No payment was sent.',
  extraction_uncertain: 'Required details could not be read confidently. Review the source document.',
  unverified_supplier: 'The supplier could not be verified.',
  owner_approval_required: 'The owner needs to approve this payment.',
  owner_rejected: 'The owner rejected this bill. No payment was sent.',
  mandate_missing: 'There is no active authorisation covering this supplier.',
  payment_unconfirmed: 'The sandbox has not confirmed the payment yet.',
  checks_pending: 'The bill was received and is being checked.'
}

export function evaluate({ fields, supplier, previous, order, mandate, available, approved }) {
  const checks = []
  const authorized = Boolean(mandate.enabled && mandate.verifiedSupplierIds.includes(supplier?.id))
  const approvedAmount = approved || (!fields.modelAssisted && !fields.ownerClarified && (mandate.perPaymentOwnerApprovalAbovePaise === null ||
    fields.amountPaise <= mandate.perPaymentOwnerApprovalAbovePaise))
  const stages = [
    ['extraction', Boolean(fields.invoiceNumber && fields.issueDate && fields.purchaseOrderId && fields.documentDestinationRef && fields.amountPaise !== null), 'Read the required fields.', 'held', 'extraction_uncertain'],
    ['supplier', Boolean(supplier), 'Supplier is in the trusted directory.', 'held', 'unverified_supplier'],
    ['duplicate', !previous, 'This supplier reference has no earlier claim.', 'blocked', 'duplicate_invoice'],
    ['destination', supplier?.verifiedDestinationRef === fields.documentDestinationRef, 'The payment destination matches the verified record.', 'held', 'payee_changed'],
    ['purchase_order', Boolean(order && order.supplierId === supplier?.id && order.expectedPaise === fields.amountPaise), 'The purchase order matches the supplier and total.', 'held', 'po_mismatch'],
    ['permission', authorized && approvedAmount, 'The owner mandate covers this payment.', 'held', authorized ? 'owner_approval_required' : 'mandate_missing'],
    ['budget', fields.amountPaise <= available, 'The available weekly budget covers this bill.', 'blocked', 'budget_exceeded']
  ]
  let result
  for (const [code, passed, explanation, status, reasonCode] of stages) {
    if (result) {
      checks.push({ code, outcome: 'skipped', explanation: 'An earlier check stopped this bill.' })
    } else if (passed) {
      checks.push({ code, outcome: 'pass', explanation })
    } else {
      result = { status, reasonCode }
      checks.push({ code, outcome: status === 'held' ? 'hold' : 'block', explanation: reasons[reasonCode] })
    }
  }
  return { ...(result ?? { status: 'paid', reasonCode: 'verified' }), checks }
}
