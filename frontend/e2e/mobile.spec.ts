import { expect, test } from '@playwright/test'
import { IDS, signInAs, workspaceUrl } from './helpers'

test('documents, viewer and chat work on a phone-sized screen', async ({ page }) => {
  await signInAs(page, 'Asha Raman')
  await page.goto(workspaceUrl(IDS.juniper))
  await expect(page.getByText('timber_handwritten_scan.pdf')).toBeVisible()
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
  expect(overflow).toBeLessThanOrEqual(1)
  await page.screenshot({ path: 'docs/screenshots/mobile-documents.png' })

  await page.goto(`${workspaceUrl(IDS.juniper)}/${IDS.timberScan}`)
  await page.getByRole('tab', { name: 'Extracted data' }).click()
  await expect(page.getByTestId('field-vendor')).toBeVisible()
  // Choosing a field on a phone brings the original back with the evidence highlighted.
  await page.getByTestId('field-total').click()
  await expect(page.getByTestId('evidence-highlight').first()).toBeVisible()

  await page.goto(workspaceUrl(IDS.cedar, 'ask'))
  await page.getByRole('button', { name: /deadline to notify a claim/ }).click()
  await expect(page.getByTestId('answer-text')).toBeVisible({ timeout: 15_000 })
  await expect(page.getByTestId('evidence-panel')).toHaveCount(0)
  await expect(page.getByTestId('answer-conflict')).toBeVisible()
  await page.screenshot({ path: 'docs/screenshots/mobile-ask.png', scale: 'css' })
  await page.getByTestId('citation').first().click()
  await expect(page.getByTestId('evidence-panel')).toBeVisible()
  await expect(page.getByTestId('evidence-panel').getByTestId('evidence-highlight').first()).toBeVisible({ timeout: 15_000 })
  // Let the sheet finish sliding in before capturing.
  await page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== 'running'))
  await page.screenshot({ path: 'docs/screenshots/mobile-evidence.png' })
})
