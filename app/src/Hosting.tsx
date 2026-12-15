import { useCallback, useEffect, useRef, useState } from 'react'
import { api } from './api'
import { hx, loadAccounts, saveAccounts, type Account, type CiStatus, type HComment, type HostInfo, type Issue, type LaunchpadData, type LpItem, type Pr, type Provider, type Review } from './api_hosting'
import { AiPrSuggest } from './IntegAi'
import { Modal, useUi } from './ui'

const PROVIDERS: { id: Provider; label: string; host: string; tokenHelp: string }[] = [
  { id: 'github', label: 'GitHub', host: 'github.com', tokenHelp: 'Personal access token (repo scope)' },
  { id: 'gitlab', label: 'GitLab', host: 'gitlab.com', tokenHelp: 'Personal access token (api scope)' },
  { id: 'forgejo', label: 'Forgejo / Gitea', host: '', tokenHelp: 'Access token (repository, issue, user scopes)' },
  { id: 'bitbucket', label: 'Bitbucket Cloud', host: 'bitbucket.org', tokenHelp: 'username:app_password (app password with PR, issue, repo scopes)' },
  { id: 'azure', label: 'Azure DevOps', host: 'dev.azure.com', tokenHelp: 'Personal access token (Code, Work Items)' },
]
const when = (iso: string) => { const t = Date.parse(iso); return isNaN(t) ? '' : new Date(t).toLocaleDateString() }
const stateCls = (s: string) => 'hx-state hx-' + s

// ---------------------------------------------------------------- CI badge

const infoCache = new Map<string, Promise<HostInfo | null>>()
const ciCache = new Map<string, Promise<CiStatus | null>>()
export function CiBadge({ path, sha }: { path: string; sha: string }) {
  const [st, setSt] = useState<CiStatus | null>(null)
  useEffect(() => {
    let alive = true
    setSt(null)
    let info = infoCache.get(path)
    if (!info) { info = hx.info(path).catch(() => null); infoCache.set(path, info) }
    info.then(i => {
      if (!i || !i.has_token) return null
      const key = path + '@' + sha
      let p = ciCache.get(key)
      if (!p) { p = hx.ci(path, sha).catch(() => null); ciCache.set(key, p) }
      return p
    }).then(s => { if (alive) setSt(s ?? null) })
    return () => { alive = false }
  }, [path, sha])
  if (!st || st.overall === 'none') return null
  const icon = { success: '✔', failure: '✖', pending: '●', neutral: '○' }[st.overall]
  return (
    <span className={'hx-ci hx-ci-' + st.overall} title={st.checks.map(c => `${c.state}: ${c.name}`).join('\n')}
      onClick={() => st.checks[0]?.url && hx.openUrl(st.checks[0].url).catch(() => {})}>
      {icon} CI {st.overall} ({st.checks.length})
    </span>
  )
}

// ---------------------------------------------------------------- PR / Issues for the open repository

type Sel = { kind: 'pr'; n: Pr } | { kind: 'issue'; n: Issue } | null

