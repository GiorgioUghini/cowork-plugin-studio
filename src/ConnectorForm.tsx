import { Braces, FileJson, List, Plus, Trash2 } from 'lucide-react'
import { useId, useState } from 'react'
import { Editor } from './Editor'
import { Experimental } from './Capabilities'
import { matchesPreset, presets } from './cowork'
import type { Connector, RemoteServer } from './model'
import './connector.css'

type Props = {
  connector: Connector
  connectors: Connector[]
  onChange: (connector: Connector) => void
  tools: string | undefined
  onToolsChange: (text: string | undefined) => void
  manifestVersion: string
}

const authModes = [
  { type: '', label: 'Automatic (DCR)', hint: 'Cowork registers an OAuth client.' },
  { type: 'None', label: 'None', hint: 'Connect without signing in.' },
  { type: 'OAuthPluginVault', label: 'OAuth vault', hint: 'Use a registered OAuth client.' },
]

export function ConnectorForm({ connector, connectors, onChange, tools, onToolsChange, manifestVersion }: Props) {
  const group = useId()
  const server = connector.toolSource?.remoteMcpServer
  const auth = server?.authorization
  const file = server?.mcpToolDescription?.file

  function changeServer(remoteMcpServer: RemoteServer) {
    onChange({ ...connector, toolSource: { ...connector.toolSource, remoteMcpServer } })
  }

  function changeSource(source: string) {
    if (source === 'remote') return changeServer({ mcpServerUrl: '' })
    if (server && (server.mcpServerUrl || auth || file) && !window.confirm(
      'Switch to a connector reference? This removes the server configuration and any unshared tool description file.'
    )) return
    const next = { ...connector }
    delete next.toolSource
    onChange(next)
  }

  function changeAuth(type: string) {
    if (!server) return
    const next = { ...server }
    if (!type) {
      delete next.authorization
    } else {
      next.authorization = { ...auth, type }
      if (type === 'None') delete next.authorization.referenceId
      else next.authorization.referenceId = ''
    }
    changeServer(next)
  }

  return (
    <div className="fields connector-form">
      {connector.toolSource && !server ? (
        <p className="hint">This tool source is preserved in the package. Use Code to edit its configuration.</p>
      ) : (
        <label className="field">
          <span>Connector source</span>
          <select aria-label="Connector source" value={server ? 'remote' : 'reference'} onChange={e => changeSource(e.target.value)}>
            <option value="remote">Remote MCP server</option>
            <option value="reference">Existing connector</option>
          </select>
          {!server && <small className="hint">This package references a connector by ID. The endpoint and authentication are configured outside the plugin.</small>}
        </label>
      )}
      {!connector.toolSource && <label className="field">
        <span>Cowork preset <Experimental /></span>
        <select aria-label="Cowork preset" value={presets.some(([id]) => id === connector.id) ? connector.id : ''} onChange={e => {
          const preset = presets.find(([id]) => id === e.target.value)
          if (preset) onChange({ ...connector, id: preset[0], displayName: preset[1] })
        }}>
          <option disabled value="">Choose a preset or enter a custom ID below</option>
          {presets.map(([id, label]) => <option key={id} value={id}
            disabled={connectors.some(other => other !== connector && matchesPreset(other, id))}>{label} · {id}</option>)}
        </select>
        <small className="hint">These Copilot Cowork presets may stop working or be removed at any time. Other Copilot products may not recognize their IDs.</small>
      </label>}
      <div className="pair">
        <label className="field">
          <span>Display name</span>
          <input value={connector.displayName ?? ''} placeholder="Contoso Legal" required
            onChange={e => onChange({ ...connector, displayName: e.target.value })} />
        </label>
        <label className="field">
          <span>Connector ID</span>
          <input className="connector-code" value={connector.id ?? ''} placeholder="contoso-legal" required spellCheck={false}
            onChange={e => onChange({ ...connector, id: e.target.value })} />
        </label>
      </div>
      <label className="field">
        <span>Description</span>
        <textarea rows={2} value={connector.description ?? ''} placeholder="What can Cowork do with this connector?"
          onChange={e => onChange({ ...connector, description: e.target.value || undefined })} />
      </label>
      {server && <>
      <label className="field">
        <span>MCP server URL</span>
        <input className="connector-code" type="url" required spellCheck={false} value={server.mcpServerUrl ?? ''}
          placeholder="https://api.contoso.com/mcp"
          onChange={e => changeServer({ ...server, mcpServerUrl: e.target.value })} />
        <small className="hint">Use a Streamable HTTP endpoint over HTTPS (TLS 1.2 or later).</small>
      </label>
      <fieldset className="connector-auth">
        <legend>Authentication</legend>
        <div className="connector-modes">
          {authModes.map(({ type, label, hint }) => (
            <label key={type} className="connector-mode">
              <input type="radio" name={group} value={type} checked={(auth?.type ?? '') === type}
                onChange={() => changeAuth(type)} />
              <span>{label}<small className="hint">{hint}</small></span>
            </label>
          ))}
        </div>
        <p className="hint">
          {auth && !authModes.some(mode => mode.type === auth.type) &&
            <strong className="connector-warning">Unsupported type: {auth.type}. Choose a mode above. </strong>}
          {!auth && 'Automatic requires Dynamic Client Registration on the server and works only in Cowork. '}
          Cowork doesn’t support API keys.
        </p>
      </fieldset>
      {auth?.type === 'OAuthPluginVault' && (
        <label className="field">
          <span>OAuth reference ID</span>
          <input className="connector-code" required spellCheck={false} autoComplete="off" value={auth.referenceId ?? ''}
            placeholder="OAuth client registration ID"
            onChange={e => changeServer({ ...server, authorization: { ...auth, referenceId: e.target.value } })} />
          <small className="hint">Use the registration ID from Microsoft 365 Agents Toolkit, never a client secret or token.</small>
        </label>
      )}
      <ToolDescriptions key={file} file={file} tools={tools} onToolsChange={onToolsChange} manifestVersion={manifestVersion} />
      </>}
    </div>
  )
}

