import { useLayoutEffect, useRef } from 'react'
import { ArrowLeft, ArrowRight, Check, Download, PackagePlus, Settings2, ShieldCheck, Sparkles } from 'lucide-react'
import './tour.css'

export const tourSteps = [
  {
    target: 'privacy', icon: ShieldCheck, explorer: false,
    title: 'Your work stays private',
    body: <>Plugin Studio saves your work <strong>only in this browser</strong>. It never sends your files, settings or edits to a server.</>,
  },
  {
    target: 'create', icon: PackagePlus, explorer: false,
    title: 'Create or import a plugin',
    body: <>Choose <strong>+ New plugin</strong> to start from scratch. Use <strong>Import</strong> or drop a plugin ZIP or skill file into the editor to build on existing work.</>,
  },
  {
    target: 'settings', icon: Settings2, explorer: true,
    title: 'Set up your plugin',
    body: <>In the explorer, open <strong>Plugin settings</strong> to change the name, logo and version. Add publisher details and choose permissions here too.</>,
  },
  {
    target: 'skills', icon: Sparkles, explorer: true,
    title: 'Add skills and connectors',
    body: <>Use <strong>+</strong> beside Skills to add instructions or beside Connectors to add an MCP server. Switch between <strong>Visual</strong> and <strong>Code</strong> as you edit.</>,
  },
  {
    target: 'download', icon: Download, explorer: false,
    title: 'Take your plugin with you',
    body: <><strong>Download ZIP</strong> checks your plugin and packages it locally. Keep a copy before switching devices or clearing your browser data.</>,
  },
]

export function Tour({ index, go, close, saveError }: {
  index: number; go: (index: number) => void; close: () => void; saveError?: string
}) {
  const layer = useRef<HTMLDialogElement>(null)
  const spotlight = useRef<HTMLDivElement>(null)
  const card = useRef<HTMLDivElement>(null)
  const next = useRef<HTMLButtonElement>(null)
  const step = tourSteps[index]
  const last = index === tourSteps.length - 1
  const advance = () => last ? close() : go(index + 1)

  useLayoutEffect(() => {
    const dialog = layer.current!
    dialog.showModal()
    next.current?.focus()
    return () => dialog.close()
  }, [])

  useLayoutEffect(() => {
    const dialog = layer.current!
    const ring = spotlight.current!
    const panel = card.current!
    const target = document.querySelector<HTMLElement>(`[data-tour="${step.target}"]`)!
    const sidebar = target.closest('aside')
    const previousScroll = sidebar?.scrollTop
    if (sidebar) sidebar.scrollTop = 0
    if (!dialog.contains(document.activeElement)) next.current?.focus()

    function place() {
      const rect = target.getBoundingClientRect()
      const width = dialog.clientWidth
      const height = dialog.clientHeight
      const centerX = rect.left + rect.width / 2
      const centerY = rect.top + rect.height / 2
      const gap = 22
      const margin = 12
      const right = step.explorer && rect.right + gap + panel.offsetWidth <= width - margin
      const above = !right && rect.top > height - rect.bottom
      const available = right ? height - margin : above ? rect.top - gap : height - rect.bottom - gap
      panel.style.setProperty('--available', `${available - margin}px`)
      const left = right ? rect.right + gap : Math.max(margin, Math.min(centerX - panel.offsetWidth / 2, width - panel.offsetWidth - margin))
      const top = right ? Math.max(margin, Math.min(centerY - panel.offsetHeight / 2, height - panel.offsetHeight - margin))
        : above ? rect.top - gap - panel.offsetHeight : rect.bottom + gap
      const arrow = right ? centerY - top : centerX - left
      panel.dataset.placement = right ? 'right' : above ? 'above' : 'below'
      panel.style.setProperty('--arrow', `${arrow}px`)
      panel.style.left = `${left}px`
      panel.style.top = `${top}px`
      Object.assign(ring.style, {
        left: `${rect.left - 4}px`, top: `${rect.top - 4}px`,
        width: `${rect.width + 8}px`, height: `${rect.height + 8}px`,
      })
    }
    place()
    const observer = new ResizeObserver(place)
    for (const element of [dialog, target, panel]) observer.observe(element)
    document.fonts.addEventListener('loadingdone', place)
    return () => {
      observer.disconnect()
      document.fonts.removeEventListener('loadingdone', place)
      if (sidebar && previousScroll !== undefined) sidebar.scrollTop = previousScroll
    }
  }, [step])

  return <dialog className="tour" ref={layer} aria-label="Plugin Studio tour" aria-describedby="tour-copy"
    onCancel={close} onKeyDown={e => {
      if (e.key === 'Escape') e.stopPropagation()
      if (e.key === 'ArrowRight') advance()
      if (e.key === 'ArrowLeft' && index > 0) go(index - 1)
    }}>
    <div className="tour-spotlight" ref={spotlight} />
    <div className="tour-card" data-explorer={step.explorer} ref={card}>
      <div className="tour-content">
        <div className="line">
          <span className="tour-icon"><step.icon size={20} /></span>
          <span className="spacer" />
          <span className="tour-progress" aria-hidden="true">
            {tourSteps.map((item, i) => <i key={item.target} className={i <= index ? 'filled' : ''} />)}
          </span>
          <small>Step {index + 1} of {tourSteps.length}</small>
        </div>
        <div id="tour-copy" aria-live="polite" aria-atomic="true">
          <h2>{step.title}</h2>
          <p>{index === 0 && saveError
            ? <>Your plugin data is never uploaded. <strong>Browser storage is unavailable</strong>, so download a ZIP before leaving.</>
            : step.body}</p>
        </div>
        <div className="line tour-actions">
          {!last && <button className="text-btn" onClick={close}>Skip tour</button>}
          <span className="spacer" />
          {index > 0 && <button className="btn" onClick={() => go(index - 1)}><ArrowLeft size={15} />Previous</button>}
          <button className="btn primary" ref={next} onClick={advance}>
            {last ? <>Finish <Check size={15} /></> : <>Next <ArrowRight size={15} /></>}
          </button>
        </div>
      </div>
    </div>
  </dialog>
}
