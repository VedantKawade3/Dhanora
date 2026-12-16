import type { NextConfig } from 'next'

// The development indicator overlaps the fixed navigation on small screens.
const config: NextConfig = {
  devIndicators: false,
  serverExternalPackages: ['@hyzyla/pdfium', 'tesseract.js', 'sharp'],
  outputFileTracingIncludes: {
    '/api/v1/**': [
      './node_modules/@hyzyla/pdfium/dist/*.wasm',
      './node_modules/@tesseract.js-data/*/4.0.0_best_int/*.gz',
      './node_modules/tesseract.js/src/**/*',
      './node_modules/tesseract.js-core/*lstm*',
      './node_modules/wasm-feature-detect/**/*'
    ]
  }
}

export default config
