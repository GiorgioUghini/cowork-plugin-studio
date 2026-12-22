import { useState } from 'react'
import { ArrowDownToLine, File as FileIcon, FileJson, FilePlus2, FileText, Folder, Trash2, Upload } from 'lucide-react'
import { Editor } from './Editor'
import { encode, message, type Project } from './model'
import { encodeFileText, fileText, putSupportingFile, removeSupportingFile } from './supporting'
import './supporting.css'

export function fileMode(path: string) {
  if (/\.json$/i.test(path)) return 'json'
  if (/\.(md|markdown)$/i.test(path)) return 'markdown'
  return 'text'
}

export const basename = (path: string) => path.split('/').at(-1)!
export const fileSize = (size: number) => size < 1024 ? `${size} B` : `${(size / 1024).toFixed(1)} KB`

async function readFile(file: File) {
  if (file.size > 12 * 1024 * 1024) throw new Error(`${file.name} exceeds the 12 MB file limit.`)
  return new Uint8Array(await file.arrayBuffer())
}

type FileProps = {
  project: Project
  onChange: (project: Project) => void
}

export function FileManager({ project, onChange, open, skillIndex }: FileProps & {
  open: (project: Project, path: string) => void
  skillIndex?: number
}) {
  const [owner, setOwner] = useState(skillIndex ?? -1)
  const [folder, setFolder] = useState(skillIndex === undefined ? '' : 'references')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const skill = project.skills[owner]
  const root = skill ? `${skill.folder}/` : ''
  const prefix = root + (folder ? `${folder}/` : '')

  async function attach(input: File[]) {
    if (!input.length) return
    setBusy(true)
    try {
      let next = project
      for (const file of input) {
        next = putSupportingFile(next, prefix + file.name, await readFile(file), 'add')
      }
      setError('')
      if (skillIndex === undefined) open(next, prefix + input[0].name)
      else onChange(next)
    } catch (err) { setError(message(err)) }
    finally { setBusy(false) }
  }

  function remove(name: string) {
    if (!window.confirm(`Remove ${name} from this skill? References in the instructions won’t be updated.`)) return
    try {
      onChange(removeSupportingFile(project, root + name))
      setError('')
    } catch (err) { setError(message(err)) }
  }

  return <form className="fields file-manager" onDragOver={event => {
    if (!event.dataTransfer.types.includes('Files')) return
    event.preventDefault()
    event.stopPropagation()
  }} onDrop={event => {
    event.preventDefault()
    event.stopPropagation()
    if (!busy) void attach(Array.from(event.dataTransfer.files))
  }} onSubmit={event => {
    event.preventDefault()
    const path = prefix + String(new FormData(event.currentTarget).get('filename')).trim()
    try {
      const data = encode(fileMode(path) === 'json' ? '{}\n' : '')
      open(putSupportingFile(project, path, data, 'add'), path)
    } catch (err) { setError(message(err)) }
  }}>
    {skillIndex === undefined ? <label className="field"><span>Location</span>
      <select value={owner} disabled={busy} onChange={e => { setOwner(Number(e.target.value)); setFolder(''); setError('') }}>
        <option value={-1}>Plugin</option>
        {project.skills.map((item, index) => <option value={index} key={index}>{item.folder}/</option>)}
      </select>
    </label> : <>
      <p className="hint">Open a file to edit it. Use these relative paths in your skill instructions.</p>
      <div className="support-list">
        {Object.entries(skill.files).map(([name, bytes]) => <div className="line" key={name}>
          <button type="button" className="file-row grow" disabled={busy} onClick={() => open(project, root + name)}>
            {fileMode(name) === 'json' ? <FileJson size={15} /> : <FileText size={15} />}
            <code>{name}</code><span className="spacer" /><small>{fileSize(bytes.length)}</small>
          </button>
          <button type="button" disabled={busy} className="icon-btn" aria-label={`Remove ${name}`} onClick={() => remove(name)}><Trash2 size={16} /></button>
        </div>)}
      </div>
    </>}
    <div className="line">
      <label className="field grow"><span>Folder</span>
        <select disabled={busy} value={folder} onChange={e => setFolder(e.target.value)}>
          <option value="">{skill ? 'Skill root' : 'Plugin root'}</option>
          <option value="references">references/</option><option value="assets">assets/</option><option value="scripts">scripts/</option>
        </select>
      </label>
      <label className="btn upload"><Upload size={16} /> Add files
        <input aria-label="Add companion files" type="file" disabled={busy} multiple onChange={e => {
          void attach(Array.from(e.target.files ?? [])); e.target.value = ''
        }} />
      </label>
    </div>
    <label className="field"><span>Or create a text file</span>
      <input name="filename" type="text" className="mono" placeholder="notes.md or data/catalog.json" required pattern=".*\S.*" aria-label="New file path" />
    </label>
    <p className="hint">{skill ? 'Up to 20 supporting files per skill, 5 MB each and 10 MB total.' : 'Use a relative path. Existing files won’t be overwritten.'}</p>
    {error && <p className="warning" role="alert">{error}</p>}
    <button className="btn primary" disabled={busy}><FilePlus2 size={16} />Create file</button>
  </form>
}

export function SupportingEditor({ project, path, bytes, text, code, onChange, onCursor, download, report }: FileProps & {
  path: string; bytes: Uint8Array; text?: string; code: boolean
  onCursor: (line: number, col: number) => void
  download: () => void; report: (text: string) => void
}) {
  const mode = fileMode(path)
  const name = basename(path)
  const folder = path.slice(0, -name.length)
  function update(data: Uint8Array) {
    if (mode === 'json') {
      const content = fileText(data)
      if (content === undefined) throw new Error('Use UTF-8 text for JSON files.')
      try { JSON.parse(content) }
      catch (err) { throw new Error(`${name}: ${message(err)}`) }
    }
    onChange({ ...putSupportingFile(project, path, data, 'replace'), draft: undefined })
  }
  async function replace(file: File) {
    if (!window.confirm(`Replace ${path} with ${file.name}? The original path will be kept.`)) return
    try { update(await readFile(file)) }
    catch (err) { report(message(err)) }
  }
  return <section className="support-editor">
    <div className="support-bar">
      <div className="support-location" title={path}>
        <Folder size={15} /><code>{folder}<strong>{name}</strong></code>
      </div>
      <small>{fileSize(bytes.length)}</small>
      <button className="text-btn" disabled={!!project.draft?.error} onClick={download} title="Download file" aria-label="Download file">
        <ArrowDownToLine size={15} /><span>Download</span>
      </button>
      <label className="upload text-btn" title="Replace file"><Upload size={15} /><span>Replace</span>
        <input type="file" aria-label="Replace file" onChange={e => {
          const file = e.target.files?.[0]
          if (file) void replace(file)
          e.target.value = ''
        }} />
      </label>
    </div>
    {text === undefined ? <div className="binary-file">
      <FileIcon size={34} />
      <h2>{name}</h2>
      <p>This file isn’t UTF-8 text. Download it to edit it locally, then replace it here to keep the same path.</p>
    </div> : <Editor key={code ? 'code' : 'visual'} mode={mode === 'markdown' && !code ? 'instructions' : mode}
      label={name} value={project.draft?.text ?? text} onCursor={onCursor}
      onChange={value => {
        try { update(encodeFileText(value, bytes)) }
        catch (err) { onChange({ ...project, draft: { text: value, error: message(err) } }) }
      }} />}
  </section>
}
