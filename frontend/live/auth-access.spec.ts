import { expect, test } from '@playwright/test'
import { ids, login, workspace } from './helpers'

test.describe('authentication', () => {
  test('rejects wrong credentials with a clear message', async ({ page }) => {
    await page.goto('/sign-in')
    await page.getByLabel('Email').fill('atlas.owner@example.com')
    await page.getByLabel('Password').fill('definitely-wrong')
    await page.getByRole('button', { name: 'Sign in', exact: true }).click()
    await expect(page.getByText('Incorrect email or password.')).toBeVisible()
    await expect(page).toHaveURL(/sign-in/)
  })

  test('signs in, restores the session on reload, and signs out', async ({ page }) => {
    await login(page, 'atlas.owner')
    await expect(page.getByTestId('documents-table')).toBeVisible()
    await page.reload()
    await expect(page.getByTestId('documents-table')).toBeVisible()
    await page.getByTestId('user-menu').click()
    await page.getByRole('menuitem', { name: 'Sign out' }).click()
    await expect(page).toHaveURL(/sign-in/)
    await page.goto(workspace())
    await expect(page).toHaveURL(/sign-in/)
  })

  test('sends a signed-out visitor to sign in and back to the requested page', async ({ page }) => {
    await page.goto(workspace('Meridian Venue Works'))
    await expect(page).toHaveURL(/sign-in/)
    await login(page, 'atlas.owner', workspace('Meridian Venue Works'))
    await expect(page).toHaveURL(new RegExp(ids['Meridian Venue Works']))
  })
})

test.describe('workspace access', () => {
  test('an accountant cannot open a client they are not assigned to', async ({ page }) => {
    await login(page, 'atlas.accountant')
    await page.goto(workspace('Meridian Venue Works'))
    await expect(page.getByTestId('no-access')).toBeVisible()
    await expect(page.getByTestId('documents-table')).toHaveCount(0)
  })

  test('another practice cannot open this practice by URL', async ({ page }) => {
    await login(page, 'birch.owner')
    await page.goto(workspace())
    await expect(page.getByText(/don't have access|not found/i).first()).toBeVisible()
    await expect(page.getByText('01_steel_tax_invoice.pdf')).toHaveCount(0)
  })

  test('an accountant with no assignments sees an explanation, not data', async ({ page }) => {
    await login(page, 'unassigned')
    await expect(page.getByText('No client workspaces yet')).toBeVisible()
  })

  test('the owner sees members and assignments and can create a client', async ({ page }) => {
    await login(page, 'atlas.owner')
    await page.goto(`/f/${ids.Atlas}/clients`)
    await expect(page.getByRole('heading', { name: 'Practice members' })).toBeVisible()
    await expect(page.getByText('atlas.accountant@example.com')).toBeVisible()
    await page.getByRole('button', { name: 'New client' }).click()
    await page.getByLabel('Client name').fill('Willow Bay ' + Date.now())
    await page.getByRole('button', { name: 'Create client' }).click()
    await expect(page).toHaveURL(/\/documents$/)
    await expect(page.getByTestId('empty-dropzone')).toBeVisible()
  })

  test('adding a member who has no account explains what to do', async ({ page }) => {
    await login(page, 'atlas.owner')
    await page.goto(`/f/${ids.Atlas}/clients`)
    await page.getByTestId('add-member').click()
    await page.getByLabel('Email').fill('nobody@example.com')
    await page.getByRole('button', { name: 'Add member' }).click()
    await expect(page.getByText(/No account uses this email yet/)).toBeVisible()
  })
})
