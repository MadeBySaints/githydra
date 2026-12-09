import { invoke } from '@tauri-apps/api/core'
import type { RemoteRepo } from './api'

export type Provider = 'github' | 'forgejo' | 'gitlab' | 'bitbucket' | 'azure'
export type HostInfo = { repo: { kind: Provider; host: string; web: string; full: string; owner: string; name: string; org: string; project: string }; has_token: boolean }
export type Pr = { number: number; title: string; body: string; state: 'open' | 'closed' | 'merged'; author: string; source: string; target: string; url: string; created: string; updated: string; draft: boolean; comments: number; repo: string }
export type Issue = { number: number; title: string; body: string; state: 'open' | 'closed'; author: string; labels: string[]; url: string; created: string; updated: string; comments: number; repo: string }
export type HComment = { author: string; body: string; created: string }
export type Review = { author: string; state: 'approved' | 'changes_requested' | 'commented' | 'pending'; body: string }
export type Check = { name: string; state: 'success' | 'failure' | 'pending' | 'neutral'; url: string }
export type CiStatus = { overall: 'success' | 'failure' | 'pending' | 'neutral' | 'none'; checks: Check[] }
export type DeviceStart = { device_code: string; user_code: string; verification_uri: string; interval: number; expires_in: number }
type DevicePoll = { status: 'pending' | 'slow_down' | 'done' | 'error'; message: string }
export type Account = { kind: Provider; host: string; org?: string; clientId?: string }
export type LpItem = { kind: 'pr' | 'review' | 'issue'; provider: Provider; host: string; repo: string; number: number; title: string; url: string; updated: string; author: string }
export type LaunchpadData = { items: LpItem[]; repos: RemoteRepo[]; errors: string[] }

const c = <T,>(cmd: string, args: Record<string, unknown> = {}) => invoke<T>(cmd, args)

export const hx = {
  info: (path: string) => c<HostInfo>('hosting_info', { path }),
  setKind: (host: string, kind: Provider) => c<void>('hosting_set_kind', { host, kind }),
  whoami: (kind: Provider, host: string, org?: string) => c<string>('hosting_whoami', { kind, host, org }),
  openUrl: (url: string) => c<void>('hosting_open_url', { url }),
  prList: (path: string, state: 'open' | 'closed' | 'all') => c<Pr[]>('pr_list', { path, state }),
  prGet: (path: string, number: number) => c<Pr>('pr_get', { path, number }),
  prComments: (path: string, number: number) => c<HComment[]>('pr_comments', { path, number }),
  prReviews: (path: string, number: number) => c<Review[]>('pr_reviews', { path, number }),
  prCreate: (path: string, title: string, body: string, head: string, base: string, draft: boolean) => c<Pr>('pr_create', { path, title, body, head, base, draft }),
  prComment: (path: string, number: number, body: string) => c<void>('pr_comment', { path, number, body }),
  /** Records a review verdict. `request-changes` is refused by providers that have no such call. */
  prReview: (path: string, number: number, verdict: 'approve' | 'request-changes' | 'comment', body: string) =>
    c<void>('pr_review', { path, number, verdict, body }),
  prMerge: (path: string, number: number, method: 'merge' | 'squash' | 'rebase') => c<string>('pr_merge', { path, number, method }),
  prClose: (path: string, number: number) => c<void>('pr_close', { path, number }),
  issueList: (path: string, state: 'open' | 'closed' | 'all') => c<Issue[]>('issue_list', { path, state }),
  issueGet: (path: string, number: number) => c<Issue>('issue_get', { path, number }),
  issueComments: (path: string, number: number) => c<HComment[]>('issue_comments', { path, number }),
  issueCreate: (path: string, title: string, body: string) => c<Issue>('issue_create', { path, title, body }),
  issueComment: (path: string, number: number, body: string) => c<void>('issue_comment', { path, number, body }),
  issueClose: (path: string, number: number) => c<void>('issue_close', { path, number }),
  ci: (path: string, sha: string) => c<CiStatus>('ci_status', { path, sha }),
  oauthStart: (kind: Provider, host: string, clientId: string) => c<DeviceStart>('oauth_start', { kind, host, clientId }),
  oauthPoll: (kind: Provider, host: string, clientId: string, deviceCode: string) => c<DevicePoll>('oauth_poll', { kind, host, clientId, deviceCode }),
  listRepos: (kind: Provider, base: string) => c<RemoteRepo[]>('list_repos_x', { kind, base }),
  launchpad: (accounts: Account[]) => c<LaunchpadData>('launchpad', { accounts }),
}

const LS = 'githydra.accounts'
export const loadAccounts = (): Account[] => { try { return JSON.parse(localStorage.getItem(LS) || '[]') } catch { return [] } }
export const saveAccounts = (a: Account[]) => { try { localStorage.setItem(LS, JSON.stringify(a)) } catch { /* ignore */ } }
