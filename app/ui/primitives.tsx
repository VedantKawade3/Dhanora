'use client'

import { useEffect, useRef, useState } from 'react'
import { motion, useReducedMotion } from 'motion/react'
import { Lang, SegmentState, checkTitlesEn, evidenceMr, formatNumberOnly, statuses } from './copy'
import {
  Ban,
  Check as IconCheck,
  CircleCheck,
  Clock3,
  Pause as IconPause,
  X as IconClose
} from 'lucide-react'

export const ease = [0.22, 1, 0.36, 1] as const
export const spring = { type: 'spring' as const, stiffness: 380, damping: 34, mass: 1 }

export function MoneyAmount({
  paise,
  size = 'm',
  className = ''
}: {
  paise: number | null | undefined
  size?: 'xl' | 'l' | 'm'
  className?: string
}) {
  if (paise === null || paise === undefined)
    return <span className={`money money-${size} ${className}`}>—</span>
  return (
    <span className={`money money-${size} num ${className}`}>
      <span className="cur">₹</span>
      {formatNumberOnly(paise)}
    </span>
  )
}

export function AnimatedMoney({
  paise,
  animateOnMount,
  size = 'xl'
}: {
  paise: number
  animateOnMount: boolean
  size?: 'xl' | 'l' | 'm'
}) {
  const reduced = useReducedMotion()
  const [display, setDisplay] = useState(animateOnMount && !reduced ? 0 : paise)
  const prevRef = useRef(animateOnMount && !reduced ? 0 : paise)

  useEffect(() => {
    if (reduced) {
      setDisplay(paise)
      prevRef.current = paise
      return
    }
    const startVal = prevRef.current
    if (startVal === paise) {
      setDisplay(paise)
      return
    }
    const duration = 600
    const start = performance.now()
    let raf = 0
    const tick = (now: number) => {
      const t = Math.min(1, (now - start) / duration)
      const eased = 1 - Math.pow(1 - t, 3)
      setDisplay(Math.round(startVal + (paise - startVal) * eased))
      if (t < 1) raf = requestAnimationFrame(tick)
      else prevRef.current = paise
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [paise, reduced])

  return <MoneyAmount paise={display} size={size} />
}

export function StatusChip({ status, lang }: { status: string; lang: Lang }) {
  const label = statuses[status]?.[lang === 'mr' ? 1 : 0] ?? status
  const icon =
    status === 'paid' ? <CircleCheck /> : ['held', 'processing'].includes(status) ? <Clock3 /> : <Ban />
  return (
    <span className={`chip ${status}`}>
      {icon}
      {label}
    </span>
  )
}

export function trailAriaLabel(segments: SegmentState[], lang: Lang): string {
  const passed = segments.filter((s) => s === 'pass').length
  const held = segments.findIndex((s) => s === 'hold')
  const failed = segments.findIndex((s) => s === 'fail')
  const skipped = segments.filter((s) => s === 'skip' || s === 'wait').length
  if (lang === 'mr') {
    if (held >= 0) return `तपासण्या: ${passed} पूर्ण, टप्पा ${held + 1} वर थांबवले`
    if (failed >= 0) return `तपासण्या: ${passed} पूर्ण, टप्पा ${failed + 1} वर नाकारले`
    return `तपासण्या: ${passed} पैकी ${segments.length} पूर्ण`
  }
  if (held >= 0) return `Checks: ${passed} passed, held at step ${held + 1}, ${skipped} not run`
  if (failed >= 0) return `Checks: ${passed} passed, failed at step ${failed + 1}, ${skipped} not run`
  return `Checks: ${passed} of ${segments.length} passed`
}

export function CheckTrail({
  segments,
  lg = false,
  stagger = false,
  pulse = false,
  lang
}: {
  segments: SegmentState[]
  lg?: boolean
  stagger?: boolean
  pulse?: boolean
  lang: Lang
}) {
  const reduced = useReducedMotion()
  const label = trailAriaLabel(segments, lang)
  return (
    <span className={`trail${lg ? ' lg' : ''}`} aria-label={label}>
      {segments.map((seg, i) => {
        const cls = [seg === 'pass' ? '' : seg, pulse && (seg === 'hold' || seg === 'fail') ? 'pulse' : '']
          .filter(Boolean)
          .join(' ')
        if (stagger && !reduced) {
          return (
            <motion.i
              key={i}
              className={cls}
              initial={{ opacity: 0.2, scaleX: 0.6 }}
              animate={{ opacity: 1, scaleX: 1 }}
              transition={{ duration: 0.18, delay: i * 0.09, ease }}
            />
          )
        }
        return <i key={i} className={cls} />
      })}
    </span>
  )
}

export function CheckStepper({
  checks,
  lang,
  stagger = false
}: {
  checks: { code: string; outcome: string; explanation: string }[]
  lang: Lang
  stagger?: boolean
}) {
  const reduced = useReducedMotion()
  const skipped = checks.filter((c) => c.outcome === 'skipped')
  const active = checks.filter((c) => c.outcome !== 'skipped')

  const getTitle = (check: { code: string; outcome: string; explanation: string }) => {
    if (check.outcome === 'run' || check.outcome === 'wait') {
      const tasks: Record<string, [string, string]> = {
        extraction: ['Read bill details', 'बिलाची माहिती'],
        supplier: ['Verify supplier', 'पुरवठादार'],
        duplicate: ['Check for duplicates', 'दुबार बिल'],
        destination: ['Verify account', 'बँक खाते'],
        purchase_order: ['Match order', 'खरेदी आदेश'],
        permission: ['Check permission', 'परवानगी'],
        budget: ['Check budget', 'साप्ताहिक मर्यादा']
      }
      return tasks[check.code]?.[lang === 'mr' ? 1 : 0] ?? check.code
    }
    if (lang === 'mr')
      return evidenceMr[check.outcome === 'pass' ? check.code : check.outcome] ?? check.explanation
    const entry = checkTitlesEn[check.code]
    if (!entry) return check.explanation
    if (check.outcome === 'pass') return entry.pass
    if (check.outcome === 'hold') return entry.hold
    return entry.block
  }

  return (
    <ol className="steps">
      {active.map((check, i) => {
        const cls =
          check.outcome === 'pass'
            ? ''
            : check.outcome === 'hold'
              ? 'hold'
              : check.outcome === 'run'
                ? 'run'
                : check.outcome === 'wait'
                  ? 'wait'
                  : 'fail'
        const showDetail = check.outcome !== 'pass'
        const content = (
          <>
            <span className="dot" aria-hidden="true">
              {check.outcome === 'pass' && <IconCheck />}
              {check.outcome === 'hold' && <IconPause />}
              {check.outcome === 'block' && <IconClose />}
            </span>
            <div>
              <div className="st">{getTitle(check)}</div>
              {showDetail && check.explanation && <div className="sd">{check.explanation}</div>}
            </div>
          </>
        )
        if (stagger && !reduced) {
          return (
            <motion.li
              key={check.code}
              className={cls}
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.2, delay: i * 0.09, ease }}
            >
              {content}
            </motion.li>
          )
        }
        return (
          <li key={check.code} className={cls}>
            {content}
          </li>
        )
      })}
      {skipped.length > 0 && (
        <li className="skip">
          <span className="dot" aria-hidden="true">
            –
          </span>
          <div>
            <div className="st">
              {lang === 'mr'
                ? `${skipped.length} तपासण्या केल्या नाहीत`
                : `${skipped.length} ${skipped.length === 1 ? 'check' : 'checks'} not run`}
            </div>
            <div className="sd">
              {lang === 'mr'
                ? 'मागील तपासणी पूर्ण होईपर्यंत पुढील तपासण्या थांबल्या आहेत.'
                : 'Remaining checks wait until this is resolved.'}
            </div>
          </div>
        </li>
      )}
    </ol>
  )
}

export function SegmentedControl({
  options,
  value,
  onChange,
  layoutId = 'seg-pill'
}: {
  options: { value: string; label: string; count: number }[]
  value: string
  onChange: (val: string) => void
  layoutId?: string
}) {
  const reduced = useReducedMotion()
  return (
    <div className="seg" role="tablist">
      {options.map((opt) => {
        const active = opt.value === value
        return (
          <button
            key={opt.value}
            type="button"
            role="tab"
            aria-selected={active}
            className={`seg-btn${active ? ' on' : ''}`}
            onClick={() => onChange(opt.value)}
          >
            {active && (
              <motion.span
                layoutId={reduced ? undefined : layoutId}
                className="seg-pill"
                transition={spring}
              />
            )}
            <span>{opt.label}</span>
            {(!opt.value || opt.value === 'held') && <b>{opt.count}</b>}
          </button>
        )
      })}
    </div>
  )
}
