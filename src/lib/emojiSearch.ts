/**
 * Searches every Unicode emoji by name and keyword. The keyword list (emojilib,
 * about 260 KB) is loaded on first use so it stays out of the main bundle.
 */

interface Entry {
  emoji: string
  /** The emoji's name, such as "grinning face". */
  name: string
  /** Lowercase keywords, including the words of the name. */
  words: string[]
}

let loading: Promise<Entry[]> | null = null

export function loadEmoji(): Promise<Entry[]> {
  loading ??= import('emojilib/dist/emoji-en-US.json').then((m) => {
    const data = (m.default ?? m) as Record<string, string[]>
    return Object.entries(data).map(([emoji, kw]) => {
      const name = (kw[0] ?? '').replace(/_/g, ' ')
      const words = new Set<string>()
      for (const k of kw) {
        const w = k.toLowerCase().replace(/_/g, ' ')
        words.add(w)
        for (const part of w.split(/\s+/)) if (part) words.add(part)
      }
      return { emoji, name, words: [...words] }
    })
  })
  return loading
}

/**
 * The emoji that match every word of the query, best match first: an exact
 * keyword beats a keyword that starts with the query, which beats one that only
 * contains it, and a word in the emoji's own name counts extra. Ties go to the
 * shorter name, then the standard Unicode order.
 */
export function searchEmoji(all: Entry[], query: string, limit = 64): Entry[] {
  const terms = query.toLowerCase().trim().split(/\s+/).filter(Boolean)
  if (!terms.length) return []
  const scored: { e: Entry; score: number; i: number }[] = []
  all.forEach((e, i) => {
    let score = 0
    for (const t of terms) {
      let best = 0
      if (e.name === t) best = 4
      for (const w of e.words) {
        if (w === t) best = Math.max(best, 3)
        else if (w.startsWith(t)) best = Math.max(best, 2)
        else if (t.length > 2 && w.includes(t)) best = Math.max(best, 1)
        if (best >= 3) break
      }
      if (!best) return
      // Prefer emoji whose own name has the word, such as "red heart" for "heart".
      if (` ${e.name} `.includes(` ${t} `)) best += 1
      score += best
    }
    scored.push({ e, score, i })
  })
  scored.sort((a, b) => b.score - a.score || a.e.name.length - b.e.name.length || a.i - b.i)
  return scored.slice(0, limit).map((s) => s.e)
}
