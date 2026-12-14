/// <reference lib="webworker" />
/**
 * Loads the dictionary off the main thread and answers the editor's questions:
 * which of these words are misspelled, and what are the suggestions for this one.
 */
import nspell from 'nspell'
import affUrl from './data/en-aff.txt?url'
import gbUrl from './data/en-GB-dic.txt?url'
import gbExtraUrl from './data/en-GB-extra.txt?url'
import usUrl from './data/en-US-dic.txt?url'
import usExtraUrl from './data/en-US-extra.txt?url'
import vocabUrl from './data/en-vocab.txt?url'
import freqUrl from './data/freq.txt?url'
import { Speller } from './core'

export type SpellLang = 'en-US' | 'en-GB'

export type ToWorker =
  | { type: 'init'; lang: SpellLang; words: string[] }
  | { type: 'words'; words: string[] }
  | { type: 'check'; id: number; words: string[] }
  | { type: 'suggest'; id: number; word: string }

export type FromWorker =
  | { type: 'ready'; lang: SpellLang }
  | { type: 'failed'; message: string }
  | { type: 'checked'; id: number; bad: string[] }
  | { type: 'suggested'; id: number; word: string; list: string[] }

let speller: Promise<Speller> | null = null
let extra: string[] = []

const text = async (url: string) => {
  const r = await fetch(url)
  if (!r.ok) throw new Error(`${url}: ${r.status}`)
  return r.text()
}

async function load(lang: SpellLang): Promise<Speller> {
  const gb = lang === 'en-GB'
  const [aff, dic, rare, freq, vocab] = await Promise.all([
    text(affUrl),
    text(gb ? gbUrl : usUrl),
    text(gb ? gbExtraUrl : usExtraUrl),
    text(freqUrl),
    text(vocabUrl),
  ])
  const s = new Speller(nspell(aff, dic), freq.split('\n'), rare.split('\n'), vocab.split('\n'))
  s.setExtra(extra)
  return s
}

const post = (m: FromWorker) => (self as unknown as DedicatedWorkerGlobalScope).postMessage(m)

self.onmessage = async (e: MessageEvent<ToWorker>) => {
  const m = e.data
  if (m.type === 'init') {
    extra = m.words
    speller = load(m.lang)
    speller.then(
      () => post({ type: 'ready', lang: m.lang }),
      (err) => post({ type: 'failed', message: String(err) }),
    )
    return
  }
  if (!speller) return
  const s = await speller.catch(() => null)
  if (!s) return
  if (m.type === 'words') {
    extra = m.words
    s.setExtra(extra)
  } else if (m.type === 'check') {
    post({ type: 'checked', id: m.id, bad: m.words.filter((w) => !s.correct(w)) })
  } else if (m.type === 'suggest') {
    post({ type: 'suggested', id: m.id, word: m.word, list: s.suggest(m.word) })
  }
}
