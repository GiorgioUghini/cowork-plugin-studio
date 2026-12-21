import assert from 'node:assert/strict'
import test from 'node:test'
import { strToU8, unzipSync, Zip, ZipDeflate, zipSync } from 'fflate'
import { checkCompanions, readArchive, writeArchive, type Files } from '../src/archive.ts'

const skill = strToU8('# Résumé')
const manifest = strToU8('{}')
const binary = new Uint8Array([0, 255, 128, 22])
const MB = 1024 * 1024

function archive(files: Files, name = 'example.zip') {
  return new File([zipSync(files)], name)
}

test('any standalone .md becomes the root skill without changing the bytes', async () => {
  const result = await readArchive(new File([skill], 'example.MD'))
  assert.deepEqual(result, { kind: 'skill', files: { 'SKILL.md': skill } })
  await assert.rejects(readArchive(new File([skill], 'example.txt')), /\.zip.*\.skill.*\.md/)
  await assert.rejects(readArchive(new File([binary], 'SKILL.md')), /UTF-8/)
})

test('unwraps a single folder, ignores macOS metadata and normalizes SKILL.md in a .skill', async () => {
  const result = await readArchive(archive({
    './demo/': new Uint8Array(),
    './demo/sKiLl.MD': skill,
    'demo/references/input.bin': binary,
    'demo/._SKILL.md': binary,
    '.DS_Store': binary,
    '__MACOSX/demo/._input.bin': binary,
  }, 'demo.SKILL'))
  assert.deepEqual(result, { kind: 'skill', files: { 'SKILL.md': skill, 'references/input.bin': binary } })
})

test('recognizes each open plugin layout and preserves the manifest path', async () => {
  for (const name of ['.claude-plugin/plugin.json', '.plugin/plugin.json', '.cursor-plugin/plugin.json', 'plugin.json']) {
    const direct = await readArchive(archive({ [name]: manifest }))
    assert.deepEqual(direct, { kind: 'open-plugin', files: { [name]: manifest } })
    const wrapped = await readArchive(archive({ [`demo/${name}`]: manifest, 'demo/skills/a/skill.md': skill }))
    assert.deepEqual(wrapped, { kind: 'open-plugin', files: { [name]: manifest, 'skills/a/SKILL.md': skill } })
  }
})

test('reads a wrapped plugin with a streaming ZIP data descriptor', async () => {
  const chunks: BlobPart[] = []
  const zip = new Zip((error, chunk) => {
    if (error) throw error
    chunks.push(chunk)
  })
  const entry = new ZipDeflate('sample/manifest.json')
  zip.add(entry)
  entry.push(manifest, true)
  zip.end()
  const result = await readArchive(new File(chunks, 'stream.zip'))
  assert.deepEqual(result, { kind: 'plugin', files: { 'manifest.json': manifest } })
})

test('writes plugin files at the root and round-trips 20 skills with 20 companions each', async () => {
  const files: Files = { 'manifest.json': manifest, 'color.png': binary }
  for (let i = 0; i < 20; i++) {
    files[`skills/a${i}/SKILL.md`] = skill
    for (let j = 0; j < 20; j++) files[`skills/a${i}/references/${j}.bin`] = binary
  }
  const blob = await writeArchive(files)
  assert.equal(blob.type, 'application/zip')
  const unpacked = unzipSync(new Uint8Array(await blob.arrayBuffer()))
  assert.deepEqual({ ...unpacked }, files)
  assert.deepEqual(await readArchive(new File([blob], 'plugin.zip')), { kind: 'plugin', files })
})

test('does not guess which unrelated or deeply nested folder to open', async () => {
  const layouts: Files[] = [{ 'one/two/SKILL.md': skill }, { 'one/SKILL.md': skill, 'two/SKILL.md': skill }]
  for (const files of layouts) {
    await assert.rejects(readArchive(archive(files)), /archive root/)
  }
  await assert.rejects(readArchive(new File([skill], 'invalid.zip')), /Invalid or truncated ZIP/)
})

