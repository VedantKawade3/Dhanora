// Server-side fallback for deployments without Poppler, ImageMagick and Tesseract binaries.
// The OCR worker receives local language files as bytes, never a download URL.
import sharp from 'sharp'
import { PDFiumLibrary } from '@hyzyla/pdfium'
import { createWorker } from 'tesseract.js'
import { copyFile } from 'node:fs/promises'
import { join } from 'node:path'
import { size } from './page-model.mjs'

async function renderPdf(bytes) {
  const library = await PDFiumLibrary.init()
  let doc
  try {
    doc = await library.loadDocument(bytes)
    const page = doc.getPage(0)
    const { originalWidth, originalHeight } = page.getOriginalSize()
    const scale = 1800 / Math.max(originalWidth, originalHeight)
    if (!Number.isFinite(scale) || scale <= 0 || Math.min(originalWidth, originalHeight) * scale < 1)
      throw new Error('Invalid page')
    const { data, width, height } = await page.render({ scale, colorSpace: 'RGBA' })
    const png = await sharp(data, { raw: { width, height, channels: 4 } })
      .removeAlpha()
      .png()
      .toBuffer()
    const lines = []
    for (const current of doc.pages()) {
      lines.push(current.getText())
      if (lines.length === 5) break
    }
    return { png, text: lines.join('\n').slice(0, 262144) }
  } finally {
    doc?.destroy()
    library.destroy()
  }
}

async function recognize(png, language, retry, folder) {
  const codes = [...new Set(language.split('+'))].filter((code) => ['eng', 'hin', 'mar'].includes(code))
  if (!codes.length) throw new Error('Unsupported OCR language')
  await Promise.all(
    codes.map((code) =>
      copyFile(
        /* turbopackIgnore: true */ join(
          process.cwd(),
          'node_modules',
          '@tesseract.js-data',
          code,
          '4.0.0_best_int',
          code + '.traineddata.gz'
        ),
        join(folder, code + '.traineddata.gz')
      )
    )
  )
  const worker = await createWorker(codes.join('+'), 1, {
    langPath: folder,
    cacheMethod: 'none',
    errorHandler: () => {}
  })
  let timer
  try {
    await worker.setParameters({ tessedit_pageseg_mode: retry ? '6' : '3' })
    const result = await Promise.race([
      worker.recognize(png),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error('OCR timed out')), 15000)
      })
    ])
    return result.data.text.slice(0, 262144)
  } finally {
    clearTimeout(timer)
    await worker.terminate()
  }
}

export async function portablePage(bytes, mime, language, folder) {
  const { png, text } =
    mime === 'application/pdf'
      ? await renderPdf(bytes)
      : {
          png: await sharp(bytes, { limitInputPixels: 40000000 })
            .autoOrient()
            .resize(1800, 1800, { fit: 'inside', withoutEnlargement: true })
            .flatten({ background: 'white' })
            .png()
            .toBuffer()
        }
  const gray = await sharp(png).resize(size, size, { fit: 'fill' }).greyscale().raw().toBuffer()
  const embedded = Boolean(text?.trim())
  return {
    png,
    gray,
    adapter: embedded ? 'pdf_text' : 'ocr',
    text: embedded ? text : await recognize(png, language, false, folder),
    async retry(angle) {
      const corrected = await sharp(png)
        .rotate(-angle, { background: 'white' })
        .greyscale()
        .normalize()
        .png()
        .toBuffer()
      return recognize(corrected, language, true, folder)
    }
  }
}
