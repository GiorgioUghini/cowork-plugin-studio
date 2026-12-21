import test from 'node:test'
import assert from 'node:assert/strict'
import { addSkills, buildProject, convertPlugin, importPlugin, packageFiles } from '../src/packages.ts'
import { changeSkill, changeVersion, decode, editJson, editSkill, encode, json, newManifest, newSkill, readSkill, schemaUrl, setTools, toolFile } from '../src/model.ts'
import { manifestIssues } from '../src/manifestValidation.ts'
import { agentIssues, matchesPreset, readAgent, setCapabilities, updateManifest } from '../src/cowork.ts'

test('create a separate agent without overwriting files and remove it when the last option is cleared', () => {
  const original = buildProject(newManifest('Inbox'), { 'declarativeAgent.json': encode('unrelated file') })
  const next = setCapabilities(original, [{ name: 'Email' }, { name: 'EmailActions' }])
  assert.deepEqual(manifestIssues(next.manifest), [])
  assert.deepEqual(agentIssues(next), [])
  assert.notEqual(readAgent(next).path, 'declarativeAgent.json')
  const renamed = updateManifest(next, { ...next.manifest, name: { short: 'New name' } })
  assert.equal(readAgent(renamed).agent?.name, 'New name')
  const cleared = setCapabilities(renamed, [])
  assert.deepEqual(cleared.files, original.files)
  assert.equal(cleared.manifest.copilotAgents, undefined)
})

test('preserve scoped capabilities, nested manifests and custom agent metadata on import and edits', () => {
  const path = 'agents/research.json'
  const ref = { id: 'my-agent', file: `./${path}` }
  const manifest = { ...newManifest('Kit'), copilotAgents: { declarativeAgents: [ref] } }
  const scoped = { name: 'WebSearch', sites: [{ url: 'https://example.com' }] }
  const agent = { version: 'v1.9', name: 'Research', description: 'Find data', instructions: 'Use the selected sites.', capabilities: [scoped] }
  const imported = importPlugin({ 'manifest.json': encode(json(manifest)), [path]: encode(json(agent)) })
  const next = setCapabilities(imported, [...readAgent(imported).agent!.capabilities!, { name: 'People' }])
  assert.deepEqual(agentIssues(next), [])
  assert.deepEqual(next.manifest.copilotAgents?.declarativeAgents, [ref])
  assert.deepEqual(JSON.parse(decode(packageFiles(next)[path])), { ...agent, capabilities: [scoped, { name: 'People' }] })
  const cleared = setCapabilities(next, [])
  assert.equal(readAgent(cleared).agent?.instructions, agent.instructions)
  assert.equal(readAgent(cleared).path, path)
})

test('validate the knowledge and scenario inputs and remove only detached knowledge files', () => {
  const empty = buildProject(newManifest('Demo'), { 'keep.txt': encode('other document') })
  const project = setCapabilities(empty, [{ name: 'EmbeddedKnowledge', files: [] }, { name: 'ScenarioModels' }])
  assert.equal(agentIssues(project).length, 2)
  const file = 'knowledge/data.txt'
  const attached = setCapabilities(project, [{ name: 'EmbeddedKnowledge', files: [{ file }] }])
  assert.match(agentIssues(attached)[0].text, /Missing embedded/)
  attached.files[file] = encode('knowledge')
  assert.deepEqual(agentIssues(attached), [])
  assert.deepEqual(setCapabilities(attached, []).files, empty.files)
})

test('recognize SharePoint SPFx endpoints without matching an unrelated server or a lookalike host', () => {
  const matches = (mcpServerUrl: string) => matchesPreset({ id: 'custom', displayName: 'SharePoint', toolSource: { remoteMcpServer: { mcpServerUrl } } }, 'shared_sharepoint')
  assert.ok(matches('https://example.sharepoint.com/_api/mcp/spfx?solutionId=test'))
  assert.ok(!matches('https://example.sharepoint.com/other/mcp'))
  assert.ok(!matches('https://example.sharepoint.com.invalid/_api/mcp/spfx'))
})

test('connector references round-trip without a synthesized endpoint or auth', () => {
  const reference = { id: 'source-a', displayName: 'Existing source' }
  const manifest = { ...newManifest('Reference'), agentConnectors: [reference] }
  const project = importPlugin({ 'manifest.json': encode(json(manifest)) })
  assert.deepEqual(manifestIssues(project.manifest), [])
  assert.equal(toolFile(reference), undefined)
  assert.throws(() => setTools(project, 0, '{}'), /remote MCP server/)
  const edited = editJson({ ...project, page: { kind: 'server', index: 0 } }, json({ ...reference, displayName: 'Updated' }))
  const exported = JSON.parse(decode(packageFiles(edited)['manifest.json']))
  assert.deepEqual(exported.agentConnectors, [{ ...reference, displayName: 'Updated' }])
  const broken = editJson({ ...project, page: { kind: 'server', index: 0 } }, json({ ...reference, toolSource: { remoteMcpServer: {} } }))
  assert.match(broken.draft?.error ?? '', /Connector 1.*mcpServerUrl.*text/)
})

test('preview conversion excludes only packageName and validates against the selected Microsoft schema', () => {
  const manifest = { ...newManifest('Preview'), manifestVersion: 'devPreview', $schema: schemaUrl('devPreview'),
    packageName: 'com.example.preview', agentConnectors: [{ id: 'lookup', displayName: 'Lookup' }] }
  const project = importPlugin({ 'manifest.json': encode(json(manifest)) })
  assert.deepEqual(manifestIssues(project.manifest), [])
  assert.match(manifestIssues({ ...project.manifest, manifestVersion: '1.29' })[0].text, /packageName.*1\.29/)
  const stable = changeVersion(project, '1.29')
  assert.deepEqual(manifestIssues(stable.manifest), [])
  assert.equal('packageName' in stable.manifest, false)
  assert.deepEqual(changeVersion(stable, 'devPreview').manifest, project.manifest)
  const extra = manifestIssues({ ...stable.manifest, unsupportedOption: true })
  assert.match(extra[0].text, /unsupportedOption.*Code/)
  const remote = { ...manifest.agentConnectors[0], toolSource: { remoteMcpServer: { mcpServerUrl: 'https://example.org/mcp' } } }
  const required = manifestIssues({ ...stable.manifest, manifestVersion: '1.28', agentConnectors: [remote] })
  assert.match(required[0].text, /mcpToolDescription/)
  assert.deepEqual(required[0].page, { kind: 'server', index: 0 })
})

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
  assert.equal(project.manifest.agentConnectors?.[0].toolSource?.remoteMcpServer?.mcpServerUrl, 'https://example.org/mcp')
  assert.deepEqual(Object.keys(packageFiles(project)).sort(), ['color.png', 'manifest.json', 'outline.png', 'skills/writing/SKILL.md'])
  assert.doesNotMatch(json(project.manifest), /private-header/)
  assert.throws(() => convertPlugin({ ...source, '.mcp.json': encode('{"mcpServers":{"local":{"command":"example"}}}') }, icons), /HTTPS/)
})
