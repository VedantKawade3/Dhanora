export function BrandLogo({ size = 21 }: { size?: number }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
      <svg width="30" height="26" viewBox="0 0 30 26" aria-hidden="true">
        <defs>
          <linearGradient id="dhanora-lg" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#14A174" />
            <stop offset="1" stopColor="#0B7A57" />
          </linearGradient>
        </defs>
        <rect x="0" y="0" width="30" height="26" rx="8" fill="url(#dhanora-lg)" />
        <path
          d="M4 15.5h5l2.4-5 3.6 9 2.6-6.2 1.6 2.2H26"
          fill="none"
          stroke="#fff"
          strokeWidth="2.1"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
      <span style={{ fontSize: size, fontWeight: 660, fontStretch: '112%', letterSpacing: '-.025em' }}>
        Dhanora
      </span>
    </div>
  )
}

export const IconHome = () => (
  <svg className="i" viewBox="0 0 24 24" aria-hidden="true">
    <path d="M3.5 10.2 12 3.5l8.5 6.7V19a1.5 1.5 0 0 1-1.5 1.5h-4.2v-6h-5.6v6H5A1.5 1.5 0 0 1 3.5 19z" />
  </svg>
)

export const IconBills = () => (
  <svg className="i" viewBox="0 0 24 24" aria-hidden="true">
    <path d="M7 3.5h7l4.5 4.5v11.5a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1v-15a1 1 0 0 1 1-1z" />
    <path d="M14 3.5V8h4.5M9 12.5h6M9 16h4" />
  </svg>
)

export const IconQueue = () => (
  <svg className="i" viewBox="0 0 24 24" aria-hidden="true">
    <path d="M3.5 13.5h4.8l1.6 2.5h4.2l1.6-2.5h4.8" />
    <path d="M5.6 5h12.8l2.1 8.5v5a1.5 1.5 0 0 1-1.5 1.5H5a1.5 1.5 0 0 1-1.5-1.5v-5z" />
  </svg>
)

export const IconSuppliers = () => (
  <svg className="i" viewBox="0 0 24 24" aria-hidden="true">
    <path d="M4 9.5 5.6 4h12.8L20 9.5" />
    <path d="M4 9.5a2.7 2.7 0 0 0 5.3 0 2.7 2.7 0 0 0 5.4 0 2.7 2.7 0 0 0 5.3 0" />
    <path d="M5 12v8h14v-8M10 20v-5h4v5" />
  </svg>
)

export const IconBudget = () => (
  <svg className="i" viewBox="0 0 24 24" aria-hidden="true">
    <path d="M4 16.5a8 8 0 1 1 16 0" />
    <path d="m12 16.5 3.6-4.6" />
    <circle cx="12" cy="16.5" r="1.2" />
  </svg>
)

export const IconSettings = () => (
  <svg className="i" viewBox="0 0 24 24" aria-hidden="true">
    <path d="M4 8h16M4 16h16" />
    <circle cx="9" cy="8" r="2.2" fill="#fff" />
    <circle cx="15" cy="16" r="2.2" fill="#fff" />
  </svg>
)

export const IconSignOut = () => (
  <svg className="i" viewBox="0 0 24 24" aria-hidden="true">
    <path d="M14.5 4H18a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-3.5" />
    <path d="m10 8-4 4 4 4M6 12h10" />
  </svg>
)

export const IconPlus = () => (
  <svg className="i" viewBox="0 0 24 24" aria-hidden="true">
    <path d="M12 5v14M5 12h14" />
  </svg>
)

export const IconSearch = () => (
  <svg className="i" viewBox="0 0 24 24" aria-hidden="true">
    <circle cx="11" cy="11" r="6.5" />
    <path d="m20 20-4.2-4.2" />
  </svg>
)

export const IconRefresh = () => (
  <svg className="i" viewBox="0 0 24 24" aria-hidden="true">
    <path d="M19.5 12a7.5 7.5 0 1 1-2.2-5.3" />
    <path d="M19.5 4.5V9H15" />
  </svg>
)

export const IconChevronRight = () => (
  <svg className="i" viewBox="0 0 24 24" aria-hidden="true">
    <path d="m9.5 6 6 6-6 6" />
  </svg>
)

export const IconClose = () => (
  <svg className="i" viewBox="0 0 24 24" aria-hidden="true">
    <path d="M7 7l10 10M17 7 7 17" />
  </svg>
)

export const IconCheck = () => (
  <svg className="i" viewBox="0 0 24 24" aria-hidden="true">
    <path d="m5 12.5 4.5 4.5L19 7.5" />
  </svg>
)

export const IconPause = () => (
  <svg className="i" viewBox="0 0 24 24" aria-hidden="true">
    <path d="M9.5 7v10M14.5 7v10" />
  </svg>
)

export const IconKey = () => (
  <svg className="i" viewBox="0 0 24 24" aria-hidden="true">
    <circle cx="8" cy="15" r="4" />
    <path d="m11 12 8.5-8.5M16 7l2.5 2.5M14 9l2 2" />
  </svg>
)

export const IconShield = () => (
  <svg className="i" viewBox="0 0 24 24" aria-hidden="true">
    <path d="M12 3.5 19 6v5.5c0 4.3-3 7.6-7 9-4-1.4-7-4.7-7-9V6z" />
    <path d="m9 12 2.2 2.2L15.5 10" />
  </svg>
)

export const IconDownload = () => (
  <svg className="i" viewBox="0 0 24 24" aria-hidden="true">
    <path d="M12 4.5v10m0 0-4-4m4 4 4-4M5 18.5h14" />
  </svg>
)

export const IconUpload = () => (
  <svg className="i" viewBox="0 0 24 24" aria-hidden="true">
    <path d="M12 15V5m0 0-4 4m4-4 4 4M5 18.5h14" />
  </svg>
)

export const IconClock = () => (
  <svg className="i" viewBox="0 0 24 24" aria-hidden="true">
    <circle cx="12" cy="12" r="8.5" />
    <path d="M12 7.5v4.8l3.2 1.8" />
  </svg>
)

export const IconCopy = () => (
  <svg className="i" viewBox="0 0 24 24" aria-hidden="true">
    <rect x="9" y="9" width="10" height="10" rx="2" />
    <path d="M5 15V7a2 2 0 0 1 2-2h8" />
  </svg>
)
