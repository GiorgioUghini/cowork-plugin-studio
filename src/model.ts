import { isMap, parseDocument, stringify } from 'yaml'
import { z } from 'zod'
import { checkCompanions, type Files } from './archive.ts'

const text = z.string()
const serverSchema = z.looseObject({
  id: text,
  displayName: text,
  description: text.optional(),
  toolSource: z.looseObject({
    remoteMcpServer: z.looseObject({
      mcpServerUrl: text,
      authorization: z.looseObject({ type: text, referenceId: text.optional() }).optional(),
      mcpToolDescription: z.looseObject({ file: text }).optional(),
    }),
  }),
})
const manifestSchema = z.looseObject({
  manifestVersion: text,
  version: text,
  id: text,
  name: z.looseObject({ short: text, full: text.optional() }),
  description: z.looseObject({ short: text, full: text }),
  developer: z.looseObject({ name: text, websiteUrl: text, termsOfUseUrl: text, privacyUrl: text }),
  icons: z.looseObject({ color: text, outline: text }),
  accentColor: text,
  agentSkills: z.array(z.object({ folder: text })).optional(),
  agentConnectors: z.array(serverSchema).optional(),
  permissions: z.array(text).optional(),
  validDomains: z.array(text).optional(),
})

export type Connector = z.infer<typeof serverSchema>
export type Manifest = z.infer<typeof manifestSchema>
export type Page = { kind: 'settings' } | { kind: 'skill' | 'server'; index: number }
export type Skill = { raw: string; files: Files; folder: string }
export type Project = {
  key: string
  manifest: Manifest
  skills: Skill[]
  files: Files
  page: Page
  draft?: { text: string; error?: string }
}

