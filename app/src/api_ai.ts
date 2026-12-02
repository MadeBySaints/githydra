import { invoke } from '@tauri-apps/api/core'
import type { AiConfig, AiProvider } from './ailogic'

export type AiText = { text: string; note: string }
export type AiPr = { title: string; body: string; note: string }

const cfg = (c: AiConfig) => ({ provider: c.provider, model: c.model.trim(), baseUrl: c.baseUrl.trim() })

export const aiApi = {
  keySet: (provider: AiProvider, key: string) => invoke<void>('ai_key_set', { provider, key }),
  keyHas: (provider: AiProvider) => invoke<boolean>('ai_key_has', { provider }),
  keyDelete: (provider: AiProvider) => invoke<void>('ai_key_delete', { provider }),
  test: (c: AiConfig) => invoke<string>('ai_test', { cfg: cfg(c) }),
  commitMessage: (path: string, c: AiConfig) => invoke<AiText>('ai_commit_message', { path, cfg: cfg(c), conventional: c.conventional }),
  explainCommit: (path: string, c: AiConfig, sha: string) => invoke<AiText>('ai_explain_commit', { path, cfg: cfg(c), sha }),
  compose: (path: string, c: AiConfig, files: string[]) => invoke<AiText>('ai_compose', { path, cfg: cfg(c), files, conventional: c.conventional }),
  conflict: (c: AiConfig, file: string, before: string, ours: string, theirs: string, after: string) => invoke<AiText>('ai_conflict', { cfg: cfg(c), file, before, ours, theirs, after }),
  prText: (path: string, c: AiConfig, base: string, head: string) => invoke<AiPr>('ai_pr_text', { path, cfg: cfg(c), base, head }),
}
