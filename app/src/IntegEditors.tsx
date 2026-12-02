import { useEffect, useState } from 'react'
import { edApi, getCustomCommand, getDefaultEditor, setCustomCommand, setDefaultEditor, type Editor } from './api_editors'
import { useUi } from './ui'

/** Integrations > Editors: detected editors, default choice, custom command template. */
export function EditorsPanel({ repoPath }: { repoPath?: string }) {
  const { toast, ask } = useUi()
  const [found, setFound] = useState<Editor[] | null>(null)
  const [sel, setSel] = useState(getDefaultEditor())
  const [custom, setCustom] = useState(getCustomCommand())

  useEffect(() => { edApi.detect().then(setFound).catch(x => { setFound([]); toast(String(x), 'err') }) }, [toast])

  const pick = (id: string) => { setSel(id); setDefaultEditor(id) }
  const test = async () => {
    const dir = repoPath ?? await ask('Folder to test with (full path)')
    if (!dir) return
    try { toast(await edApi.test(dir, custom)) } catch (x) { toast(String(x), 'err') }
  }

  return (
    <div className="ed-panel">
      <p className="faint">Choose the editor used by &quot;Open repo in editor&quot; and &quot;Open in editor&quot; on files. Editors are found on your PATH and in their usual install folders.</p>
      <div className="ed-list">
        {found === null && <div className="faint">Detecting…</div>}
        {found?.map(ed => (
          <label key={ed.id} className="ed-row" title={ed.exe}>
            <input type="radio" name="ed" checked={sel === ed.id} onChange={() => pick(ed.id)} />
            <b>{ed.name}</b><span className="faint ellipsis">{ed.exe}</span>
          </label>
        ))}
        {found?.length === 0 && <div className="faint">No known editor found. Use the system default or a custom command.</div>}
        <label className="ed-row"><input type="radio" name="ed" checked={sel === 'system'} onChange={() => pick('system')} /><b>System default</b><span className="faint">Whatever your OS opens folders with</span></label>
        <label className="ed-row"><input type="radio" name="ed" checked={sel === 'custom'} onChange={() => pick('custom')} /><b>Custom command</b><span className="faint">Template below</span></label>
      </div>
      <div className="ed-custom">
        <div className="faint">Custom command. Placeholders: <code>{'{path}'}</code> repo folder, <code>{'{file}'}</code> file, <code>{'{line}'}</code> line. It is split into arguments and run directly, never through a shell.</div>
        <div className="ed-line">
          <input className="ed-input" value={custom} spellCheck={false} onChange={e => { setCustom(e.target.value); setCustomCommand(e.target.value) }} />
          <button className="tab" onClick={test}>Test</button>
        </div>
      </div>
    </div>
  )
}
