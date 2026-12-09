// Regenerates the spell checker's data files in src/spell/data/:
//   en-aff.txt, en-US-dic.txt, en-GB-dic.txt   Hunspell dictionaries (SCOWL, via dictionary-en and dictionary-en-gb)
//   freq.txt                         the most common English words, most common first (SUBTLEX-US film
//                                    and TV subtitles, via subtlex-word-frequencies), used to rank suggestions
// Run with: node scripts/build-spell-data.mjs
import { copyFileSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const out = new URL('../src/spell/data/', import.meta.url).pathname
const pkgDir = (name) => new URL(`../node_modules/${name}/`, import.meta.url).pathname

for (const [pkg, lang] of [['dictionary-en', 'en-US'], ['dictionary-en-gb', 'en-GB']]) {
  if (lang === 'en-US') copyFileSync(join(pkgDir(pkg), 'index.aff'), join(out, 'en-aff.txt')) // the same file for both
  copyFileSync(join(pkgDir(pkg), 'index.dic'), join(out, `${lang}-dic.txt`))
  if (lang === 'en-US') copyFileSync(join(pkgDir(pkg), 'license'), join(out, 'LICENSE-dictionaries.txt'))
}

const MAX = 50000
const list = JSON.parse(readFileSync(join(pkgDir('subtlex-word-frequencies'), 'index.json'), 'utf8'))
list.sort((a, b) => b.count - a.count)
const seen = new Set()
const words = []
for (const { word } of list) {
  const w = word.toLowerCase()
  if (!/^[a-z]+(?:'[a-z]+)?$/.test(w) || seen.has(w)) continue
  seen.add(w)
  words.push(w)
  if (words.length >= MAX) break
}
writeFileSync(join(out, 'freq.txt'), words.join('\n') + '\n')
console.log(`freq.txt: ${words.length} words`)
