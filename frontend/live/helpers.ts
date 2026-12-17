import { expect, type Page } from '@playwright/test'

const password = process.env.DEMO_PASSWORD
if (!password || process.env.DESK_LIVE !== '1') throw Error('Run through integration.py')

export async function login(page: Page, user = 'atlas.owner', target = '/sign-in') {
  await page.goto(target)
  await expect(page.getByText('Mock API')).toHaveCount(0)
  await page.getByLabel('Email').fill(user + '@example.com')
  await page.getByLabel('Password').fill(password!)
  const session = page.waitForResponse(r => r.url().endsWith('/api/v1/auth/login'))
  await page.getByRole('button', { name: 'Sign in', exact: true }).click()
  const response = await session
  expect(response.status()).toBe(200)
  expect(response.fromServiceWorker()).toBe(false)
  await expect(page).not.toHaveURL(/sign-in/)
  await expect(page).toHaveURL(/\/f\//)
}

export const ids = JSON.parse(process.env.DESK_IDS!) as Record<string, string>
export const workspace = (client = 'Juniper Transit', section = 'documents') =>
  '/f/' + ids[client === 'Cedar Fulfilment' || client === 'OCR and Recovery' ? 'Birch' : 'Atlas'] +
  '/c/' + ids[client] + '/' + section
export const claim = 'What is the claim deadline for a delayed temperature-controlled shipment? Does the service notice state a different deadline, or does the agreement supply it?'

export async function ask(page: Page, question: string) {
  await page.getByTestId('question-input').fill(question)
  const result = page.waitForResponse(r => r.url().endsWith('/chat') && r.request().method() === 'POST')
  await page.getByTestId('ask-submit').click()
  expect((await result).status()).toBe(200)
  const turn = page.getByTestId('chat-turn').last()
  await expect(turn).toContainText(question)
  return turn
}