test('rejects unsafe, conflicting and duplicate paths on import and export', async () => {
  for (const path of ['../file', '/name', 'C:/file', 'a\\b', 'a//b', 'a/../b', 'NUL.txt', 'name.', 'a?b']) {
    const files = { 'SKILL.md': skill, [path]: binary }
    await assert.rejects(readArchive(archive(files)), /invalid file path/)
    await assert.rejects(writeArchive(files), /invalid file path/)
  }
  for (const path of ['./SKILL.md', 'skill.MD', 'SKILL.md/other']) {
    const files = { 'SKILL.md': skill, [path]: skill }
    await assert.rejects(readArchive(archive(files)), /duplicate|conflict/i)
    await assert.rejects(writeArchive(files), /duplicate|conflict/i)
  }
})

test('rejects unsupported text encodings but does not decode binary assets', async () => {
  await assert.rejects(readArchive(archive({ 'manifest.json': binary })), /UTF-8/)
  await assert.rejects(readArchive(archive({ 'manifest.json': manifest, 'skills/a/skill.md': binary })), /UTF-8/)
  const data = zipSync({ 'SKILL.md': skill })
  const central = new DataView(data.buffer).getUint32(data.length - 6, true)
  data[30] = data[central + 46] = 255
  await assert.rejects(readArchive(new File([data], 'bad-name.zip')), /UTF-8/)
})

test('detects corrupt stored data, encrypted entries and symbolic links', async () => {
  const data = zipSync({ 'SKILL.md': skill }, { level: 0 })
  const central = new DataView(data.buffer).getUint32(data.length - 6, true)
  data[30 + 'SKILL.md'.length] ^= 1
  await assert.rejects(readArchive(new File([data], 'corrupt.zip')), /checksum/)
  data[6] |= 1
  data[central + 8] |= 1
  await assert.rejects(readArchive(new File([data], 'private.zip')), /Encrypted/)
  const link = zipSync({ 'SKILL.md': [skill, { attrs: 0xa1ff << 16 }] })
  await assert.rejects(readArchive(new File([link], 'link.zip')), /Links/)
})

test('bounds both declared sizes and actual inflate output', async () => {
  const data = zipSync({ 'SKILL.md': new Uint8Array(5 * MB).fill(65) })
  const view = new DataView(data.buffer)
  const central = view.getUint32(data.length - 6, true)
  for (const size of [20 * MB, 1024]) {
    view.setUint32(22, size, true)
    view.setUint32(central + 24, size, true)
    await assert.rejects(readArchive(new File([data], 'bad-size.zip')), size > MB ? /12 MB/ : /declared size/)
  }
})

test('limits cumulative expansion before extracting the first file', async () => {
  const files: Files = { 'manifest.json': manifest }
  for (let i = 0; i < 6; i++) files[`asset${i}`] = binary
  const data = zipSync(files)
  const view = new DataView(data.buffer)
  let central = view.getUint32(data.length - 6, true)
  for (let i = 0; i < 7; i++) {
    const local = view.getUint32(central + 42, true)
    view.setUint32(local + 22, 10 * MB, true)
    view.setUint32(central + 24, 10 * MB, true)
    central += 46 + view.getUint16(central + 28, true)
  }
  await assert.rejects(readArchive(new File([data], 'large.zip')), /64 MB/)
})

test('applies the companion naming rules to every segment', () => {
  checkCompanions({ 'references/Part 1!/a-b_c.txt': binary, 'scripts/tool.py': skill })
  for (const path of ['.hidden', 'ref/.hidden/a', './a', 'con', 'aux.bin', 'Lpt9/a', 'COM1.txt', 'a#b', 'a\0b', 'skill.MD', 'SKILL.md/a']) {
    assert.throws(() => checkCompanions({ [path]: binary }), /path|companion/i)
  }
})

test('enforces per-file, total and count limits independently per skill', () => {
  const full = new Uint8Array(5 * MB)
  const files: Files = { first: full, second: full }
  for (let i = 0; i < 18; i++) files[`file${i}`] = new Uint8Array()
  checkCompanions(files)
  assert.throws(() => checkCompanions({ ...files, extra: new Uint8Array() }), /20 companion/)
  assert.throws(() => checkCompanions({ ...files, file0: binary }), /10 MB/)
  assert.throws(() => checkCompanions({ file: new Uint8Array(5 * MB + 1) }), /5 MB/)
})
