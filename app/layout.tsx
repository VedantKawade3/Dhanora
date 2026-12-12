import type { Metadata } from 'next'
import './workspace.css'

export const metadata: Metadata = {
  title: 'Dhanora | Supplier payments',
  description: 'Checks supplier bills before you pay.'
}

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <head>
        <link
          rel="preload"
          href="/fonts/geist.woff2"
          as="font"
          type="font/woff2"
          crossOrigin="anonymous"
        />
      </head>
      <body>
        {children}
      </body>
    </html>
  )
}
