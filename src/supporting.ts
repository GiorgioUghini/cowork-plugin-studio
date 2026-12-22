import { checkArchiveFiles, checkCompanions, type Files } from './archive.ts'
import { knowledgePath, readAgent } from './cowork.ts'
import { decode, encode, pathOf, safePath } from './files.ts'
import type { Project } from './model.ts'
import { packageFiles } from './packages.ts'

const keyOf = (path: string) => path.normalize().toLowerCase()
const reservedSkill = /(^|\/)skill\.md(\/|$)/i

function dedicatedPaths(project: Project) {
  const { manifest } = project
  const paths = new Set(['manifest.json'])
  const reserve = (file: string) => paths.add(keyOf(pathOf(file)))
  reserve(manifest.icons.color)
  reserve(manifest.icons.outline)
  for (const ref of manifest.copilotAgents?.declarativeAgents ?? []) reserve(ref.file)
  for (const connector of manifest.agentConnectors ?? []) {
    const file = connector.toolSource?.remoteMcpServer?.mcpToolDescription?.file
    if (file) reserve(file)
  }
  const { agent, path } = readAgent(project)
  for (const capability of agent?.capabilities ?? []) {
    if (capability.name !== 'EmbeddedKnowledge') continue
    for (const { file } of capability.files ?? []) reserve(knowledgePath(path, file))
  }
  return paths
}

export function supportingFiles(project: Project): Files {
  const files: Files = Object.assign(Object.create(null), project.files)
  for (const skill of project.skills) {
    for (const [name, bytes] of Object.entries(skill.files)) {
      files[`${skill.folder}/${name}`] = bytes
    }
  }
  const dedicated = dedicatedPaths(project)
  for (const path of Object.keys(files)) {
    if (reservedSkill.test(path) || dedicated.has(keyOf(path))) delete files[path]
  }
  return files
}

function changeFile(project: Project, path: string, operation: 'add' | 'replace' | 'remove', data?: Uint8Array): Project {
  if (!safePath(path)) throw new Error(`Unsafe or invalid file path: ${path}`)
  const key = keyOf(path)
  if (reservedSkill.test(path)) throw new Error('SKILL.md is reserved. Edit it in the skill editor.')
  for (const name of dedicatedPaths(project)) {
    if (key === name || operation !== 'remove' && (key.startsWith(name + '/') || name.startsWith(key + '/'))) {
      throw new Error(`This path conflicts with a reserved package file: ${name}`)
    }
  }

  const skill = Object.hasOwn(project.files, path) ? undefined : project.skills
    .filter(item => key.startsWith(keyOf(item.folder) + '/'))
    .sort((a, b) => b.folder.length - a.folder.length)[0]
  if (skill && !path.startsWith(skill.folder + '/')) throw new Error(`Use the exact skill folder: ${skill.folder}/`)
  const name = skill ? path.slice(skill.folder.length + 1) : path
  const source = skill?.files ?? project.files
  const exists = Object.hasOwn(source, name)
  if (operation === 'add' && exists) throw new Error(`File already exists: ${path}`)
  if (operation !== 'add' && !exists) throw new Error(`File not found: ${path}`)

  const files = data ? { ...source, [name]: data } : { ...source }
  if (!data) delete files[name]
  if (skill && data) checkCompanions(files)
  const next = skill
    ? { ...project, skills: project.skills.map(item => item === skill ? { ...item, files } : item) }
    : { ...project, files }
  if (data) checkArchiveFiles(packageFiles(next))
  return next
}

export function putSupportingFile(project: Project, path: string, data: Uint8Array, operation: 'add' | 'replace'): Project {
  return changeFile(project, path, operation, data)
}

export function removeSupportingFile(project: Project, path: string): Project {
  return changeFile(project, path, 'remove')
}

export function fileText(bytes: Uint8Array): string | undefined {
  try {
    const text = decode(bytes)
    if (!/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]/.test(text)) return text.replace(/\r\n?/g, '\n')
  } catch {
    // Invalid UTF-8 must not be silently replaced when the file is saved.
  }
}

export function encodeFileText(text: string, previous: Uint8Array): Uint8Array {
  const bom = previous[0] === 0xef && previous[1] === 0xbb && previous[2] === 0xbf
  const first = previous.findIndex(byte => byte === 10 || byte === 13)
  const newline = previous[first] === 13 ? previous[first + 1] === 10 ? '\r\n' : '\r' : '\n'
  return encode((bom ? '\ufeff' : '') + text.replace(/\r\n?|\n/g, newline))
}
