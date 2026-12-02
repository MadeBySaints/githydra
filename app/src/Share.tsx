import { useState } from 'react'
import { share } from './api_share'
import { Modal, useUi } from './ui'

/** Hand uncommitted work to someone else, or apply what they sent, without a server in between. */
export function ShareDialog({ path, count, onClose, onChanged }: { path: string; count: number; onClose: () => void; onChanged: () => void }) {
  const { confirm, toast } = useUi()
  const [text, setText] = useState('')
  const ok = () => confirm(`The patch contains the full content of your ${count} changed file${count === 1 ? '' : 's'}, including new files that are not ignored. Check there are no secrets in them.`, 'Continue')
  const copy = async () => { if (!(await ok())) return; try { await navigator.clipboard.writeText(await share.create(path)); toast('Patch copied to the clipboard') } catch (x) { toast(String(x), 'err') } }
  const save = async () => { if (!(await ok())) return; try { const f = await share.saveAs(path); if (f) toast(`Saved ${f}`) } catch (x) { toast(String(x), 'err') } }
  const apply = async (checkOnly: boolean) => {
    if (!checkOnly && !(await confirm('Apply this patch to your working tree? Only apply patches from people you trust.', 'Apply'))) return
    try { toast(await share.apply(path, text, checkOnly)); if (!checkOnly) { setText(''); onChanged() } } catch (x) { toast(String(x), 'err'); if (!checkOnly) onChanged() }
  }
  return (
    <Modal title="Share changes" wide onClose={onClose}>
      <h4>Send yours</h4>
      <div className="row" style={{ justifyContent: 'flex-start' }}>
        <button className="tab" disabled={!count} onClick={copy}>Copy as patch</button>
        <button className="tab" disabled={!count} onClick={save}>Save patch file…</button>
        {!count && <span className="faint">No uncommitted changes.</span>}
      </div>
      <h4>Apply theirs</h4>
      <textarea className="share-in" rows={10} placeholder="Paste a patch here (starts with “diff --git”)" value={text} onChange={e => setText(e.target.value)} />
      <div className="row">
        <button className="tab" disabled={!text.trim()} onClick={() => apply(true)}>Check</button>
        <button className="tab" disabled={!text.trim()} onClick={() => apply(false)}>Apply</button>
      </div>
      <p className="faint">Patch files can also be applied from Tools → patches.</p>
    </Modal>
  )
}
