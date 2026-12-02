// Pure logic for the optional AI assistant (config, defaults, readiness checks).
export type AiProvider = 'anthropic' | 'openai' | 'gemini' | 'custom'
export type AiConfig = { provider: AiProvider; model: string; baseUrl: string; conventional: boolean }

export const AI_STORE = 'githydra.ai'
export const PROVIDERS: { id: AiProvider; label: string; model: string; keyRequired: boolean }[] = [
  { id: 'anthropic', label: 'Anthropic (Claude)', model: 'claude-sonnet-5-5', keyRequired: true },
  { id: 'openai', label: 'OpenAI', model: 'gpt-4o-mini', keyRequired: true },
  { id: 'gemini', label: 'Google Gemini', model: 'gemini-2.0-flash', keyRequired: true },
  { id: 'custom', label: 'OpenAI-compatible (Ollama, LM Studio, ...)', model: '', keyRequired: false },
]

export const defaultConfig = (): AiConfig => ({ provider: 'anthropic', model: 'claude-sonnet-5-5', baseUrl: '', conventional: false })

export function parseConfig(raw: string | null): AiConfig {
  const d = defaultConfig()
  if (!raw) return d
  try {
    const v = JSON.parse(raw) as Partial<AiConfig>
    const provider = PROVIDERS.some(p => p.id === v.provider) ? (v.provider as AiProvider) : d.provider
    const model = typeof v.model === 'string' && v.model.trim() ? v.model.trim() : providerDefault(provider)
    return { provider, model, baseUrl: typeof v.baseUrl === 'string' ? v.baseUrl.trim() : '', conventional: v.conventional === true }
  } catch { return d }
}

export const providerDefault = (p: AiProvider) => PROVIDERS.find(x => x.id === p)?.model ?? ''
export const keyRequired = (p: AiProvider) => PROVIDERS.find(x => x.id === p)?.keyRequired ?? true

export function loadConfig(): AiConfig {
  try { return parseConfig(localStorage.getItem(AI_STORE)) } catch { return defaultConfig() }
}
export function saveConfig(c: AiConfig) {
  try { localStorage.setItem(AI_STORE, JSON.stringify(c)) } catch { /* storage unavailable */ }
}

/** What is missing before a request can be sent (empty string when ready). */
export function configProblem(c: AiConfig, hasKey: boolean): string {
  if (!c.model.trim()) return 'Enter a model name'
  if (c.provider === 'custom' && !/^https?:\/\/\S+$/.test(c.baseUrl.trim())) return 'Enter the endpoint base URL, like http://localhost:11434/v1'
  if (keyRequired(c.provider) && !hasKey) return 'Add your API key'
  return ''
}

export const AI_SETUP_HINT = 'Set up the AI assistant first: Integrations, AI assistant tab.'
