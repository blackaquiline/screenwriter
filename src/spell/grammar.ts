/**
 * Grammar checks for the blue underlines. Each rule is written to be right nearly every
 * time it fires, because a checker that cries wolf gets turned off: commonly confused
 * words (your/you're, its/it's, their/there/they're, then/than, could of), a/an,
 * repeated words, a lowercase "i", sentences that start with a lowercase letter, and
 * spacing around commas. Runs on action, dialogue and parentheticals only.
 */
import type { ElementType } from '../lib/types'

export interface Fix {
  label: string
  from: number
  to: number
  text: string
}

export interface GrammarIssue {
  /** Underlined range, relative to the start of the paragraph. */
  from: number
  to: number
  rule: string
  message: string
  fixes: Fix[]
  /** Identifies the issue for "Ignore": the rule and the words involved. */
  key: string
}

const CHECKED: ElementType[] = ['action', 'dialogue', 'parenthetical']

/** Words someone repeats on purpose: "no no no", "very very", "bye bye", "had had". */
const REPEAT_OK = new Set(
  'had that no yes yeah very bye so ha oh go now come knock really well please never again hey wait okay ok run stop help more far long round around over on out little pretty blah tick tock chop hush there here boo la na da mama papa dum aye ho ding dong rah tsk tut uh um ah wow shh why what who fast faster slow slower higher deeper back ever is go-go tuk ba bang boom bam knock-knock beep honk woof meow ring hello hi mm hmm yay hip hooray hurry quick'.split(
    ' ',
  ),
)
const FUNCTION_WORDS = new Set('the a an and of to in is it for on with at by'.split(' '))

const ABBREVIATIONS = new Set(
  'mr mrs ms dr st jr sr vs etc eg ie e.g i.e am pm a.m p.m approx no vol fig mt ft lt sgt col capt gen prof rev inc ltd co v.o o.s o.c cont u.s u.k p.s ave blvd dept est'.split(' '),
)

const isUpper = (s: string) => s === s.toUpperCase() && s !== s.toLowerCase()
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)
/** Give a replacement the case of the word it replaces. */
const like = (orig: string, rep: string) => (orig.length > 1 && isUpper(orig) ? rep.toUpperCase() : isUpper(orig[0]) ? cap(rep) : rep)

interface Pattern {
  rule: string
  re: RegExp
  /** Which capture group is wrong; it is underlined and replaced. */
  group: number
  fix: (wrong: string) => string
  message: () => string
}

// Words: letters with an apostrophe inside. (?<![\p{L}'’]) and (?![\p{L}'’]) act as word boundaries.
const B = "(?<![\\p{L}'’])"
const E = "(?![\\p{L}'’-])"
const S = '[ \\t]+'
const r = (src: string) => new RegExp(src, 'giu')

