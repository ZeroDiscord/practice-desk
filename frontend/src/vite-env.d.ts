/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_API_BASE_URL?: string
  readonly VITE_PROXY_TARGET?: string
  readonly VITE_ENABLE_MOCKS?: string
  readonly VITE_MAX_UPLOAD_MB?: string
  readonly VITE_MAX_PDFS_PER_WORKSPACE?: string
  readonly VITE_MAX_IMAGES_PER_WORKSPACE?: string
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}
