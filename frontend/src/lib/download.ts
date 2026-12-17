export function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = filename
  anchor.rel = 'noopener'
  document.body.appendChild(anchor)
  anchor.click()
  anchor.remove()
  // Give the browser a moment to start the download before revoking.
  window.setTimeout(() => URL.revokeObjectURL(url), 1500)
}

/**
 * The API names exports after the document id; a name based on the original
 * file is easier to find in a downloads folder.
 */
export function exportFilename(documentFilename: string) {
  const stem = documentFilename.replace(/\.[^.]+$/, '').replace(/[\\/:*?"<>|]+/g, '_').trim() || 'document'
  return `${stem}.extraction.json`
}
