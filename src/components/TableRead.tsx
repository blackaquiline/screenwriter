import type { Editor } from '@tiptap/react'
import { Pause, Play, Settings2, Square, X } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { blockText, characterName } from '../lib/layout'
import type { Block } from '../lib/types'
import { Popover } from './Popover'

export const NARRATOR = '__narrator__'

function useVoices() {
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>(() => (typeof speechSynthesis !== 'undefined' ? speechSynthesis.getVoices() : []))
  useEffect(() => {
    if (typeof speechSynthesis === 'undefined') return
    const update = () => setVoices(speechSynthesis.getVoices())
    speechSynthesis.addEventListener('voiceschanged', update)
    update()
    return () => speechSynthesis.removeEventListener('voiceschanged', update)
  }, [])
  return voices
}

/** Pick a distinct voice (and pitch) for each character, preferring the reader's language. */
function assignVoices(voices: SpeechSynthesisVoice[], cast: string[], saved: Record<string, string>) {
  const lang = (navigator.language || 'en').slice(0, 2)
  const pool = voices.filter((v) => v.lang.toLowerCase().startsWith(lang))
  const usable = pool.length ? pool : voices
  const byUri = new Map(voices.map((v) => [v.voiceURI, v]))
  const map: Record<string, { voice?: SpeechSynthesisVoice; pitch: number }> = {}
  const narrator = byUri.get(saved[NARRATOR]) ?? usable.find((v) => v.default) ?? usable[0]
  map[NARRATOR] = { voice: narrator, pitch: 1 }
  const others = usable.filter((v) => v !== narrator)
  cast.forEach((name, i) => {
    const chosen = byUri.get(saved[name])
    const voice = chosen ?? (others.length ? others[i % others.length] : narrator)
    // When voices run out, vary the pitch so characters still sound different.
    const round = others.length ? Math.floor(i / others.length) : i
    map[name] = { voice, pitch: chosen ? 1 : [1, 0.8, 1.2, 0.9, 1.1][round % 5] }
  })
  return map
}

interface Props {
  editor: Editor
  blocks: Block[]
  positions: number[]
  startBlock: number
  cast: string[]
  saved: Record<string, string>
  onSaveVoices: (v: Record<string, string>) => void
  onClose: () => void
}

