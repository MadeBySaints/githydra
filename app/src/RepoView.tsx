import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ago, api, type BlameLine, type CommitDetail, type CommitRow, type FileChange, type HistoryEntry, type RepoInfo, type Submodule, type TodoItem, type Worktree } from './api'
import { ConflictView } from './Conflict'
import { DiffView, type DiffMode } from './Diff'
import { dragProps, dropMenuItems, dropProps, GraphList, graphWidth, PAGE_SIZE, useGraphView, VisToggle, wipPlace, type DragPayload, type DropTarget } from './Graph'
import { vx } from './api_viewx'
import { rm, splitRemoteRef, type Remote } from './api_remotes'
import { RemotesDialog } from './Remotes'
import { useLive } from './useLive'
import { SearchBox, type Found } from './Search'
import { CompareView, type CompareSide } from './Compare'
import { hist } from './api_history'
import { nextPick, squashPlan } from './selection'
import { Avatar } from './Avatar'
import { SetupDialog, SETUP_TABS, type SetupTab } from './SetupDialog'
import { TerminalPanel, useTerminals } from './Terminal'
import { AgentsDialog } from './Agents'
import { ComposerDialog } from './Composer'
import { ShareDialog } from './Share'
import { CloudDialog } from './CloudDialog'
import { addTab } from './termstore'
import { MergePreview } from './MergePreview'
import { Palette, type PaletteItem } from './Palette'
import { RebaseDialog } from './Rebase'
import { useUi, type MenuItem } from './ui'
import { commitWithOpts, fx } from './api_features'
import { ToolsDialog, type ToolTab } from './ToolsDialog'
import { CommitExtras } from './ToolsMsg'
import { AiExplain, AiGenerateButton } from './IntegAi'
import { CommitNote, SignatureBadge } from './ToolsGit'
import { CiBadge, HostingModal } from './Hosting'
import { hx } from './api_hosting'
import { openInDefaultEditor } from './api_editors'
import { IssueChips, TrackerIssuesModal } from './TrackerIssues'

type Center =
  | { kind: 'graph' }
  | { kind: 'diff'; title: string; text: string; mode: DiffMode; file?: string; sha?: string }
  | { kind: 'conflict'; file: string; source: string }
  | { kind: 'blame'; file: string; lines: BlameLine[] }
  | { kind: 'history'; file: string; entries: HistoryEntry[] }
  | { kind: 'compare'; a: CompareSide; b: CompareSide }

