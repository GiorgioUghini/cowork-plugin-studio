import { useState } from 'react'
import { Check, CircleHelp, FlaskConical, ImageUp, Maximize2, Minimize2, Paperclip, RotateCcw, Trash2, Upload } from 'lucide-react'
import { Editor } from './Editor'
import { Capabilities } from './Capabilities'
import { updateManifest } from './cowork'
import { checkCompanions } from './archive'
import { changeVersion, editSkill, message, pathOf, safePath, validName, type Manifest, type Project, type Skill, type readSkill } from './model'
import { versions } from './manifestValidation'
import { imageUrl, processIcon } from './icons'

type Report = (text: string) => void

function Help({ text }: { text: string }) {
  return <span className="help" aria-label={text} tabIndex={0}><CircleHelp size={14} /><span role="tooltip">{text}</span></span>
}

export function SkillForm({ skill, data, onChange, onFiles, onCursor }: {
  skill: Skill; data: ReturnType<typeof readSkill>; onChange: (raw: string) => void
  onFiles: () => void; onCursor: (line: number, col: number) => void
}) {
  const [focus, setFocus] = useState(false)
  const count = Object.keys(skill.files).length
  return (
    <div className={`fields skill-form${focus ? ' focused' : ''}`}>
      <label className="field">
        <span>Skill name <Help text="The folder name follows this value. Use lowercase letters, digits and single hyphens." /></span>
        <div className="with-count">
          <input aria-label="Skill name" className="mono" value={data.name} maxLength={64} spellCheck={false} placeholder="my-skill"
            onChange={e => onChange(editSkill(skill.raw, 'name', e.target.value))} />
          <small>{data.name.length} / 64</small>
        </div>
        {!validName(data.name) && <small className="warning">Use lowercase letters, digits and single hyphens.</small>}
      </label>
      <label className="field">
        <span>Description <Help text="Describe what the skill does and when Cowork should use it. Include phrases a user might say." /></span>
        <div className="with-count">
          <textarea aria-label="Description" value={data.description} maxLength={1024} rows={2}
            placeholder="Explain what this skill does and when to use it…"
            onChange={e => onChange(editSkill(skill.raw, 'description', e.target.value))} />
          <small>{data.description.length} / 1024</small>
        </div>
      </label>
      <section className="instructions">
        <div className="line">
          <span className="field-label">Instructions <Help text="Write step-by-step instructions in Markdown. Attach supporting files and refer to them using their relative paths." /></span>
          <span className="spacer" />
          <button className="text-btn" onClick={onFiles}><Paperclip size={14} />{count ? `Files (${count})` : 'Attach files'}</button>
          <span className="divider" />
          <button className="icon-btn" aria-label={focus ? 'Exit focus mode' : 'Expand instructions'} title={focus ? 'Exit focus mode' : 'Expand instructions'}
            onClick={() => setFocus(!focus)}>{focus ? <Minimize2 size={15} /> : <Maximize2 size={15} />}</button>
        </div>
        <Editor label="Instructions" mode="instructions" value={data.body} onCursor={onCursor}
          onChange={body => onChange(editSkill(skill.raw, 'body', body))} />
      </section>
    </div>
  )
}

