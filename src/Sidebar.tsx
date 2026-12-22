import { useState, type ReactNode } from 'react'
import {
  ArrowUpRight, BookOpen, ChevronDown, ChevronRight, ChevronsUpDown, CloudUpload, FileText,
  FileJson, Folder, FolderArchive, FolderPlus, Link2, Package, Paperclip, PlugZap, Plus, Scale, Server, Settings2, Sparkles,
} from 'lucide-react'
import { imageUrl } from './icons'
import { pathOf, skillInfo, type Page, type Project } from './model'

export function skillTitle(skill: Project['skills'][number]) {
  return skillInfo(skill).data?.name || skill.folder.split('/').at(-1) || 'Untitled skill'
}

function Collection({ label, icon, count, addLabel, add, children, tourTarget }: {
  label: string; icon: ReactNode; count: number; addLabel: string; add: () => void; children: ReactNode; tourTarget?: string
}) {
  const [open, setOpen] = useState(true)
  return <section className="collection">
    <div className="line" data-tour={tourTarget}>
      <button className="tree-heading" aria-expanded={open} onClick={() => setOpen(!open)}>
        {open ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
        {icon}{label}<span className="counter">{count}</span>
      </button>
      <button className="icon-btn" aria-label={addLabel} title={addLabel} onClick={() => { setOpen(true); add() }}><Plus size={17} /></button>
    </div>
    {open && <div className="tree-items">
      {count ? children : <button className="empty-tree" onClick={add}><Plus size={14} />{addLabel.replace('Add ', 'Create ')}</button>}
    </div>}
  </section>
}

type Props = {
  project: Project
  navigate: (page: Page) => void
  add: (kind: 'skill' | 'server') => void
  plugins: () => void
  create: () => void
  browse: () => void
  files: () => void
  supporting: string[]
  addFile: () => void
}

export function Sidebar({ project, navigate, add, plugins, create, browse, files, supporting, addFile }: Props) {
  const { manifest, page, skills } = project
  const servers = manifest.agentConnectors ?? []
  const src = imageUrl(project.files[pathOf(manifest.icons.color)])
  const folders = new Map<string, string[]>()
  for (const path of supporting) {
    const folder = path.slice(0, path.lastIndexOf('/') + 1)
    const group = folders.get(folder)
    if (group) group.push(path)
    else folders.set(folder, [path])
  }
  return <aside aria-label="Plugin explorer">
    <div className="side-scroll">
      <button className="project-switch" onClick={plugins} title="Switch or create a plugin" aria-label="Switch plugin">
        {src ? <img width="36" height="36" src={src} alt="" /> : <Package size={26} />}
        <span className="project-name"><strong>{manifest.name.short || 'Untitled plugin'}</strong><small>v{manifest.version}</small></span>
        <ChevronsUpDown size={16} />
      </button>
      <div className="explorer-title">
        Explorer
        <button className="icon-btn" title="New plugin" aria-label="Create a new plugin" onClick={create}><FolderPlus size={16} /></button>
      </div>
      <nav>
        <button className="single-nav" data-tour="settings" aria-current={page.kind === 'settings' && 'page'} onClick={() => navigate({ kind: 'settings' })}>
          <Settings2 size={17} />Plugin settings
        </button>
        <Collection label="Skills" icon={<Sparkles className="purple" size={17} />} count={skills.length} tourTarget="skills" addLabel="Add skill" add={() => add('skill')}>
          {skills.map((skill, index) => <button key={index} aria-current={page.kind === 'skill' && index === page.index && 'page'}
            onClick={() => navigate({ kind: 'skill', index })}><FileText size={15} /><span>{skillTitle(skill)}</span></button>)}
        </Collection>
        <Collection label="Connectors" icon={<Server className="teal" size={17} />} count={servers.length} addLabel="Add MCP server" add={() => add('server')}>
          {servers.map((server, index) => <button key={index} aria-current={page.kind === 'server' && index === page.index && 'page'}
            onClick={() => navigate({ kind: 'server', index })}>
            {server.toolSource ? <PlugZap size={15} /> : <Link2 size={15} />}<span>{server.displayName || 'Untitled connector'}</span>
          </button>)}
        </Collection>
        <Collection label="Supporting files" icon={<Paperclip size={17} />} count={supporting.length}
          addLabel="Add supporting file" add={addFile}>
          {Array.from(folders, ([folder, paths]) => <div className="support-folder" key={folder}>
            <div className="folder-label" title={folder || 'Plugin root'}>
              <Folder size={14} />{folder.slice(0, -1) || 'Plugin root'}
            </div>
            {paths.map(path => <button key={path} title={path} aria-current={page.kind === 'file' && page.path === path && 'page'}
              onClick={() => navigate({ kind: 'file', path })}>
              {/\.json$/i.test(path) ? <FileJson size={15} /> : <FileText size={15} />}
              <span>{path.slice(folder.length)}</span>
            </button>)}
          </div>)}
        </Collection>
      </nav>
    </div>
    <div className="side-bottom">
      <button className="drop-box" onClick={browse}>
        <CloudUpload size={24} strokeWidth={1.6} />
        <span>Drop files or <strong>browse</strong></span>
        <small>.zip, .skill, .md</small>
      </button>
      <button className="side-link" onClick={files}><FolderArchive size={16} />Package files</button>
      <a className="side-link" href="https://learn.microsoft.com/en-us/copilot/cowork/cowork-plugin-development" target="_blank" rel="noreferrer">
        <BookOpen size={16} />Documentation<span className="spacer" /><ArrowUpRight size={14} />
      </a>
      <a className="side-link" href="/THIRD_PARTY_NOTICES.txt" target="_blank" rel="noreferrer">
        <Scale size={16} />Licenses &amp; notices<span className="spacer" /><ArrowUpRight size={14} />
      </a>
    </div>
  </aside>
}
