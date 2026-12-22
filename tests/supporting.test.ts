import assert from 'node:assert/strict'
import test from 'node:test'
import type { Files } from '../src/archive.ts'
import { encode, json, newManifest, newSkill } from '../src/model.ts'
import { buildProject, importPlugin, packageFiles } from '../src/packages.ts'
import { encodeFileText, fileText, putSupportingFile, removeSupportingFile, supportingFiles } from '../src/supporting.ts'

const binary = new Uint8Array([0, 255, 128])
const note = 'library/notes/references/topic/note.md'
const config = 'library/notes/assets/config.json'
const asset = 'extras/blob.bin'

function fixture() {
  const manifest = {
    ...newManifest('Notebook'),
    icons: { color: './images/logo.png', outline: 'images/outline.png' },
    agentSkills: [{ folder: './library/notes' }, { folder: './skills/other' }],
    copilotAgents: { declarativeAgents: [{ id: 'agent', file: './agents/main.json' }] },
    agentConnectors: [{ id: 'docs', displayName: 'Docs', toolSource: {
      remoteMcpServer: { mcpServerUrl: 'https://example.com', mcpToolDescription: { file: './tools/docs.json' } },
    } }],
  }
  const agent = { version: 'v1.9', capabilities: [{ name: 'EmbeddedKnowledge', files: [{ file: './knowledge/ref.txt' }] }] }
  return importPlugin({
    'manifest.json': encode(json(manifest)),
    'images/logo.png': binary, 'images/outline.png': binary,
    'agents/main.json': encode(json(agent)), 'agents/knowledge/ref.txt': encode('attached'),
    'tools/docs.json': encode('[]'), 'tools/extra.json': encode('{}'),
    'library/notes/SKILL.md': encode(newSkill('notes').raw),
    'skills/other/SKILL.md': encode(newSkill('other').raw),
    'skills/other/data.bin': binary,
    [note]: encode('original'), [config]: encode('{}'), [asset]: binary,
  })
}

test('lists full paths and protects dedicated files, including agent-relative knowledge and missing references', () => {
  const project = fixture()
  const files = supportingFiles(project)
  assert.deepEqual(Object.keys(files).sort(), [note, config, asset, 'tools/extra.json', 'skills/other/data.bin'].sort())
  assert.equal(files[asset], binary)
  assert.equal(files[note], project.skills[0].files['references/topic/note.md'])
  for (const path of ['manifest.json', 'images/logo.png', 'images/outline.png', 'agents/main.json',
    'agents/knowledge/ref.txt', 'tools/docs.json', 'library/notes/SKILL.md']) {
    assert.throws(() => putSupportingFile(project, path.toUpperCase(), binary, 'add'), /reserved/)
    assert.throws(() => putSupportingFile(project, path, binary, 'replace'), /reserved/)
    assert.throws(() => removeSupportingFile(project, path), /reserved/)
  }
  delete project.files['tools/docs.json']
  assert.throws(() => putSupportingFile(project, 'tools/docs.json', binary, 'add'), /reserved/)
  assert.throws(() => putSupportingFile(project, 'tools/docs.json/nested', binary, 'add'), /reserved/)
})

test('edits companions and package files in place without changing siblings, navigation or original bytes', () => {
  const original = fixture()
  const before = packageFiles(original)
  const changed = putSupportingFile(original, note, encode('edited'), 'replace')
  assert.equal(changed.skills[1], original.skills[1])
  assert.equal(changed.files, original.files)
  assert.equal(fileText(changed.skills[0].files['references/topic/note.md']), 'edited')
  const inserted = putSupportingFile(changed, 'library/notes/assets/nested/data.json', encode('{'), 'add')
  const removed = removeSupportingFile(inserted, config)
  const replaced = putSupportingFile(removed, asset, encode('replacement'), 'replace')
  assert.equal(replaced.skills, removed.skills)
  const added = putSupportingFile(replaced, 'extras/readme.md', encode('readme'), 'add')
  const final = removeSupportingFile(added, 'tools/extra.json')
  assert.equal(final.page, original.page)
  assert.deepEqual(packageFiles(original), before)
  const expected: Files = {
    ...before, [note]: encode('edited'), [asset]: encode('replacement'),
    'library/notes/assets/nested/data.json': encode('{'), 'extras/readme.md': encode('readme'),
  }
  delete expected[config]
  delete expected['tools/extra.json']
  assert.deepEqual(packageFiles(final), expected)
  assert.deepEqual(supportingFiles(importPlugin(expected)), supportingFiles(final))
})

test('rejects unsafe, duplicate, case-aliased and conflicting paths instead of overwriting or misrouting', () => {
  const project = fixture()
  for (const path of [note, note.replace('note.md', 'Note.md'), asset, 'EXTRAS/Blob.bin', 'extras', `${asset}/child`, 'library/notes',
    'library/notes/references', 'library/notes/.hidden', 'Library/notes/new.md', 'SKILL.md', 'skills/other/skill.MD/new',
    'library/notes/../other', './file', '../file', 'a\\b', 'a//b', 'NUL.txt', 'name.']) {
    assert.throws(() => putSupportingFile(project, path, binary, 'add'), Error, path)
  }
  assert.throws(() => putSupportingFile(project, 'missing', binary, 'replace'), /not found/)
  assert.throws(() => removeSupportingFile(project, 'constructor'), /not found/)
  const added = putSupportingFile(project, '__proto__', binary, 'add')
  assert.equal(supportingFiles(added)['__proto__'], binary)
  assert.deepEqual(removeSupportingFile(added, '__proto__'), project)
})

test('checks skill and full export limits before accepting a change', () => {
  const project = fixture()
  const mb = 1024 * 1024
  assert.throws(() => putSupportingFile(project, note, new Uint8Array(5 * mb + 1), 'replace'), /5 MB/)
  assert.throws(() => putSupportingFile(project, asset, new Uint8Array(12 * mb + 1), 'replace'), /12 MB/)
  const full = buildProject(newManifest('Full'), Object.fromEntries(Array.from({ length: 1023 }, (_, i) => [`f${i}`, binary])))
  assert.throws(() => putSupportingFile(full, 'last', binary, 'add'), /1024 entries/)
})

test('edits UTF-8 without losing the BOM or newline style and declines binary and malformed data', () => {
  const previous = encode('\ufeffRésumé\r\nline 2\r\n')
  assert.equal(fileText(previous), 'Résumé\nline 2\n')
  assert.deepEqual(encodeFileText('Δ\nnew\r\n', previous), encode('\ufeffΔ\r\nnew\r\n'))
  assert.deepEqual(encodeFileText('a\r\nb', encode('old\n')), encode('a\nb'))
  assert.equal(fileText(new Uint8Array()), '')
  assert.equal(fileText(encode('text\0binary')), undefined)
  assert.equal(fileText(new Uint8Array([1, 2, 3])), undefined)
  assert.equal(fileText(new Uint8Array([0xc3, 0x28])), undefined)
})
