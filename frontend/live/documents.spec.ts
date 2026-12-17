import { expect, test } from '@playwright/test'
import { tinyPdf } from '../e2e/helpers'
import { login, workspace } from './helpers'

test.beforeEach(async ({ page }) => {
  await login(page)
  await page.goto(workspace())
  await expect(page.getByTestId('documents-table')).toBeVisible()
})

test('search, status filter and sort narrow the list', async ({ page }) => {
  await page.getByTestId('document-search').fill('timber')
  await expect(page.getByTestId('document-row')).toHaveCount(1)
  await page.getByTestId('document-search').fill('')
  await page.getByRole('button', { name: /^Failed/ }).click()
  await expect(page.getByTestId('document-row')).toHaveCount(0)
  await page.getByRole('button', { name: /^All/ }).click()
  await expect(page.getByTestId('document-row')).toHaveCount(3)
})
test('uploads a batch: accepted, duplicate and invalid files each get their own outcome', async ({ page }) => {
  const pdf = tinyPdf('Upload test')
  await page.getByTestId('file-input').setInputFiles([
    { name: 'new_invoice.pdf', mimeType: 'application/pdf', buffer: pdf },
    { name: 'same_bytes_again.pdf', mimeType: 'application/pdf', buffer: pdf },
    { name: 'renamed_text.pdf', mimeType: 'application/pdf', buffer: Buffer.from('plain text, not a PDF') },
  ])
  const tray = page.getByTestId('upload-tray')
  await expect(tray.getByText('Not a PDF, PNG or JPEG', { exact: false })).toBeVisible()
  await expect(tray.getByText(/already in this workspace as new_invoice\.pdf/)).toBeVisible()
  const row = page.getByTestId('document-row').filter({ hasText: 'new_invoice.pdf' })
  await expect(row).toBeVisible()
  // The pipeline moves the new document to Ready without a reload.
  await expect(row.getByText('Ready')).toBeVisible({ timeout: 20_000 })
})

test('a damaged PDF fails at extraction and can be retried', async ({ page }) => {
  const broken = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.from('truncated garbage without objects')])
  await page.getByTestId('file-input').setInputFiles([{ name: 'damaged_scan.pdf', mimeType: 'application/pdf', buffer: broken }])
  const row = page.getByTestId('document-row').filter({ hasText: 'damaged_scan.pdf' })
  await expect(row.getByText('Failed')).toBeVisible({ timeout: 20_000 })
  await row.getByRole('link', { name: 'damaged_scan.pdf' }).click()
  await expect(page.getByTestId('pipeline-status')).toBeVisible()
  await expect(page.getByTestId('retry-pipeline')).toBeVisible()
  const retried = page.waitForResponse(r => r.url().endsWith('/retry'))
  await page.getByTestId('retry-pipeline').click()
  expect((await retried).status()).toBe(202)
  await expect(page.getByTestId('retry-pipeline')).toBeEnabled({ timeout: 30_000 })
})

test('a full processing queue is reported without losing the files', async ({ page }) => {
  // One atomic request exceeds the isolated project's 18 pending jobs.
  const admission = page.waitForResponse(r => r.url().endsWith('/documents/upload'))
  await page.getByTestId('file-input').setInputFiles(Array.from({ length: 19 }, (_, i) => ({
    name: 'backlog_' + i + '.pdf', mimeType: 'application/pdf', buffer: tinyPdf('Backlog ' + i),
  })))
  expect((await admission).status()).toBe(429)
  const tray = page.getByTestId('upload-tray')
  await expect(tray.getByText(/processing queue is full/).first()).toBeVisible()
  await expect(tray.getByRole('button', { name: 'Retry next 10' })).toBeVisible()
  const retry = page.waitForResponse(r => r.url().endsWith('/documents/upload'))
  await tray.getByRole('button', { name: 'Retry next 10' }).click()
  expect((await retry).status()).toBe(202)
  await expect(tray.locator('[data-upload-status=failed]')).toHaveCount(9)
})
