import { expect, type Page } from '@playwright/test'

export const IDS = {
  ledgerline: '7a2b3c40-0000-4000-8000-000000000001',
  juniper: '8c3d4e50-0000-4000-8000-000000000001',
  meridian: '8c3d4e50-0000-4000-8000-000000000002',
  cedar: '8c3d4e50-0000-4000-8000-000000000003',
  steelInvoice: '9d4e5f60-0000-4000-8000-000000000001',
  timberScan: '9d4e5f60-0000-4000-8000-000000000002',
}

export const workspaceUrl = (clientId: string, section = 'documents') => `/f/${IDS.ledgerline}/c/${clientId}/${section}`

/**
 * Signs in through the mock demo-account shortcut, which fills the form, so
 * no credential appears in test code.
 */
export async function signInAs(page: Page, name: 'Asha Raman' | 'Dev Malhotra' | 'Priya Nair' | 'Juniper Accounts Desk' | 'Owen Clarke') {
  await page.goto('/sign-in')
  await page.getByRole('button', { name: new RegExp(name) }).click()
  await page.getByRole('button', { name: 'Sign in', exact: true }).click()
  await expect(page).not.toHaveURL(/sign-in/)
}

/** A tiny but structurally valid one-page PDF. */
export function tinyPdf(label: string) {
  const content = `BT /F1 18 Tf 40 120 Td (${label}) Tj ET`
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ]
  let body = '%PDF-1.4\n'
  const offsets: number[] = []
  objects.forEach((obj, i) => {
    offsets.push(body.length)
    body += `${i + 1} 0 obj\n${obj}\nendobj\n`
  })
  const xref = body.length
  body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`
  for (const offset of offsets) body += `${String(offset).padStart(10, '0')} 00000 n \n`
  body += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`
  return Buffer.from(body, 'latin1')
}
