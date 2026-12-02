import { useCallback, useEffect, useState } from 'react'
import { tk, type TrackerCfg } from './api_trackers'
import { loadTrackers, saveTrackers, type TrackerState } from './trackerlogic'
import { useUi } from './ui'

/** Integrations > Issue trackers: connect Jira Cloud and Linear. Tokens go to the OS keychain only. */
export function TrackersPanel() {
  const { toast, confirm } = useUi()
  const [st, setSt] = useState<TrackerState>(loadTrackers)
  const [keyed, setKeyed] = useState<{ jira: boolean; linear: boolean }>({ jira: false, linear: false })
  const [busy, setBusy] = useState('')
  const [site, setSite] = useState(st.jira?.site ?? '')
  const [email, setEmail] = useState(st.jira?.email ?? '')
  const [jtok, setJtok] = useState('')
  const [ltok, setLtok] = useState('')

  const jcfg = (): TrackerCfg => ({ kind: 'jira', site: st.jira?.site ?? site, email: st.jira?.email ?? email })
  const lcfg: TrackerCfg = { kind: 'linear', site: '', email: '' }

  const probe = useCallback(async () => {
    const [j, l] = await Promise.all([
      st.jira ? tk.has({ kind: 'jira', site: st.jira.site, email: st.jira.email }).catch(() => false) : false,
      st.linear ? tk.has({ kind: 'linear', site: '', email: '' }).catch(() => false) : false,
    ])
    setKeyed({ jira: j, linear: l })
  }, [st.jira, st.linear])
  useEffect(() => { probe() }, [probe])

  const update = (n: TrackerState) => { setSt(n); saveTrackers(n) }
  const run = async (label: string, f: () => Promise<void>) => {
    setBusy(label)
    try { await f() } catch (x) { toast(String(x), 'err') } finally { setBusy('') }
  }

  const connectJira = () => run('jira', async () => {
    const cfg = { kind: 'jira' as const, site: site.trim(), email: email.trim() }
    const who = await tk.connect(cfg, jtok)
    setJtok('')
    update({ ...st, jira: { site: cfg.site, email: cfg.email, enabled: true } })
    toast(`Connected to Jira as ${who || cfg.email}`)
  })
  const connectLinear = () => run('linear', async () => {
    const who = await tk.connect(lcfg, ltok)
    setLtok('')
    update({ ...st, linear: { enabled: true } })
    toast(`Connected to Linear as ${who}`)
  })
  const test = (cfg: TrackerCfg) => run(cfg.kind, async () => toast(`${cfg.kind === 'jira' ? 'Jira' : 'Linear'}: signed in as ${await tk.test(cfg)}`))
  const drop = (cfg: TrackerCfg) => run(cfg.kind, async () => {
    if (!(await confirm(`Disconnect ${cfg.kind === 'jira' ? 'Jira' : 'Linear'} and delete its saved token from the keychain?`, 'Disconnect'))) return
    await tk.disconnect(cfg)
    const n = { ...st }
    delete n[cfg.kind]
    update(n)
    if (cfg.kind === 'jira') { setSite(''); setEmail('') }
  })

  const jiraOn = !!st.jira && keyed.jira
  const linearOn = !!st.linear && keyed.linear
  return (
    <div className="tk-panel">
      <p className="faint">Connect an issue tracker to list your assigned issues, branch from them and link commits. Tokens are kept in your OS keychain, never in files.</p>

      <div className="card tk-card">
        <h3>Jira Cloud</h3>
        {jiraOn && st.jira ? (
          <>
            <div className="faint">{st.jira.email} · {st.jira.site}</div>
            <label className="check"><input type="checkbox" checked={st.jira.enabled} onChange={e => update({ ...st, jira: { ...st.jira!, enabled: e.target.checked } })} /> Show in Tracker issues</label>
            <div className="row tk-actions">
              <button className="tab" disabled={!!busy} onClick={() => test(jcfg())}>Test connection</button>
              <button className="tab" disabled={!!busy} onClick={() => drop(jcfg())}>Disconnect</button>
            </div>
          </>
        ) : (
          <form onSubmit={e => { e.preventDefault(); connectJira() }}>
            <input placeholder="Site, e.g. your-team.atlassian.net" value={site} onChange={e => setSite(e.target.value)} />
            <input placeholder="Account email" value={email} onChange={e => setEmail(e.target.value)} />
            <input type="password" autoComplete="off" placeholder="API token (id.atlassian.com > Security > API tokens)" value={jtok} onChange={e => setJtok(e.target.value)} />
            <button className="btn" type="submit" disabled={!!busy || !site.trim() || !email.trim() || !jtok.trim()}>{busy === 'jira' ? 'Connecting…' : 'Connect Jira'}</button>
          </form>
        )}
      </div>

      <div className="card tk-card">
        <h3>Linear</h3>
        {linearOn && st.linear ? (
          <>
            <label className="check"><input type="checkbox" checked={st.linear.enabled} onChange={e => update({ ...st, linear: { enabled: e.target.checked } })} /> Show in Tracker issues</label>
            <div className="row tk-actions">
              <button className="tab" disabled={!!busy} onClick={() => test(lcfg)}>Test connection</button>
              <button className="tab" disabled={!!busy} onClick={() => drop(lcfg)}>Disconnect</button>
            </div>
          </>
        ) : (
          <form onSubmit={e => { e.preventDefault(); connectLinear() }}>
            <input type="password" autoComplete="off" placeholder="Personal API key (Linear > Settings > API)" value={ltok} onChange={e => setLtok(e.target.value)} />
            <button className="btn" type="submit" disabled={!!busy || !ltok.trim()}>{busy === 'linear' ? 'Connecting…' : 'Connect Linear'}</button>
          </form>
        )}
      </div>
    </div>
  )
}
