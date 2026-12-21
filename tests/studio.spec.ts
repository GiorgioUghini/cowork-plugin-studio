import { readFile } from 'node:fs/promises'
import { expect, test, type Page } from '@playwright/test'
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate'

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const field = (page: Page, name: string) => page.getByRole('textbox', { name, exact: true })

async function replaceEditor(page: Page, name: string, content: string) {
  await field(page, name).click()
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.insertText(content)
}

async function getZip(page: Page) {
  const downloaded = page.waitForEvent('download', { timeout: 5000 })
  await button(page, 'Download ZIP').click()
  const file = await downloaded
  const buffer = await readFile(await file.path())
  return { buffer, name: file.suggestedFilename(), mimeType: 'application/zip' }
}

const raw = '---\nname: release-notes\ndescription: Summarize releases\nlicense: MIT\n---\n# Changes\n\nSort by **scope**.'

test.beforeEach(async ({ page }) => {
  await page.goto('/')
  await button(page, 'Skip tour').click()
  await expect(button(page, 'Visual')).toBeVisible()
})

test('visual and raw skill edits, preview, persistence, companion files and ZIP round trip', async ({ page }) => {
  await button(page, 'New plugin').click()
  await page.locator('dialog input').fill('Release desk')
  await button(page, 'Create plugin').click()
  await button(page, 'Download ZIP').click()
  await expect(page.getByRole('dialog')).toContainText('Add at least one skill')
  await button(page, 'Close').click()
  await button(page, 'Add skill').click()
  await field(page, 'Skill name').fill('announcements')
  await field(page, 'Description').fill('Use this: for new launches.')
  await replaceEditor(page, 'Instructions', '# Announce')
  await button(page, 'Code').click()
  await expect(field(page, 'SKILL.md')).toContainText('name: announcements')
  await expect(field(page, 'SKILL.md')).toContainText('# Announce')
  await replaceEditor(page, 'SKILL.md', raw)
  await button(page, 'Visual').click()
  await expect(field(page, 'Skill name')).toHaveValue('release-notes')
  await field(page, 'Description').fill('Write a release summary.')
  await button(page, 'Preview').click()
  await expect(page.getByRole('heading', { name: 'Changes' })).toBeVisible()
  await button(page, 'Attach files').click()
  await page.getByLabel('Add companion files').setInputFiles({ name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('Feature A') })
  await expect(page.getByRole('dialog')).toContainText('references/notes.txt')
  await button(page, 'Close').click()
  await expect(page.getByText('Saved in this browser')).toBeVisible()
  await page.reload()
  await expect(field(page, 'Description')).toHaveValue('Write a release summary.')
  const zip = await getZip(page)
  expect(zip.name).toEqual('release-desk.zip')
  const files = unzipSync(zip.buffer)
  expect(JSON.parse(strFromU8(files['manifest.json'])).agentSkills).toEqual([{ folder: './skills/release-notes' }])
  expect(strFromU8(files['skills/release-notes/SKILL.md'])).toContain('license: MIT')
  expect(strFromU8(files['skills/release-notes/references/notes.txt'])).toBe('Feature A')
  expect(Buffer.from(files['color.png']).readUInt32BE(16)).toBe(192)
  expect(Buffer.from(files['outline.png']).readUInt32BE(16)).toBe(32)
  await button(page, 'More actions').click()
  await button(page, 'Remove skill').click()
  await button(page, 'Remove').click()
  await expect(button(page, 'release-notes')).not.toBeVisible()
  await page.getByLabel('Import files').setInputFiles(zip)
  await button(page, 'release-notes').click()
  await expect(field(page, 'Description')).toHaveValue('Write a release summary.')
  await expect(button(page, 'Files (1)')).toBeVisible()
})

test('MCP authentication, tool flags, metadata, invalid JSON recovery and export', async ({ page }) => {
  await button(page, 'Add MCP server').click()
  await page.getByLabel('Display name').fill('Team docs')
  await page.getByLabel('Connector ID').fill('docs')
  await page.getByLabel('MCP server URL').fill('https://docs.example.org/mcp')
  await page.getByRole('radio', { name: /OAuth vault/ }).check()
  await page.getByLabel('OAuth reference ID').fill('registration-id')
  await button(page, 'Add tool').click()
  await page.getByLabel('Tool name').fill('find_docs')
  await page.getByLabel('Read-only').selectOption('true')
  await button(page, 'Code').click()
  const connector = field(page, 'JSON')
  await expect(connector).toContainText('OAuthPluginVault')
  await replaceEditor(page, 'JSON', '{')
  await expect(page.getByRole('alert')).toBeVisible()
  await button(page, 'Discard invalid edit').click()
  await expect(connector).toContainText('registration-id')
  await button(page, 'Plugin settings').click()
  await page.getByLabel('Plugin name').fill('Team kit')
  await button(page, 'Capabilities').click()
  await page.getByText('Read user identity').click()
  await button(page, 'Code').click()
  await expect(connector).toContainText('"Team kit"')
  const zip = await getZip(page)
  const files = unzipSync(zip.buffer)
  const manifest = JSON.parse(strFromU8(files['manifest.json']))
  expect(manifest.name.short).toBe('Team kit')
  expect(manifest.permissions).toEqual(['identity'])
  const server = manifest.agentConnectors.at(-1).toolSource.remoteMcpServer
  expect(server.authorization).toEqual({ type: 'OAuthPluginVault', referenceId: 'registration-id' })
  expect(JSON.parse(strFromU8(files[server.mcpToolDescription.file.slice(2)])).tools[0].annotations.readOnlyHint).toBe(true)
})

