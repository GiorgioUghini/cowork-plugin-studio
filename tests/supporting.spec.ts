import { readFile } from 'node:fs/promises'
import { expect, test, type Page } from '@playwright/test'
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate'

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })

async function exported(page: Page) {
  const pending = page.waitForEvent('download')
  await button(page, 'Download ZIP').click()
  return unzipSync(await readFile(await (await pending).path()))
}

async function edit(page: Page, name: string, value: string) {
  await page.getByRole('textbox', { name, exact: true }).click()
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.insertText(value)
}

test.beforeEach(async ({ page }) => {
  await page.goto('/')
  await button(page, 'Skip tour').click()
})

test('edit supporting files from the explorer, skill and package views without losing paths or binary data', async ({ page }) => {
  const files = await exported(page)
  const folder = 'skills/meeting-summary/'
  files[folder + 'notes.md'] = strToU8('# Source')
  files[folder + 'references/rules.json'] = strToU8('{"limit":1}')
  files['skills/draft-email/notes.md'] = strToU8('# Another skill')
  files['shared/readme.txt'] = strToU8('Old text')
  files['assets/sample.bin'] = new Uint8Array([0, 255, 12])
  await page.getByLabel('Import files').setInputFiles({
    name: 'supporting.zip', mimeType: 'application/zip', buffer: Buffer.from(zipSync(files)),
  })
  await expect(page.getByRole('button', { name: /Supporting files.*5/ })).toBeVisible()
  await button(page, 'meeting-summary').click()
  await button(page, 'Files (2)').click()
  await page.getByRole('dialog').getByText('notes.md', { exact: true }).click()
  await edit(page, 'notes.md', '# Revised')
  await button(page, 'Preview').click()
  await expect(page.getByRole('heading', { name: 'Revised' })).toBeVisible()
  await button(page, 'Code').click()
  await expect(page.getByRole('textbox', { name: 'notes.md' })).toContainText('# Revised')
  await button(page, 'rules.json').click()
  await edit(page, 'rules.json', '{')
  await expect(page.getByRole('alert')).toContainText('rules.json')
  await expect(page.getByText('Saved in this browser')).toBeVisible()
  await page.reload()
  await expect(page.getByRole('alert')).toContainText('rules.json')
  await button(page, 'Discard invalid edit').click()
  await expect(page.getByRole('textbox', { name: 'rules.json' })).toContainText('{"limit":1}')
  await edit(page, 'rules.json', '{"limit":2}')
  await button(page, 'Package files').click()
  await page.getByRole('dialog').getByText('shared/readme.txt', { exact: true }).click()
  await edit(page, 'readme.txt', 'New text')
  await button(page, 'sample.bin').click()
  await expect(page.getByText(/isn’t UTF-8 text/)).toBeVisible()
  const output = await exported(page)
  expect(Object.keys(output).sort()).toEqual(Object.keys(files).sort())
  expect(strFromU8(output[folder + 'references/rules.json'])).toBe('{"limit":2}')
  expect(strFromU8(output[folder + 'notes.md'])).toBe('# Revised')
  expect(strFromU8(output['shared/readme.txt'])).toBe('New text')
  expect(output['skills/draft-email/notes.md']).toEqual(files['skills/draft-email/notes.md'])
  expect(output['assets/sample.bin']).toEqual(files['assets/sample.bin'])
})

test('create, replace and remove a supporting file on mobile', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 })
  await button(page, 'Open explorer').click()
  await button(page, 'Add supporting file').click()
  await page.getByLabel('New file path').fill('manifest.json')
  await button(page, 'Create file').click()
  await expect(page.getByRole('alert')).toBeVisible()
  await page.getByLabel('New file path').fill('assets/notes.txt')
  await button(page, 'Create file').click()
  await edit(page, 'notes.txt', 'Notes')
  page.once('dialog', dialog => dialog.accept())
  await page.getByLabel('Replace file').setInputFiles({ name: 'updated.txt', mimeType: 'text/plain', buffer: Buffer.from('Replacement') })
  await expect(page.getByRole('textbox', { name: 'notes.txt' })).toContainText('Replacement')
  expect(strFromU8((await exported(page))['assets/notes.txt'])).toBe('Replacement')
  await button(page, 'More actions').click()
  await button(page, 'Remove file').click()
  await button(page, 'Remove').click()
  expect(await exported(page)).not.toHaveProperty(['assets/notes.txt'])
})
