import { extractJson } from './composelogic'

export type Suggestion = { resolution: string; confidence: 'high' | 'medium' | 'low'; explanation: string }

export function parseSuggestion(text: string): Suggestion {
  const v = extractJson(text, '{') as Record<string, unknown>
  if (typeof v.resolution !== 'string') throw new Error('The AI reply had no resolution.')
  if (/^(<{7}|>{7})/m.test(v.resolution)) throw new Error('The AI reply still contained conflict markers.')
  const c = v.confidence === 'high' || v.confidence === 'medium' ? v.confidence : 'low'
  return { resolution: v.resolution.replace(/\r?\n$/, ''), confidence: c, explanation: typeof v.explanation === 'string' ? v.explanation : '' }
}
