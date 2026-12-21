import Ajv from 'ajv-draft-04'
import addFormats from 'ajv-formats'
import type { ErrorObject } from 'ajv'
import v128 from '@microsoft/app-manifest/build/json-schemas/teams/v1.28/MicrosoftTeams.schema.json' with { type: 'json' }
import v129 from '@microsoft/app-manifest/build/json-schemas/teams/v1.29/MicrosoftTeams.schema.json' with { type: 'json' }
import preview from '@microsoft/app-manifest/build/json-schemas/teams/vDevPreview/MicrosoftTeams.schema.json' with { type: 'json' }
import agent19 from '@microsoft/app-manifest/build/json-schemas/copilot/declarative-agent/v1.9/schema.json' with { type: 'json' }
import type { Issue, Manifest } from './model.ts'

const schemas = new Map<string, object>([['1.29', v129], ['1.28', v128], ['devPreview', preview]])
export const versions = [...schemas.keys()]

// Microsoft uses Draft 4 with newer keywords such as const and if/then.
const ajv = addFormats(new Ajv({ strict: false, allErrors: true, ownProperties: true }), ['uri'])

export function agentSchemaError(agent: { version: string; capabilities?: { name: string }[] }) {
  if (agent.version !== 'v1.9') return
  const validate = ajv.compile(agent19)
  const capabilities = agent.capabilities
  if (validate(agent)) return
  const error = validate.errors?.[0]
  const index = error?.instancePath.match(/^\/capabilities\/(\d+)/)?.[1]
  if (index) return `Check the ${capabilities?.[Number(index)]?.name} configuration in Agent JSON.`
  return error ? `Agent JSON: ${describe(error, 'v1.9')}` : 'Check the declarative agent JSON.'
}

function describe(error: ErrorObject, version: string) {
  const path = error.instancePath.slice(1).replaceAll('/', '.') || 'manifest.json'
  const { params } = error
  switch (error.keyword) {
    case 'additionalProperties':
      return `${path}: “${params.additionalProperty}” isn’t supported in ${version}. Remove it in Code or choose another manifest version.`
    case 'required':
      return `${path}: add the required “${params.missingProperty}” field.`
    case 'enum':
      return `${path}: choose ${params.allowedValues.join(' or ')}.`
    case 'pattern':
      return `${path}: check the format required by manifest ${version}.`
    default:
      return `${path} ${error.message}.`
  }
}

export function manifestIssues(manifest: Manifest): Issue[] {
  const { manifestVersion } = manifest
  const schema = schemas.get(manifestVersion)
  if (!schema) return [{ page: { kind: 'settings' }, text: `Choose a supported manifest version: ${versions.join(', ')}.` }]
  // Only compile trusted bundled schemas, never a document supplied by an imported $schema URL.
  const validate = ajv.compile(schema)
  if (validate(manifest)) return []
  return (validate.errors ?? []).filter(error => error.keyword !== 'if').map(error => {
    const connector = /^\/agentConnectors\/(\d+)(?:\/|$)/.exec(error.instancePath)
    return {
      page: connector ? { kind: 'server', index: Number(connector[1]) } : { kind: 'settings' },
      code: true,
      text: describe(error, manifestVersion),
    }
  })
}
