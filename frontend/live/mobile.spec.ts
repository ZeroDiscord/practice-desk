import { expect, test } from '@playwright/test'
import { ids, login, workspace, ask } from './helpers'

test('documents, viewer and chat work on a phone-sized screen', async ({ page }) => {
  await login(page)
  await page.goto(workspace())
  await expect(page.getByText('02_timber_handwritten_scan.pdf')).toBeVisible()
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
  expect(overflow).toBeLessThanOrEqual(1)

  await page.goto(`${workspace()}/${ids['02_timber_handwritten_scan.pdf']}`)
  await page.getByRole('tab', { name: 'Extracted data' }).click()
  await expect(page.getByTestId('field-vendor')).toBeVisible()
  // Choosing a field on a phone brings the original back with the evidence highlighted.
  await page.getByTestId('field-total').click()
  await expect(page.getByTestId('evidence-highlight').first()).toBeVisible()

  await page.goto(workspace('Juniper Transit', 'ask'))
  const turn = await ask(page, 'What GSTIN is listed for the timber supplier?')
  await expect(turn.getByTestId('answer-text')).toBeVisible()
  await expect(page.getByTestId('evidence-panel')).toHaveCount(0)
  await turn.getByTestId('citation').first().click()
  await expect(page.getByTestId('evidence-panel').getByTestId('evidence-highlight').first()).toBeVisible()
})
