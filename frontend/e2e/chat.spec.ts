import { expect, test } from '@playwright/test'
import { IDS, signInAs, workspaceUrl } from './helpers'

test.beforeEach(async ({ page }) => {
  await signInAs(page, 'Asha Raman')
})

test('answers with citations, opens the cited page and shows conflicting sources', async ({ page }) => {
  await page.goto(workspaceUrl(IDS.cedar, 'ask'))
  await expect(page.getByTestId('ask-intro')).toBeVisible()
  await page.getByRole('button', { name: /deadline to notify a claim/ }).click()

  const turn = page.getByTestId('chat-turn').last()
  await expect(turn.getByTestId('answer-text')).toBeVisible({ timeout: 15_000 })
  await expect(turn.getByTestId('answer-conflict')).toBeVisible()
  const answer = turn.getByTestId('answer-text')
  await expect(answer).toContainText('30 days')
  await expect(answer).not.toContainText('7-day')
  await turn.getByRole('button', { name: 'Show more' }).click()
  await expect(answer).toContainText('7-day')
  await turn.getByRole('button', { name: 'Show less' }).click()
  await expect(answer).not.toContainText('7-day')
  await turn.getByRole('button', { name: 'Compare passages' }).click()
  await expect(turn.getByTestId('conflict-sources')).toContainText('service credit')
  await turn.getByRole('button', { name: 'Hide passages' }).click()
  const citations = turn.getByTestId('citation')
  expect(await citations.count()).toBeGreaterThan(1)

  // The first citation opens automatically with the passage highlighted in context.
  const evidence = page.getByTestId('evidence-panel')
  await expect(evidence).toBeVisible()
  await expect(evidence.getByTestId('evidence-context').locator('mark')).toBeVisible()
  await expect(evidence.getByTestId('evidence-highlight').first()).toBeVisible({ timeout: 15_000 })
  await evidence.getByRole('button', { name: 'Show context' }).click()
  await expect(evidence.getByRole('button', { name: 'Hide context' })).toHaveAttribute('aria-expanded', 'true')
  const firstDoc = await evidence.getAttribute('data-document')

  // Picking a source from the other document switches the evidence.
  const different = turn.locator(`[data-testid="citation"]:not([data-document="${firstDoc}"])`).first()
  if (await different.count()) {
    await different.click()
    await expect(evidence).not.toHaveAttribute('data-document', firstDoc ?? '')
    await expect(evidence.getByTestId('evidence-highlight').first()).toBeVisible({ timeout: 15_000 })
  }
  await expect(evidence.getByTestId('open-in-viewer')).toHaveAttribute('href', /\?page=\d+/)
  await page.screenshot({ path: 'docs/screenshots/ask-conflict.png' })

  await page.getByRole('button', { name: 'Close evidence' }).click()
  await expect(evidence).toHaveCount(0)
  await citations.first().click()
  await expect(evidence).toBeVisible()

  // History survives a reload.
  await page.reload()
  await expect(page.getByTestId('chat-turn')).toHaveCount(1)
})

test('says when the documents do not contain the answer', async ({ page }) => {
  await page.goto(workspaceUrl(IDS.juniper, 'ask'))
  await page.getByTestId('question-input').fill('What is the favourite colour of the auditor?')
  await page.getByTestId('ask-submit').click()
  await expect(page.getByTestId('answer-not-found')).toBeVisible({ timeout: 15_000 })
})

test('scoping to one document limits the question to it', async ({ page }) => {
  await page.goto(`${workspaceUrl(IDS.juniper, 'ask')}?document=${IDS.timberScan}`)
  await page.getByTestId('question-input').fill('Who is the supplier and what is their GSTIN?')
  await page.keyboard.press('Enter')
  const turn = page.getByTestId('chat-turn').last()
  await expect(turn.getByTestId('turn-scope')).toContainText('timber_handwritten_scan.pdf')
  await expect(turn.getByTestId('answer-text')).toBeVisible({ timeout: 15_000 })
  for (const citation of await turn.getByTestId('citation').all()) {
    await expect(citation).toHaveAttribute('data-document', IDS.timberScan)
  }
})

test('switching client workspace starts from that workspace’s own conversation', async ({ page }) => {
  await page.goto(workspaceUrl(IDS.cedar, 'ask'))
  await page.getByTestId('question-input').fill('What payment terms apply?')
  await page.getByTestId('ask-submit').click()
  await expect(page.getByTestId('chat-turn')).toHaveCount(1, { timeout: 15_000 })

  await page.getByTestId('client-switcher').click()
  await page.getByRole('option', { name: /Juniper Transit/ }).click()
  await expect(page).toHaveURL(new RegExp(`${IDS.juniper}/ask`))
  await expect(page.getByTestId('ask-intro')).toBeVisible()
  await expect(page.getByTestId('chat-turn')).toHaveCount(0)
  await expect(page.getByTestId('evidence-panel')).toHaveCount(0)
})
