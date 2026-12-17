import { expect, test, type Page } from '@playwright/test'
import { tinyPdf } from '../e2e/helpers'
import { ids, login } from './helpers'

test('ten people can submit one PDF at once and see indexing complete', async ({ browser, request }) => {
  test.setTimeout(150_000)
  const password = process.env.DEMO_PASSWORD
  const owner = await request.post('/api/v1/auth/login', {data: {email: 'atlas.owner@example.com', password}})
  expect(owner.ok()).toBe(true)
  const headers = {Authorization: 'Bearer ' + (await owner.json()).access_token}
  const firm = '/api/v1/firms/' + ids.Atlas
  const client = await request.post(firm + '/clients', {headers, data: {name: 'Burst ' + Date.now()}})
  expect(client.status()).toBe(201)
  const cid = (await client.json()).id
  const pages: Page[] = []
  try {
    for (let i = 0; i < 10; i++) {
      const user = 'reader' + i + '-' + Date.now()
      const email = user + '@example.com'
      const registration = await request.post('/api/v1/auth/register', {data: {email, password}})
      expect(registration.status()).toBe(201)
      const assignment = await request.post(firm + '/clients/' + cid + '/members', {
        headers, data: {email, role: 'accountant'},
      })
      expect(assignment.ok()).toBe(true)
      const page = await browser.newPage({baseURL: 'http://localhost:14173', serviceWorkers: 'block'})
      pages.push(page)
      await login(page, user)
      await expect(page.getByTestId('file-input')).toBeAttached()
    }
    const start = Date.now()
    const timings = await Promise.all(pages.map(async (page, i) => {
      const response = page.waitForResponse(r => r.url().endsWith('/documents/upload'))
      const name = 'submission-' + i + '.pdf'
      await page.getByTestId('file-input').setInputFiles([{
        name, mimeType: 'application/pdf', buffer: tinyPdf('Supplier: North Paper ' + i),
      }])
      expect((await response).status()).toBe(202)
      const acknowledged = Date.now() - start
      const row = page.getByTestId('document-row').filter({hasText: name})
      await expect(row.getByText('Ready')).toBeVisible({timeout: 60_000})
      return {acknowledged, ready: Date.now() - start}
    }))
    console.info('Ten browser sessions, elapsed milliseconds', JSON.stringify(timings))
    const docs = await request.get(firm + '/clients/' + cid + '/documents', {headers})
    expect(await docs.json()).toHaveLength(10)
  } finally {
    await Promise.all(pages.map(page => page.close()))
  }
})
