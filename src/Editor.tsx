import { useCallback, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import CodeMirror, {
  EditorView, Prec, keymap, type Command, type EditorState, type ReactCodeMirrorRef,
} from '@uiw/react-codemirror'
import { redo, redoDepth, undo, undoDepth } from '@codemirror/commands'
import { json } from '@codemirror/lang-json'
import { markdown, markdownLanguage } from '@codemirror/lang-markdown'
import { HighlightStyle, syntaxHighlighting } from '@codemirror/language'
import { styleTags, tags as t } from '@lezer/highlight'
import {
  Bold, Code, Eye, Heading, ImageOff, Italic, Link2, List, ListChecks, ListOrdered,
  Quote, Redo2, Strikethrough, Undo2, type LucideIcon,
} from 'lucide-react'
import Markdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { parseDocument, visit } from 'yaml'
import './editor.css'

interface EditorProps {
  value: string
  onChange: (value: string) => void
  mode: 'json' | 'markdown' | 'instructions' | 'text'
  label: string
  onCursor?: (line: number, column: number) => void
}

const theme = EditorView.theme({}, { dark: true })
const colors = syntaxHighlighting(HighlightStyle.define([
  { tag: [t.punctuation, t.contentSeparator, t.comment], color: '#868ead' },
  { tag: [t.propertyName, t.link, t.url, t.labelName], color: '#82bafa' },
  { tag: [t.string, t.monospace], color: '#7cdbb3' },
  { tag: [t.number, t.special(t.list)], color: '#ffbd5c' },
  { tag: [t.bool, t.null, t.keyword], color: '#cba2fa' },
  { tag: t.heading, color: '#ff934a', fontWeight: '700' },
  { tag: t.strong, color: '#cba2fa', fontWeight: '700' },
  { tag: t.emphasis, fontStyle: 'italic' },
  { tag: t.strikethrough, textDecoration: 'line-through' },
]))

function markdownSupport(frontmatter: boolean) {
  return markdown({
    base: markdownLanguage,
    completeHTMLTags: false,
    extensions: {
      props: [styleTags({
        'ListMark TaskMarker': t.special(t.list),
        CodeMark: t.monospace,
        'LinkMark QuoteMark': t.link,
      })],
      // Consume the YAML as a block so its closing delimiter isn't a Setext heading.
      defineNodes: [
        { name: 'Frontmatter', block: true, style: t.contentSeparator },
        { name: 'YamlKey', style: t.propertyName },
        { name: 'YamlValue', style: t.string },
      ],
      parseBlock: [{
        name: 'Frontmatter',
        before: 'HorizontalRule',
        parse(cx, line) {
          if (!frontmatter || cx.lineStart !== 0 || !/^---\s*$/.test(line.text)) return false
          const offset = line.text.length + 1
          const lines = []
          while (cx.nextLine()) {
            if (/^(---|\.\.\.)\s*$/.test(line.text)) {
              cx.nextLine()
              break
            }
            lines.push(line.text)
          }
          const tokens: ReturnType<typeof cx.elt>[] = []
          visit(parseDocument(lines.join('\n'), { prettyErrors: false }), {
            Scalar(key, { range }) {
              if (!range || range[0] === range[1]) return
              const name = key === 'key' ? 'YamlKey' : 'YamlValue'
              tokens.push(cx.elt(name, offset + range[0], offset + range[1]))
            },
          })
          cx.addElement(cx.elt('Frontmatter', 0, cx.prevLineEnd(), tokens))
          return true
        },
      }],
    },
  })
}

const languages = { json: json(), markdown: markdownSupport(true), instructions: markdownSupport(false), text: [] }
const basicSetup = {
  foldGutter: false,
  autocompletion: false,
  completionKeymap: false,
  highlightSelectionMatches: false,
}
const instructionsSetup = {
  ...basicSetup,
  allowMultipleSelections: false,
  rectangularSelection: false,
  closeBrackets: false,
  bracketMatching: false,
}

function replace(view: EditorView, from: number, to: number, before: string, text: string, after: string) {
  const start = from + before.length
  const end = start + text.length
  const backwards = view.state.selection.main.head < view.state.selection.main.anchor
  view.dispatch({
    changes: { from, to, insert: before + text + after },
    selection: backwards ? { anchor: end, head: start } : { anchor: start, head: end },
    userEvent: 'input.format',
    scrollIntoView: true,
  })
  return true
}

function wrap(mark: string, placeholder: string): Command {
  // A single star from a **bold** delimiter is not an italic delimiter.
  const wrapped = (left: string, right: string) => left.endsWith(mark) && right.startsWith(mark) &&
    !(mark === '*' && left.endsWith('**') && !left.endsWith('***'))
  return view => {
    const range = view.state.selection.main
    const doc = view.state.doc
    const raw = doc.sliceString(range.from, range.to)
    const selected = raw.trim()
    const from = range.from + raw.indexOf(selected)
    const to = selected ? from + selected.length : range.to
    if (selected.length >= 2 * mark.length && wrapped(selected, selected)) {
      return replace(view, from, to, '', selected.slice(mark.length, -mark.length), '')
    }
    const left = doc.sliceString(Math.max(0, from - 3), from)
    const right = doc.sliceString(to, to + 3)
    if (wrapped(left, right)) {
      return replace(view, from - mark.length, to + mark.length, '', selected, '')
    }
    return replace(view, from, to, mark, selected || placeholder, mark)
  }
}

const insertLink: Command = view => {
  const { from, to } = view.state.selection.main
  const text = view.state.sliceDoc(from, to)
  if (!text || /^https?:\/\/\S+$/i.test(text)) {
    return replace(view, from, to, '[', 'link text', `](${text || 'https://'})`)
  }
  return replace(view, from, to, `[${text}](`, 'https://', ')')
}

function prefixLines(prefix: string, matches: RegExp): Command {
  return view => {
    const { state } = view
    const { from, to } = state.selection.main
    const first = state.doc.lineAt(from).number
    const last = state.doc.lineAt(Math.max(from, to - 1)).number
    const lines = []
    for (let i = first; i <= last; i++) {
      const line = state.doc.line(i)
      if (first !== last && !line.text.trim()) continue
      const indent = line.text.match(/^\s*/)![0].length
      const marker = line.text.slice(indent).match(/^(?:#{1,6}\s+|>\s?|(?:[-+*]|\d+[.)])\s+(?:\[[ xX]\]\s+)?)/)?.[0] ?? ''
      lines.push({ from: line.from + indent, marker })
    }
    const remove = lines.every(line => matches.test(line.marker))
    const changes = state.changes(lines.map(({ from, marker }, i) => ({
      from,
      to: from + marker.length,
      insert: remove ? '' : prefix === '1. ' ? `${i + 1}. ` : matches.test(marker) ? marker : prefix,
    })))
    view.dispatch({
      changes,
      selection: state.selection.map(changes, 1),
      userEvent: 'input.format',
      scrollIntoView: true,
    })
    return true
  }
}

interface Tool {
  name: string
  icon: LucideIcon
  run: Command
  key?: string
}

const tools: Tool[][] = [
  [
    { name: 'Heading', icon: Heading, run: prefixLines('# ', /^#/) },
    { name: 'Bold', icon: Bold, run: wrap('**', 'bold text'), key: 'Mod-b' },
    { name: 'Italic', icon: Italic, run: wrap('*', 'italic text'), key: 'Mod-i' },
    { name: 'Strikethrough', icon: Strikethrough, run: wrap('~~', 'strikethrough'), key: 'Mod-Shift-x' },
  ],
  [
    { name: 'Bulleted list', icon: List, run: prefixLines('- ', /^[-+*]\s+$/) },
    { name: 'Numbered list', icon: ListOrdered, run: prefixLines('1. ', /^\d+[.)]\s+$/) },
    { name: 'Checklist', icon: ListChecks, run: prefixLines('- [ ] ', /\[/) },
  ],
  [
    { name: 'Insert link', icon: Link2, run: insertLink, key: 'Mod-k' },
    { name: 'Inline code', icon: Code, run: wrap('`', 'code') },
    { name: 'Blockquote', icon: Quote, run: prefixLines('> ', /^>/) },
  ],
  [
    { name: 'Undo', icon: Undo2, run: undo, key: 'Mod-z' },
    { name: 'Redo', icon: Redo2, run: redo, key: 'Mod-Shift-z' },
  ],
]
const shortcuts = Prec.high(keymap.of(tools.flat().flatMap(({ key, run }) => key ? [{ key, run }] : [])))
const modifier = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform) ? 'Meta' : 'Control'

function shortcut(key: string) {
  return key.replace('Mod', modifier).replaceAll('-', '+').replace(/.$/, letter => letter.toUpperCase())
}

function navigateToolbar(event: KeyboardEvent<HTMLDivElement>) {
  if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
  const buttons = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('button:enabled'))
  const current = buttons.indexOf(event.target as HTMLButtonElement)
  const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 :
    (current + (event.key === 'ArrowRight' ? 1 : -1) + buttons.length) % buttons.length
  event.preventDefault()
  buttons[next].focus()
}

export function Editor({ value, mode, label, onChange, onCursor }: EditorProps) {
  const instructions = mode === 'instructions'
  const editor = useRef<ReactCodeMirrorRef>(null)
  const [preview, setPreview] = useState(false)
  const [canUndo, setCanUndo] = useState(false)
  const [canRedo, setCanRedo] = useState(false)
  const [tabStop, setTabStop] = useState('Heading')

  // React CodeMirror reconfigures the entire extension set when callback identities change.
  const handlers = useRef({ onChange, onCursor })
  useLayoutEffect(() => { handlers.current = { onChange, onCursor } }, [onChange, onCursor])
  const change = useCallback((next: string) => handlers.current.onChange(next), [])
  const report = useCallback((state: EditorState) => {
    const pos = state.selection.main.head
    const line = state.doc.lineAt(pos)
    handlers.current.onCursor?.(line.number, pos - line.from + 1)
    if (instructions) {
      setCanUndo(undoDepth(state) > 0)
      setCanRedo(redoDepth(state) > 0)
    }
  }, [instructions])
  const extensions = useMemo(() => [
    languages[mode], colors,
    EditorView.contentAttributes.of({ 'aria-label': label, spellcheck: 'false' }),
    EditorView.updateListener.of(update => {
      if (update.selectionSet || update.docChanged) report(update.state)
    }),
    EditorView.lineWrapping,
    ...(instructions ? [shortcuts] : []),
  ], [mode, instructions, label, report])

  const activeTool = preview ? 'Preview' :
    (tabStop === 'Undo' && !canUndo) || (tabStop === 'Redo' && !canRedo) ? 'Heading' : tabStop

  return (
    <div className={`plugin-editor plugin-editor--${mode}`}>
      {instructions && (
        <div className="editor-toolbar" role="toolbar" aria-label="Markdown formatting" onKeyDown={navigateToolbar}>
          <div className="editor-tools">
            {tools.map(group => (
              <div className="editor-tool-group" key={group[0].name}>
                {group.map(({ name, icon: Icon, run, key }) => (
                  <button
                    key={name}
                    type="button"
                    aria-label={name}
                    aria-keyshortcuts={key && shortcut(key)}
                    title={key ? `${name} (${shortcut(key).replace('Control', 'Ctrl').replace('Meta', '⌘')})` : name}
                    disabled={preview || (run === undo && !canUndo) || (run === redo && !canRedo)}
                    tabIndex={activeTool === name ? 0 : -1}
                    onFocus={() => setTabStop(name)}
                    onMouseDown={event => event.preventDefault()}
                    onClick={() => {
                      const view = editor.current?.view
                      if (!view) return
                      view.focus()
                      run(view)
                    }}
                  >
                    <Icon size={16} aria-hidden="true" />
                  </button>
                ))}
              </div>
            ))}
          </div>
          <button
            className="editor-preview-toggle"
            type="button"
            aria-label="Preview"
            aria-pressed={preview}
            title={preview ? 'Return to editor' : 'Preview Markdown'}
            tabIndex={activeTool === 'Preview' ? 0 : -1}
            onFocus={() => setTabStop('Preview')}
            onClick={() => setPreview(!preview)}
          >
            <Eye size={16} aria-hidden="true" />
            <span>Preview</span>
          </button>
        </div>
      )}
      <CodeMirror
        ref={editor}
        className="editor-source"
        hidden={preview}
        value={value}
        height="100%"
        theme={theme}
        basicSetup={instructions ? instructionsSetup : basicSetup}
        indentWithTab={!instructions}
        extensions={extensions}
        onChange={change}
        onCreateEditor={(_, state) => report(state)}
      />
      {preview && (
        <div className="editor-preview" role="region" aria-label={`${label} preview`} tabIndex={0}>
          <Markdown
            skipHtml
            remarkPlugins={[remarkGfm]}
            components={{
              a: ({ children }) => <span className="editor-preview-link">{children}</span>,
              img: ({ alt }) => <span className="editor-preview-image"><ImageOff size={14} /> {alt || 'Image'}</span>,
            }}
          >
            {value}
          </Markdown>
        </div>
      )}
    </div>
  )
}