const PATTERNS: Pattern[] = [
  {
    rule: 'could-of',
    re: r(`${B}(could|would|should|must|might|may|shoulda|woulda|coulda)${S}(of)${E}`),
    group: 2,
    fix: (w) => like(w, 'have'),
    message: () => 'Use “have” here: “could have”, “should have”, “would have”.',
  },
  {
    rule: 'your-youre',
    re: r(`${B}(your)${S}(welcome|a|an|the|not|going|gonna|being|kidding|joking|lying|crazy|sure|always|never|really|still|such|too)${E}`),
    group: 1,
    fix: (w) => like(w, 'you’re'),
    message: () => 'Did you mean “you’re” (you are)? “Your” means “belonging to you”.',
  },
  {
    rule: 'youre-your',
    re: r(`${B}(you['’]re)${S}(own)${E}`),
    group: 1,
    fix: (w) => like(w, 'your'),
    message: () => 'Did you mean “your”? “You’re” means “you are”.',
  },
  {
    rule: 'its-its',
    re: r(`${B}(its)${S}(a|an|the|not|been|going|gonna|okay|ok|over|fine|never|always|really|still|getting|my|your|our|his|her|their|what|who|because|so|too)${E}`),
    group: 1,
    fix: (w) => like(w, 'it’s'),
    message: () => 'Did you mean “it’s” (it is)? “Its” means “belonging to it”.',
  },
  {
    rule: 'its-its-own',
    re: r(`${B}(it['’]s)${S}(own)${E}`),
    group: 1,
    fix: (w) => like(w, 'its'),
    message: () => 'Did you mean “its”? “It’s” means “it is”.',
  },
  {
    rule: 'their-there',
    re: r(`${B}(their)${S}(is|are|was|were|isn['’]t|aren['’]t|wasn['’]t|weren['’]t|goes|it)${E}`),
    group: 1,
    fix: (w) => like(w, 'there'),
    message: () => 'Did you mean “there”? “Their” means “belonging to them”.',
  },
  {
    rule: 'theyre',
    re: r(`${B}(their|there)${S}(going|gonna|coming|doing|not|being|getting|looking|trying|leaving|waiting|saying|talking|lying|kidding)${E}`),
    group: 1,
    fix: (w) => like(w, 'they’re'),
    message: () => 'Did you mean “they’re” (they are)?',
  },
  {
    rule: 'their-own',
    re: r(`${B}(there|they['’]re)${S}(own)${E}`),
    group: 1,
    fix: (w) => like(w, 'their'),
    message: () => 'Did you mean “their” (belonging to them)?',
  },
  {
    rule: 'then-than',
    re: r(
      `${B}(more|less|better|worse|rather|bigger|smaller|faster|slower|older|younger|larger|greater|higher|lower|stronger|weaker|longer|shorter|easier|harder|smarter|taller|richer|cooler|nicer|other)${S}(then)${E}`,
    ),
    group: 2,
    fix: (w) => like(w, 'than'),
    message: () => 'Use “than” for comparisons. “Then” is about time.',
  },
  {
    rule: 'than-then',
    re: r(`${B}(and|since|until|till|back|just|by|now)${S}(than)${E}`),
    group: 2,
    fix: (w) => like(w, 'then'),
    message: () => 'Did you mean “then”? “Than” is for comparisons.',
  },
  {
    rule: 'loose-lose',
    re: r(`${B}(to|will|gonna|don['’]t|didn['’]t|not|never|can['’]t|could|would|might|won['’]t)${S}(loose)${E}`),
    group: 2,
    fix: (w) => like(w, 'lose'),
    message: () => 'Did you mean “lose”? “Loose” means “not tight”.',
  },
  {
    rule: 'whose-whos',
    re: r(`${B}(whose)${S}(going|gonna|coming|calling|asking|talking|there|that|this|next|ready|been|the|it)${E}`),
    group: 1,
    fix: (w) => like(w, 'who’s'),
    message: () => 'Did you mean “who’s” (who is)? “Whose” means “belonging to whom”.',
  },
  {
    rule: 'supposed-to',
    re: r(`${B}(am|is|are|was|were|be|been|being|i['’]m|you['’]re|we['’]re|they['’]re|he['’]s|she['’]s|it['’]s)${S}(suppose)${S}to${E}`),
    group: 2,
    fix: (w) => like(w, 'supposed'),
    message: () => 'Use “supposed to”.',
  },
  {
    rule: 'used-to',
    re: r(`${B}(get|got|getting|gets|am|is|are|was|were|i['’]m|you['’]re|we['’]re|they['’]re)${S}(use)${S}to${E}`),
    group: 2,
    fix: (w) => like(w, 'used'),
    message: () => 'Use “used to” here.',
  },
  {
    rule: 'affect-effect',
    re: r(`${B}(an|the|no|any|side)${S}(affect)${E}`),
    group: 2,
    fix: (w) => like(w, 'effect'),
    message: () => 'Did you mean “effect” (the result)? “Affect” is usually the verb.',
  },
  {
    rule: 'weather-whether',
    re: r(`${B}(weather)${S}or${S}not${E}`),
    group: 1,
    fix: (w) => like(w, 'whether'),
    message: () => 'Did you mean “whether”?',
  },
]

