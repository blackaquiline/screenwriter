// Regenerates the spell checker's data files in src/spell/data/. Needs curl, unzip and tar.
//
//   en-aff.txt, en-US-dic.txt, en-GB-dic.txt
//       SCOWL's "large" Hunspell dictionaries (size 70, the biggest SCOWL recommends for
//       spell checking), from http://wordlist.aspell.net/
//   en-US-extra.txt, en-GB-extra.txt
//       SCOWL's rarer size 80 words, minus any that are one typo away from a common word
//       (so "carless" never hides a misspelled "careless")
//   freq.txt
//       the most common English words, most common first (SUBTLEX-US film and TV subtitles,
//       via subtlex-word-frequencies), used to rank suggestions
//   LICENSE-dictionaries.txt
//
// en-vocab.txt (brands, slang, weapons, jargon and other words SCOWL misses) is written by
// hand and is not touched by this script.
//
// Run with: node scripts/build-spell-data.mjs
import { execFileSync } from 'node:child_process'
import { copyFileSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const VERSION = '2020.12.07'
const out = new URL('../src/spell/data/', import.meta.url).pathname
const tmp = mkdtempSync(join(tmpdir(), 'spell-'))
const get = (url, file) => execFileSync('curl', ['-sSfL', '-o', join(tmp, file), url])

get(`https://downloads.sourceforge.net/wordlist/hunspell-en_US-large-${VERSION}.zip`, 'us.zip')
get(`https://downloads.sourceforge.net/wordlist/hunspell-en_GB-large-${VERSION}.zip`, 'gb.zip')
get(`https://downloads.sourceforge.net/wordlist/scowl-${VERSION}.tar.gz`, 'scowl.tgz')
execFileSync('unzip', ['-q', '-o', join(tmp, 'us.zip'), '-d', join(tmp, 'us')])
execFileSync('unzip', ['-q', '-o', join(tmp, 'gb.zip'), '-d', join(tmp, 'gb')])
execFileSync('tar', ['xzf', join(tmp, 'scowl.tgz'), '-C', tmp])

copyFileSync(join(tmp, 'us', 'en_US-large.aff'), join(out, 'en-aff.txt')) // the same file for both
copyFileSync(join(tmp, 'us', 'en_US-large.dic'), join(out, 'en-US-dic.txt'))
copyFileSync(join(tmp, 'gb', 'en_GB-large.dic'), join(out, 'en-GB-dic.txt'))
copyFileSync(join(tmp, 'us', 'README_en_US-large.txt'), join(out, 'LICENSE-dictionaries.txt'))

// The most common words, for ranking suggestions.
const MAX = 50000
const subtlex = JSON.parse(readFileSync(new URL('../node_modules/subtlex-word-frequencies/index.json', import.meta.url), 'utf8'))
subtlex.sort((a, b) => b.count - a.count)
const freq = []
const seenFreq = new Set()
for (const { word } of subtlex) {
  const w = word.toLowerCase()
  if (!/^[a-z]+(?:'[a-z]+)?$/.test(w) || seenFreq.has(w)) continue
  seenFreq.add(w)
  freq.push(w)
  if (freq.length >= MAX) break
}
writeFileSync(join(out, 'freq.txt'), freq.join('\n') + '\n')

// Size 80 extras, without near-misses of common words.
const final = join(tmp, `scowl-${VERSION}`, 'final')
const files = readdirSync(final)
const read = (names) => {
  const set = new Set()
  for (const n of names) if (files.includes(n)) for (const w of readFileSync(join(final, n), 'latin1').split('\n')) if (w) set.add(w)
  return set
}
const sizes = [10, 20, 35, 40, 50]
const common = new Set([...read(['english', 'american', 'british'].flatMap((r) => sizes.map((s) => `${r}-words.${s}`)))].map((w) => w.toLowerCase()))
for (const w of freq.slice(0, 30000)) common.add(w)
const deletes = (w) => new Set([...w].map((_, i) => w.slice(0, i) + w.slice(i + 1)))
const commonDeletes = new Set()
for (const c of common) if (c.length > 2) for (const d of deletes(c)) commonDeletes.add(d)
const nearCommon = (w) => {
  const d = deletes(w)
  if (commonDeletes.has(w)) return true // a letter missing from a common word
  for (const x of d) if (common.has(x) || commonDeletes.has(x)) return true // an extra or wrong letter
  return false
}
for (const [region, lang] of [['american', 'US'], ['british', 'GB']]) {
  const extra = read(['english', region].flatMap((r) => ['words', 'upper', 'proper-names', 'contractions'].map((k) => `${r}-${k}.80`)))
  const kept = [...extra].filter((w) => w.length >= 4 && !nearCommon(w.toLowerCase())).sort()
  writeFileSync(join(out, `en-${lang}-extra.txt`), kept.join('\n') + '\n')
  console.log(`en-${lang}-extra.txt: ${kept.length} words`)
}
console.log(`freq.txt: ${freq.length} words`)