export const encode = (value: string) => new TextEncoder().encode(value)
export const decode = (value: Uint8Array) => new TextDecoder('utf-8', { fatal: true }).decode(value)
export const json = (value: unknown) => JSON.stringify(value, null, 2) + '\n'
export const message = (error: unknown) => error instanceof Error ? error.message : String(error)
export const slug = (value: string) => value.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 64).replace(/^-|-$/g, '')
export const schemaUrl = (version: string) => `https://developer.microsoft.com/json-schemas/teams/v${version}/MicrosoftTeams.schema.json`
export const pathOf = (file: string) => file.replace(/^\.\//, '')
export const toolFile = (server: Connector) => server.toolSource.remoteMcpServer.mcpToolDescription?.file
export const validName = (name: string) => /^[a-z0-9]+(-[a-z0-9]+)*$/.test(name) && name.length <= 64

function parse<T>(schema: z.ZodType<T>, source: string): T {
  const result = schema.safeParse(JSON.parse(source))
  if (result.success) return result.data
  const issue = result.error.issues[0]
  throw new Error(`${issue.path.join('.') || 'JSON'}: ${issue.message}`)
}

export const parseManifest = (raw: string) => parse(manifestSchema, raw)

export function newManifest(name: string): Manifest {
  return {
    $schema: schemaUrl('1.29'),
    manifestVersion: '1.29', version: '1.0.0', id: crypto.randomUUID(),
    developer: {
      name: 'Your organization', websiteUrl: 'https://example.com',
      privacyUrl: 'https://example.com/privacy', termsOfUseUrl: 'https://example.com/terms',
    },
    name: { short: name },
    description: { short: `${name} for Copilot Cowork`, full: `Custom skills and tools for ${name}.` },
    icons: { color: 'color.png', outline: 'outline.png' }, accentColor: '#7568E8',
  }
}

export function newSkill(name: string, description = '', body = ''): Skill {
  return {
    folder: `skills/${name}`, files: {},
    raw: `---\n${stringify({ name, description }, { lineWidth: 0 })}---\n${body}`,
  }
}

export function readSkill(raw: string) {
  const match = /^---[ \t]*\r?\n([\s\S]*?)^---[ \t]*(?:\r?\n|$)/m.exec(raw)
  if (!match || match.index !== 0) throw new Error('Start SKILL.md with YAML between two --- lines.')
  const doc = parseDocument(match[1])
  if (doc.errors.length) throw new Error(doc.errors[0].message)
  if (!isMap(doc.contents)) throw new Error('Use a YAML mapping with name and description.')
  function field(key: string) {
    const value = doc.get(key) ?? ''
    if (typeof value !== 'string') throw new Error(`The YAML field “${key}” must be text.`)
    return value
  }
  const header = match[0]
  return { name: field('name'), description: field('description'), body: raw.slice(header.length), header, doc }
}

export function skillInfo(skill: Skill) {
  try {
    return { data: readSkill(skill.raw) }
  } catch (error) {
    return { error: message(error) }
  }
}

export function editSkill(raw: string, field: 'name' | 'description' | 'body', value: string) {
  const { header, body, doc } = readSkill(raw)
  if (field === 'body') return header + (header.endsWith('\n') ? '' : '\n') + value
  doc.set(field, value)
  return `---\n${doc.toString({ lineWidth: 0 })}---\n${body}`
}

export function changeSkill(skill: Skill, raw: string): Skill {
  const next = { ...skill, raw }
  const name = skillInfo(next).data?.name
  if (name && validName(name)) next.folder = skill.folder.slice(0, skill.folder.lastIndexOf('/') + 1) + name
  return next
}

export function withSkills(project: Project, skills: Skill[]): Project {
  const agentSkills = skills.length ? skills.map(s => ({ folder: `./${s.folder}` })) : undefined
  return { ...project, skills, manifest: { ...project.manifest, agentSkills } }
}

export function withServers(project: Project, servers: Connector[]): Project {
  return { ...project, manifest: { ...project.manifest, agentConnectors: servers.length ? servers : undefined } }
}

export function editJson(project: Project, source: string): Project {
  const { page, manifest, skills } = project
  const draft = { text: source }
  try {
    if (page.kind === 'server') {
      const server = parse(serverSchema, source)
      const servers = (manifest.agentConnectors ?? []).with(page.index, server)
      return { ...withServers(project, servers), draft }
    }
    const next = parseManifest(source)
    const refs = next.agentSkills ?? []
    if (refs.length !== skills.length || refs.some((ref, i) => pathOf(ref.folder) !== skills[i].folder)) {
      throw new Error('Skill folders follow SKILL.md. Add, rename or remove skills in the explorer.')
    }
    return { ...project, manifest: next, draft }
  } catch (error) {
    return { ...project, draft: { ...draft, error: message(error) } }
  }
}

export function setTools(project: Project, index: number, value?: string): Project {
  const servers = [...(project.manifest.agentConnectors ?? [])]
  const connector = servers[index]
  const remote = connector.toolSource.remoteMcpServer
  const files = { ...project.files }
  let file = toolFile(connector)
  if (!file) {
    const stem = slug(connector.id) || 'connector'
    file = `./tools/${stem}.json`
    for (let i = 2; Object.hasOwn(files, pathOf(file)); i++) file = `./tools/${stem}-${i}.json`
  }
  const path = pathOf(file)
  const valid = safePath(path) && /\.json$/i.test(path) && path.toLowerCase() !== 'manifest.json'
  if (value !== undefined && !valid) {
    throw new Error('Set a relative .json tool file path in Code view.')
  }
  if (value !== undefined) files[path] = encode(value)
  else if (valid && !servers.some((item, i) => index !== i && pathOf(toolFile(item) ?? '') === path)) delete files[path]
  const remoteMcpServer = { ...remote, mcpToolDescription: value === undefined ? undefined : { file } }
  servers[index] = { ...connector, toolSource: { ...connector.toolSource, remoteMcpServer } }
  return withServers({ ...project, files }, servers)
}

export function safePath(path: string) {
  return !/[\\:\0]/.test(path) && path.split('/').every(part => part && part !== '.' && part !== '..')
}

function isUrl(input: string, https = true) {
  if (!URL.canParse(input)) return false
  const { protocol, username, password } = new URL(input)
  return (protocol === 'https:' || !https && protocol === 'http:') && !username && !password
}

export type Issue = { page: Page; text: string }
export function issues(project: Project): Issue[] {
  const { manifest: m, skills, files, draft } = project
  const servers = m.agentConnectors ?? []
  const result: Issue[] = []
  const problem = (text: string, page: Page = { kind: 'settings' }) => result.push({ page, text })
  if (draft?.error) problem(draft.error, project.page)
  if (!skills.length && !servers.length) problem('Add at least one skill or MCP server.')
  if (!['1.28', '1.29'].includes(m.manifestVersion)) problem('Choose Microsoft 365 manifest version 1.28 or 1.29.')
  if (skills.length > 20 || servers.length > 10) problem('Use up to 20 skills and 10 MCP servers.')
  if (!m.name.short.trim() || m.name.short.length > 30 || (m.name.full?.length ?? 0) > 100) problem('Set a plugin name (1–30 characters) and an optional full name (up to 100).')
  if (!m.description.short.trim() || m.description.short.length > 80 || !m.description.full.trim() || m.description.full.length > 4000) problem('Provide short and full plugin descriptions (up to 80 and 4,000 characters).')
  if (!/^\d+\.\d+\.\d+(-[\w.-]+)?(\+[\w.-]+)?$/.test(m.version)) problem('Use a semantic plugin version, such as 1.0.0.')
  if (!z.uuid().safeParse(m.id).success) problem('Enter a valid plugin UUID.')
  if (!/^#[a-f0-9]{6}$/i.test(m.accentColor)) problem('Use a six-digit hex accent color.')
  if (m.permissions?.some(permission => !['identity', 'messageTeamMembers'].includes(permission))) problem('Unknown Microsoft 365 permission.')
  if ((m.validDomains?.length ?? 0) > 100) problem('Include up to 100 valid domains.')
  if (!m.developer.name.trim() || m.developer.name.length > 32) problem('Enter a developer name (1–32 characters).')
  if (![m.developer.websiteUrl, m.developer.privacyUrl, m.developer.termsOfUseUrl].every(url => isUrl(url, false))) problem('Enter valid developer website, privacy and terms URLs.')
  for (const [type, size] of [['color', 192], ['outline', 32]] as const) {
    const path = pathOf(m.icons[type])
    const png = Object.hasOwn(files, path) && files[path]
    if (!png || png.length < 24 || png[0] !== 137 || decodePngSize(png, 16) !== size || decodePngSize(png, 20) !== size)
      problem(`Choose a ${size} × ${size} PNG for the ${type} icon.`)
  }
  const names = new Set<string>()
  skills.forEach((skill, index) => {
    const page = { kind: 'skill', index } as const
    const { data, error } = skillInfo(skill)
    if (!data) return problem(`Skill ${index + 1}: ${error}`, page)
    const { name, description } = data
    if (!validName(name)) problem('Use a skill name of 1–64 lowercase letters, numbers and single hyphens.', page)
    else if (names.has(name)) problem(`Duplicate skill: ${name}.`, page)
    names.add(name)
    if (!description.trim() || description.length > 1024) problem(`${name}: enter a description (1–1,024 characters).`, page)
    if (skill.folder.split('/').at(-1) !== name || skill.folder.length > 254 || !safePath(skill.folder)) problem(`Invalid skill folder: ${skill.folder}.`, page)
    if (encode(skill.raw).length > 1048576) problem(`${name}: SKILL.md exceeds 1 MB.`, page)
    try { checkCompanions(skill.files) } catch (error) { problem(`${name}: ${message(error)}`, page) }
  })
  const ids = new Set<string>()
  servers.forEach((server, index) => {
    const page = { kind: 'server', index } as const
    const { authorization: auth, mcpServerUrl, mcpToolDescription } = server.toolSource.remoteMcpServer
    if (!server.id.trim() || server.id.length > 64 || ids.has(server.id)) problem('Each server needs a unique ID (1–64 characters).', page)
    ids.add(server.id)
    if (!server.displayName.trim() || server.displayName.length > 128 || (server.description?.length ?? 0) > 4000) problem('Set a server display name (1–128 characters) and limit the description to 4,000 characters.', page)
    if (!isUrl(mcpServerUrl)) problem(`${server.displayName}: enter a valid HTTPS endpoint.`, page)
    if (auth && !(auth.type === 'None' && auth.referenceId === undefined || auth.type === 'OAuthPluginVault' && auth.referenceId?.trim() && auth.referenceId.length <= 128))
      problem(`${server.displayName}: use automatic registration, no auth, or OAuth with a reference ID.`, page)
    if (!mcpToolDescription && m.manifestVersion === '1.28') problem('Manifest 1.28 requires a tool file. Add one or switch to 1.29.', page)
    if (mcpToolDescription) {
      const path = pathOf(mcpToolDescription.file)
      try {
        if (!safePath(path) || !Object.hasOwn(files, path)) throw new Error('Missing tool file')
        const data = JSON.parse(decode(files[path]))
        const tools = Array.isArray(data) ? data : data?.tools ?? data?.result?.tools
        if (Array.isArray(tools) && tools.some(t => typeof t?.name !== 'string' || !t.name.trim())) throw new Error('Enter a name for each tool')
      } catch (error) { problem(`${path}: ${message(error)}`, page) }
    }
  })
  return result
}

function decodePngSize(png: Uint8Array, offset: number) {
  return new DataView(png.buffer, png.byteOffset, png.byteLength).getUint32(offset)
}