export function HostingModal({ path, branch, onClose }: { path: string; branch: string | null; onClose: () => void }) {
  const { toast, confirm } = useUi()
  const [info, setInfo] = useState<HostInfo | null>(null)
  const [err, setErr] = useState('')
  const [tab, setTab] = useState<'pr' | 'issue' | 'new-pr' | 'new-issue'>('pr')
  const [state, setState] = useState<'open' | 'closed' | 'all'>('open')
  const [prs, setPrs] = useState<Pr[]>([])
  const [issues, setIssues] = useState<Issue[]>([])
  const [sel, setSel] = useState<Sel>(null)
  const [comments, setComments] = useState<HComment[]>([])
  const [reviews, setReviews] = useState<Review[]>([])
  const [text, setText] = useState('')
  const [busy, setBusy] = useState('')
  const [form, setForm] = useState({ title: '', body: '', head: branch ?? '', base: 'main', draft: false })
  const [accounts, setAccounts] = useState(false)

  const fail = (x: unknown) => toast(String(x), 'err')
  useEffect(() => { hx.info(path).then(setInfo).catch(x => setErr(String(x))) }, [path, accounts])

  const load = useCallback(async () => {
    if (!info?.has_token) return
    setBusy('Loading…'); setSel(null)
    try { if (tab === 'pr') setPrs(await hx.prList(path, state)); else if (tab === 'issue') setIssues(await hx.issueList(path, state)) }
    catch (x) { toast(String(x), 'err') } finally { setBusy('') }
  }, [info, tab, state, path, toast])
  useEffect(() => { if (tab === 'pr' || tab === 'issue') load() }, [load, tab])

  const open = async (s: NonNullable<Sel>) => {
    setSel(s); setComments([]); setReviews([]); setText('')
    try {
      if (s.kind === 'pr') { setComments(await hx.prComments(path, s.n.number)); setReviews(await hx.prReviews(path, s.n.number).catch(() => [])) }
      else setComments(await hx.issueComments(path, s.n.number))
    } catch (x) { fail(x) }
  }
  const run = async (label: string, f: () => Promise<unknown>, reload = true) => {
    setBusy(label + '…')
    try { const r = await f(); if (typeof r === 'string') toast(r); if (reload) await load() } catch (x) { fail(x) } finally { setBusy('') }
  }
  const comment = async () => {
    if (!sel || !text.trim()) return
    await run('Commenting', () => sel.kind === 'pr' ? hx.prComment(path, sel.n.number, text) : hx.issueComment(path, sel.n.number, text), false)
    setText(''); open(sel)
  }
  const merge = async (method: 'merge' | 'squash' | 'rebase') => {
    if (sel?.kind !== 'pr' || !(await confirm(`${method[0].toUpperCase() + method.slice(1)} #${sel.n.number} into ${sel.n.target}?`, 'Merge'))) return
    await run('Merging', () => hx.prMerge(path, sel.n.number, method))
  }
  const review = async (verdict: 'approve' | 'request-changes' | 'comment') => {
    if (sel?.kind !== 'pr') return
    if (verdict === 'request-changes' && !(await confirm(`Request changes on #${sel.n.number}? Add your reason to the comment box first if you want it sent.`, 'Request changes'))) return
    const body = text
    await run(verdict === 'approve' ? 'Approving' : verdict === 'request-changes' ? 'Requesting changes' : 'Sending review', () => hx.prReview(path, sel.n.number, verdict, body))
    if (verdict !== 'request-changes') setText('')
    open(sel)
  }

  const repoName = info ? `${info.repo.host}/${info.repo.full}` : ''
  const noToken = info && !info.has_token
  return (
    <Modal title={`Pull requests & issues${repoName ? ' · ' + repoName : ''}`} wide onClose={onClose}>
      {err && <div className="hx-note">{err}</div>}
      {noToken && <div className="hx-note">No access token for {info.repo.host}. <button className="link" onClick={() => setAccounts(true)}>Add account…</button></div>}
      {info?.has_token && <>
        <div className="seg hx-seg">
          {([['pr', 'Pull requests'], ['issue', 'Issues'], ['new-pr', '＋ New PR'], ['new-issue', '＋ New issue']] as const).map(([t, l]) =>
            <button key={t} className={'tab' + (tab === t ? ' active' : '')} onClick={() => { setTab(t); setSel(null) }}>{l}</button>)}
          <span className="spacer" />
          {(tab === 'pr' || tab === 'issue') && <select value={state} onChange={e => setState(e.target.value as typeof state)}>
            <option value="open">Open</option><option value="closed">Closed</option><option value="all">All</option></select>}
          <button className="tab" onClick={() => setAccounts(true)}>Accounts</button>
        </div>
        {busy && <div className="faint">{busy}</div>}

        {(tab === 'pr' || tab === 'issue') && !sel && <div className="repo-list hx-list">
          {tab === 'pr' && prs.map(p => (
            <div key={p.number} className="repo-row hx-row" onClick={() => open({ kind: 'pr', n: p })}>
              <span className={stateCls(p.state)}>{p.draft ? 'draft' : p.state}</span>
              <div className="hx-grow"><b>#{p.number} {p.title}</b><div className="faint ellipsis">{p.author} · {p.source} → {p.target} · {when(p.updated)}{p.comments ? ` · ${p.comments} comments` : ''}</div></div>
            </div>))}
          {tab === 'issue' && issues.map(i => (
            <div key={i.number} className="repo-row hx-row" onClick={() => open({ kind: 'issue', n: i })}>
              <span className={stateCls(i.state)}>{i.state}</span>
              <div className="hx-grow"><b>#{i.number} {i.title}</b><div className="faint ellipsis">{i.author} · {when(i.updated)}{i.labels.map(l => <span key={l} className="badge" style={{ marginLeft: 6 }}>{l}</span>)}</div></div>
            </div>))}
          {!busy && (tab === 'pr' ? prs : issues).length === 0 && <div className="empty small">Nothing here</div>}
        </div>}

        {sel && <div className="hx-detail">
          <div className="row" style={{ justifyContent: 'flex-start' }}>
            <button className="tab" onClick={() => setSel(null)}>← Back</button>
            <span className={stateCls(sel.n.state)}>{sel.n.state}</span>
            <button className="link" onClick={() => hx.openUrl(sel.n.url).catch(fail)}>Open in browser</button>
          </div>
          <h3>#{sel.n.number} {sel.n.title}</h3>
          <div className="faint">{sel.n.author}{sel.kind === 'pr' && ` · ${sel.n.source} → ${sel.n.target}`} · {when(sel.n.created)}</div>
          {sel.n.body && <pre className="body">{sel.n.body}</pre>}
          {sel.kind === 'pr' && reviews.length > 0 && <div className="hx-reviews">{reviews.map(r => <span key={r.author} className={'hx-rev hx-rev-' + r.state}>{r.author}: {r.state.replace('_', ' ')}</span>)}</div>}
          {sel.kind === 'pr' && <CiLine path={path} sha={sel.n.source} />}
          <div className="hx-comments">{comments.map((c, i) => <div key={i} className="hx-comment"><div className="faint"><b>{c.author}</b> · {when(c.created)}</div><pre className="body">{c.body}</pre></div>)}</div>
          <textarea className="hx-text" placeholder="Write a comment…" aria-label="Comment" value={text} onChange={e => setText(e.target.value)} />
          <div className="row" style={{ justifyContent: 'flex-start', flexWrap: 'wrap' }}>
            <button className="btn" style={{ width: 'auto', margin: 0, padding: '6px 16px' }} disabled={!text.trim() || !!busy} onClick={comment}>Comment</button>
            {sel.n.state === 'open' && sel.kind === 'pr' && <>
              <button className="tab" disabled={!!busy} onClick={() => review('approve')}>Approve</button>
              <button className="tab" disabled={!!busy} onClick={() => review('request-changes')}>Request changes</button>
              <button className="tab" disabled={!!busy} onClick={() => review('comment')}>Review comment</button>
              <button className="tab" disabled={!!busy} onClick={() => merge('merge')}>Merge</button>
              <button className="tab" disabled={!!busy} onClick={() => merge('squash')}>Squash &amp; merge</button>
              <button className="tab" disabled={!!busy} onClick={() => merge('rebase')}>Rebase &amp; merge</button>
              <button className="tab" disabled={!!busy} onClick={async () => { if (await confirm(`Close #${sel.n.number} without merging?`, 'Close')) { await run('Closing', () => hx.prClose(path, sel.n.number)) } }}>Close</button>
            </>}
            {sel.n.state === 'open' && sel.kind === 'issue' &&
              <button className="tab" disabled={!!busy} onClick={() => run('Closing', () => hx.issueClose(path, sel.n.number))}>Close issue</button>}
          </div>
        </div>}

        {tab === 'new-pr' && <div className="hx-form">
          <div className="row" style={{ justifyContent: 'flex-start' }}>
            <input style={{ flex: 1 }} placeholder="Source branch (must be pushed)" value={form.head} onChange={e => setForm({ ...form, head: e.target.value })} />
            <span>→</span>
            <input style={{ flex: 1 }} placeholder="Target branch" value={form.base} onChange={e => setForm({ ...form, base: e.target.value })} />
          </div>
          <input placeholder="Title" value={form.title} onChange={e => setForm({ ...form, title: e.target.value })} />
          <textarea className="hx-text" placeholder="Description" value={form.body} onChange={e => setForm({ ...form, body: e.target.value })} />
          <AiPrSuggest path={path} head={form.head.trim()} base={form.base.trim()} onUse={(title, body) => setForm(f => ({ ...f, title, body }))} />
          <label className="check"><input type="checkbox" checked={form.draft} onChange={e => setForm({ ...form, draft: e.target.checked })} /> Draft</label>
          <div className="row"><button className="btn" style={{ width: 'auto', margin: 0, padding: '7px 18px' }} disabled={!form.title.trim() || !form.head.trim() || !form.base.trim() || !!busy}
            onClick={() => run('Creating', async () => { const p = await hx.prCreate(path, form.title, form.body, form.head.trim(), form.base.trim(), form.draft); toast(`Created #${p.number}`); setTab('pr'); setForm({ ...form, title: '', body: '' }) }, false)}>Create pull request</button></div>
        </div>}
        {tab === 'new-issue' && <div className="hx-form">
          <input placeholder="Title" value={form.title} onChange={e => setForm({ ...form, title: e.target.value })} />
          <textarea className="hx-text" placeholder="Description" value={form.body} onChange={e => setForm({ ...form, body: e.target.value })} />
          <div className="row"><button className="btn" style={{ width: 'auto', margin: 0, padding: '7px 18px' }} disabled={!form.title.trim() || !!busy}
            onClick={() => run('Creating', async () => { const i = await hx.issueCreate(path, form.title, form.body); toast(`Created #${i.number}`); setTab('issue'); setForm({ ...form, title: '', body: '' }) }, false)}>Create issue</button></div>
        </div>}
      </>}
      {accounts && <AccountsModal onClose={() => setAccounts(false)} />}
    </Modal>
  )
}

