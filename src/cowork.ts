import { z } from 'zod'
import { decode, encode, json, message, pathOf, safePath } from './files.ts'
import { agentSchemaError } from './manifestValidation.ts'
import type { Connector, Issue, Manifest, Project } from './model.ts'

export const capabilities = [
  ['WebSearch', 'Search the web'],
  ['OneDriveAndSharePoint', 'Access OneDrive and SharePoint content'],
  ['Email', 'Search email'],
  ['TeamsMessages', 'Search Teams messages'],
  ['Meetings', 'Read meeting and calendar information'],
  ['People', 'Look up people and profiles'],
  ['GraphicArt', 'Generate images'],
  ['GraphConnectors', 'Search external knowledge through Graph connectors'],
  ['Dataverse', 'Search Dataverse knowledge sources'],
  ['EmailActions', 'Perform email actions'],
  ['MeetingActions', 'Perform meeting and calendar actions'],
  ['ScenarioModels', 'Use task-specific models'],
  ['EmbeddedKnowledge', 'Use files included in the agent package'],
  ['Fabric', 'Access Microsoft Fabric data'],
  ['CodeInterpreter', 'Execute code'],
] as const

export const presets = [
  ['shared_dataverse', 'Dataverse', 'Native in-process tools via com.microsoft.dataverse'],
  ['shared_dynamicsax', 'Dynamics 365 Finance & Operations'],
  ['shared_d365_sales', 'Dynamics 365 Sales'],
  ['shared_d365_cs', 'Dynamics 365 Customer Service'],
  ['shared_d365_cs_legacy', 'Dynamics 365 Customer Service (legacy)'],
  ['shared_d365_ci', 'Dynamics 365 Customer Insights'],
  ['shared_powerapps_appagents', 'Power Apps AppAgents'],
  ['shared_azure_devops', 'Azure DevOps'],
  ['shared_appiq', 'App IQ'],
  ['shared_sharepoint', 'SharePoint', 'Copilot Components / SPFx MCP, also recognized by URL'],
] as const

export function matchesPreset(connector: Connector, id: string) {
  if (connector.id === id) return true
  const endpoint = connector.toolSource?.remoteMcpServer?.mcpServerUrl
  if (id !== 'shared_sharepoint' || !endpoint || !URL.canParse(endpoint)) return false
  const url = new URL(endpoint)
  return url.protocol === 'https:' && url.hostname.endsWith('.sharepoint.com') && /^\/_api\/mcp\/spfx\/?$/i.test(url.pathname)
}

const capabilitySchema = z.looseObject({
  name: z.string(),
  files: z.array(z.looseObject({ file: z.string() })).optional(),
  models: z.array(z.looseObject({ id: z.string() })).optional(),
})
const agentSchema = z.looseObject({
  version: z.string(),
  capabilities: z.array(capabilitySchema).optional(),
})
export type Capability = z.infer<typeof capabilitySchema>
type Agent = z.infer<typeof agentSchema>
type AgentState = { path: string; source: string; agent?: Agent; error?: string }

function newAgent(manifest: Manifest): Agent {
  return {
    $schema: 'https://developer.microsoft.com/json-schemas/copilot/declarative-agent/v1.9/schema.json',
    version: 'v1.9',
    name: manifest.name.short,
    description: manifest.description.short,
    instructions: 'Help the user with their request using the available capabilities.',
  }
}

export function readAgent(project: Project): AgentState {
  const { manifest, files } = project
  const agents = manifest.copilotAgents
  const ref = agents?.declarativeAgents?.[0]
  if (!ref) {
    if (agents?.customEngineAgents) return { path: '', source: '', error: 'Custom engine agents cannot be combined with a declarative agent.' }
    return { path: '', source: '' }
  }
  const path = pathOf(ref.file)
  if (!safePath(path) || !/\.json$/i.test(path) || path.toLowerCase() === 'manifest.json' ||
    manifest.agentConnectors?.some(c => pathOf(c.toolSource?.remoteMcpServer?.mcpToolDescription?.file ?? '') === path)) {
    return { path: '', source: '', error: 'Use a separate relative JSON path for the declarative agent in manifest.json.' }
  }
  if (!Object.hasOwn(files, path)) return { path, source: '', error: `Missing ${path}. Check the manifest path or supply the agent JSON.` }
  let source = ''
  try {
    source = decode(files[path])
    const parsed = agentSchema.safeParse(JSON.parse(source))
    if (!parsed.success) return { path, source, error: 'Check the agent version and capability objects in Agent JSON.' }
    return { path, source, agent: parsed.data }
  } catch (error) {
    return { path, source, error: `${path}: ${message(error)}` }
  }
}

