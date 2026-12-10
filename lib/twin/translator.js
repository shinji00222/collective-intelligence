import { randomUUID } from 'node:crypto'
import { streamPureText } from './calibrator.js'

const LANG_NAMES = {
  zh: 'Chinese',
  en: 'English',
  ja: 'Japanese',
  ko: 'Korean',
  fr: 'French',
  de: 'German',
  es: 'Spanish',
  ru: 'Russian',
}

export function normalizeLanguageCode(raw) {
  const s = String(raw ?? '').trim().toLowerCase()
  if (!s) return ''
  if (s.startsWith('zh') || s.includes('chinese') || s.includes('中文') || s.includes('汉语')) return 'zh'
  if (s.startsWith('en') || s.includes('english') || s.includes('英文') || s.includes('英语')) return 'en'
  if (s.startsWith('ja') || s.startsWith('jp') || s.includes('japanese') || s.includes('日语') || s.includes('日文')) return 'ja'
  if (s.startsWith('ko') || s.startsWith('kr') || s.includes('korean') || s.includes('韩语') || s.includes('韩文')) return 'ko'
  if (s.startsWith('fr') || s.includes('french') || s.includes('法语') || s.includes('法文')) return 'fr'
  if (s.startsWith('de') || s.includes('german') || s.includes('德语') || s.includes('德文')) return 'de'
  if (s.startsWith('es') || s.includes('spanish') || s.includes('西班牙语')) return 'es'
  if (s.startsWith('ru') || s.includes('russian') || s.includes('俄语') || s.includes('俄文')) return 'ru'
  return ''
}

export function getLanguageLabel(code) {
  const norm = normalizeLanguageCode(code)
  return LANG_NAMES[norm] || String(code || 'English')
}

export function detectLanguage(text) {
  const s = String(text ?? '')
  const kana = (s.match(/[\u3040-\u30ff]/g) ?? []).length
  const hangul = (s.match(/[\uac00-\ud7af]/g) ?? []).length
  const cyrillic = (s.match(/[\u0400-\u04ff]/g) ?? []).length
  const cjk = (s.match(/[\u4e00-\u9fff]/g) ?? []).length
  const latin = (s.match(/[A-Za-z]/g) ?? []).length
  if (kana === 0 && hangul === 0 && cyrillic === 0 && cjk === 0 && latin === 0) return ''
  if (kana >= 2 && kana * 2 >= latin) return 'ja'
  if (hangul >= 2 && hangul * 2 >= latin) return 'ko'
  if (cyrillic >= 4 && cyrillic >= latin) return 'ru'
  if (cjk === 0) return 'en'
  if (latin === 0) return 'zh'
  return cjk * 3 >= latin ? 'zh' : 'en'
}

