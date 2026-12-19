import type { NextConfig } from 'next'

// The browser and Android both call the Python API directly.
const config: NextConfig = {
  output: 'export',
  images: { unoptimized: true },
  devIndicators: false
}
export default config