export function Attachments({ skill, onChange }: { skill: Skill; onChange: (skill: Skill) => void }) {
  const [folder, setFolder] = useState('references')
  const [error, setError] = useState('')
  async function attach(input: File[]) {
    const files = { ...skill.files }
    try {
      for (const file of input) {
        const name = folder ? `${folder}/${file.name}` : file.name
        if (Object.hasOwn(files, name)) throw new Error(`${name} already exists. Remove it before replacing.`)
        if (file.size > 5 * 1024 * 1024) throw new Error('Files cannot exceed 5 MB each.')
        files[name] = new Uint8Array(await file.arrayBuffer())
        checkCompanions(files)
      }
      setError('')
      onChange({ ...skill, files })
    } catch (err) { setError(message(err)) }
  }
  return <div className="fields">
    <p className="hint">Reference these paths in your instructions. Up to 20 files, 5 MB per file and 10 MB total.</p>
    {Object.entries(skill.files).map(([name, bytes]) => <div className="line file-row" key={name}>
      <code>{name}</code><span className="spacer" /><small>{Math.ceil(bytes.length / 1024)} KB</small>
      <button className="icon-btn" aria-label={`Remove ${name}`} onClick={() => {
        const files = { ...skill.files }
        delete files[name]
        onChange({ ...skill, files })
      }}><Trash2 size={16} /></button>
    </div>)}
    <div className="line">
      <label className="field grow"><span>Destination</span>
        <select value={folder} onChange={e => setFolder(e.target.value)}>
          <option value="references">references/</option><option value="assets">assets/</option>
          <option value="scripts">scripts/</option><option value="">Skill root</option>
        </select>
      </label>
      <label className="btn upload"><Upload size={16} /> Add files
        <input aria-label="Add companion files" type="file" multiple onChange={e => {
          void attach(Array.from(e.target.files ?? [])); e.target.value = ''
        }} />
      </label>
    </div>
    {error && <p className="warning" role="alert">{error}</p>}
  </div>
}

const tabs = ['General', 'Developer', 'Capabilities'] as const