/** Reads the script aloud with the Web Speech API. */
export function TableRead({ editor, blocks, positions, startBlock, cast, saved, onSaveVoices, onClose }: Props) {
  const voices = useVoices()
  const [state, setState] = useState<'idle' | 'playing' | 'paused'>('idle')
  const [rate, setRate] = useState(1)
  const [readParens, setReadParens] = useState(false)
  const [current, setCurrent] = useState<number | null>(null)
  const runId = useRef(0)
  const supported = typeof speechSynthesis !== 'undefined'

  const highlight = useCallback(
    (i: number | null) => {
      document.querySelectorAll('.sp.reading').forEach((el) => el.classList.remove('reading'))
      if (i === null || positions[i] === undefined) return
      const dom = editor.view.nodeDOM(positions[i]) as HTMLElement | null
      dom?.classList.add('reading')
      dom?.scrollIntoView({ block: 'center', behavior: 'smooth' })
    },
    [editor, positions],
  )

  const stop = useCallback(() => {
    runId.current++
    if (supported) speechSynthesis.cancel()
    setState('idle')
    setCurrent(null)
    highlight(null)
  }, [supported, highlight])

  useEffect(() => () => stop(), [stop])

  const play = (from: number) => {
    if (!supported) return
    speechSynthesis.cancel()
    const id = ++runId.current
    const map = assignVoices(voices, cast, saved)
    // Find who is speaking at the start position.
    let speaker = ''
    for (let k = from; k >= 0; k--) {
      if (blocks[k].type === 'character') {
        speaker = characterName(blockText(blocks[k]))
        break
      }
      if (blocks[k].type !== 'dialogue' && blocks[k].type !== 'parenthetical') break
    }
    const step = (i: number) => {
      if (id !== runId.current) return
      if (i >= blocks.length) {
        stop()
        return
      }
      const b = blocks[i]
      const text = blockText(b).replace(/\n/g, ' ').trim()
      let who = NARRATOR
      let say = text
      if (b.type === 'character') {
        speaker = characterName(text)
        say = ''
      } else if (b.type === 'dialogue') who = speaker || NARRATOR
      else if (b.type === 'parenthetical') {
        say = readParens ? text.replace(/^\(|\)$/g, '') : ''
      } else if (b.type === 'transition') say = ''
      else if (b.type === 'scene') say = text.replace(/^INT\.\/EXT\.?/i, 'Interior, exterior.').replace(/^INT\./i, 'Interior.').replace(/^EXT\./i, 'Exterior.').replace(/\s-\s/g, '. ')
      if (b.type !== 'dialogue' && b.type !== 'parenthetical' && b.type !== 'character') speaker = ''
      if (!say) {
        step(i + 1)
        return
      }
      setCurrent(i)
      highlight(i)
      const u = new SpeechSynthesisUtterance(say)
      const v = map[who] ?? map[NARRATOR]
      if (v.voice) u.voice = v.voice
      u.pitch = v.pitch
      u.rate = rate
      u.onend = () => step(i + 1)
      u.onerror = (e) => {
        if (e.error !== 'interrupted' && e.error !== 'canceled') step(i + 1)
      }
      speechSynthesis.speak(u)
    }
    setState('playing')
    step(from)
  }

  const map = assignVoices(voices, cast, saved)
  const voiceSelect = (key: string, label: string) => (
    <label key={key} className="flex items-center justify-between gap-2 py-1 text-[12.5px]">
      <span className="truncate">{label}</span>
      <select
        className="ui-input !w-48 !py-1 !text-[12px]"
        value={map[key]?.voice?.voiceURI ?? ''}
        onChange={(e) => onSaveVoices({ ...saved, [key]: e.target.value })}
      >
        {voices.map((v) => (
          <option key={v.voiceURI} value={v.voiceURI}>
            {v.name} ({v.lang})
          </option>
        ))}
      </select>
    </label>
  )

  return (
    <div className="fixed bottom-12 left-1/2 z-[150] flex -translate-x-1/2 items-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--panel)] px-3 py-2 shadow-2xl">
      <span className="mr-1 text-[13px] font-semibold">Table read</span>
      {!supported ? (
        <span className="text-[12.5px] text-[var(--muted)]">This browser can't read aloud.</span>
      ) : (
        <>
          {state === 'playing' ? (
            <button
              className="ui-icon-btn active"
              title="Pause"
              onClick={() => {
                speechSynthesis.pause()
                setState('paused')
              }}
            >
              <Pause size={16} />
            </button>
          ) : (
            <button
              className="ui-icon-btn active"
              title={state === 'paused' ? 'Resume' : 'Play from the cursor'}
              onClick={() => {
                if (state === 'paused') {
                  speechSynthesis.resume()
                  setState('playing')
                } else play(startBlock)
              }}
            >
              <Play size={16} />
            </button>
          )}
          <button className="ui-icon-btn" title="Stop" onClick={stop} disabled={state === 'idle'}>
            <Square size={14} />
          </button>
          <select className="ui-input !w-20 !py-1 !text-[12px]" value={rate} onChange={(e) => setRate(Number(e.target.value))} title="Speed">
            {[0.8, 1, 1.15, 1.3, 1.5].map((r) => (
              <option key={r} value={r}>
                {r}×
              </option>
            ))}
          </select>
          <span className="w-44 truncate text-[12px] text-[var(--muted)]">
            {current !== null ? (blocks[current]?.type === 'dialogue' ? 'Dialogue' : 'Narrator') : state === 'idle' ? 'Starts at the cursor' : ''}
          </span>
          <Popover
            align="right"
            className="bottom-full mb-2 w-80 p-3"
            title="Voices"
            trigger={() => (
              <span className="ui-icon-btn">
                <Settings2 size={15} />
              </span>
            )}
          >
            {() => (
              <div>
                <div className="mb-1 text-[11px] font-semibold text-[var(--muted)] uppercase">Voices</div>
                {voices.length === 0 && <p className="text-[12px] text-[var(--muted)]">No voices found in this browser.</p>}
                {voices.length > 0 && (
                  <div className="thin-scroll max-h-64 overflow-y-auto">
                    {voiceSelect(NARRATOR, 'Narrator (action)')}
                    {cast.map((c) => voiceSelect(c, c))}
                  </div>
                )}
                <label className="mt-2 flex items-center gap-2 text-[12.5px]">
                  <input type="checkbox" checked={readParens} onChange={(e) => setReadParens(e.target.checked)} /> Read parentheticals
                </label>
              </div>
            )}
          </Popover>
        </>
      )}
      <button className="ui-icon-btn" title="Close" onClick={() => { stop(); onClose() }}>
        <X size={15} />
      </button>
    </div>
  )
}
