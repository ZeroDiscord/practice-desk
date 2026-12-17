import { expect, test } from '@playwright/test'
import { ask, claim, ids, login, workspace } from './helpers'

test('compares the real agreement and notice, highlights the source and restores history', async ({ page }) => {
  await login(page, 'birch.owner')
  await page.goto(workspace('Cedar Fulfilment', 'ask'))
  await expect(page.getByTestId('chat-turn').first()).toBeVisible()
  const count = await page.getByTestId('chat-turn').count()
  const turn = await ask(page, claim)
  await expect(turn.getByTestId('answer-text')).toContainText('14 calendar days')
  await expect(turn.getByTestId('answer-conflict')).toBeVisible()
  await turn.getByRole('button', {name: /Show more/}).click()
  await expect(turn.getByTestId('answer-text')).toContainText('receiving_log')
  const panel = page.getByTestId('evidence-panel')
  await expect(panel).toHaveAttribute('data-page', '13')
  await expect(panel.getByTestId('evidence-highlight').first()).toBeVisible()
  await turn.getByRole('button', { name: /service_notice/ }).click()
  await expect(panel).toHaveAttribute('data-page', '1')
  await expect(panel.getByTestId('evidence-highlight').first()).toBeVisible()
  await expect(panel.getByTestId('open-in-viewer')).toHaveAttribute('href', /page=1/)
  await page.getByRole('button', { name: 'Close evidence' }).click()
  await expect(panel).toHaveCount(0)
  await turn.getByRole('button', {name: 'Show less'}).click()
  await page.reload()
  await expect(page.getByTestId('chat-turn')).toHaveCount(count + 1)
})

test('unknown information produces an explicit non-answer', async ({ page }) => {
  await login(page)
  await page.goto(workspace('Juniper Transit', 'ask'))
  const turn = await ask(page, 'What is the fine for a lunar eclipse?')
  await expect(turn.getByTestId('answer-not-found')).toBeVisible()
})

test('a document-scoped search returns citations only from that document', async ({ page }) => {
  await login(page)
  const id = ids['02_timber_handwritten_scan.pdf']
  await page.goto(workspace('Juniper Transit', 'ask') + '?document=' + id)
  const turn = await ask(page, 'What GSTIN is listed for the timber supplier?')
  await expect(turn.getByTestId('turn-scope')).toContainText('timber_handwritten_scan.pdf')
  await expect(turn.getByTestId('citation').first()).toBeVisible()
  for (const source of await turn.getByTestId('citation').all()) {
    await expect(source).toHaveAttribute('data-document', id)
  }
})

test('switching clients replaces the history and closes active evidence', async ({ page }) => {
  await login(page)
  await page.goto(workspace('Juniper Transit', 'ask'))
  await ask(page, 'Who supplied our steel stock, timber and safety shoes?')
  await expect(page.getByTestId('evidence-panel')).toBeVisible()
  await page.getByTestId('client-switcher').click()
  await page.getByRole('option', { name: /Meridian Venue Works/ }).click()
  await expect(page).toHaveURL(new RegExp(ids['Meridian Venue Works'] + '/ask'))
  await expect(page.getByTestId('turns')).toContainText('manufacturer')
  await expect(page.getByTestId('turns')).not.toContainText('safety shoes')
  await expect(page.getByTestId('evidence-panel')).toHaveCount(0)
})