export function Settings({ project, onChange, report }: {
  project: Project; onChange: (project: Project) => void; report: Report
}) {
  const tab = project.page.kind === 'settings' ? project.page.tab ?? 'General' : 'General'
  const { manifest: m } = project
  const update = (patch: Partial<Manifest>) => onChange(updateManifest(project, { ...m, ...patch }))
  async function upload(type: 'color' | 'outline', file: File) {
    try {
      const path = pathOf(m.icons[type])
      if (!safePath(path) || !/\.png$/i.test(path)) throw new Error('Set a relative .png path in manifest.json first.')
      const data = await processIcon(file, type === 'color' ? 192 : 32)
      onChange({ ...project, files: { ...project.files, [path]: data } })
    } catch (err) { report(message(err)) }
  }
  return <section className="settings fields">
    <div className="tab-row">
      {tabs.map(t => <button key={t} aria-pressed={tab === t} onClick={() => onChange({ ...project, page: { kind: 'settings', tab: t } })}>
        {t}{t === 'Capabilities' && <FlaskConical size={13} className="purple" aria-hidden="true" />}
      </button>)}
    </div>
    {tab === 'General' && <>
      <div className="pair">
        <label className="field"><span>Plugin name</span>
          <input value={m.name.short} maxLength={30} onChange={e => update({ name: { ...m.name, short: e.target.value } })} />
        </label>
        <label className="field"><span>Version</span>
          <input className="mono" value={m.version} onChange={e => update({ version: e.target.value })} />
        </label>
      </div>
      <label className="field"><span>Full name <small>Optional</small></span>
        <input value={m.name.full ?? ''} placeholder={m.name.short} maxLength={100} onChange={e => update({ name: { ...m.name, full: e.target.value || undefined } })} />
      </label>
      <label className="field"><span>Short description</span>
        <input value={m.description.short} maxLength={80} onChange={e => update({ description: { ...m.description, short: e.target.value } })} />
      </label>
      <label className="field"><span>Full description</span>
        <textarea value={m.description.full} maxLength={4000} rows={3} onChange={e => update({ description: { ...m.description, full: e.target.value } })} />
      </label>
      <div className="pair">
        {(['color', 'outline'] as const).map(type => {
          const src = imageUrl(project.files[pathOf(m.icons[type])])
          return <label className="icon-upload upload" key={type}>
            {src ? <img src={src} width="44" height="44" alt="" /> : <ImageUp size={28} />}
            <span>{type === 'color' ? 'Plugin logo' : 'Outline icon'}<small>{type === 'color' ? '192 × 192' : '32 × 32'} PNG</small></span>
            <span className="spacer" /><Upload size={17} />
            <input type="file" accept="image/png,image/jpeg,image/webp" aria-label={`Upload ${type} icon`} onChange={e => {
              const file = e.target.files?.[0]
              if (file) void upload(type, file)
              e.target.value = ''
            }} />
          </label>
        })}
      </div>
      <div className="pair">
        <label className="field"><span>Accent color</span>
          <div className="line"><input type="color" value={m.accentColor} onChange={e => update({ accentColor: e.target.value })} />
            <input aria-label="Accent hex" className="mono" value={m.accentColor} onChange={e => update({ accentColor: e.target.value })} /></div>
        </label>
        <label className="field"><span>Manifest version</span>
          <select value={m.manifestVersion} onChange={e => onChange(changeVersion(project, e.target.value))}>
            {[...new Set([...versions, m.manifestVersion])].map(v => <option key={v}>{v}</option>)}
          </select>
          {m.manifestVersion === 'devPreview' && <small className="hint">Keep devPreview to preserve the preview format. Choosing a stable version removes packageName from the ZIP.</small>}
        </label>
      </div>
      {m.manifestVersion === 'devPreview' && <label className="field"><span>Package name <small>Optional</small></span>
        <input className="mono" placeholder="com.example.myplugin" maxLength={64} value={m.packageName ?? ''}
          onChange={e => update({ packageName: e.target.value || undefined })} />
      </label>}
      <label className="field"><span>Plugin ID</span><div className="line">
        <input className="mono" value={m.id} onChange={e => update({ id: e.target.value })} />
        <button className="btn" title="Generate new ID" aria-label="Generate new ID" onClick={() => {
          if (window.confirm('Create a new plugin identity? Existing installations will no longer receive updates from this package.')) update({ id: crypto.randomUUID() })
        }}><RotateCcw size={16} /></button>
      </div></label>
    </>}
    {tab === 'Developer' && <>
      <p className="hint">Replace the example publisher and links with your organization’s details before publishing.</p>
      {([['name', 'Developer name'], ['websiteUrl', 'Website URL'], ['privacyUrl', 'Privacy policy URL'], ['termsOfUseUrl', 'Terms of use URL']] as const).map(([key, title]) =>
        <label key={key} className="field"><span>{title}</span>
          <input type={key === 'name' ? 'text' : 'url'} value={m.developer[key]} onChange={e => update({ developer: { ...m.developer, [key]: e.target.value } })} />
        </label>)}
    </>}
    {tab === 'Capabilities' && <>
      <Capabilities project={project} onChange={onChange} report={report} />
      <h3>App permissions</h3>
      <p className="hint">Skills and connectors are registered automatically. Only request additional Microsoft 365 app permissions your plugin needs.</p>
      {([['identity', 'Read user identity'], ['messageTeamMembers', 'Message team members']] as const).map(([key, label]) => {
        const permissions = m.permissions ?? []
        return <label key={key} className="check-row">
          <input type="checkbox" checked={permissions.includes(key)} onChange={e => {
            const next = e.target.checked ? [...permissions, key] : permissions.filter(item => item !== key)
            update({ permissions: next.length ? next : undefined })
          }} />
          <Check size={16} />{label}<span className="spacer" /><code>{key}</code>
        </label>
      })}
      <label className="field"><span>Valid domains</span>
        <textarea rows={4} className="mono" placeholder="app.example.com" defaultValue={m.validDomains?.join('\n')} onChange={e => {
          const domains = e.target.value.split('\n').map(value => value.trim()).filter(Boolean)
          update({ validDomains: domains.length ? domains : undefined })
        }} />
        <small className="hint">One domain per line for Microsoft 365 app content. This does not grant MCP access.</small>
      </label>
    </>}
  </section>
}