export function RepoView({ path }: { path: string }) {
  const { ask, confirm, menu, toast } = useUi()
  const [info, setInfo] = useState<RepoInfo | null>(null)
  const [rows, setRows] = useState<CommitRow[]>([])
  const [files, setFiles] = useState<FileChange[]>([])
  const [remoteList, setRemoteList] = useState<Remote[]>([])
  const [showRemotes, setShowRemotes] = useState(false)
  const [subs, setSubs] = useState<Submodule[]>([])
  const [trees, setTrees] = useState<Worktree[]>([])
  const [selected, setSelected] = useState<string | null>(null)
  const [detail, setDetail] = useState<CommitDetail | null>(null)
  const [center, setCenter] = useState<Center>({ kind: 'graph' })
  const [tab, setTab] = useState<'changes' | 'commit'>('changes')
  const [query, setQuery] = useState('')
  const [found, setFound] = useState<Found | null>(null)
  const [marked, setMarked] = useState<CompareSide | null>(null)
  const [searchAll, setSearchAll] = useState(false)
  const [msg, setMsg] = useState('')
  const [amendOn, setAmendOn] = useState(false)
  const [busy, setBusy] = useState('')
  const term = useTerminals(path)
  const { log, toggle: toggleTerm } = term
  const [palette, setPalette] = useState(false)
  const [hosting, setHosting] = useState(false)
  const [trackerIssues, setTrackerIssues] = useState(false)
  const [rebase, setRebase] = useState<{ base: string; commits: CommitRow[]; initial?: Record<string, TodoItem['action']> } | null>(null)
  const [picked, setPicked] = useState<string[]>([])
  const [setupTab, setSetupTab] = useState<SetupTab | null>(null)
  const [showAgents, setShowAgents] = useState(false)
  const [composing, setComposing] = useState<string[] | null>(null)
  const [sharing, setSharing] = useState(false)
  const [showCloud, setShowCloud] = useState(false)
  const [tools, setTools] = useState<ToolTab | null>(null)
  const redo = useRef<string[]>([])
  const gv = useGraphView(path)
  const [hasMore, setHasMore] = useState(false)
  const loading = useRef(false)
  const rowsLen = useRef(0); rowsLen.current = rows.length
  const [mp, setMp] = useState<{ source: string; target: string; kind: 'merge' | 'rebase' } | null>(null)


  const refresh = useCallback(async () => {
    try {
      const want = Math.max(PAGE_SIZE, rowsLen.current)
      const [i, r, f, s, w] = await Promise.all([api.openRepo(path), vx.logPage(path, 0, want, gv.hidden, gv.onlyCurrent, gv.pinned), api.status(path), api.submodules(path).catch(() => []), api.worktrees(path).catch(() => [])])
      setInfo(i); setRows(r); setHasMore(r.length >= want); setFiles(f); setSubs(s); setTrees(w)
      setRemoteList(await rm.list(path).catch(() => []))
    } catch (x) { toast(String(x), 'err') }
  }, [path, toast, gv.hidden, gv.onlyCurrent, gv.pinned])
  useEffect(() => { refresh() }, [refresh])
  useEffect(() => {
    const t = setInterval(() => api.status(path).then(setFiles).catch(() => {}), 3000)
    const f = () => refresh()
    window.addEventListener('focus', f)
    return () => { clearInterval(t); window.removeEventListener('focus', f) }
  }, [path, refresh])

  const fetchError = useLive(path, refresh)

  /** Run an operation, show its result, and always refresh (even on failure: a merge may have left conflicts). */
  const act = useCallback(async (label: string, fn: () => Promise<unknown>, keepRedo = false) => {
    setBusy(label); if (!keepRedo) redo.current = []
    log('$ ' + label)
    try {
      const r = await fn()
      const out = typeof r === 'string' && r.trim() ? r.trim() : ''
      if (out) log(out)
      toast(out ? `${label}\n${out.split('\n').slice(-3).join('\n')}` : label + ' ✓')
    } catch (x) { log(String(x)); toast(String(x), 'err') }
    finally { setBusy(''); await refresh() }
  }, [log, refresh, toast])

  const staged = files.filter(f => f.staged)
  const unstaged = files.filter(f => f.unstaged && f.unstaged !== '!')
  const conflicts = files.filter(f => f.unstaged === '!')
  const current = info?.local.find(b => b.current)

  /** Lazy paging: append the next page of the commit log (called by the virtualized graph near its end). */
  const loadMore = useCallback(async () => {
    if (loading.current || !hasMore) return
    loading.current = true
    try {
      const r = await vx.logPage(path, rowsLen.current, PAGE_SIZE, gv.hidden, gv.onlyCurrent, gv.pinned)
      setRows(old => (old.length === rowsLen.current ? [...old, ...r] : old)); setHasMore(r.length >= PAGE_SIZE)
    } catch (x) { toast(String(x), 'err') } finally { loading.current = false }
  }, [path, hasMore, gv.hidden, gv.onlyCurrent, gv.pinned, toast])

  const loadStats = useCallback((shas: string[]) => vx.stats(path, shas), [path])

  // ---- drag and drop / previewed merge ----
  const onDrop = (p: DragPayload, t: DropTarget, e: React.DragEvent) => {
    const items = dropMenuItems({
      confirm,
      preview: (source, target, kind) => setMp({ source, target, kind }),
      pushBranch: (b, r) => act(`Push ${b} to ${r}`, () => vx.pushBranch(path, b, r)),
      cherryPickOnto: async (id, short, branch) => {
        const msg = branch === info?.head ? `Cherry-pick ${short} onto ${branch}?` : `Check out ${branch}, then cherry-pick ${short} onto it?`
        if (await confirm(msg, 'Cherry-pick')) act(`Cherry-pick ${short} onto ${branch}`, async () => { if (branch !== info?.head) await api.checkout(path, branch); return api.cherryPick(path, id) })
      },
    }, p, t)
    if (!items.length) { toast('Nothing to do for that drop', 'err'); return }
    menu(e, items)
  }
  const runPreviewed = (source: string, target: string, kind: 'merge' | 'rebase') => {
    setMp(null)
    if (kind === 'merge') act(`Merge ${source} into ${target}`, async () => { if (target !== info?.head) await api.checkout(path, target); return api.merge(path, source) })
    else act(`Rebase ${source} onto ${target}`, async () => { if (source !== info?.head) await api.checkout(path, source); return api.rebase(path, target) })
  }
  const visKey = (kind: 'branch' | 'remote' | 'tag', n: string) => `${kind}:${n}`
  const allKeys = [...(info?.local ?? []).map(b => visKey('branch', b.name)), ...(info?.remotes ?? []).map(r => visKey('remote', r)), ...(info?.tags ?? []).map(t => visKey('tag', t))]
  const eye = (kind: 'branch' | 'remote' | 'tag', n: string) => <VisToggle hidden={gv.isHidden(visKey(kind, n))} onToggle={() => gv.toggle(visKey(kind, n))} onSolo={() => gv.solo(visKey(kind, n), allKeys)} />

  // ---- viewers ----
  const openDiff = async (file: string, isStaged: boolean) => {
    try { setCenter({ kind: 'diff', title: file, text: await api.diff(path, file, isStaged), mode: isStaged ? 'staged' : 'unstaged', file }) } catch (x) { toast(String(x), 'err') }
  }
  const openCommitDiff = async (sha: string, file: string) => {
    try { setCenter({ kind: 'diff', title: `${file} @ ${sha.slice(0, 7)}`, text: await api.commitFileDiff(path, sha, file), mode: 'commit', file, sha }) } catch (x) { toast(String(x), 'err') }
  }
  const openBlame = async (file: string) => { try { setCenter({ kind: 'blame', file, lines: await api.blame(path, file) }) } catch (x) { toast(String(x), 'err') } }
  const openHistory = async (file: string) => { try { setCenter({ kind: 'history', file, entries: await api.fileHistory(path, file) }) } catch (x) { toast(String(x), 'err') } }
  const openConflict = async (file: string) => { try { setCenter({ kind: 'conflict', file, source: await api.readFile(path, file) }) } catch (x) { toast(String(x), 'err') } }
  const selectCommit = async (sha: string) => {
    setSelected(sha); setTab('commit')
    try { setDetail(await api.commitDetail(path, sha)) } catch (x) { toast(String(x), 'err') }
  }
  const applyPatch = async (patch: string, reverse: boolean) => {
    try {
      await api.applyPatch(path, patch, reverse)
      if (center.kind === 'diff' && center.file) setCenter({ ...center, text: await api.diff(path, center.file, reverse) })
      refresh()
    } catch (x) { toast(String(x), 'err') }
  }

  // ---- actions ----
  const newBranch = async (from: string | null) => {
    const name = await ask('New branch name', { placeholder: 'feature/my-change', ok: 'Create & checkout' })
    if (name) act(`Create branch ${name}`, () => api.createBranch(path, name, from, true))
  }
  const doStash = async () => { const m = await ask('Stash message (optional)', { ok: 'Stash' }); act('Stash changes', () => api.stashPush(path, m ?? undefined)) }
  const undo = () => act('Undo', async () => {
    const [e] = await api.reflog(path, 1)
    if (!e) throw new Error('Nothing to undo')
    redo.current.push(e.new)
    await api.reset(path, e.old, 'keep')
    return `HEAD back to ${e.old.slice(0, 7)} (${e.message})`
  }, true)
  const redoIt = () => act('Redo', async () => {
    const to = redo.current.pop()
    if (!to) throw new Error('Nothing to redo')
    await api.reset(path, to, 'keep')
    return `HEAD forward to ${to.slice(0, 7)}`
  }, true)
  const doCommit = () => {
    if (amendOn) act('Amend commit', async () => { await api.amend(path, msg || undefined); setMsg(''); setAmendOn(false) })
    else act('Commit', async () => { await commitWithOpts(path, msg); setMsg('') })
  }
  const tagHere = async (sha: string) => {
    const name = await ask('Tag name', { placeholder: 'v1.0.0' })
    if (!name) return
    const m = await ask('Tag message (optional, makes an annotated tag)', { ok: 'Create tag' })
    act(`Create tag ${name}`, () => api.tagCreate(path, name, sha, m ?? undefined))
  }
  const interactive = async (sha: string) => {
    try { setRebase({ base: sha, commits: await hist.rebaseRange(path, sha) }) } catch (x) { toast(String(x), 'err') }
  }
  const squash = async (shas: string[]) => {
    const base = `${shas[shas.length - 1]}^`
    try {
      const commits = await hist.rebaseRange(path, base)
      const initial = squashPlan(commits.map(c => c.id), shas)
      if (!initial) { toast('Select commits that sit directly next to each other on the current branch', 'err'); return }
      setRebase({ base, commits, initial })
    } catch (x) { toast(String(x), 'err') }
  }
  /** `shas` is in graph order: newest first. */
  const manyMenu = (e: React.MouseEvent, shas: string[]) => menu(e, [
    { label: `Cherry-pick ${shas.length} commits`, run: async () => { if (await confirm(`Cherry-pick ${shas.length} commits onto ${info?.head ?? 'HEAD'}, oldest first?`, 'Cherry-pick')) act(`Cherry-pick ${shas.length} commits`, () => hist.applyCommits(path, [...shas].reverse(), false)) } },
    { label: `Revert ${shas.length} commits`, run: async () => { if (await confirm(`Create revert commits for ${shas.length} commits, newest first?`, 'Revert')) act(`Revert ${shas.length} commits`, () => hist.applyCommits(path, shas, true)) } },
    { label: `Squash ${shas.length} commits…`, run: () => squash(shas) },
    ...(shas.length === 2 ? [{ label: 'Compare these two', run: () => compareWith({ rev: shas[1], label: shas[1].slice(0, 7) }, { rev: shas[0], label: shas[0].slice(0, 7) }) }] : []),
    'sep',
    { label: 'Copy SHAs', run: () => { navigator.clipboard.writeText(shas.join('\n')); toast(`Copied ${shas.length} SHAs`) } },
  ])

  const compareWith = (a: CompareSide, b: CompareSide) => setCenter({ kind: 'compare', a, b })
  const compareItems = (side: CompareSide): MenuItem[] => [
    ...(info?.head === side.rev ? [] : [{ label: `Compare with ${info?.head ?? 'HEAD'}`, run: () => compareWith({ rev: info?.head && !info.detached ? info.head : 'HEAD', label: info?.head ?? 'HEAD' }, side) }]),
    ...(marked && marked.rev !== side.rev ? [{ label: `Compare with ${marked.label}`, run: () => compareWith(marked, side) }] : []),
    { label: 'Select for compare', run: () => { setMarked(side); toast(`Selected ${side.label}. Right-click another commit or branch to compare.`) } },
  ]
  const commitMenu = (e: React.MouseEvent, r: CommitRow) => picked.length > 1 && picked.includes(r.id) ? manyMenu(e, shown.filter(x => picked.includes(x.id)).map(x => x.id)) : menu(e, [
    { label: 'Checkout (detached)', run: () => act(`Checkout ${r.short}`, () => api.checkout(path, r.id)) },
    { label: 'Create branch here…', run: () => newBranch(r.id) },
    { label: 'Create tag here…', run: () => tagHere(r.id) },
    'sep',
    { label: 'Cherry-pick', run: () => act(`Cherry-pick ${r.short}`, () => api.cherryPick(path, r.id)) },
    { label: 'Revert', run: () => act(`Revert ${r.short}`, () => api.revert(path, r.id)) },
    { label: 'Interactive rebase from here…', run: () => interactive(r.id) },
    'sep',
    { label: 'Reset current branch here (soft)', run: () => act(`Reset soft ${r.short}`, () => api.reset(path, r.id, 'soft')) },
    { label: 'Reset here (mixed)', run: () => act(`Reset mixed ${r.short}`, () => api.reset(path, r.id, 'mixed')) },
    { label: 'Reset here (hard)…', danger: true, run: async () => { if (await confirm(`Hard reset to ${r.short}? Uncommitted work is lost.`, 'Hard reset')) act(`Reset hard ${r.short}`, () => api.reset(path, r.id, 'hard')) } },
    'sep',
    ...compareItems({ rev: r.id, label: r.short }),
    'sep',
    { label: 'Copy SHA', run: () => { navigator.clipboard.writeText(r.id); toast('Copied ' + r.short) } },
  ])
  const branchMenu = (e: React.MouseEvent, name: string, isCurrent: boolean, remote = false) => menu(e, [
    { label: 'Checkout', run: () => act(`Checkout ${name}`, () => api.checkout(path, name)) },
    ...(isCurrent ? [] : [
      { label: `Preview merge into ${info?.head ?? 'current'}…`, run: () => info?.head && setMp({ source: name, target: info.head, kind: 'merge' }) },
      { label: `Merge into ${info?.head ?? 'current'}`, run: () => act(`Merge ${name}`, () => api.merge(path, name)) },
      { label: `Rebase ${info?.head ?? 'current'} onto this`, run: () => act(`Rebase onto ${name}`, () => api.rebase(path, name)) },
    ]),
    { label: 'Create branch from here…', run: () => newBranch(name) },
    ...compareItems({ rev: name, label: name }),
    { label: 'Show only this in graph', run: () => gv.solo(visKey(remote ? 'remote' : 'branch', name), allKeys) },
    { label: gv.pinned === visKey(remote ? 'remote' : 'branch', name) ? 'Unpin from the left lane' : 'Pin to the left lane', run: () => gv.togglePin(visKey(remote ? 'remote' : 'branch', name)) },
    ...(remote ? remoteBranchItems(name) : upstreamItems(name)),
    ...(remote ? [] : ['sep' as const,
      { label: 'Rename…', run: async () => { const n = await ask('Rename branch', { initial: name }); if (n) act(`Rename ${name}`, () => api.renameBranch(path, name, n)) } },
      ...(isCurrent ? [] : [{ label: 'Delete', danger: true, run: async () => { if (await confirm(`Delete branch ${name}?`, 'Delete')) act(`Delete ${name}`, () => api.deleteBranch(path, name, false).catch(async (x) => { if (await confirm(String(x) + '\n\nForce delete?', 'Force delete')) return api.deleteBranch(path, name, true); throw x })) } }]),
    ]),
  ])
  const tagMenu = (e: React.MouseEvent, t: string) => menu(e, [
    { label: 'Checkout', run: () => act(`Checkout ${t}`, () => api.checkout(path, t)) },
    ...remoteList.map(r => ({ label: `Push tag to ${r.name}`, run: () => act(`Push tag ${t} to ${r.name}`, () => rm.pushTag(path, r.name, t), true) })),
    'sep',
    { label: 'Delete tag', danger: true, run: async () => { if (await confirm(`Delete local tag ${t}?`, 'Delete')) act(`Delete tag ${t}`, () => api.tagDelete(path, t)) } },
    ...remoteList.map(r => ({ label: `Delete tag on ${r.name}…`, danger: true, run: () => deleteOnRemote(r.name, 'tag', t) })),
  ])
  const deleteOnRemote = async (remote: string, kind: 'branch' | 'tag', name: string) => {
    if (await confirm(`Delete ${kind} ${name} on ${remote}? This affects everyone who uses that remote.`, 'Delete on remote')) act(`Delete ${kind} ${name} on ${remote}`, () => rm.deleteRef(path, remote, kind, name))
  }
  const remoteBranchItems = (name: string) => {
    const s = splitRemoteRef(name, remoteList)
    return s ? ['sep' as const, { label: `Delete on ${s.remote}…`, danger: true, run: () => deleteOnRemote(s.remote, 'branch', s.branch) }] : []
  }
  const upstreamItems = (name: string): MenuItem[] => {
    const up = info?.local.find(b => b.name === name)?.upstream
    if (!remoteList.length) return []
    return [
      { label: 'Set upstream…', run: async () => { const u = await ask(`Remote branch for ${name} to track`, { initial: up ?? `${remoteList[0].name}/${name}` }); if (u) act(`Track ${u}`, () => rm.setUpstream(path, name, u)) } },
      ...(up ? [{ label: `Stop tracking ${up}`, run: () => act(`Stop tracking ${up}`, () => rm.setUpstream(path, name)) }] : []),
    ]
  }
  const fetchItems: MenuItem[] = [
    { label: 'Fetch all remotes', run: () => act('Fetch', () => api.fetch(path), true) },
    ...remoteList.map(r => ({ label: `Fetch ${r.name}`, run: () => act(`Fetch ${r.name}`, () => api.fetch(path, r.name), true) })),
  ]
  const pushToItems: MenuItem[] = remoteList.length > 1 ? remoteList.map(r => ({ label: `Push current branch to ${r.name}`, run: () => act(`Push to ${r.name}`, () => rm.pushTo(path, r.name), true) })) : []
  const restore = async (sha: string, file: string, before: boolean) => {
    const when = before ? `before ${sha.slice(0, 7)}` : `at ${sha.slice(0, 7)}`
    if (await confirm(`Restore ${file} to how it was ${when}? Uncommitted changes to this file are overwritten.`, 'Restore')) act(`Restore ${file}`, () => hist.restoreFile(path, sha, file, before))
  }
  const openEditor = (file?: string) => openInDefaultEditor(path, file).then(id => toast(`Opened in ${id}`)).catch(x => toast(String(x), 'err'))
  const fileMenu = (e: React.MouseEvent, f: FileChange, isStaged: boolean) => menu(e, [
    { label: isStaged ? 'Unstage' : 'Stage', run: () => act(isStaged ? 'Unstage' : 'Stage', () => (isStaged ? api.unstage : api.stage)(path, [f.path]), true) },
    { label: 'View diff', run: () => openDiff(f.path, isStaged) },
    { label: 'Blame', run: () => openBlame(f.path) },
    { label: 'File history', run: () => openHistory(f.path) },
    { label: 'Open in editor', run: () => openEditor(f.path) },
    { label: 'Ignore this file', run: () => act('Ignore', () => fx.ignoreAdd(path, '/' + f.path, false, f.path), true) },
    ...(isStaged ? [] : ['sep' as const, { label: 'Discard changes…', danger: true, run: async () => { if (await confirm(`Discard all changes to ${f.path}? This cannot be undone.`, 'Discard')) act('Discard', () => api.discard(path, [f.path])) } }]),
  ])

  // ---- filtering & palette ----
  const q = searchAll ? '' : query.trim().toLowerCase()
  const shown = useMemo(() => found ? found.rows : !q ? rows : rows.filter(r => r.summary.toLowerCase().includes(q) || r.author.toLowerCase().includes(q) || r.id.startsWith(q) || r.refs.some(x => x.name.toLowerCase().includes(q))), [rows, q, found])
  const gw = q || found ? 0 : graphWidth(rows)

  const paletteItems: PaletteItem[] = useMemo(() => [
    { label: 'Fetch', run: () => act('Fetch', () => api.fetch(path), true) },
    { label: 'Pull', run: () => act('Pull', () => api.pull(path, false)) },
    { label: 'Pull (rebase)', run: () => act('Pull --rebase', () => api.pull(path, true)) },
    { label: 'Push', run: () => act('Push', () => api.push(path, false), true) },
    { label: 'Force push (with lease)', run: () => act('Force push', () => api.push(path, true), true) },
    { label: 'New branch…', run: () => newBranch(null) },
    { label: 'Stash changes…', run: doStash },
    { label: 'Pop latest stash', run: () => act('Stash pop', () => api.stashApply(path, 0, true)) },
    { label: 'Undo', run: undo }, { label: 'Redo', run: redoIt },
    { label: 'Open repo in editor', hint: 'editor', run: () => openEditor() },
    { label: 'Toggle terminal / output', run: toggleTerm },
    { label: 'Update submodules', run: () => act('Update submodules', () => api.submoduleUpdate(path)) },
    ...remoteList.map(r => ({ label: `Push all tags to ${r.name}`, run: () => act(`Push all tags to ${r.name}`, () => rm.pushTag(path, r.name), true) })),
    { label: 'LFS: list tracked files', run: () => act('LFS files', () => api.lfsFiles(path), true) },
    { label: 'LFS: track pattern…', run: async () => { const p = await ask('Track pattern with Git LFS', { placeholder: '*.psd' }); if (p) act(`LFS track ${p}`, () => api.lfsTrack(path, p)) } },
    { label: 'Add remote…', run: async () => { const n = await ask('Remote name', { initial: 'origin' }); const u = n && await ask('Remote URL'); if (n && u) act('Add remote', () => api.remoteAdd(path, n, u)) } },
    { label: 'Add worktree…', run: async () => { const b = await ask('Branch for the new worktree'); const d = b && await ask('Worktree folder (full path)'); if (b && d) act('Add worktree', () => api.worktreeAdd(path, d, b)) } },
    { label: 'Manage remotes…', run: () => setShowRemotes(true) },
    { label: 'Agents and worktrees…', hint: 'AI', run: () => setShowAgents(true) },
    { label: 'Share or apply changes as a patch…', run: () => setSharing(true) },
    { label: 'Your cloud folder…', hint: 'Drive, OneDrive, Dropbox', run: () => setShowCloud(true) },
    ...SETUP_TABS.map(([id, label]) => ({ label: `Setup: ${label}`, hint: 'setup', run: () => setSetupTab(id) })),
    ...remoteList.map(r => ({ label: `Fetch ${r.name}`, run: () => act(`Fetch ${r.name}`, () => api.fetch(path, r.name), true) })),
    ...pushToItems.map(i => i as PaletteItem),
    { label: 'Tracker issues…', hint: 'Jira / Linear', run: () => setTrackerIssues(true) },
    ...(['gitflow', 'bisect', 'hooks', 'clean', 'ignore', 'templates', 'snippets', 'notes', 'patches', 'signing'] as ToolTab[]).map(t => ({ label: `Tools: ${t}`, hint: 'workflow', run: () => setTools(t) })),
    ...(info?.local ?? []).map(b => ({ label: `Checkout ${b.name}`, hint: 'branch', run: () => act(`Checkout ${b.name}`, () => api.checkout(path, b.name)) })),
  // eslint-disable-next-line react-hooks/exhaustive-deps
  ], [info, path, remoteList])

  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); setPalette(true) }
      else if ((e.ctrlKey || e.metaKey) && e.key === '`') { e.preventDefault(); toggleTerm() }
      else if (e.key === 'F5') { e.preventDefault(); refresh() }
    }
    window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k)
  }, [refresh, toggleTerm])

  const opLabel = { merge: 'Merge', rebase: 'Rebase', 'cherry-pick': 'Cherry-pick', revert: 'Revert', none: '' }[info?.state ?? 'none']

  return (
    <div className="repo">
      <div className="toolbar">
        <button className="tb" onClick={undo} title="Undo last HEAD move">↶ Undo</button>
        <button className="tb" onClick={redoIt}>↷ Redo</button>
        <span className="vsep" />
        <Split label="⟳ Fetch" onMain={() => act('Fetch', () => api.fetch(path), true)} items={fetchItems} />
        <Split label="⇣ Pull" onMain={() => act('Pull', () => api.pull(path, false))} items={[{ label: 'Pull (merge)', run: () => act('Pull', () => api.pull(path, false)) }, { label: 'Pull (rebase)', run: () => act('Pull --rebase', () => api.pull(path, true)) }]} />
        <Split label={`⇡ Push${current && current.ahead ? ` ${current.ahead}` : ''}`} onMain={() => act('Push', () => api.push(path, false), true)} items={[
          { label: 'Push', run: () => act('Push', () => api.push(path, false), true) },
          ...pushToItems,
          ...remoteList.map(r => ({ label: `Push all tags to ${r.name}`, run: () => act(`Push all tags to ${r.name}`, () => rm.pushTag(path, r.name), true) })),
          { label: 'Force push (with lease)…', danger: true, run: async () => { if (await confirm('Force push with lease to the remote branch?', 'Force push')) act('Force push', () => api.push(path, true), true) } },
        ]} />
        <span className="vsep" />
        <button className="tb" onClick={() => newBranch(null)}>⑂ Branch</button>
        <button className="tb" onClick={doStash}>⤓ Stash</button>
        <button className="tb" onClick={() => act('Stash pop', () => api.stashApply(path, 0, true))} disabled={!info?.stashes.length}>⤒ Pop</button>
        <span className="vsep" />
        <button className="tb" onClick={toggleTerm}>⌨ Terminal</button>
        <button className="tb" onClick={() => openEditor()} title="Open this repository in your default editor (set it in Integrations > Editors)">↗ Editor</button>
        <button className="tb" onClick={() => setTools('gitflow')} title="Gitflow, bisect, hooks, clean, ignore, notes, patches, snippets, signing">🛠 Tools</button>
        <button className="tb" onClick={() => setSetupTab('identity')} title="Git identity and repository setup">👤 Setup</button>
        <button className="tb" onClick={() => setShowAgents(true)} title="Worktrees and the agents working in them">🤖 Agents</button>
        <button className="tb" onClick={() => setShowCloud(true)} title="Optional: share patches and back up through your own Google Drive, OneDrive or Dropbox folder">☁ Cloud</button>
        <button className="tb" onClick={() => setHosting(true)} title="Pull requests, issues and CI on the hosting service">⇄ PRs &amp; Issues</button>
        <button className="tb" onClick={() => setTrackerIssues(true)} title="My Jira / Linear issues: branch, status, comment">☰ Tracker</button>
        <div className="spacer" />
        {busy && <span className="busy">{busy}…</span>}
        <label className="check vx-opt" title="Show only the current branch in the graph"><input type="checkbox" checked={gv.onlyCurrent} onChange={e => gv.setOnlyCurrent(e.target.checked)} /> Current only</label>
        {gv.hidden.length > 0 && <button className="tb" onClick={gv.showAll} title="Some branches are hidden from the graph">Show all ({gv.hidden.length} hidden)</button>}
        <SearchBox path={path} query={query} setQuery={setQuery} onFound={setFound} onMode={setSearchAll} />
        <button className="tb" onClick={() => setPalette(true)} title="Command palette (Ctrl+K)">⌘K</button>
      </div>

      {info && info.state !== 'none' && (
        <div className="opbar">
          <b>{opLabel} in progress.</b> {conflicts.length ? `${conflicts.length} conflicted file${conflicts.length > 1 ? 's' : ''} to resolve.` : 'Ready to continue.'}
          <span className="spacer" />
          <button className="btn" style={{ width: 'auto', margin: 0, padding: '4px 12px' }} onClick={() => act('Continue', () => api.opContinue(path))}>Continue</button>
          {info.state !== 'merge' && <button className="tab" onClick={() => act('Skip', () => api.opSkip(path))}>Skip</button>}
          <button className="tab" onClick={() => act('Abort', () => api.opAbort(path))}>Abort</button>
        </div>
      )}

      <div className="main">
        <aside className="side">
          <div className="section"><h3>Local</h3>
            {info?.local.map(b => (
              <div key={b.name} className={'item' + (b.current ? ' current' : '')} {...dragProps({ type: 'branch', name: b.name, remote: false })} {...dropProps({ name: b.name, remote: false }, onDrop)} onDoubleClick={() => !b.current && act(`Checkout ${b.name}`, () => api.checkout(path, b.name))} onContextMenu={e => branchMenu(e, b.name, b.current)}>
                <span className="dot" /><span className="ellipsis">{b.name}</span>{gv.pinned === visKey('branch', b.name) && <span title="Pinned to the left lane">📌</span>}{eye('branch', b.name)}
                {(b.ahead > 0 || b.behind > 0) && <span className="count">{b.ahead}↑ {b.behind}↓</span>}
              </div>
            ))}
          </div>
          <div className="section"><h3>Remote {fetchError && <span className="fetch-warn" title={'Auto-fetch failed:\n' + fetchError}>⚠</span>} <button className="link" onClick={() => setShowRemotes(true)} title="Add, rename, edit or remove remotes">Manage</button></h3>
            {info?.remotes.map(r => <div key={r} className="item" {...dragProps({ type: 'branch', name: r, remote: true })} {...dropProps({ name: r, remote: true }, onDrop)} onDoubleClick={() => act(`Checkout ${r}`, () => api.checkout(path, r))} onContextMenu={e => branchMenu(e, r, false, true)}><span className="dot" /><span className="ellipsis">{r}</span>{eye('remote', r)}</div>)}
            {info && info.remotes.length === 0 && <div className="faint item">No remotes</div>}
          </div>
          <div className="section"><h3>Tags</h3>
            {info?.tags.map(t => <div key={t} className="item" onDoubleClick={() => act(`Checkout ${t}`, () => api.checkout(path, t))}
              onContextMenu={e => tagMenu(e, t)}><span className="dot" /><span className="ellipsis">{t}</span>{eye('tag', t)}</div>)}
          </div>
          <div className="section"><h3>Stashes</h3>
            {info?.stashes.map((s, i) => <div key={i} className="item" onContextMenu={e => menu(e, [
              { label: 'Apply', run: () => act('Apply stash', () => api.stashApply(path, i, false)) },
              { label: 'Pop', run: () => act('Pop stash', () => api.stashApply(path, i, true)) },
              { label: 'Drop', danger: true, run: () => act('Drop stash', () => api.stashDrop(path, i)) }])}><span className="dot" /><span className="ellipsis">{s}</span></div>)}
          </div>
          {subs.length > 0 && <div className="section"><h3>Submodules <button className="link" onClick={() => act('Update submodules', () => api.submoduleUpdate(path))}>Update</button></h3>
            {subs.map(s => <div key={s.name} className="item" title={s.url}><span className="dot" /><span className="ellipsis">{s.path}</span></div>)}</div>}
          {trees.length > 1 && <div className="section"><h3>Worktrees</h3>
            {trees.map((w, i) => <div key={w.path} className="item" title={w.path} onContextMenu={e => i > 0 && menu(e, [{ label: 'Remove worktree', danger: true, run: () => act('Remove worktree', () => api.worktreeRemove(path, w.path)) }])}><span className="dot" /><span className="ellipsis">{w.branch || w.path}</span></div>)}</div>}
          <div className="spacer" />
          <div className="ad">
            <small>Sponsored</small><strong>BoardHydra</strong>
            <p>Run your whole team from one board. Free to start.</p>
            <a href="https://boardhydra.com" onClick={e => { e.preventDefault(); hx.openUrl('https://boardhydra.com').catch(x => toast(String(x), 'err')) }}>Take a look →</a>
          </div>
        </aside>

        <section className="graph">
          {center.kind === 'diff' && <DiffView title={center.title} text={center.text} mode={center.mode} onClose={() => setCenter({ kind: 'graph' })}
            onApply={center.mode === 'commit' ? undefined : applyPatch}
            repo={path} file={center.file} sha={center.sha} onChanged={refresh}
            extra={center.file && <><button className="link" onClick={() => openBlame(center.file!)}>Blame</button><button className="link" onClick={() => openHistory(center.file!)}>History</button></>} />}
          {center.kind === 'conflict' && <ConflictView file={center.file} source={center.source} onClose={() => setCenter({ kind: 'graph' })}
            onSave={c => act(`Resolve ${center.file}`, () => api.writeResolution(path, center.file, c)).then(() => setCenter({ kind: 'graph' }))}
            onSide={s => act(`Resolve ${center.file} (${s})`, () => api.resolveSide(path, center.file, s)).then(() => setCenter({ kind: 'graph' }))} />}
          {center.kind === 'blame' && <div className="diff"><div className="diff-head"><b>Blame · {center.file}</b><button className="tab" style={{ marginLeft: 'auto' }} onClick={() => setCenter({ kind: 'graph' })}>Close ×</button></div>
            {center.lines.map((l, i) => <div key={i} className="blame-row" onClick={() => selectCommit(l.sha)}><code>{l.sha.slice(0, 7)}</code><span className="author">{l.author}</span><span className="when">{ago(l.time)}</span><pre>{l.text || ' '}</pre></div>)}</div>}
          {center.kind === 'history' && <div className="diff"><div className="diff-head"><b>History · {center.file}</b><button className="tab" style={{ marginLeft: 'auto' }} onClick={() => setCenter({ kind: 'graph' })}>Close ×</button></div>
            {center.entries.map(h => <div key={h.sha} className="commit-row hist" title="Click for the diff · right-click to restore" onContextMenu={e => menu(e, [{ label: 'Restore this version…', danger: true, run: () => restore(h.sha, center.file, false) }])} onClick={() => { selectCommit(h.sha); openCommitDiff(h.sha, center.file) }}><code>{h.sha.slice(0, 7)}</code><span className="msg">{h.summary}</span><span className="author">{h.author}</span><span className="when">{ago(h.time)}</span></div>)}</div>}
          {center.kind === 'compare' && <CompareView key={center.a.rev + center.b.rev} path={path} a={center.a} b={center.b} onSelect={selectCommit} onClose={() => setCenter({ kind: 'graph' })} />}
          {center.kind === 'graph' && <>
            {found && <div className="found-bar">{found.label}<button className="link" onClick={() => { setFound(null); setQuery('') }}>Clear</button></div>}
            <div className="graph-head"><span>Branch / Tag</span><span style={{ width: gw }}>{gw > 0 && 'Graph'}</span><span>Message</span><span className="author">Author</span><span className="stat-cell">Changes</span><span className="sha">SHA</span><span className="when">When</span></div>
            <GraphList loadStats={loadStats} rows={shown} gw={gw} selected={selected} picked={picked} onMenu={commitMenu} onNeedMore={loadMore}
              onSelect={(id, e) => {
                const next = nextPick(shown.map(r => r.id), picked, selected, id, e.ctrlKey || e.metaKey, e.shiftKey)
                setPicked(next)
                if (!e.shiftKey && !e.ctrlKey && !e.metaKey) selectCommit(id)
              }}
              wip={!q && !found && files.length ? { total: files.length, staged: staged.length, conflicts: conflicts.length, ...wipPlace(rows), onClick: () => setTab('changes') } : null}
              dragRow={r => dragProps({ type: 'commit', id: r.id, short: r.short })}
              dropRef={x => dropProps({ name: x.name, remote: x.kind === 'remote' }, onDrop)} />
            {shown.length === 0 && info && <div className="empty small">{q || found ? 'No commits match.' : 'No commits yet.'}</div>}
          </>}
        </section>

        <aside className="detail">
          <div className="seg">
            <button className={'tab' + (tab === 'changes' ? ' active' : '')} onClick={() => setTab('changes')}>Changes ({files.length})</button>
            <button className={'tab' + (tab === 'commit' ? ' active' : '')} onClick={() => setTab('commit')} disabled={!detail}>Commit</button>
          </div>
          {tab === 'commit' && detail && (
            <div className="card">
              <h3 style={{ fontSize: 14 }}>{detail.message.split('\n')[0]}</h3>
              <IssueChips text={detail.message} path={path} onChanged={refresh} />
              {detail.message.split('\n').slice(1).join('\n').trim() && <pre className="body">{detail.message.split('\n').slice(1).join('\n').trim()}</pre>}
              <div className="faint" title={detail.email}><Avatar name={detail.author} />{detail.author} · {ago(detail.time)} · <code>{detail.id.slice(0, 10)}</code> <CiBadge path={path} sha={detail.id} /></div>
              <SignatureBadge path={path} sha={detail.id} />
              <CommitNote path={path} sha={detail.id} />
              <AiExplain path={path} sha={detail.id} />
              {detail.parents.length > 0 && <div className="faint">Parents: {detail.parents.map(p => <code key={p} className="plink" onClick={() => selectCommit(p)}>{p.slice(0, 7)} </code>)}</div>}
              <h3 style={{ marginTop: 10 }}>{detail.files.length} file{detail.files.length === 1 ? '' : 's'}</h3>
              {detail.files.map(f => (
                <div key={f.path} className="file" onClick={() => openCommitDiff(detail.id, f.path)} onContextMenu={e => menu(e, [{ label: 'Blame', run: () => openBlame(f.path) }, { label: 'File history', run: () => openHistory(f.path) }, 'sep', { label: 'Restore this version…', danger: true, run: () => restore(detail.id, f.path, false) }, { label: 'Restore the version before this commit…', danger: true, run: () => restore(detail.id, f.path, true) }])}>
                  <span className={'m ' + (f.status === 'A' ? 'a' : f.status === 'D' ? 'd' : 'mod')}>{f.status}</span>
                  <span className="fname">{f.path}</span><span className="stat"><i className="p">+{f.additions}</i> <i className="n">−{f.deletions}</i></span>
                </div>
              ))}
            </div>
          )}
          {tab === 'changes' && <>
            {conflicts.length > 0 && <div className="card conflict-card"><h3>Conflicts ({conflicts.length})</h3>
              {conflicts.map(f => <div key={f.path} className="file" onClick={() => openConflict(f.path)}><span className="m d">!</span><span className="fname">{f.path}</span><span className="link">Resolve</span></div>)}</div>}
            <Files title={`Staged (${staged.length})`} items={staged} isStaged onAll={fs => act('Unstage', () => api.unstage(path, fs), true)} onOpen={f => openDiff(f.path, true)} onMenu={(e, f) => fileMenu(e, f, true)} />
            <Files title={`Unstaged (${unstaged.length})`} items={unstaged} onAll={fs => act('Stage', () => api.stage(path, fs), true)} onOpen={f => openDiff(f.path, false)} onMenu={(e, f) => fileMenu(e, f, false)} />
            <button className="link" onClick={() => setSharing(true)}>Share or apply changes as a patch…</button>
            <div className="card">
              <h3>{amendOn ? 'Amend last commit' : `Commit${info?.head ? ` to ${info.head}` : ''}`}</h3>
              <textarea rows={4} placeholder={amendOn ? 'New message (blank keeps the old one)' : 'Summary'} value={msg} onChange={e => setMsg(e.target.value)}
                onKeyDown={e => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && (amendOn || (msg.trim() && staged.length))) doCommit() }} />
              <label className="check"><input type="checkbox" checked={amendOn} onChange={e => setAmendOn(e.target.checked)} /> Amend previous commit</label>
              {!amendOn && <CommitExtras path={path} msg={msg} setMsg={setMsg} />}
              {!amendOn && <AiGenerateButton path={path} msg={msg} setMsg={setMsg} disabled={staged.length === 0} />}
              <button className="btn" disabled={amendOn ? false : !msg.trim() || staged.length === 0} onClick={doCommit}>{amendOn ? 'Amend' : 'Commit'}</button>
              {files.length > 1 && !conflicts.length && <button className="link" onClick={() => setComposing(files.map(f => f.path))}>Split into several commits…</button>}
            </div>
          </>}
        </aside>
      </div>

      {term.t.open && <TerminalPanel term={term} trees={trees} onRan={refresh} />}

      <footer className="status">
        <span>● {info?.detached ? 'detached HEAD' : info?.head ?? '—'}</span>
        {current?.upstream && <span>{current.upstream} · {current.ahead}↑ {current.behind}↓</span>}
        <span className="spacer" /><span>{path}</span><span>Githydra 0.1.0</span>
      </footer>

      {mp && <MergePreview repo={path} source={mp.source} target={mp.target} kind={mp.kind} onClose={() => setMp(null)} onConfirm={() => runPreviewed(mp.source, mp.target, mp.kind)} />}
      {setupTab && <SetupDialog path={path} initial={setupTab} onClose={() => setSetupTab(null)} onChanged={refresh} />}
      {showAgents && <AgentsDialog path={path} onClose={() => setShowAgents(false)} onChanged={refresh} onTerminal={(dir, title) => term.change(t => addTab(t, dir, title))} />}
      {composing && <ComposerDialog path={path} files={composing} onClose={() => setComposing(null)} onRun={act} />}
      {showCloud && <CloudDialog path={path} changed={files.length} onClose={() => setShowCloud(false)} onChanged={refresh} />}
      {sharing && <ShareDialog path={path} count={files.length} onClose={() => setSharing(false)} onChanged={refresh} />}
      {showRemotes && <RemotesDialog path={path} onClose={() => setShowRemotes(false)} onChanged={refresh} />}
      {trackerIssues && <TrackerIssuesModal path={path} onClose={() => setTrackerIssues(false)} onChanged={refresh} />}
      {hosting && <HostingModal path={path} branch={info?.head ?? null} onClose={() => setHosting(false)} />}
      {tools && <ToolsDialog path={path} initial={tools} onClose={() => setTools(null)} onChanged={refresh} />}
      {palette && <Palette items={paletteItems} onClose={() => setPalette(false)} />}
      {rebase && <RebaseDialog base={rebase.base} commits={rebase.commits} initial={rebase.initial} onClose={() => setRebase(null)}
        onRun={todo => { const b = rebase.base; setRebase(null); act('Interactive rebase', () => api.rebaseInteractive(path, b, todo)) }} />}
    </div>
  )
}

