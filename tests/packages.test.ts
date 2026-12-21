import test from 'node:test'
import assert from 'node:assert/strict'
import { addSkills, buildProject, convertPlugin, importPlugin, packageFiles } from '../src/packages.ts'
import { changeSkill, decode, editJson, editSkill, encode, json, newManifest, newSkill, readSkill, setTools } from '../src/model.ts'

test('keep frontmatter metadata, YAML delimiters in the body and companion files when renaming', () => {
  const raw = '---\r\nname: before\r\ndescription: |\r\n  Use when needed\r\nmetadata:\r\n  owner: studio\r\n---\r\n## Test\r\n---\r\nBody'
  const files = { 'references/note.md': encode('note') }
  const renamed = changeSkill({ raw, folder: 'skills/before', files }, editSkill(raw, 'name', 'after'))
  const project = addSkills(buildProject(newManifest('Kit'), {}), [renamed, renamed])
  const archive = packageFiles(project)
  assert.equal(decode(archive['skills/after/references/note.md']), 'note')
  const copy = readSkill(decode(archive['skills/after-2/SKILL.md']))
  assert.equal(copy.name, 'after-2')
  assert.equal(copy.doc.getIn(['metadata', 'owner']), 'studio')
  assert.equal(copy.body, '## Test\r\n---\r\nBody')
})

test('invalid JSON edits cannot disconnect skill files or overwrite the last good manifest', () => {
  const project = addSkills(buildProject(newManifest('Original'), {}), [newSkill('notes')])
  project.page = { kind: 'settings' }
  const disconnected = editJson(project, json({ ...project.manifest, agentSkills: [] }))
  assert.match(disconnected.draft?.error ?? '', /explorer/)
  assert.deepEqual(disconnected.manifest, project.manifest)
  const updated = editJson(disconnected, json({ ...project.manifest, name: { short: 'Updated' } }))
  assert.equal(updated.manifest.name.short, 'Updated')
  assert.equal(updated.draft?.error, undefined)
})

test('round trips unedited extension fields, icons and shared tool files', () => {
  const m = newManifest('Shared')
  m.agentConnectors = ['one', 'two'].map(id => ({ id, displayName: id,
    toolSource: { remoteMcpServer: { mcpServerUrl: 'https://example.com', mcpToolDescription: { file: './tools/shared.json' } } },
  }))
  const files = {
    'manifest.json': encode(json({ ...m, localizationInfo: { defaultLanguageTag: 'en-US' } })),
    'color.png': new Uint8Array([0, 1, 2]), 'tools/shared.json': encode('{"tools":[]}'),
  }
  const project = importPlugin(files)
  const output = packageFiles(project)
  assert.deepEqual(JSON.parse(decode(output['manifest.json'])), JSON.parse(decode(files['manifest.json'])))
  assert.deepEqual(output['color.png'], files['color.png'])
  assert.deepEqual(output['tools/shared.json'], files['tools/shared.json'])
  const one = setTools(project, 0, undefined)
  assert.ok(one.files['tools/shared.json'])
  assert.equal(setTools(one, 1, undefined).files['tools/shared.json'], undefined)
})

test('convert supported open-plugin components without bundling headers, commands or environment values', () => {
  const source = {
    '.claude-plugin/plugin.json': encode('{"name":"Kit"}'),
    '.mcp.json': encode('{"mcpServers":{"docs":{"url":"https://example.org/mcp","headers":{"Custom":"private-header"}}}}'),
    'skills/writing/SKILL.md': encode(newSkill('writing', 'Draft prose').raw),
    'commands/test.md': encode('Not a Cowork component'),
  }
  const icons = { 'color.png': new Uint8Array([1]), 'outline.png': new Uint8Array([2]) }
  const project = convertPlugin(source, icons)
  assert.equal(project.skills.length, 1)
  assert.equal(project.manifest.agentConnectors?.[0].toolSource.remoteMcpServer.mcpServerUrl, 'https://example.org/mcp')
  assert.deepEqual(Object.keys(packageFiles(project)).sort(), ['color.png', 'manifest.json', 'outline.png', 'skills/writing/SKILL.md'])
  assert.doesNotMatch(json(project.manifest), /private-header/)
  assert.throws(() => convertPlugin({ ...source, '.mcp.json': encode('{"mcpServers":{"local":{"command":"example"}}}') }, icons), /HTTPS/)
})
