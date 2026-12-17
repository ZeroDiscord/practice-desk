// Allow 1 MiB of the 64 MiB body limit for multipart metadata and boundaries.
const MAX_BATCH_BYTES = 63 * 1024 * 1024
const MAX_FILES = 50

/** Files have already passed individual size and signature checks. */
export function* uploadBatches<T extends { upload: { size: number } }>(files: T[]) {
  let start = 0
  let bytes = 0
  for (const [i, { upload }] of files.entries()) {
    if (i > start && (i - start === MAX_FILES || bytes + upload.size > MAX_BATCH_BYTES)) {
      yield { start, chunk: files.slice(start, i) }
      start = i
      bytes = 0
    }
    bytes += upload.size
  }
  if (start < files.length) yield { start, chunk: files.slice(start) }
}
