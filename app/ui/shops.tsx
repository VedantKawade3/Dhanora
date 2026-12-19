'use client'

import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Check, ChevronLeft, Plus, Store, X } from 'lucide-react'
import { initials } from './copy'

export type Shop = { id: string; name: string; weeklyLimitPaise: number; paused: boolean; notice: string }
export type Directory = {
  items: Shop[]
  role: string
  canCreate: boolean
  supplierOptions: { id: string; name: string }[]
}

type Props = {
  active: Shop
  createOnly?: boolean
  mr: boolean
  csrf: string
  request: <T>(url: string, options?: RequestInit) => Promise<T>
  select: (shop: Shop) => void
  close: () => void
}

export function ShopPicker({ active, createOnly, mr, csrf, request, select, close }: Props) {
  const dialog = useRef<HTMLDialogElement>(null)
  const retry = useRef({ body: '', key: '' })
  const [directory, setDirectory] = useState<Directory>()
  const [adding, setAdding] = useState(!!createOnly)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const title = mr ? 'दुकान बदला' : 'Switch shop'
  const add = mr ? 'दुकान जोडा' : 'Add shop'
  useEffect(() => {
    const node = dialog.current!
    node.showModal()
    const controller = new AbortController()
    request<Directory>('/api/v1/shops', { signal: controller.signal })
      .then(setDirectory)
      .catch(e => { if (!controller.signal.aborted) setError(e.message) })
    return () => { controller.abort(); node.close() }
  }, [request])

  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return
    const data = new FormData(event.currentTarget)
    const name = String(data.get('name')).trim()
    const weeklyLimitPaise = Math.round(Number(data.get('limit')) * 100)
    const supplierIds = data.getAll('supplier')
    if (!supplierIds.length) {
      setError(mr ? 'किमान एक पुरवठादार निवडा.' : 'Select at least one supplier.')
      return
    }
    const body = JSON.stringify({ name, weeklyLimitPaise, supplierIds })
    if (retry.current.body !== body) retry.current = { body, key: crypto.randomUUID() }
    setBusy(true)
    setError('')
    try {
      const shop = await request<Shop>('/api/v1/shops', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf, 'Idempotency-Key': retry.current.key },
        body
      })
      select(shop)
    } catch (issue) {
      setError(issue instanceof Error ? issue.message : String(issue))
      setBusy(false)
    }
  }

  return (
    <dialog ref={dialog} className="shop-picker" aria-labelledby="shops-title"
      onCancel={e => { e.preventDefault(); if (!busy) close() }}>
      <div className="between">
        <h2 id="shops-title">{adding ? add : title}</h2>
        <button className="icon-btn" aria-label={mr ? 'बंद करा' : 'Close'} disabled={busy} onClick={close}><X /></button>
      </div>
      {error && <p role="alert" className="field-err">{error}</p>}
      {!directory && !error && <p>{mr ? 'लोड होत आहे…' : 'Loading shops…'}</p>}
      {directory && !adding && <>
        <p>{mr ? 'प्रत्येक दुकानाची बिले आणि बजेट स्वतंत्र आहेत.' : 'Each shop has its own bills and weekly budget.'}</p>
        {directory.items.map(item => (
          <button className="shop-choice" key={item.id} onClick={() => select(item)}
            aria-current={item.id === active.id ? 'true' : undefined}>
            <span>{initials(item.name)}</span>
            <div><strong>{item.name}</strong>
              <small>₹{(item.weeklyLimitPaise / 100).toLocaleString('en-IN')} {mr ? 'दर आठवड्याला' : 'per week'}</small>
            </div>
            {item.id === active.id && <Check />}
          </button>
        ))}
        {directory.canCreate && <button className="btn btn-primary" onClick={() => setAdding(true)}><Plus />{add}</button>}
        <small className="shop-id">{mr ? 'दुकान आयडी' : 'Active shop ID'} · {active.id}</small>
      </>}
      {directory && adding && <form onSubmit={create}>
        <p>{mr ? 'नवीन दुकानात आधीची बिले किंवा पेमेंट येणार नाहीत.' : 'Start with an empty ledger and the selected demo suppliers and orders.'}</p>
        <label>{mr ? 'दुकानाचे नाव' : 'Shop name'}
          <input name="name" maxLength={60} required autoFocus autoComplete="off" disabled={busy} />
        </label>
        <label>{mr ? 'साप्ताहिक मर्यादा (₹)' : 'Weekly limit (₹)'}
          <input name="limit" type="number" inputMode="decimal" min="1" max="100000000" step="0.01"
            required defaultValue="50000" disabled={busy} />
        </label>
        <fieldset disabled={busy}>
          <legend>{mr ? 'विश्वसनीय पुरवठादार' : 'Trusted demo suppliers'}</legend>
          {directory.supplierOptions.map(s => <label key={s.id}>
            <input type="checkbox" name="supplier" defaultChecked value={s.id} />{s.name}
          </label>)}
        </fieldset>
        <div className="between">
          <button type="button" disabled={busy} onClick={() => { if (createOnly) close(); setAdding(false); setError('') }}>
            <ChevronLeft />{mr ? 'मागे' : 'Back'}
          </button>
          <button className="btn btn-primary" disabled={busy}><Store />{mr ? 'दुकान तयार करा' : 'Create shop'}</button>
        </div>
      </form>}
    </dialog>
  )
}