/* a / an */

/** Starts with a vowel letter but a consonant sound: a university, a one-off, a European. */
const CONSONANT_SOUND = /^(uni(?!n)|use|usu|usa|ura|uri|ure|uro|euro|eu|ewe|one|once|ubiq|utop|uter|uten|util|ukule|unanim|uk\b)/i
/** Starts with a consonant letter but a vowel sound: an hour, an honest mistake. */
const VOWEL_SOUND = /^(hour|honest|honor|honour|heir|homage)/i
/** Either is fine. */
const EITHER = /^(herb|histor|hotel|humbl)/i

function anIssue(article: string, next: string): string | null {
  if (next.length < 2 || isUpper(next) || /\d/.test(next)) return null
  if (EITHER.test(next)) return null
  const vowelSound = VOWEL_SOUND.test(next) || (/^[aeiou]/i.test(next) && !CONSONANT_SOUND.test(next))
  const lower = article.toLowerCase()
  if (lower === 'a' && vowelSound) return like(article, 'an')
  if (lower === 'an' && !vowelSound) return like(article, 'a')
  return null
}

const WORD_RE = /[\p{L}\p{N}]+(?:['’][\p{L}]+)*/gu

/**
 * Grammar issues in one paragraph. prevType is the element before it, so the first line
 * of a speech is held to starting with a capital but a line continued after a
 * parenthetical is not.
 */
export function grammarIssues(text: string, type: ElementType, prevType: ElementType | null): GrammarIssue[] {
  if (!CHECKED.includes(type) || !text.trim()) return []
  const out: GrammarIssue[] = []
  const letters = text.replace(/[^\p{L}]/gu, '')
  // A line in capitals is a sound, a title card or shouting: only the confused-word rules apply.
  const shouting = letters.length > 3 && isUpper(letters)
  // Suggest the apostrophe this paragraph already uses.
  const apos = text.includes('’') && !text.includes("'") ? '’' : "'"
  /** A fix that lands at the start of a sentence gets a capital: "your welcome." -> "You're welcome." */
  const startsSentence = (at: number) => type !== 'parenthetical' && /(?:^|[.!?]["'”’)]*[ \t]+)$/.test(text.slice(0, at).trimStart()) && !/\.\.[ \t]*$/.test(text.slice(0, at))
  const add = (from: number, to: number, rule: string, message: string, fixes: Fix[]) => {
    if (out.some((o) => o.from < to && from < o.to)) return
    fixes = fixes.map((f) => {
      const t = f.text.replace(/’/g, apos)
      const text2 = f.from === from && t && startsSentence(from) && !shouting ? cap(t) : t
      return { ...f, label: f.label === f.text ? text2 : f.label.replace(/’/g, apos), text: text2 }
    })
    out.push({ from, to, rule, message, fixes, key: `${rule}:${text.slice(from, to).toLowerCase()}` })
  }

  for (const p of PATTERNS) {
    p.re.lastIndex = 0
    for (let m = p.re.exec(text); m; m = p.re.exec(text)) {
      const wrong = m[p.group]
      // Find the group's offset: the groups before it plus the whitespace between them.
      let at = m.index
      for (let g = 1; g < p.group; g++) at = text.indexOf(m[g], at) + m[g].length
      const from = text.indexOf(wrong, at)
      const right = p.fix(wrong)
      add(from, from + wrong.length, p.rule, p.message(), [{ label: right, from, to: from + wrong.length, text: right }])
    }
  }

  const words = [...text.matchAll(WORD_RE)].map((m) => ({ w: m[0], from: m.index!, to: m.index! + m[0].length }))

  for (let i = 0; i < words.length; i++) {
    const cur = words[i]
    const prev = words[i - 1]
    const gap = prev ? text.slice(prev.to, cur.from) : ''

    // Repeated words: "the the".
    if (prev && /^[ \t]+$/.test(gap) && prev.w.toLowerCase() === cur.w.toLowerCase() && !/\d/.test(cur.w)) {
      const lower = cur.w.toLowerCase()
      const onPurpose = REPEAT_OK.has(lower) || (isUpper(cur.w) && cur.w.length > 1 && !FUNCTION_WORDS.has(lower))
      if (!onPurpose) add(cur.from, cur.to, 'repeat', `“${cur.w}” is repeated.`, [{ label: `Delete the second “${cur.w}”`, from: prev.to, to: cur.to, text: '' }])
    }

    if (shouting) continue

    // a / an
    if (prev && /^[ \t]+$/.test(gap) && /^(a|an)$/i.test(prev.w)) {
      const right = anIssue(prev.w, cur.w)
      if (right) add(prev.from, prev.to, 'a-an', right.toLowerCase() === 'an' ? `Use “an” before a vowel sound: “an ${cur.w}”.` : `Use “a” before a consonant sound: “a ${cur.w}”.`, [{ label: right, from: prev.from, to: prev.to, text: right }])
    }

    // A lowercase "i" on its own: i think, i'm.
    if (/^i(['’](m|ll|ve|d))?$/.test(cur.w) && text[cur.from - 1] !== '.' && text[cur.to] !== '.') {
      const right = 'I' + cur.w.slice(1)
      add(cur.from, cur.from + 1, 'lowercase-i', 'Capitalize “I”.', [{ label: right, from: cur.from, to: cur.to, text: right }])
    }
  }

  if (!shouting && type !== 'parenthetical') {
    // A new sentence starts with a capital: "He runs. she follows." (Not after "..." or "Mr.")
    const SENT = /([.!?])["'”’)]*[ \t]+(\p{Ll}[\p{L}'’]*)/gu
    for (let m = SENT.exec(text); m; m = SENT.exec(text)) {
      const end = m.index
      if (m[1] === '.' && (text[end - 1] === '.' || text[end + 1] === '.')) continue
      const before = text.slice(0, end).match(/([\p{L}.]+)$/u)?.[1]?.toLowerCase() ?? ''
      if (m[1] === '.' && (before.length === 1 || ABBREVIATIONS.has(before) || ABBREVIATIONS.has(before.replace(/\.$/, '')) || /\.\p{L}$/u.test(before))) continue
      const w = m[2]
      if (/\p{Lu}/u.test(w.slice(1))) continue // iPhone, eBay
      const from = m.index + m[0].length - w.length
      add(from, from + w.length, 'sentence-start', 'Start a new sentence with a capital letter.', [{ label: cap(w), from, to: from + w.length, text: cap(w) }])
    }
    // The first word of an action line, or of a speech.
    const first = words[0]
    if (first && (type === 'action' || prevType === 'character') && /^\p{Ll}/u.test(first.w) && !/\p{Lu}/u.test(first.w) && !/^[.…\-–—]/.test(text.trimStart())) {
      add(first.from, first.to, 'sentence-start', 'Start with a capital letter.', [{ label: cap(first.w), from: first.from, to: first.to, text: cap(first.w) }])
    }
  }

  // Spacing around commas: "word ,word" and "word,word".
  for (const m of text.matchAll(/(\p{L})[ \t]+([,;])/gu)) {
    const from = m.index! + 1
    add(from, from + m[0].length - 1, 'space-before', `No space before “${m[2]}”.`, [{ label: `Remove the space`, from, to: from + m[0].length - 2, text: '' }])
  }
  for (const m of text.matchAll(/(\p{L}),(\p{L})/gu)) {
    const from = m.index! + 1
    add(from, from + 1, 'space-after', 'Add a space after the comma.', [{ label: 'Add a space', from: from + 1, to: from + 1, text: ' ' }])
  }

  return out.sort((a, b) => a.from - b.from)
}