type Tool = Record<string, unknown> & { annotations?: Record<string, unknown> }

function isObject(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

function isTool(value: unknown): value is Tool {
  return isObject(value) && (value.annotations === undefined || isObject(value.annotations))
}

function readTools(text: string | undefined) {
  try {
    const file = text ? JSON.parse(text) : { tools: [] }
    const list = Array.isArray(file) ? file : file?.tools ?? file?.result?.tools
    if (!Array.isArray(list) || !list.every(isTool)) return
    return {
      list,
      serialize(tools: Tool[]) {
        const updated = Array.isArray(file) ? tools : file.tools != null
          ? { ...file, tools }
          : { ...file, result: { ...file.result, tools } }
        return JSON.stringify(updated, null, 2) + '\n'
      },
    }
  } catch {
    // Keep incomplete JSON editable without replacing it with an empty list.
    return
  }
}

type ToolProps = Pick<Props, 'tools' | 'onToolsChange' | 'manifestVersion'> & { file?: string }

function ToolDescriptions({ file, tools, onToolsChange, manifestVersion }: ToolProps) {
  const parsed = readTools(tools)
  const [json, setJson] = useState(!parsed)
  const linked = tools !== undefined
  const required = manifestVersion === '1.28'

  function removeFile() {
    if (!tools || window.confirm('Remove the tool description file and its manifest reference?')) {
      onToolsChange(undefined)
    }
  }

  return (
    <section className="connector-tools">
      <div className="connector-row">
        <h3>Tool descriptions <span className="hint">{required ? 'Required in 1.28' : 'Optional'}</span></h3>
        {linked && parsed && (
          <button type="button" className="btn" onClick={() => setJson(!json)}>
            {json ? <><List size={15} /> Tool list</> : <><Braces size={15} /> JSON</>}
          </button>
        )}
      </div>
      <p className="hint">
        Cowork reads tools and confirmation flags from your server’s <code>tools/list</code> response, not this packaged file.
      </p>
      {linked && (
        <div className="connector-row connector-file">
          <FileJson size={16} />
          <code>{file}</code>
          <button type="button" className="icon-btn" aria-label="Remove tool file" title="Remove tool file" onClick={removeFile}>
            <Trash2 size={15} />
          </button>
        </div>
      )}
      {tools === '' && <p className="hint connector-warning">The linked file is missing or empty. Add a tool or enter JSON to create it.</p>}
      {!parsed && <p className="hint connector-warning">To use the list editor, provide a JSON array of tools or an object with a tools array.</p>}
      {json || !parsed ? (
        <div className="connector-editor">
          <Editor mode="json" label="Tool descriptions JSON" value={tools ?? ''} onChange={onToolsChange} />
        </div>
      ) : (
        <>
          {parsed.list.map((tool, index) => (
            <ToolFields key={index} tool={tool} index={index}
              onChange={next => onToolsChange(parsed.serialize(parsed.list.with(index, next)))}
              onRemove={() => onToolsChange(parsed.serialize(parsed.list.toSpliced(index, 1)))} />
          ))}
          {parsed.list.length > 0 && (
            <p className="hint">Cowork asks for confirmation if a tool isn’t read-only, is destructive, or lacks safety annotations.</p>
          )}
          <button type="button" className="btn" onClick={() => onToolsChange(parsed.serialize([
            ...parsed.list, { name: '', description: '', inputSchema: { type: 'object', properties: {} } },
          ]))}>
            <Plus size={15} /> Add tool
          </button>
        </>
      )}
    </section>
  )
}

const flags = [
  { key: 'readOnlyHint', label: 'Read-only' },
  { key: 'destructiveHint', label: 'Destructive' },
]

function ToolFields({ tool, index, onChange, onRemove }: {
  tool: Tool
  index: number
  onChange: (next: Tool) => void
  onRemove: () => void
}) {
  const name = typeof tool.name === 'string' ? tool.name : ''
  const { annotations = {} } = tool

  function annotate(key: string, value: string | boolean | undefined) {
    const next = { ...annotations, [key]: value }
    if (value === undefined) delete next[key]
    onChange({ ...tool, annotations: Object.keys(next).length ? next : undefined })
  }

  return (
    <div className="connector-tool" role="group" aria-label={`Tool ${index + 1}`}>
      <div className="connector-row">
        <strong>Tool {index + 1}</strong>
        <button type="button" className="icon-btn" aria-label={`Remove tool ${index + 1}`} title="Remove tool" onClick={onRemove}>
          <Trash2 size={15} />
        </button>
      </div>
      <div className="pair">
        <label className="field">
          <span>Tool name</span>
          <input className="connector-code" value={name} required spellCheck={false} placeholder="search_docs"
            onChange={e => onChange({ ...tool, name: e.target.value })} />
        </label>
        <label className="field">
          <span>Confirmation title</span>
          <input value={typeof annotations.title === 'string' ? annotations.title : ''} placeholder={name || 'Defaults to tool name'}
            onChange={e => annotate('title', e.target.value || undefined)} />
        </label>
      </div>
      <label className="field">
        <span>Tool description</span>
        <textarea rows={2} value={typeof tool.description === 'string' ? tool.description : ''} placeholder="What does this tool do?"
          onChange={e => onChange({ ...tool, description: e.target.value })} />
      </label>
      <div className="pair">
        {flags.map(({ key, label }) => (
          <label key={key} className="field">
            <span>{label} <code className="hint">{key}</code></span>
            <select value={typeof annotations[key] === 'boolean' ? String(annotations[key]) : ''}
              onChange={e => annotate(key, e.target.value ? e.target.value === 'true' : undefined)}>
              <option value="">Not specified</option>
              <option value="true">Yes</option>
              <option value="false">No</option>
            </select>
          </label>
        ))}
      </div>
    </div>
  )
}
