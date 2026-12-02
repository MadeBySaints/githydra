import { cloud } from './api_cloud'
import { getRoot } from './cloudstore'
import { exportSettings, importSettings } from './settingssync'
import { useUi } from './ui'

/** Move preferences, identity profiles and workspaces between computers through the cloud folder. */
export function CloudSettings() {
  const { confirm, toast } = useUi()
  const root = () => { const r = getRoot(); if (!r) toast('Choose a cloud folder first', 'err'); return r }
  const save = async () => {
    const r = root()
    if (!r) return
    try { await cloud.writeSettings(r, exportSettings(localStorage)); toast('Settings saved to the cloud folder') } catch (x) { toast(String(x), 'err') }
  }
  const load = async () => {
    const r = root()
    if (!r || !(await confirm('Replace this computer’s preferences, identity profiles and workspaces with the saved ones? Githydra reloads afterwards.', 'Load'))) return
    try { importSettings(localStorage, await cloud.readSettings(r)); location.reload() } catch (x) { toast(String(x), 'err') }
  }
  return (
    <div>
      <h4>Settings</h4>
      <p className="faint">Preferences, identity profiles and workspaces. Passwords, tokens, API keys, accounts and editor commands are never included.</p>
      <div className="row" style={{ justifyContent: 'flex-start' }}>
        <button className="tab" onClick={save}>Save settings to cloud</button>
        <button className="tab" onClick={load}>Load settings from cloud…</button>
      </div>
    </div>
  )
}
