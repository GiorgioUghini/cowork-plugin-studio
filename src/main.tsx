import { createRoot } from 'react-dom/client'
import { App } from './App'
import { openWorkspace, createPlugin } from './workspace'
import { message } from './model'
import './style.css'

const root = createRoot(document.getElementById('root')!)
openWorkspace().then(({ recent, project, firstVisit }) => root.render(<App initial={project} recent={recent} firstVisit={firstVisit} />))
  .catch(error => root.render(<App initial={createPlugin('Untitled plugin')} recent={[]} storageError={message(error)} />))
