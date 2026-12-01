import { randomUUID } from 'node:crypto'
import { streamPureText } from './calibrator.js'

export function detectLanguage(text) {
  const s = String(text ?? '')
  const cjk = (s.match(/[\u4e00-\u9fff]/g) ?? []).length
  const latin = (s.match(/[A-Za-z]/g) ?? []).length
  if (cjk === 0) return 'en'
  if (latin === 0) return 'zh'
  return cjk * 3 >= latin ? 'zh' : 'en'
}

// Detect persona's native language from non-heading body & verbatim evidence so Chinese boilerplate headers don't skew an English persona.
export function detectPersonaLanguage(bdeText, cards = []) {
  const bodyWithoutHeadings = String(bdeText ?? '')
    .split(/\r?\n/)
    .filter(line => !/^\s*#{1,6}\s+/.test(line))
    .join('\n')
  const sampleEvidence = (cards ?? []).slice(0, 12).flatMap(c => c.evidence ?? []).join('\n')
  const sampleSummary = (cards ?? []).slice(0, 12).map(c => c.summary || '').join('\n')
  const combined = [bodyWithoutHeadings, sampleSummary, sampleEvidence].join('\n')
  const cjk = (combined.match(/[\u4e00-\u9fff]/g) ?? []).length
  const latin = (combined.match(/[A-Za-z]/g) ?? []).length
  if (latin > cjk * 2 && latin >= 40) return 'en'
  if (cjk >= 20 && cjk * 2 >= latin) return 'zh'
  return latin >= cjk ? 'en' : 'zh'
}

const ZH_TO_EN_INSTRUCTION = [
  'You are a precise bilingual translator.',
  'Translate the user message from Chinese into natural, idiomatic English.',
  'Preserve the user’s exact intent, tone, proper nouns, and technical terms.',
  'Output ONLY the English translation with no commentary or quotes.',
].join('\n')

const EN_TO_ZH_INSTRUCTION = [
  '你是一个高精度口语翻译器，负责把说话人的英文原话翻译成自然地道的中文。',
  '要求：',
  '1. 严格保留原说话人的简短直白、冷幽默、略带锋芒或随性的真实口吻。',
  '2. 绝对不要添加原话里没有的客套、总结、敬语或“总而言之/作为……”。',
  '3. 保留专有名词与常见英文缩写（如 SpaceX, Tesla, Starship, AI, X 等）。',
  '4. 只输出中文译文，不要加引号或任何解释。',
].join('\n')

export function createLlmBilingualTranslator() {
  return {
    id: 'llm-bilingual-translator',
    name: '中英双向语境翻译桥接（保留原语气）',
    description: '英文人格收到中文提问时自动英译进检索与模型，并将英文原声回复按原口吻译回中文。',
    async translate({ llm, provider, model, text, from, to, speakerName = '', signal }) {
      const content = String(text ?? '').trim()
      if (!content || from === to) return content
      const instruction = from === 'zh' && to === 'en'
        ? ZH_TO_EN_INSTRUCTION
        : from === 'en' && to === 'zh'
          ? `${EN_TO_ZH_INSTRUCTION}${speakerName ? `\n当前说话人：${speakerName}` : ''}`
          : `Translate the following text from ${from} to ${to}. Output ONLY the translation.`

      const out = await streamPureText(llm, {
        provider,
        model,
        sessionId: `twin-translate-${randomUUID()}`,
        messages: [
          {
            id: randomUUID(),
            role: 'system',
            source: { kind: 'system-prompt' },
            content: [{ type: 'text', text: instruction }],
          },
          {
            role: 'user',
            content: [{ type: 'text', text: content }],
          },
        ],
        maxTokens: 2048,
        signal,
      })
      return out.replace(/^[“"「]+|[”"」]+$/g, '').trim() || content
    },
  }
}
