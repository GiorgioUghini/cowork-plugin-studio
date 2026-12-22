import { Inflate, zipSync } from 'fflate'

export type Files = Record<string, Uint8Array>
type PackageKind = 'plugin' | 'open-plugin' | 'skill'

const MB = 1024 * 1024
const MAX_ENTRIES = 1024
const MAX_FILE = 12 * MB
const MAX_EXPANDED = 64 * MB
const MAX_ZIP = 72 * MB
const openManifests = ['.claude-plugin/plugin.json', '.plugin/plugin.json', '.cursor-plugin/plugin.json', 'plugin.json']
const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })

function requireValid(condition: unknown, message = 'Invalid or truncated ZIP archive.'): asserts condition {
  if (!condition) throw new Error(message)
}

function decode(bytes: Uint8Array, label: string): string {
  try {
    const value = utf8.decode(bytes)
    if (!value.includes('\0')) return value
  } catch {
    // A fatal decoder avoids silently replacing undecodable bytes.
  }
  throw new Error(`Unsupported encoding in ${label}. Use UTF-8 without null bytes.`)
}

function pathChecker() {
  const seen = new Set<string>()
  const folders = new Set<string>()
  return (path: string, folder = false) => {
    const valid = path.length <= 512 && path.split('/').every(part =>
      part.length > 0 && part.length <= 255 && !/[. ]$/.test(part) &&
      !/[\x00-\x1f\x7f\\:*?"<>|\u202a-\u202e\u2066-\u2069\ufeff\ud800-\udfff]/u.test(part) &&
      !/^(con|prn|aux|nul|com[1-9]|lpt[1-9]) *(?:\.|$)/i.test(part))
    requireValid(valid, `Unsafe or invalid file path: ${path.slice(0, 512)}`)

    const key = path.normalize().toLowerCase()
    requireValid(!seen.has(key) && (folder || !folders.has(key)), `Duplicate or conflicting path: ${path}`)
    for (let i = key.indexOf('/'); i !== -1; i = key.indexOf('/', i + 1)) {
      const prefix = key.slice(0, i)
      requireValid(!seen.has(prefix) || folders.has(prefix), `Conflicting file and folder: ${path}`)
      folders.add(prefix)
    }
    seen.add(key)
    if (folder) folders.add(key)
  }
}

export function checkCompanions(files: Files): void {
  const entries = Object.entries(files)
  requireValid(entries.length <= 20, 'Each skill supports at most 20 companion files.')
  const checkPath = pathChecker()
  let total = 0
  for (const [name, data] of entries) {
    checkPath(name)
    requireValid(!/^skill\.md(\/|$)/i.test(name), 'SKILL.md is reserved and cannot be a companion path.')
    requireValid(name.split('/').every(part => !part.startsWith('.') && /^[a-z0-9_!. -]+$/i.test(part)),
      `Invalid companion path: ${name}. Use letters, numbers, spaces, hyphens, underscores, dots and !; no hidden files or folders.`)
    requireValid(data.length <= 5 * MB, `Companion file ${name} exceeds 5 MB.`)
    total += data.length
  }
  requireValid(total <= 10 * MB, 'Companion files cannot exceed 10 MB in total per skill.')
}

function addSize(total: number, size: number, path: string) {
  requireValid(size <= MAX_FILE, `File ${path} exceeds 12 MB.`)
  requireValid(total + size <= MAX_EXPANDED, 'Archive exceeds 64 MB of uncompressed data.')
  return total + size
}

function normalizeName(name: string) {
  return name.replace(/^(?:\.\/)+/, '').replace(/(^|\/)skill\.md$/i, '$1SKILL.md')
}

// Inspect the central directory before inflating. fflate's convenience unzip API
// doesn't expose encryption flags or CRCs and can truncate to a forged size.
function readDirectory(bytes: Uint8Array) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length)
  const u16 = (at: number) => view.getUint16(at, true)
  const u32 = (at: number) => view.getUint32(at, true)
  const last = bytes.length - 22
  const first = Math.max(0, last - 65535)
  let end = last
  while (end >= first && (u32(end) !== 0x06054b50 || end + u16(end + 20) !== last)) end--
  requireValid(end >= first)
  const count = u16(end + 10)
  requireValid(!u32(end + 4) && count === u16(end + 8), 'Split ZIP archives are not supported.')
  requireValid(count <= MAX_ENTRIES, `Archive exceeds ${MAX_ENTRIES} entries.`)
  const start = u32(end + 16)
  requireValid(start + u32(end + 12) === end, 'Invalid ZIP directory or unsupported ZIP64 archive.')

  const checkPath = pathChecker()
  const entries = []
  const ranges: [number, number][] = []
  let total = 0
  let pos = start
  for (let i = 0; i < count; i++) {
    requireValid(pos + 46 <= end && u32(pos) === 0x02014b50)
    const flags = u16(pos + 8)
    const method = u16(pos + 10)
    const crc = u32(pos + 16)
    const compressed = u32(pos + 20)
    const size = u32(pos + 24)
    const nameLength = u16(pos + 28)
    const type = u32(pos + 38) >>> 28
    const local = u32(pos + 42)
    const next = pos + 46 + nameLength + u16(pos + 30) + u16(pos + 32)
    requireValid(next <= end && local + 30 <= start && u32(local) === 0x04034b50)
    const localFlags = u16(local + 6)
    requireValid(!((flags | localFlags) & 0x2041), 'Encrypted ZIP archives are not supported.')
    requireValid(method === 0 || method === 8, 'Unsupported ZIP compression. Use Store or Deflate.')
    requireValid(type === 0 || type === 4 || type === 8, 'Links and special files are not supported.')
    const data = local + 30 + nameLength + u16(local + 28)
    requireValid(data + compressed <= start && u16(local + 26) === nameLength && u16(local + 8) === method)
    ranges.push([local, data + compressed])
    // Streaming writers may set the data descriptor flag only on the local header.
    if (!(localFlags & 8)) {
      requireValid(u32(local + 14) === crc && u32(local + 18) === compressed && u32(local + 22) === size,
        'Conflicting ZIP checksums or sizes.')
    }
    const raw = bytes.subarray(pos + 46, pos + 46 + nameLength)
    requireValid(raw.every((byte, index) => byte === bytes[local + 30 + index]), 'Conflicting ZIP file names.')
    const name = normalizeName(decode(raw, 'ZIP file name'))
    pos = next
    if (!name && nameLength && !size) continue // Explicit ./ directory
    const folder = name.endsWith('/')
    checkPath(folder ? name.slice(0, -1) : name, folder)
    total = addSize(total, size, name)
    requireValid((method !== 0 || size === compressed) && (!folder || size === 0), `Invalid ZIP size for ${name}.`)
    if (folder || /(^|\/)(__MACOSX|\.DS_Store|\._[^/]*)(\/|$)/.test(name)) continue
    entries.push({ name, method, crc, size, payload: bytes.subarray(data, data + compressed) })
  }
  requireValid(pos === end)
  ranges.sort(([a], [b]) => a - b)
  for (let i = 1; i < ranges.length; i++) {
    requireValid(ranges[i - 1][1] <= ranges[i][0], 'Overlapping ZIP entries are not supported.')
  }
  return entries
}

