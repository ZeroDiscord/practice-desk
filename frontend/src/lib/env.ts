function positiveNumber(value: string | undefined, fallback: number): number {
  const parsed = Number(value)
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback
}

const apiBaseUrl = (import.meta.env.VITE_API_BASE_URL || 'http://localhost:8000/api/v1').replace(
  /\/+$/,
  '',
)

export const env = {
  apiBaseUrl,
  /**
   * Mock mode needs BOTH the dev server (import.meta.env.DEV is statically `false`
   * in production builds, so the mock code is tree-shaken away) AND an explicit flag.
   */
  mocksEnabled: import.meta.env.DEV && import.meta.env.VITE_ENABLE_MOCKS === 'true',
  /** Mirrors the server: 12 MiB per file. */
  maxUploadBytes: positiveNumber(import.meta.env.VITE_MAX_UPLOAD_MB, 12) * 1024 * 1024,
  /** Mirrors the server: each workspace holds up to 50 PDFs plus 50 images. */
  maxPdfsPerWorkspace: positiveNumber(import.meta.env.VITE_MAX_PDFS_PER_WORKSPACE, 50),
  maxImagesPerWorkspace: positiveNumber(import.meta.env.VITE_MAX_IMAGES_PER_WORKSPACE, 50),
  /** The server accepts 1 to 50 files per request; larger drops are split. */
  maxFilesPerRequest: 50,
} as const

/** Leading bytes the server checks against the declared content type. */
export const FILE_SIGNATURES: Array<{ mime: string; bytes: number[] }> = [
  { mime: 'application/pdf', bytes: [0x25, 0x50, 0x44, 0x46, 0x2d] },
  { mime: 'image/png', bytes: [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] },
  { mime: 'image/jpeg', bytes: [0xff, 0xd8, 0xff] },
]

export const MAX_FILENAME_LENGTH = 200

export const ACCEPTED_UPLOAD_TYPES: Record<string, string[]> = {
  'application/pdf': ['.pdf'],
  'image/png': ['.png'],
  'image/jpeg': ['.jpg', '.jpeg'],
}

export function isPdfName(filename: string) {
  return filename.toLowerCase().endsWith('.pdf')
}

export const ACCEPT_ATTRIBUTE = '.pdf,.png,.jpg,.jpeg,application/pdf,image/png,image/jpeg'
