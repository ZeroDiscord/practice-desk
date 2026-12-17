import { expect, test } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import { IDS, signInAs, workspaceUrl } from './helpers'

test.beforeEach(async ({ page }) => {
  await signInAs(page, 'Asha Raman')
})

test('inspects an invoice: fields, line items, source highlight, paging, zoom and export', async ({ page }) => {
  await page.goto(`${workspaceUrl(IDS.juniper)}/${IDS.steelInvoice}`)
  await expect(page.getByTestId('page-count')).toHaveText(/of 2/)
  await expect(page.getByTestId('field-vendor')).toContainText(/\S/)
  await expect(page.getByTestId('line-items')).toBeVisible()
  await expect(page.getByTestId('reconciliation')).toBeVisible()

  // Selecting a field highlights its source on the original.
  await page.getByTestId('field-total').click()
  await expect(page.getByTestId('evidence-highlight').first()).toBeVisible()
  await expect(page.getByTestId('page-input')).toHaveValue('2')

  await page.getByRole('button', { name: 'Previous page' }).click()
  await expect(page.getByTestId('page-input')).toHaveValue('1')
  await page.getByRole('button', { name: 'Zoom in' }).click()
  await expect(page.getByTestId('zoom-level')).not.toHaveText('100%')
  await page.screenshot({ path: 'docs/screenshots/viewer-invoice.png' })

  const download = page.waitForEvent('download')
  await page.getByTestId('export-json').click()
  const file = await download
  expect(file.suggestedFilename()).toBe('steel_tax_invoice.extraction.json')
  const json = JSON.parse(await readFile(await file.path(), 'utf8'))
  expect(json.document_id).toBe(IDS.steelInvoice)
  expect(Array.isArray(json.pages)).toBe(true)
})

test('shows mismatches, missing values, handwriting and obscured text without inventing values', async ({ page }) => {
  await page.goto(`${workspaceUrl(IDS.juniper)}/${IDS.timberScan}`)
  const reconciliation = page.getByTestId('reconciliation')
  await expect(reconciliation.locator('[data-reconciled="false"]')).toHaveCount(1)
  await expect(page.getByTestId('reported-reconciliation')).toContainText('5,000.00')
  await expect(page.getByTestId('line-items')).toContainText('—')

  await page.getByRole('tab', { name: 'Text' }).click()
  await expect(page.getByTestId('page-method')).toHaveText('Text layer + OCR')
  await expect(page.getByTestId('ocr-note').first()).toContainText('Low confidence')
  await expect(page.getByTestId('transcription')).toContainText('excluded from fields and search')

  await page.getByTestId('warnings-tab').click()
  await expect(page.getByTestId('warning-crop')).toBeVisible()
  await page.screenshot({ path: 'docs/screenshots/viewer-warnings.png' })
})

test('deep link with a cited page and box opens the viewer at that evidence', async ({ page }) => {
  await page.goto(`${workspaceUrl(IDS.juniper)}/${IDS.steelInvoice}?page=2&bbox=0.6,0.5,0.9,0.56`)
  await expect(page.getByTestId('page-input')).toHaveValue('2')
  await expect(page.getByTestId('evidence-highlight').first()).toBeVisible()
})