const crcTable = Uint32Array.from({ length: 256 }, (_, value) => {
  for (let i = 0; i < 8; i++) value = (value >>> 1) ^ (value & 1 ? 0xedb88320 : 0)
  return value
})

function extract({ name, method, crc, size, payload }: ReturnType<typeof readDirectory>[number]) {
  let data: Uint8Array
  if (method === 0) {
    data = payload.slice()
  } else {
    // Small compressed chunks bound each inflate call even when the ZIP lies about size.
    data = new Uint8Array(size)
    let written = 0
    const stream = new Inflate(chunk => {
      requireValid(written + chunk.length <= size, `Expanded data exceeds the declared size for ${name}.`)
      data.set(chunk, written)
      written += chunk.length
    })
    try {
      let stalled = 0
      for (let i = 0; i < payload.length; i += 4096) {
        const before = written
        stream.push(payload.subarray(i, i + 4096), i + 4096 >= payload.length)
        // Stop a padded stream from buffering unconsumed input indefinitely.
        stalled = written === before ? stalled + 4096 : 0
        requireValid(stalled <= 128 * 1024, 'Too much compressed data without any output.')
      }
    } catch (error) {
      throw new Error(`Invalid compressed data for ${name}: ${error instanceof Error ? error.message : error}`)
    }
    requireValid(payload.length && written === size, `Invalid ZIP size for ${name}.`)
  }
  let sum = 0xffffffff
  for (const byte of data) sum = crcTable[(sum ^ byte) & 255] ^ (sum >>> 8)
  requireValid((~sum >>> 0) === crc, `Corrupt ZIP data for ${name} (checksum mismatch).`)
  return data
}

function detect(paths: Set<string>, prefix = ''): PackageKind | undefined {
  if (paths.has(prefix + 'manifest.json')) return 'plugin'
  if (openManifests.some(path => paths.has(prefix + path))) return 'open-plugin'
  if (paths.has(prefix + 'SKILL.md')) return 'skill'
}

export async function readArchive(file: File): Promise<{ kind: PackageKind; files: Files }> {
  const markdown = /\.md$/i.test(file.name)
  requireValid(markdown || /\.(zip|skill)$/i.test(file.name), 'Choose a .zip, .skill or .md file.')
  if (markdown) addSize(0, file.size, 'SKILL.md')
  else requireValid(file.size <= MAX_ZIP, 'Archive exceeds 72 MB.')
  const bytes = new Uint8Array(await file.arrayBuffer())
  if (markdown) {
    decode(bytes, 'SKILL.md')
    return { kind: 'skill', files: { 'SKILL.md': bytes } }
  }

  const entries = readDirectory(bytes)
  const paths = new Set(entries.map(entry => entry.name))
  let prefix = ''
  let kind = detect(paths)
  if (!kind && entries.length) {
    prefix = entries[0].name.split('/')[0] + '/'
    if (entries.every(entry => entry.name.startsWith(prefix))) kind = detect(paths, prefix)
  }
  requireValid(kind, 'No manifest.json, plugin.json or SKILL.md found at the archive root or in a single wrapper folder.')
  const files = Object.fromEntries(entries.map(entry => {
    const name = entry.name.slice(prefix.length)
    const data = extract(entry)
    if (/(^|\/)SKILL\.md$/.test(name) || name === 'manifest.json' || openManifests.includes(name) ||
      (kind === 'open-plugin' && (name === '.mcp.json' || name === 'mcp.json'))) decode(data, name)
    return [name, data]
  }))
  return { kind, files }
}

export function checkArchiveFiles(files: Files): void {
  const entries = Object.entries(files)
  requireValid(entries.length <= MAX_ENTRIES, `Archive exceeds ${MAX_ENTRIES} entries.`)
  const checkPath = pathChecker()
  let total = 0
  for (const [path, data] of entries) {
    const name = normalizeName(path)
    checkPath(name)
    total = addSize(total, data.length, name)
  }
}

export async function writeArchive(files: Files): Promise<Blob> {
  checkArchiveFiles(files)
  const normalized = Object.entries(files).map(([path, data]) => [normalizeName(path), data])
  return new Blob([zipSync(Object.fromEntries(normalized))], { type: 'application/zip' })
}