function CiLine({ path, sha }: { path: string; sha: string }) {
  const [st, setSt] = useState<CiStatus | null>(null)
  useEffect(() => { setSt(null); hx.ci(path, sha).then(setSt).catch(() => {}) }, [path, sha])
  if (!st || st.overall === 'none') return null
  return <div className="hx-checks">{st.checks.map((c, i) => <span key={i} className={'hx-ci hx-ci-' + c.state} onClick={() => c.url && hx.openUrl(c.url).catch(() => {})}>{c.name}: {c.state}</span>)}</div>
}

// ---------------------------------------------------------------- Accounts (tokens + OAuth device login)

export function AccountsModal({ onClose }: { onClose: () => void }) {
  const { toast } = useUi()
  const [accts, setAccts] = useState<Account[]>(loadAccounts)
  const [kind, setKind] = useState<Provider>('github')
  const [host, setHost] = useState('github.com')
  const [org, setOrg] = useState('')
  const [token, setToken] = useState('')
  const [clientId, setClientId] = useState('')
  const [login, setLogin] = useState<{ code: string; uri: string } | null>(null)
  const [who, setWho] = useState<Record<string, string>>({})
  const stop = useRef(false)
  useEffect(() => () => { stop.current = true }, [])

  const prov = PROVIDERS.find(p => p.id === kind)!
  const pickKind = (k: Provider) => { setKind(k); setHost(PROVIDERS.find(p => p.id === k)!.host); setLogin(null) }
  const cleanHost = (h: string) => h.trim().replace(/^https?:\/\//, '').replace(/\/.*$/, '').toLowerCase()
  const remember = async (h: string, cid?: string) => {
    const next = [...accts.filter(a => a.host !== h), { kind, host: h, org: kind === 'azure' ? org.trim() || undefined : undefined, clientId: cid || accts.find(a => a.host === h)?.clientId }]
    setAccts(next); saveAccounts(next)
    if (!(kind === 'github' && h === 'github.com')) { try { await hx.setKind(h, kind) } catch { /* ignore */ } }
    hx.whoami(kind, h, org.trim() || undefined).then(w => setWho(v => ({ ...v, [h]: w }))).catch(() => {})
  }
  const saveToken = async () => {
    const h = cleanHost(host)
    try { await api.tokenSet(h, token); setToken(''); await remember(h); toast('Token saved to your system keychain') } catch (x) { toast(String(x), 'err') }
  }
  const startLogin = async () => {
    const h = cleanHost(host)
    try {
      const d = await hx.oauthStart(kind, h, clientId)
      setLogin({ code: d.user_code, uri: d.verification_uri })
      hx.openUrl(d.verification_uri).catch(() => {})
      stop.current = false
      let wait = d.interval
      const deadline = Date.now() + d.expires_in * 1000
      while (!stop.current && Date.now() < deadline) {
        await new Promise(r => setTimeout(r, wait * 1000))
        if (stop.current) return
        const p = await hx.oauthPoll(kind, h, clientId, d.device_code)
        if (p.status === 'slow_down') wait += 5
        else if (p.status === 'done') { await remember(h, clientId.trim()); setLogin(null); toast('Signed in'); return }
        else if (p.status === 'error') { setLogin(null); toast(p.message, 'err'); return }
      }
      setLogin(null)
    } catch (x) { setLogin(null); toast(String(x), 'err') }
  }
  const remove = async (a: Account) => {
    try { await api.tokenDelete(a.host) } catch { /* not stored */ }
    const next = accts.filter(x => x.host !== a.host); setAccts(next); saveAccounts(next)
  }
  const oauthOk = kind === 'github' || kind === 'gitlab'

  return (
    <Modal title="Hosting accounts" wide onClose={onClose}>
      <div className="repo-list hx-list">
        {accts.map(a => (
          <div key={a.host} className="repo-row">
            <div className="hx-grow"><b>{a.host}</b> <span className="badge">{a.kind}</span>{a.org && <span className="faint"> · {a.org}</span>}{who[a.host] && <span className="faint"> · signed in as {who[a.host]}</span>}</div>
            <button className="tab" onClick={() => hx.whoami(a.kind, a.host, a.org).then(w => setWho(v => ({ ...v, [a.host]: w })), x => toast(String(x), 'err'))}>Test</button>
            <button className="tab" onClick={() => remove(a)}>Remove</button>
          </div>))}
        {accts.length === 0 && <div className="empty small">No accounts yet. Tokens are kept in your OS keychain.</div>}
      </div>
      <div className="seg hx-seg">{PROVIDERS.map(p => <button key={p.id} className={'tab' + (kind === p.id ? ' active' : '')} onClick={() => pickKind(p.id)}>{p.label}</button>)}
        <button className={'tab' + (kind === 'forgejo' && host === 'git.hydrasoftware.dev' ? ' active' : '')} title="The Githydra Forgejo server" onClick={() => { setKind('forgejo'); setHost('git.hydrasoftware.dev'); setLogin(null) }}>Githydra Forgejo</button></div>
      <input placeholder={kind === 'forgejo' ? 'Server host, e.g. git.example.com' : 'Host'} value={host} onChange={e => setHost(e.target.value)} />
      {kind === 'azure' && <input placeholder="Organization (the ORG in dev.azure.com/ORG)" value={org} onChange={e => setOrg(e.target.value)} />}
      <div className="row" style={{ justifyContent: 'flex-start' }}>
        <input style={{ flex: 1 }} type="password" placeholder={prov.tokenHelp} value={token} onChange={e => setToken(e.target.value)} />
        <button className="tab" disabled={!token.trim() || !host.trim()} onClick={saveToken}>Save token</button>
      </div>
      {oauthOk && <>
        <div className="row" style={{ justifyContent: 'flex-start' }}>
          <input style={{ flex: 1 }} placeholder="OAuth app client id (device flow enabled)" value={clientId} onChange={e => setClientId(e.target.value)} />
          <button className="tab" disabled={!clientId.trim() || !!login} onClick={startLogin}>Sign in with browser</button>
        </div>
        {login && <div className="hx-note">Enter code <b className="hx-code">{login.code}</b> at {login.uri}. Waiting for approval…
          <button className="link" onClick={() => { stop.current = true; setLogin(null) }}>Cancel</button></div>}
        <p className="faint">Register an OAuth app yourself (GitHub: Settings, Developer settings, OAuth Apps, enable Device Flow; GitLab: Applications, no secret needed). Its client id is not a secret.</p>
      </>}
    </Modal>
  )
}

// ---------------------------------------------------------------- Launchpad

export function LaunchpadModal({ localRepos, onOpen, onClose }: { localRepos: string[]; onOpen: (p: string) => void; onClose: () => void }) {
  const { toast } = useUi()
  const [accts, setAccts] = useState(false)
  const [data, setData] = useState<LaunchpadData | null>(null)
  const [busy, setBusy] = useState(false)
  const refresh = useCallback(async () => {
    const a = loadAccounts()
    if (!a.length) { setData({ items: [], repos: [], errors: [] }); return }
    setBusy(true)
    try { setData(await hx.launchpad(a)) } catch (x) { toast(String(x), 'err') } finally { setBusy(false) }
  }, [toast])
  useEffect(() => { if (!accts) refresh() }, [accts, refresh])

  const section = (title: string, kind: LpItem['kind']) => {
    const items = (data?.items ?? []).filter(i => i.kind === kind)
    return <div className="section"><h3>{title} ({items.length})</h3>
      {items.map(i => <div key={i.url} className="repo-row hx-row" onClick={() => hx.openUrl(i.url).catch(x => toast(String(x), 'err'))}>
        <span className="badge">{i.provider}</span>
        <div className="hx-grow"><b>{i.title}</b><div className="faint ellipsis">{i.repo} #{i.number} · {i.author} · {when(i.updated)}</div></div></div>)}
    </div>
  }
  const cloneIt = async (url: string, name: string) => {
    const parent = await api.pickFolder('Choose where to clone'); if (!parent) return
    const dest = parent.replace(/[\\/]+$/, '') + (parent.includes('\\') ? '\\' : '/') + name
    try { await api.clone(url, dest); onOpen(dest); onClose() } catch (x) { toast(String(x), 'err') }
  }
  return (
    <Modal title="Launchpad" wide onClose={onClose}>
      <div className="row" style={{ justifyContent: 'flex-start' }}>
        <button className="tab" onClick={refresh} disabled={busy}>{busy ? 'Loading…' : '⟳ Refresh'}</button>
        <button className="tab" onClick={() => setAccts(true)}>Accounts</button>
      </div>
      {data?.errors.map(e => <div key={e} className="hx-note">{e}</div>)}
      {data && !busy && loadAccounts().length === 0 && <div className="hx-note">Add an account to see your pull requests, review requests and issues here.</div>}
      <div className="hx-lp">
        {section('My pull requests', 'pr')}
        {section('Review requests', 'review')}
        {section('Assigned issues', 'issue')}
        <div className="section"><h3>Open repositories ({localRepos.length})</h3>
          {localRepos.map(p => <div key={p} className="repo-row hx-row" onClick={() => { onOpen(p); onClose() }}><div className="hx-grow"><b>{p.split(/[\\/]/).filter(Boolean).pop()}</b><div className="faint ellipsis">{p}</div></div></div>)}</div>
        <div className="section"><h3>My remote repositories ({data?.repos.length ?? 0})</h3>
          {(data?.repos ?? []).slice(0, 100).map(r => <div key={r.clone_url} className="repo-row"><div className="hx-grow"><b>{r.full_name}</b>{r.private && <span className="badge" style={{ marginLeft: 8 }}>private</span>}<div className="faint ellipsis">{r.description}</div></div>
            <button className="tab" onClick={() => cloneIt(r.clone_url, r.name)}>Clone</button></div>)}</div>
      </div>
      {accts && <AccountsModal onClose={() => setAccts(false)} />}
    </Modal>
  )
}