// Detect persona's native language: honor explicit "Native language: X" / "母语：X" declaration first, then fall back to body/evidence script.
export function detectPersonaLanguage(bdeText, cards = []) {
  const rawBde = String(bdeText ?? '')
  const declared = rawBde.match(/(?:^|\n)\s*[-*]?\s*(?:Native\s+language|母语)\s*[:：]\s*([^\n(（]+)/i)
  if (declared?.[1]) {
    const code = normalizeLanguageCode(declared[1])
    if (code) return code
  }

  const bodyWithoutHeadings = rawBde
    .split(/\r?\n/)
    .filter(line => !/^\s*#{1,6}\s+/.test(line))
    .join('\n')
  const sampleEvidence = (cards ?? []).slice(0, 12).flatMap(c => c.evidence ?? []).join('\n')
  const sampleSummary = (cards ?? []).slice(0, 12).map(c => c.summary || '').join('\n')
  const combined = [bodyWithoutHeadings, sampleSummary, sampleEvidence].join('\n')
  const kana = (combined.match(/[\u3040-\u30ff]/g) ?? []).length
  const hangul = (combined.match(/[\uac00-\ud7af]/g) ?? []).length
  const cyrillic = (combined.match(/[\u0400-\u04ff]/g) ?? []).length
  const cjk = (combined.match(/[\u4e00-\u9fff]/g) ?? []).length
  const latin = (combined.match(/[A-Za-z]/g) ?? []).length
  if (kana >= 8) return 'ja'
  if (hangul >= 8) return 'ko'
  if (cyrillic >= 20) return 'ru'
  if (latin > cjk * 2 && latin >= 40) return 'en'
  if (cjk >= 20 && cjk * 2 >= latin) return 'zh'
  return latin >= cjk ? 'en' : 'zh'
}

export function buildTranslateInstruction(from, to, speakerName = '', styleRules = '') {
  const fromCode = normalizeLanguageCode(from) || from
  const toCode = normalizeLanguageCode(to) || to
  const fromName = getLanguageLabel(fromCode)
  const toName = getLanguageLabel(toCode)
  const cleanStyle = String(styleRules ?? '').replace(/\r\n?/g, '\n').trim().slice(0, 1200)
  if (toCode === 'zh') {
    return [
      '你是一个高精度口语翻译器，负责把说话人的母语原话翻译成自然地道的中文。',
      '要求：',
      '1. 严格保留原说话人的简短直白、冷幽默、略带锋芒或随性的真实口吻。',
      '2. 绝对不要添加原话里没有的客套、总结、敬语或“总而言之/作为……”。',
      '3. 保留专有名词与常见缩写（如 SpaceX, Tesla, Starship, AI, X 等）。',
      '4. 只输出中文译文，不要加引号或任何解释。',
      '5. 原文有 [1] 这样的引用编号时，保留编号并放在对应论述后。',
      speakerName ? `当前说话人：${speakerName}` : '',
      cleanStyle
        ? `说话人口吻与节奏约束（严格遵守，保留口语粗粝度与原句长短节奏，禁止书面润色、翻译腔与 AI 客套）：\n${cleanStyle}`
        : '',
    ].filter(Boolean).join('\n')
  }
  return [
    'You are a precise bilingual translator.',
    `Translate the message from ${fromName} into natural, idiomatic ${toName}.`,
    'Preserve the exact intent, spoken tone, bluntness, proper nouns, and technical terms without adding filler or commentary.',
    'Preserve citation markers such as [1] after the statements they support.',
    speakerName ? `Speaker context: ${speakerName}` : '',
    cleanStyle
      ? `Speaker voice & cadence constraints (strictly preserve spoken roughness, sentence-length rhythm, and bluntness; forbid formal polishing, translationese, or AI filler):\n${cleanStyle}`
      : '',
    `Output ONLY the ${toName} translation with no quotes or explanation.`,
  ].filter(Boolean).join('\n')
}

function stripOuterQuotes(text) {
  let s = String(text ?? '').trim()
  const pairs = [
    ['"', '"'],
    ['“', '”'],
    ['「', '」'],
    ['『', '』'],
  ]
  for (const [open, close] of pairs) {
    if (s.length >= 2 && s.startsWith(open) && s.endsWith(close)) {
      const inner = s.slice(open.length, s.length - close.length)
      if (!inner.includes(open) && !inner.includes(close)) {
        s = inner.trim()
        break
      }
    }
  }
  return s
}

export function createLlmBilingualTranslator() {
  return {
    id: 'llm-bilingual-translator',
    name: '母语自动翻译（保留原语气）',
    description: '对话语言与角色母语不同时，自动把提问译为角色母语进行思考与检索，再将母语回复按原口吻译回用户语言。',
    async translate({ llm, provider, model, text, from, to, speakerName = '', styleRules = '', signal, onDelta = null }) {
      const content = String(text ?? '').trim()
      const fromCode = normalizeLanguageCode(from) || from
      const toCode = normalizeLanguageCode(to) || to
      if (!content || fromCode === toCode) return content
      const instruction = buildTranslateInstruction(fromCode, toCode, speakerName, styleRules)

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
        maxTokens: 8192,
        signal,
        onDelta,
      })
      return stripOuterQuotes(out) || content
    },
  }
}
