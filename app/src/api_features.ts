import { invoke } from '@tauri-apps/api/core'
import { open, save } from '@tauri-apps/plugin-dialog'

const c = <T,>(cmd: string, args: Record<string, unknown> = {}) => invoke<T>(cmd, args)

export type Signing = { format: string; key: string; gpgsign: boolean; program: string }
export type Signature = { status: string; signer: string; key: string }
export type FlowCfg = { initialized: boolean; main: string; develop: string; feature: string; release: string; hotfix: string; version_tag: string }
export type FlowKind = 'feature' | 'release' | 'hotfix'
export type BisectState = {
  active: boolean; current: string | null; subject: string | null; left: number | null; steps: number | null
  found: string | null; good: string[]; bad: string | null; log: string[]; output: string
}
export type Hook = { name: string; state: 'enabled' | 'disabled' | 'sample' | 'none' }
export type Item = { id: string; name: string; body: string }
export type NoteEntry = { sha: string; note: string }
export type StoreKind = 'snippets' | 'templates'

export const fx = {
  signingGet: (path: string, scope: 'global' | 'local' | 'effective') => c<Signing>('signing_get', { path, scope }),
  signingSet: (path: string, scope: 'global' | 'local', cfg: Signing) => c<void>('signing_set', { path, scope, cfg }),
  commitExt: (path: string, message: string, sign: boolean | null, noVerify: boolean, amend: boolean) => c<string>('commit_ext', { path, message, sign, noVerify, amend }),
  signature: (path: string, sha: string) => c<Signature>('commit_signature', { path, sha }),

  flowConfig: (path: string) => c<FlowCfg>('flow_config', { path }),
  flowInit: (path: string, cfg: FlowCfg) => c<string>('flow_init', { path, cfg }),
  flowStart: (path: string, kind: FlowKind, name: string) => c<string>('flow_start', { path, kind, name }),
  flowFinish: (path: string, kind: FlowKind, name: string, tagMessage: string | null, keep: boolean) => c<string>('flow_finish', { path, kind, name, tagMessage, keep }),
  flowBranches: (path: string, kind: FlowKind) => c<string[]>('flow_branches', { path, kind }),

  bisectStatus: (path: string) => c<BisectState>('bisect_status', { path }),
  bisectStart: (path: string, bad: string | null, good: string[]) => c<BisectState>('bisect_start', { path, bad, good }),
  bisectMark: (path: string, mark: 'good' | 'bad' | 'skip') => c<BisectState>('bisect_mark', { path, mark }),
  bisectReset: (path: string) => c<BisectState>('bisect_reset', { path }),

  hooks: (path: string) => c<Hook[]>('hooks_list', { path }),
  hookRead: (path: string, name: string) => c<string>('hook_read', { path, name }),
  hookWrite: (path: string, name: string, content: string) => c<void>('hook_write', { path, name, content }),
  hookEnable: (path: string, name: string, enabled: boolean) => c<void>('hook_set_enabled', { path, name, enabled }),
  hookDelete: (path: string, name: string) => c<void>('hook_delete', { path, name }),

  cleanPreview: (path: string, includeIgnored: boolean) => c<string[]>('clean_preview', { path, includeIgnored }),
  cleanRun: (path: string, files: string[], includeIgnored: boolean) => c<string>('clean_run', { path, files, includeIgnored }),
  ignoreRead: (path: string, local: boolean) => c<string>('gitignore_read', { path, local }),
  ignoreWrite: (path: string, local: boolean, content: string) => c<void>('gitignore_write', { path, local, content }),
  ignoreAdd: (path: string, pattern: string, local: boolean, untrack: string | null) => c<string>('gitignore_add', { path, pattern, local, untrack }),

  items: (kind: StoreKind) => c<Item[]>('items_list', { kind }),
  itemSave: (kind: StoreKind, item: Item) => c<Item[]>('items_save', { kind, item }),
  itemDelete: (kind: StoreKind, id: string) => c<Item[]>('items_delete', { kind, id }),
  repoTemplate: (path: string) => c<string | null>('commit_template_get', { path }),

  noteGet: (path: string, sha: string) => c<string | null>('note_get', { path, sha }),
  noteSet: (path: string, sha: string, text: string) => c<string>('note_set', { path, sha, text }),
  noteDelete: (path: string, sha: string) => c<string>('note_delete', { path, sha }),
  notes: (path: string) => c<NoteEntry[]>('notes_list', { path }),

  patchCreate: (path: string, sha: string | null, staged: boolean) => c<string>('patch_create', { path, sha, staged }),
  patchSave: (path: string, sha: string | null, staged: boolean, dest: string) => c<string>('patch_save', { path, sha, staged, dest }),
  patchApply: (path: string, file: string, mode: 'check' | 'apply' | 'am', threeWay: boolean) => c<string>('patch_apply', { path, file, mode, threeWay }),
  patchApplyText: (path: string, text: string, checkOnly: boolean) => c<string>('patch_apply_text', { path, text, checkOnly }),

  pickPatchFile: async () => {
    const r = await open({ multiple: false, title: 'Choose a patch file', filters: [{ name: 'Patch', extensions: ['patch', 'diff', 'mbox'] }, { name: 'All', extensions: ['*'] }] })
    return typeof r === 'string' ? r : null
  },
  savePatchFile: (name: string) => save({ title: 'Save patch', defaultPath: name, filters: [{ name: 'Patch', extensions: ['patch'] }] }),
}

