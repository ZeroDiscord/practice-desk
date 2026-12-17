import { expect, test } from '@playwright/test'
import { IDS, signInAs, workspaceUrl } from './helpers'

test.describe('authentication', () => {
  test('rejects wrong credentials with a clear message', async ({ page }) => {
    await page.goto('/sign-in')
    await page.getByLabel('Email').fill('asha@ledgerline.test')
    await page.getByLabel('Password').fill('definitely-wrong')
    await page.getByRole('button', { name: 'Sign in', exact: true }).click()
    await expect(page.getByText('Incorrect email or password.')).toBeVisible()
    await expect(page).toHaveURL(/sign-in/)
  })

  test('signs in, restores the session on reload, and signs out', async ({ page }) => {
    await signInAs(page, 'Asha Raman')
    await expect(page.getByTestId('documents-table')).toBeVisible()
    await page.reload()
    await expect(page.getByTestId('documents-table')).toBeVisible()
    await page.getByTestId('user-menu').click()
    await page.getByRole('menuitem', { name: 'Sign out' }).click()
    await expect(page).toHaveURL(/sign-in/)
    await page.goto(workspaceUrl(IDS.juniper))
    await expect(page).toHaveURL(/sign-in/)
  })

  test('sends a signed-out visitor to sign in and back to the requested page', async ({ page }) => {
    await page.goto(workspaceUrl(IDS.meridian))
    await expect(page).toHaveURL(/sign-in/)
    await page.getByRole('button', { name: /Asha Raman/ }).click()
    await page.getByRole('button', { name: 'Sign in', exact: true }).click()
    await expect(page).toHaveURL(new RegExp(IDS.meridian))
  })
})

test.describe('workspace access', () => {
  test('an accountant cannot open a client they are not assigned to', async ({ page }) => {
    await signInAs(page, 'Dev Malhotra')
    await page.goto(workspaceUrl(IDS.cedar))
    await expect(page.getByTestId('no-access')).toBeVisible()
    await expect(page.getByTestId('documents-table')).toHaveCount(0)
  })

  test('another practice cannot open this practice by URL', async ({ page }) => {
    await signInAs(page, 'Owen Clarke')
    await page.goto(workspaceUrl(IDS.juniper))
    await expect(page.getByText(/don't have access|not found/i).first()).toBeVisible()
    await expect(page.getByText('steel_tax_invoice.pdf')).toHaveCount(0)
  })

  test('an accountant with no assignments sees an explanation, not data', async ({ page }) => {
    await signInAs(page, 'Priya Nair')
    await expect(page.getByText('No client workspaces yet')).toBeVisible()
  })

  test('the owner sees members and assignments and can create a client', async ({ page }) => {
    await signInAs(page, 'Asha Raman')
    await page.goto(`/f/${IDS.ledgerline}/clients`)
    await expect(page.getByRole('heading', { name: 'Practice members' })).toBeVisible()
    await expect(page.getByText('dev@ledgerline.test')).toBeVisible()
    await page.getByRole('button', { name: 'New client' }).click()
    await page.getByLabel('Client name').fill('Willow Bay Traders')
    await page.getByRole('button', { name: 'Create client' }).click()
    await expect(page).toHaveURL(/\/documents$/)
    await expect(page.getByTestId('empty-dropzone')).toBeVisible()
  })

  test('adding a member who has no account explains what to do', async ({ page }) => {
    await signInAs(page, 'Asha Raman')
    await page.goto(`/f/${IDS.ledgerline}/clients`)
    await page.getByTestId('add-member').click()
    await page.getByLabel('Email').fill('nobody@example.test')
    await page.getByRole('button', { name: 'Add member' }).click()
    await expect(page.getByText(/No account uses this email yet/)).toBeVisible()
  })
})