export function updateManifest(project: Project, manifest: Manifest): Project {
  const next = { ...project, manifest }
  if (!project.generatedAgent) return next
  const { path, agent } = readAgent(next)
  if (path !== project.generatedAgent || !agent) return { ...next, generatedAgent: undefined }
  return { ...next, files: { ...next.files, [path]: encode(json({ ...agent, ...newAgent(manifest) })) } }
}

export function knowledgePath(agentPath: string, file: string) {
  return agentPath.slice(0, agentPath.lastIndexOf('/') + 1) + pathOf(file)
}

export const knowledgeExtensions = '.doc,.docx,.ppt,.pptx,.xls,.xlsx,.txt,.pdf'
export function checkKnowledgeFile(file: string, size: number) {
  if (!safePath(pathOf(file)) || !knowledgeExtensions.split(',').some(ext => file.toLowerCase().endsWith(ext)))
    return 'Choose a Word, PowerPoint, Excel, TXT or PDF file with a relative path.'
  if (size > 1024 * 1024) return `${file} exceeds the 1 MB knowledge file limit.`
}

export function setCapabilities(project: Project, selected: Capability[]): Project {
  const state = readAgent(project)
  if (state.error) throw new Error(state.error)
  const manifest = { ...project.manifest }
  const files = { ...project.files }
  let path = state.path
  let generatedAgent = project.generatedAgent
  const previousFiles = state.agent?.capabilities?.find(c => c.name === 'EmbeddedKnowledge')?.files ?? []
  const retained = selected.find(c => c.name === 'EmbeddedKnowledge')?.files ?? []
  for (const { file } of previousFiles) {
    if (!checkKnowledgeFile(file, 0) && !retained.some(item => pathOf(item.file) === pathOf(file))) {
      delete files[knowledgePath(path, file)]
    }
  }
  if (!path) {
    if (!selected.length) return project
    const names = new Set(Object.keys(files).map(key => key.toLowerCase()))
    for (const connector of manifest.agentConnectors ?? []) {
      const file = connector.toolSource?.remoteMcpServer?.mcpToolDescription?.file
      if (file) names.add(pathOf(file).toLowerCase())
    }
    path = 'declarativeAgent.json'
    for (let n = 2; names.has(path.toLowerCase()); n++) path = `declarativeAgent-${n}.json`
    generatedAgent = path
    manifest.copilotAgents = { ...manifest.copilotAgents, declarativeAgents: [{ id: 'cowork-agent', file: path }] }
  }
  if (!selected.length && generatedAgent === path) {
    delete files[path]
    const agents = { ...manifest.copilotAgents }
    delete agents.declarativeAgents
    if (Object.keys(agents).length) manifest.copilotAgents = agents
    else delete manifest.copilotAgents
    generatedAgent = undefined
  } else {
    files[path] = encode(json({ ...(state.agent ?? newAgent(manifest)), capabilities: selected }))
  }
  return { ...project, manifest, files, generatedAgent }
}

export function agentIssues(project: Project, state = readAgent(project)): Issue[] {
  if (!project.manifest.copilotAgents?.declarativeAgents?.length) return []
  const { agent, error, path } = state
  const issue = (text: string): Issue => ({ text, page: { kind: 'settings', tab: 'Capabilities' } })
  if (error || !agent) return [issue(error ?? 'Check the declarative agent file.')]
  const issues: Issue[] = []
  const names = new Set<string>()
  for (const item of agent.capabilities ?? []) {
    if (names.has(item.name)) issues.push(issue(`Duplicate agent capability: ${item.name}.`))
    names.add(item.name)
    if (item.name === 'ScenarioModels' && (!item.models?.length || item.models.some(model => !model.id.trim()))) {
      issues.push(issue('Add at least one scenario model ID.'))
    }
    if (item.name !== 'EmbeddedKnowledge' || item.embedded_resource_snapshot_id) continue
    if (!item.files?.length || item.files.length > 10) issues.push(issue('Attach 1–10 embedded knowledge files.'))
    for (const { file } of item.files ?? []) {
      const key = knowledgePath(path, file)
      if (!Object.hasOwn(project.files, key)) issues.push(issue(`Missing embedded knowledge file: ${key}.`))
      else {
        const problem = checkKnowledgeFile(file, project.files[key].length)
        if (problem) issues.push(issue(problem))
      }
    }
  }
  if (!issues.length) {
    const problem = agentSchemaError(agent)
    if (problem) issues.push(issue(problem))
  }
  return issues
}
