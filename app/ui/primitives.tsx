'use client'

import { useId } from 'react'
import { motion, useReducedMotion } from 'motion/react'
import {
  Budget,
  copy,
  Lang,
  rupeesPlain,
  SegmentState,
  checkTitlesEn,
  evidenceMr,
  formatNumberOnly,
  statuses
} from './copy'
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

// The mask stays fixed as the fill animates, so the divisions never change size.
export function BudgetMeter({ budget, lang }: { budget: Budget; lang: Lang }) {
  const id = useId()
  const reduced = useReducedMotion()
  const mr = lang === 'mr'
  const { spentPaise, reservedPaise, limitPaise } = budget
  const fraction = (value: number) => (limitPaise > 0 ? Math.min(1, Math.max(0, value / limitPaise)) : 0)
  const used = fraction(spentPaise + reservedPaise)
  const percentage = Math.round(used * 100)
  const amountLabel = rupeesPlain(spentPaise) + (mr ? ' दिले' : ' paid')
  const reservedLabel = reservedPaise ? ', ' + rupeesPlain(reservedPaise) + (mr ? ' राखीव' : ' reserved') : ''
  const limitLabel = rupeesPlain(limitPaise) + (mr ? ' मर्यादा' : ' limit')
  const transition = { duration: reduced ? 0 : 0.52, ease }
  const fill = (ratio: number, color: string) => (
    <motion.rect
      width="400"
      height="24"
      fill={color}
      style={{ originX: 0 }}
      initial={reduced ? false : { scaleX: 0 }}
      animate={{ scaleX: ratio }}
      transition={transition}
    />
  )
  return (
    <div className="meter">
      <div className="meter-heading">
        <b>{copy[lang].budget}</b>
        <span>
          {percentage}% {mr ? 'वापरले' : 'used'}
        </span>
      </div>
      <div
        role="meter"
        aria-label={copy[lang].budget}
        aria-valuenow={percentage}
        aria-valuetext={amountLabel + reservedLabel + ', ' + limitLabel}
        aria-valuemin={0}
        aria-valuemax={100}
      >
        <svg viewBox="0 0 400 24" preserveAspectRatio="none" aria-hidden="true">
          <defs>
            <pattern id={id + '-tick'} width="10" height="24" patternUnits="userSpaceOnUse">
              <rect width="7" height="24" rx="2.5" fill="white" />
            </pattern>
            <mask id={id}>
              <rect width="400" height="24" fill={'url(#' + id + '-tick)'} />
            </mask>
          </defs>
          <g mask={'url(#' + id + ')'}>
            <rect className="meter-track" width="400" height="24" fill="#fff5d9" />
            {reservedPaise > 0 && fill(used, '#995014')}
            {fill(fraction(spentPaise), 'currentColor')}
          </g>
        </svg>
        <motion.span
          aria-hidden="true"
          className="budget-point"
          initial={reduced ? false : { left: '0%' }}
          animate={{ left: used * 100 + '%' }}
          transition={transition}
        />
      </div>
      <div className="meter-labels">
        <span>
          <MoneyAmount paise={spentPaise} /> {mr ? copy[lang].paidShort : 'paid'}
        </span>
        <span>
          <MoneyAmount paise={limitPaise} /> {mr ? 'मर्यादा' : 'limit'}
        </span>
      </div>
      {reservedPaise > 0 && (
        <div className="reserved">
          {copy[lang].reserved} <MoneyAmount paise={reservedPaise} />
        </div>
      )}
    </div>
  )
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
              transition={{ duration: 0.18, delay: i * 0.035, ease }}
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
              transition={{ duration: 0.2, delay: i * 0.035, ease }}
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
  label,
  layoutId = 'seg-pill'
}: {
  options: { value: string; label: string; count: number }[]
  value: string
  onChange: (val: string) => void
  label: string
  layoutId?: string
}) {
  const reduced = useReducedMotion()
  return (
    <div className="seg" role="tablist" aria-label={label}>
      {options.map((opt) => {
        const active = opt.value === value
        return (
          <button
            key={opt.value}
            type="button"
            role="tab"
            aria-selected={active}
            tabIndex={active ? 0 : -1}
            onKeyDown={(event) => {
              const tabs = Array.from(event.currentTarget.parentElement!.querySelectorAll('button'))
              const index = tabs.indexOf(event.currentTarget)
              const next = {
                ArrowRight: (index + 1) % tabs.length,
                ArrowLeft: (index - 1 + tabs.length) % tabs.length,
                Home: 0,
                End: tabs.length - 1
              }[event.key]
              if (next === undefined) return
              event.preventDefault()
              tabs[next].focus()
              onChange(options[next].value)
            }}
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