// Commit-box options shared between the commit controls and RepoView's commit action.
const KEY = 'githydra.commitOpts'
export const commitOpts: { sign: boolean | null; noVerify: boolean } = (() => {
  try { return { sign: null, noVerify: false, ...JSON.parse(localStorage.getItem(KEY) ?? '{}') } } catch { return { sign: null, noVerify: false } }
})()
export function setCommitOpts(p: Partial<typeof commitOpts>) {
  Object.assign(commitOpts, p)
  try { localStorage.setItem(KEY, JSON.stringify(commitOpts)) } catch { /* storage unavailable */ }
}
/** Commits through real git so hooks, signing and templates behave exactly like the CLI. */
export function commitWithOpts(path: string, message: string) {
  return fx.commitExt(path, message, commitOpts.sign, commitOpts.noVerify, false)
}

// ---- conventional commits + emoji ----
export const CC_TYPES: [string, string][] = [
  ['feat', 'A new feature'], ['fix', 'A bug fix'], ['docs', 'Documentation only'], ['style', 'Formatting, no code change'],
  ['refactor', 'Neither fix nor feature'], ['perf', 'Performance improvement'], ['test', 'Adding or fixing tests'],
  ['build', 'Build system or dependencies'], ['ci', 'CI configuration'], ['chore', 'Other changes'], ['revert', 'Reverts a commit'],
]
export function conventionalMessage(o: { type: string; scope: string; breaking: boolean; subject: string; body: string; breakingNote: string }) {
  const head = `${o.type}${o.scope.trim() ? `(${o.scope.trim()})` : ''}${o.breaking ? '!' : ''}: ${o.subject.trim()}`
  const parts = [head]
  if (o.body.trim()) parts.push(o.body.trim())
  if (o.breaking && o.breakingNote.trim()) parts.push(`BREAKING CHANGE: ${o.breakingNote.trim()}`)
  return parts.join('\n\n')
}
export const EMOJI: [string, string][] = [
  ['✨', 'new feature'], ['🐛', 'bug fix'], ['📝', 'docs'], ['🎨', 'style / structure'], ['♻️', 'refactor'], ['⚡', 'performance'],
  ['✅', 'tests'], ['🔧', 'config'], ['🔥', 'remove code'], ['🚀', 'deploy / release'], ['🔒', 'security'], ['⬆️', 'upgrade deps'],
  ['⬇️', 'downgrade deps'], ['🚧', 'work in progress'], ['💄', 'UI'], ['🏗️', 'architecture'], ['🔖', 'version tag'], ['🚑', 'hotfix'],
  ['🔀', 'merge'], ['⏪', 'revert'], ['🙈', 'gitignore'], ['👷', 'CI'], ['📦', 'build / packages'], ['🌐', 'i18n'], ['💥', 'breaking change'],
]
