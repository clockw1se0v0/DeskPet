import type { ModelProtocol } from './types'

export interface ModelPreset {
  id: string
  label: string
  profileName: string
  protocol: ModelProtocol
  baseUrl: string
  defaultModel: string
  isLocal?: boolean
}

export const MODEL_PRESETS: ModelPreset[] = [
  {
    id: 'ollama',
    label: 'Ollama 本地',
    profileName: 'Ollama 本地',
    protocol: 'openai',
    baseUrl: 'http://localhost:11434/v1',
    defaultModel: '',
    isLocal: true
  },
  {
    id: 'lmstudio',
    label: 'LM Studio',
    profileName: 'LM Studio',
    protocol: 'openai',
    baseUrl: 'http://localhost:1234/v1',
    defaultModel: '',
    isLocal: true
  },
  {
    id: 'deepseek',
    label: 'DeepSeek',
    profileName: 'DeepSeek',
    protocol: 'openai',
    baseUrl: 'https://api.deepseek.com/v1',
    defaultModel: 'deepseek-chat'
  },
  {
    id: 'siliconflow',
    label: '硅基流动',
    profileName: '硅基流动',
    protocol: 'openai',
    baseUrl: 'https://api.siliconflow.cn/v1',
    defaultModel: 'deepseek-ai/DeepSeek-V3'
  },
  {
    id: 'openrouter',
    label: 'OpenRouter',
    profileName: 'OpenRouter',
    protocol: 'openai',
    baseUrl: 'https://openrouter.ai/api/v1',
    defaultModel: 'openai/gpt-4o-mini'
  },
  {
    id: 'openai',
    label: 'OpenAI',
    profileName: 'OpenAI',
    protocol: 'openai',
    baseUrl: 'https://api.openai.com/v1',
    defaultModel: 'gpt-4o-mini'
  },
  {
    id: 'anthropic',
    label: 'Anthropic',
    profileName: 'Anthropic',
    protocol: 'anthropic',
    baseUrl: 'https://api.anthropic.com',
    defaultModel: 'claude-3-7-sonnet-latest'
  },
  {
    id: 'gemini',
    label: 'Gemini',
    profileName: 'Gemini',
    protocol: 'gemini',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    defaultModel: 'gemini-2.5-flash'
  }
]

export function isLocalModelUrl(url: string): boolean {
  const trimmed = url.trim()
  if (!trimmed) return false
  try {
    const parsed = new URL(trimmed)
    const host = parsed.hostname.toLowerCase()
    return host === 'localhost' || host === '127.0.0.1' || host === '::1' || host === '[::1]' || host === '0.0.0.0'
  } catch {
    return /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\]|0\.0\.0\.0)(:\d+)?(\/|$)/i.test(trimmed)
  }
}
