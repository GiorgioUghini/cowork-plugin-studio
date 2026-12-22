import { useState, type ReactNode } from 'react'
import { Braces, Check, ChevronDown, ChevronRight, FlaskConical, List, Paperclip, Search, X } from 'lucide-react'
import {
  agentIssues, capabilities, checkKnowledgeFile, knowledgeExtensions, knowledgePath, matchesPreset,
  presets, readAgent, setCapabilities, type Capability,
} from './cowork'
import { encode, message, withServers, type Project } from './model'
import { Editor } from './Editor'
import './capabilities.css'

const experimentalHint = 'Support varies by product. These options may break or be removed at any time.'

export function Experimental() {
  return <span className="experimental" title={experimentalHint}><FlaskConical size={13} />Experimental</span>
}

function Option({ id, label, hint, checked, disabled, onToggle, children }: {
  id: string; label: string; hint?: string; checked: boolean; disabled?: boolean
  onToggle: () => void; children?: ReactNode
}) {
  return <div className="cowork-option">
    <label className="check-row">
      <input type="checkbox" aria-label={id} checked={checked} disabled={disabled} onChange={onToggle} />
      <Check size={16} />
      <span><code>{id}</code><small>{label}</small>{hint && <small>{hint}</small>}</span>
    </label>
    {checked && !disabled && children}
  </div>
}

type Props = { project: Project; onChange: (project: Project) => void; report: (text: string) => void }

