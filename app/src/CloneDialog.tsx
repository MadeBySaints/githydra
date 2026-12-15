import { useEffect, useMemo, useState } from 'react'
import { api, type RemoteRepo } from './api'
import { Modal, useUi } from './ui'
import { hx, type Provider } from './api_hosting'

type Tab = 'url' | 'github' | 'forgejo' | 'gitlab' | 'bitbucket' | 'azure'
const LABEL: Record<Tab, string> = { url: 'URL', github: 'GitHub', forgejo: 'Forgejo / Gitea', gitlab: 'GitLab', bitbucket: 'Bitbucket', azure: 'Azure DevOps' }
const hostOf = (u: string) => { try { return new URL(u).host.toLowerCase() } catch { return '' } }
const sep = (p: string) => (p.includes('\\') ? '\\' : '/')

/** Clone by URL, or import from GitHub / any Forgejo-Gitea server using an access token kept in the OS keychain. */
export function CloneDialog({ onOpen, onClose }: { onOpen: (path: string) => void; onClose: () => void }) {
  const { toast } = useUi()
  const [tab, setTab] = useState<Tab>('url')
  const [url, setUrl] = useState('')
  const [base, setBase] = useState(localStorage.getItem('githydra.forgejo') ?? 'https://git.hydrasoftware.dev')
  const [token, setToken] = useState('')
  const [hasToken, setHasToken] = useState(false)
  const [repos, setRepos] = useState<RemoteRepo[] | null>(null)
  const [filter, setFilter] = useState('')
  const [busy, setBusy] = useState('')
  const [depth, setDepth] = useState('')
  const [branch, setBranch] = useState('')
  const [subs, setSubs] = useState(false)

  const host = tab === 'github' ? 'github.com' : tab === 'bitbucket' ? 'bitbucket.org' : tab === 'azure' ? 'dev.azure.com' : tab === 'gitlab' ? (hostOf(base) || 'gitlab.com') : tab === 'forgejo' ? hostOf(base) : ''
  useEffect(() => { setRepos(null); if (host) api.tokenHas(host).then(setHasToken).catch(() => setHasToken(false)) }, [host])

  const shown = useMemo(() => (repos ?? []).filter(r => r.full_name.toLowerCase().includes(filter.toLowerCase())), [repos, filter])

  const saveToken = async () => {
    try { await api.tokenSet(host, token); setToken(''); setHasToken(true); toast('Token saved to your system keychain') } catch (x) { toast(String(x), 'err') }
  }
  const load = async () => {
    setBusy('Loading repositories…')
    try {
      if (tab === 'forgejo') localStorage.setItem('githydra.forgejo', base)
      setRepos(tab === 'github' || tab === 'forgejo' ? await api.listRepos(tab, base) : await hx.listRepos(tab as Provider, base))
    } catch (x) { toast(String(x), 'err') } finally { setBusy('') }
  }
  const cloneOpts = () => ({ depth: depth.trim() && Number(depth) > 0 ? Number(depth) : undefined, branch: branch.trim() || undefined, subs })
  const clone = async (cloneUrl: string, name: string) => {
    const parent = await api.pickFolder('Choose where to clone')
    if (!parent) return
    const dest = parent.replace(/[\\/]+$/, '') + sep(parent) + name
    setBusy(`Cloning ${name}…`)
    try { await api.clone(cloneUrl, dest, cloneOpts()); onOpen(dest); onClose() } catch (x) { toast(String(x), 'err') } finally { setBusy('') }
  }
  const nameFromUrl = (u: string) => u.replace(/\/+$/, '').split(/[/:]/).pop()!.replace(/\.git$/, '') || 'repo'

  return (
    <Modal title="Clone or import a repository" wide onClose={onClose}>
      <div className="seg">
        {(['url', 'github', 'forgejo', 'gitlab', 'bitbucket', 'azure'] as Tab[]).map(t => <button key={t} className={'tab' + (t === tab ? ' active' : '')} onClick={() => { setTab(t); setBase(t === 'forgejo' ? localStorage.getItem('githydra.forgejo') ?? 'https://git.hydrasoftware.dev' : 'https://') }}>{LABEL[t]}</button>)}
      </div>
      {busy && <div className="faint">{busy}</div>}

      {tab === 'url' && <>
        <input autoFocus placeholder="https://example.com/user/repo.git" value={url} onChange={e => setUrl(e.target.value)} />
        <div className="row"><button className="btn" disabled={!url.trim() || !!busy} style={{ width: 'auto', margin: 0, padding: '7px 18px' }}
          onClick={() => clone(url.trim(), nameFromUrl(url))}>Choose folder & clone</button></div>
        <details className="faint"><summary>Clone options</summary>
          <div className="row" style={{ justifyContent: 'flex-start', flexWrap: 'wrap' }}>
            <label className="faint" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>Shallow depth
              <input style={{ width: 90 }} type="number" min={1} placeholder="full" value={depth} onChange={e => setDepth(e.target.value)} />
            </label>
            <label className="faint" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>Branch
              <input style={{ width: 140 }} placeholder="default" value={branch} onChange={e => setBranch(e.target.value)} />
            </label>
            <label className="faint" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <input type="checkbox" checked={subs} onChange={e => setSubs(e.target.checked)} /> Include submodules
            </label>
          </div>
          <p className="faint">Depth 1 fetches only the latest commit. Your options also apply to the provider tabs.</p>
        </details>
        <p className="faint">For private repos, add an access token under the GitHub or Forgejo tab first. SSH URLs use your own SSH keys.</p>
      </>}

      {tab !== 'url' && <>
        {(tab === 'forgejo' || tab === 'gitlab' || tab === 'azure') && <input placeholder={tab === 'azure' ? 'https://dev.azure.com/YOUR-ORGANIZATION' : tab === 'gitlab' ? 'Server address (blank = gitlab.com), e.g. https://gitlab.example.com' : 'Server address, e.g. https://git.example.com'} value={base} onChange={e => setBase(e.target.value)} />}
        <div className="row" style={{ justifyContent: 'flex-start' }}>
          <input style={{ flex: 1 }} type="password" placeholder={hasToken ? `Token saved for ${host} (enter a new one to replace)` : `Personal access token for ${host}`} value={token} onChange={e => setToken(e.target.value)} />
          <button className="tab" disabled={!token.trim() || !host} onClick={saveToken}>Save token</button>
          {hasToken && <button className="tab" onClick={() => api.tokenDelete(host).then(() => setHasToken(false))}>Forget</button>}
        </div>
        <div className="row" style={{ justifyContent: 'flex-start' }}>
          <button className="btn" disabled={!hasToken || !!busy} style={{ width: 'auto', margin: 0, padding: '7px 18px' }} onClick={load}>Load my repositories</button>
          {repos && <input style={{ flex: 1 }} placeholder="Filter…" value={filter} onChange={e => setFilter(e.target.value)} />}
        </div>
        {repos && <div className="repo-list">
          {shown.map(r => (
            <div key={r.clone_url} className="repo-row">
              <div style={{ flex: 1, minWidth: 0 }}><b>{r.full_name}</b>{r.private && <span className="badge" style={{ marginLeft: 8 }}>private</span>}
                <div className="faint ellipsis">{r.description}</div></div>
              <button className="tab" disabled={!!busy} onClick={() => clone(r.clone_url, r.name)}>Clone</button>
            </div>
          ))}
          {shown.length === 0 && <div className="empty small">No repositories found</div>}
        </div>}
        <p className="faint">The token is stored in your operating system's keychain and only sent to {host || 'that server'}.</p>
      </>}
    </Modal>
  )
}