test('edit a connector reference, preserve preview ZIPs and explicitly convert to 1.29', async ({ page }) => {
  const zip = await getZip(page)
  const files = unzipSync(zip.buffer)
  const manifest = JSON.parse(strFromU8(files['manifest.json']))
  const reference = { id: 'existing-source', displayName: 'Existing source' }
  manifest.agentConnectors.unshift(reference)
  manifest.manifestVersion = 'devPreview'
  manifest.$schema = 'https://developer.microsoft.com/json-schemas/teams/vDevPreview/MicrosoftTeams.schema.json'
  manifest.packageName = 'com.example.productivity'
  files['manifest.json'] = strToU8(JSON.stringify(manifest))
  await page.getByLabel('Import files').setInputFiles({ ...zip, buffer: Buffer.from(zipSync(files)) })
  await button(page, 'Existing source').click()
  await expect(page.getByLabel('Connector source')).toHaveValue('reference')
  await expect(page.getByLabel('MCP server URL')).toHaveCount(0)
  await page.getByLabel('Display name').fill('Updated source')
  await button(page, 'Code').click()
  await expect(field(page, 'JSON')).not.toContainText('toolSource')
  const original = JSON.parse(strFromU8(unzipSync((await getZip(page)).buffer)['manifest.json']))
  expect(original).toEqual({ ...manifest, agentConnectors: [{ ...reference, displayName: 'Updated source' }, ...manifest.agentConnectors.slice(1)] })
  await button(page, 'Plugin settings').click()
  await page.getByLabel('Manifest version').selectOption('1.29')
  const converted = JSON.parse(strFromU8(unzipSync((await getZip(page)).buffer)['manifest.json']))
  expect(converted.manifestVersion).toBe('1.29')
  expect(converted.$schema).toContain('/v1.29/')
  expect(converted).not.toHaveProperty('packageName')
  expect(converted.agentConnectors).toEqual(original.agentConnectors)
  await button(page, 'Code').click()
  await replaceEditor(page, 'JSON', JSON.stringify({ ...converted, packageName: 'not.allowed' }))
  await button(page, 'Download ZIP').click()
  await expect(page.getByRole('dialog')).toContainText('packageName')
})

test('drop into an open plugin and import into a fresh one', async ({ page }) => {
  await page.evaluate(() => document.fonts.ready)
  const requests: string[] = []
  page.on('request', request => {
    if (request.url().startsWith('http')) requests.push(request.resourceType())
  })
  const dataTransfer = await page.evaluateHandle(text => {
    const transfer = new DataTransfer()
    transfer.items.add(new File([text], 'skill.md', { type: 'text/markdown' }))
    return transfer
  }, raw)
  await page.locator('main').dispatchEvent('drop', { dataTransfer })
  await expect(field(page, 'Skill name')).toHaveValue('release-notes')
  await expect(button(page, 'meeting-summary')).toBeVisible()
  await page.getByLabel('Import files').setInputFiles({ name: 'SKILL.md', mimeType: 'text/markdown', buffer: Buffer.from(raw) })
  await button(page, 'Start a new plugin').click()
  await expect(button(page, 'meeting-summary')).not.toBeVisible()
  await expect(button(page, 'release-notes')).toBeVisible()
  await button(page, 'Switch plugin').click()
  await page.getByText('Productivity Kit', { exact: true }).click()
  await expect(button(page, 'meeting-summary')).toBeVisible()
  await expect(button(page, 'release-notes')).toBeVisible()
  await field(page, 'Description').fill('Private notes for the team.')
  await getZip(page)
  expect(requests).toEqual([])
})

test('mobile explorer, wrapping and editor toolbar', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 })
  await button(page, 'Open explorer').click()
  await button(page, 'draft-email').click()
  await expect(field(page, 'Skill name')).toHaveValue('draft-email')
  await button(page, 'Bold').click()
  await expect(field(page, 'Instructions')).toContainText('**bold text**')
  await button(page, 'Undo').click()
  await expect(field(page, 'Instructions')).not.toContainText('**bold text**')
  await button(page, 'Code').click()
  expect(await page.locator('.cm-scroller').evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true)
  expect(await page.evaluate(() => document.body.scrollWidth)).toBe(375)
})
