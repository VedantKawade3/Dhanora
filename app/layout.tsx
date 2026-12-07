import type { Metadata } from 'next'
import './workspace.css'

export const metadata: Metadata = {
  title: 'Dhanora | Supplier payments',
  description: 'Checks supplier bills before you pay.'
}

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return <html lang="en"><body>{children}</body></html>
}
