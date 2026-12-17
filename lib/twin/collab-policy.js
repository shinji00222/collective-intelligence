/** @param {string} regionA @param {string} regionB */
export function regionsOverlap(regionA, regionB) {
  const a = String(regionA ?? '*')
    .trim()
    .toLowerCase()
  const b = String(regionB ?? '*')
    .trim()
    .toLowerCase()
  if (!a || !b || a === '*' || b === '*' || a === 'all' || b === 'all') return true
  if (a === b) return true
  // If one is a prefix of another (e.g. "sheet1" vs "sheet1!a1:c10"), treat as overlapping.
  if (a.startsWith(`${b}!`) || b.startsWith(`${a}!`) || a.startsWith(`${b}:`) || b.startsWith(`${a}:`))
    return true
  return false
}

/** @typedef {{version: number, region: string}} Revision */

/**
 * A missing revision is a conflict, even when the most recent change is disjoint.
 * @param {Revision & {history: Revision[]}} current
 * @param {number} base
 * @param {string} region
 */
export function canMerge(current, base, region) {
  if (!Number.isSafeInteger(base) || base < 0 || base >= current.version) return false
  const changes = [...current.history, current].filter((row) => row.version > base)
  return (
    changes.length === current.version - base &&
    changes.every((row, i) => row.version === base + i + 1 && !regionsOverlap(row.region, region))
  )
}

/**
 * @param {string} text
 * @param {string} observation
 * @param {string} region
 * @param {string} expectedRegion
 */
export function validateDelivery(text, observation, region, expectedRegion) {
  if (!text.trim() || observation.length < 4) throw new Error('交付文件为空或缺少复查说明')
  if (expectedRegion && expectedRegion !== '*' && region !== expectedRegion) throw new Error('交付区域不匹配')
  if (region === '_base' || Object.hasOwn(Object.prototype, region)) throw new Error('非法区域名')
}

/** @param {unknown} input @param {number} fallback */
export function stepLimit(input, fallback) {
  if (input == null) return fallback
  const n = Number(input)
  if (!Number.isSafeInteger(n) || n < 0) throw new RangeError('步数预算必须是非负整数')
  return n
}