export function Capabilities({ project, onChange, report }: Props) {
  const [view, setView] = useState({ agentOpen: false, connectorsOpen: false, source: false })
  const [search, setSearch] = useState({ query: '', agentOpen: true, connectorsOpen: true, source: false })
  const filter = search.query.trim().toLowerCase()
  const { agentOpen, connectorsOpen, source } = filter ? search : view
  const state = readAgent(project)
  const showSource = source && !!state.path
  const selected = state.agent?.capabilities ?? []
  const connectors = project.manifest.agentConnectors ?? []
  const problem = state.error ?? agentIssues(project, state)[0]?.text
  const older = state.agent && state.agent.version !== 'v1.9'
  const matches = (item: readonly string[]) => item.join(' ').toLowerCase().includes(filter)
  const visibleCapabilities = capabilities.filter(matches)
  const visibleConnectors = presets.filter(matches)

  function updateView(changes: Partial<typeof view>) {
    if (filter) setSearch({ ...search, ...changes })
    else setView({ ...view, ...changes })
  }

  function toggle(name: string, current?: Capability) {
    if (current) {
      if (name === 'EmbeddedKnowledge' && current.files?.length &&
        !window.confirm('Remove embedded knowledge and its attached documents from this plugin?')) return
      onChange(setCapabilities(project, selected.filter(c => c.name !== name)))
    } else {
      const item = name === 'EmbeddedKnowledge' ? { name, files: [] } : name === 'ScenarioModels' ? { name, models: [] } : { name }
      onChange(setCapabilities(project, [...selected, item]))
    }
  }

  function replace(item: Capability, files = project.files) {
    onChange(setCapabilities({ ...project, files }, selected.map(c => c.name === item.name ? item : c)))
  }

  async function attach(item: Capability, input: File[]) {
    const refs = [...(item.files ?? [])]
    const files = { ...project.files }
    try {
      if (refs.length + input.length > 10) throw new Error('Attach no more than 10 knowledge files.')
      for (const document of input) {
        const error = checkKnowledgeFile(document.name, document.size)
        if (error) throw new Error(error)
        const file = `knowledge/${document.name}`
        const key = knowledgePath(state.path, file)
        if (Object.keys(files).some(name => name.toLowerCase() === key.toLowerCase())) throw new Error(`${file} already exists.`)
        files[key] = new Uint8Array(await document.arrayBuffer())
        refs.push({ file })
      }
      replace({ ...item, files: refs }, files)
    } catch (error) { report(message(error)) }
  }

  return <>
    <div className="cowork-intro">
      <Experimental /><p className="hint">{experimentalHint}</p>
    </div>
    <div className="cowork-filter field">
      <Search size={16} />
      <input type="search" aria-label="Filter capabilities and connectors" placeholder="Find a capability or connector…"
        value={search.query} onChange={e => setSearch({ query: e.target.value, agentOpen: true, connectorsOpen: true, source: false })} />
    </div>
    {visibleCapabilities.length > 0 && <section className="cowork-section">
      <div className="line">
        <h3 className="spacer">
          <button type="button" className="line capability-toggle" aria-expanded={agentOpen} aria-controls="agent-options"
            aria-description={`${selected.length} selected`} onClick={() => updateView({ agentOpen: !agentOpen })}>
            {agentOpen ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
            Agent capabilities<span className="counter" aria-hidden="true">{selected.length}</span>
          </button>
        </h3>
        {agentOpen && state.path && <button className="text-btn" onClick={() => updateView({ source: !source })}>
          {source ? <><List size={15} />Options</> : <><Braces size={15} />Agent JSON</>}
        </button>}
      </div>
      {agentOpen && <p className="hint"><strong>Declarative agent only.</strong> These settings don’t enable features directly in Copilot Cowork. To extend Cowork itself, add skills or connectors. Your tenant’s licenses and permissions still apply.</p>}
      {problem && <p role="alert" className="warning hint">{problem}</p>}
      {older && <p className="hint">This agent uses {state.agent?.version}. Options require v1.9. Review the file in Agent JSON before upgrading.</p>}
      <div id="agent-options" hidden={!agentOpen} className={showSource ? 'agent-source' : 'cowork-options'}>
        {showSource ? <>
          <code>{state.path}</code>
          <Editor label="Agent JSON" mode="json" value={state.source} onChange={text => onChange({
            ...project, generatedAgent: undefined, files: { ...project.files, [state.path]: encode(text) },
          })} />
        </> : visibleCapabilities.map(([name, description]) => {
          const current = selected.find(c => c.name === name)
          return <Option key={name} id={name} label={description} checked={!!current}
            disabled={!!state.error || older} onToggle={() => toggle(name, current)}>
            {current && name === 'ScenarioModels' && <label className="field capability-input">
              <span>Model IDs</span>
              <textarea aria-label="Scenario model IDs" placeholder="One model ID per line" rows={2}
                defaultValue={current.models?.map(model => model.id).join('\n')}
                onChange={e => replace({ ...current, models: e.target.value.split('\n').map(id => id.trim()).filter(Boolean).map(id => ({ id })) })} />
            </label>}
            {current && name === 'EmbeddedKnowledge' && <div className="capability-input">
              {typeof current.embedded_resource_snapshot_id === 'string' ? <small>Using a snapshot. Edit it in Agent JSON.</small> : <>
                {current.files?.map(({ file }, i) => <div className="line" key={file}>
                  <code>{file}</code><span className="spacer" />
                  <button className="icon-btn" aria-label={`Remove ${file}`} onClick={() => replace({ ...current, files: current.files?.toSpliced(i, 1) })}><X size={14} /></button>
                </div>)}
                <label className="upload btn"><Paperclip size={14} />Attach knowledge
                  <input type="file" multiple accept={knowledgeExtensions} aria-label="Attach knowledge" onChange={e => {
                    if (e.target.files?.length) void attach(current, Array.from(e.target.files))
                    e.target.value = ''
                  }} />
                </label>
                <small>Up to 10 documents, 1 MB each. Included in the ZIP.</small>
              </>}
            </div>}
          </Option>
        })}
      </div>
    </section>}
    {!!visibleConnectors.length && <section className="cowork-section">
      <h3>
        <button type="button" className="line capability-toggle" aria-label="Built-in connectors"
          aria-expanded={connectorsOpen} aria-controls="connector-options" aria-description={`Experimental. ${connectors.length} of 10 connectors used`}
          onClick={() => updateView({ connectorsOpen: !connectorsOpen })}>
          {connectorsOpen ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
          <span>Built-in connectors</span><span className="counter">{connectors.length} / 10</span><Experimental />
        </button>
      </h3>
      {connectorsOpen && <p className="hint"><strong>For Copilot Cowork.</strong> These preset IDs don’t add actions to a declarative agent. Other Copilot products may not recognize them. The 10-connector limit includes custom MCP servers.</p>}
      <div id="connector-options" hidden={!connectorsOpen} className="cowork-options">
        {visibleConnectors.map(([id, displayName, detail]) => {
          const existing = connectors.find(c => matchesPreset(c, id))
          const configured = !!existing?.toolSource
          return <Option key={id} id={id} label={displayName} hint={configured ? 'Configured in Connectors' : detail}
            checked={!!existing} disabled={configured || (!existing && connectors.length >= 10)}
            onToggle={() => onChange(withServers(project, existing
              ? connectors.filter(c => c !== existing)
              : [...connectors, { id, displayName }]))} />
        })}
      </div>
    </section>}
    {!visibleCapabilities.length && !visibleConnectors.length && <p className="hint">No capabilities or connectors match this filter.</p>}
  </>
}
