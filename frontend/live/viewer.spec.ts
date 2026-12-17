import { expect, test } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import { ids, login, workspace } from './helpers'

test.beforeEach(async ({ page }) => {
  await login(page)
})

test('inspects an invoice: fields, line items, source highlight, paging, zoom and export', async ({ page }) => {
  await page.goto(`${workspace()}/${ids['01_steel_tax_invoice.pdf']}`)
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

  const download = page.waitForEvent('download')
  await page.getByTestId('export-json').click()
  const file = await download
  expect(file.suggestedFilename()).toBe('01_steel_tax_invoice.extraction.json')
  const json = JSON.parse(await readFile(await file.path(), 'utf8'))
  expect(json.document_id).toBe(ids['01_steel_tax_invoice.pdf'])
  expect(Array.isArray(json.pages)).toBe(true)
})

test('shows the real discrepancy, missing values, OCR recovery and warning crops', async ({ page }) => {
  await page.goto(`${workspace()}/${ids['02_timber_handwritten_scan.pdf']}`)
  const reconciliation = page.getByTestId('reconciliation')
  await expect(reconciliation.locator('[data-reconciled="false"]')).toHaveCount(1)
  await expect(page.getByTestId('reported-reconciliation')).toContainText('75.00')
  await expect(page.getByTestId('line-items')).toContainText('—')

  await page.getByRole('tab', { name: 'Text' }).click()
  await expect(page.getByTestId('page-method').filter({ hasText: /OCR/ }).first()).toBeVisible()
  await expect(page.getByTestId('ocr-note').first()).toBeVisible()
  await expect(page.getByTestId('transcription')).toContainText('Recovered after')

  await page.getByTestId('warnings-tab').click()
  await expect(page.getByTestId('warning-crop').first()).toBeVisible()
})

test('deep link with a cited page and box opens the viewer at that evidence', async ({ page }) => {
  await page.goto(`${workspace()}/${ids['01_steel_tax_invoice.pdf']}?page=2&bbox=0.6,0.5,0.9,0.56`)
  await expect(page.getByTestId('page-input')).toHaveValue('2')
  await expect(page.getByTestId('evidence-highlight').first()).toBeVisible()
})