function Split({ label, onMain, items }: { label: string; onMain: () => void; items: Parameters<ReturnType<typeof useUi>['menu']>[1] }) {
  const { menu } = useUi()
  return (
    <span className="split">
      <button className="tb" onClick={onMain}>{label}</button>
      <button className="tb caret" onClick={e => { e.stopPropagation(); const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); menu({ clientX: r.left, clientY: r.bottom + 4, preventDefault: () => {} }, items) }}>▾</button>
    </span>
  )
}

function Files({ title, items, isStaged, onAll, onOpen, onMenu }: {
  title: string; items: FileChange[]; isStaged?: boolean
  onAll: (files: string[]) => void; onOpen: (f: FileChange) => void; onMenu: (e: React.MouseEvent, f: FileChange) => void
}) {
  const mark = (f: FileChange) => (isStaged ? f.staged : f.unstaged) ?? ''
  const cls = (c: string) => (c === 'A' ? 'a' : c === 'D' ? 'd' : 'mod')
  return (
    <div className="card">
      <h3>{title}{items.length > 0 && <button className="link" onClick={() => onAll(items.map(f => f.path))}>{isStaged ? 'Unstage all' : 'Stage all'}</button>}</h3>
      {items.length === 0 && <div className="faint">Nothing here</div>}
      {items.map(f => (
        <div key={f.path} className="file" onClick={() => onOpen(f)} onContextMenu={e => onMenu(e, f)} title="Click for diff · right-click for more">
          <span className={'m ' + cls(mark(f))}>{mark(f)}</span><span className="fname">{f.path}</span>
          <button className="link" onClick={ev => { ev.stopPropagation(); onAll([f.path]) }}>{isStaged ? '−' : '+'}</button>
        </div>
      ))}
    </div>
  )
}

