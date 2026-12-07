import { blocksToJSON, plain } from './docModel'
import type { Block, Script } from './types'
import { DEFAULT_SETTINGS } from './types'

const blocks: Block[] = [
  plain('transition', 'FADE IN:'),
  plain('scene', 'INT. LIGHTHOUSE KITCHEN - NIGHT'),
  plain('action', 'Rain hammers the windows. A kettle rattles on an old iron stove. MAYA (30s, sharp, soaked through) shoulders the door shut against the wind.'),
  plain('action', 'At the table, THEO (60s, wool sweater, reading glasses) does not look up from a crossword.'),
  plain('character', 'THEO'),
  plain('dialogue', 'You let the storm in.'),
  plain('character', 'MAYA'),
  plain('parenthetical', '(dripping)'),
  plain('dialogue', 'The storm let itself in. I just held the door.'),
  plain('action', 'Maya drops a waterlogged envelope on the crossword. Theo finally looks at her.'),
  plain('character', 'THEO'),
  plain('dialogue', "That's the harbor master's seal."),
  plain('character', 'MAYA'),
  plain('dialogue', 'He said you would know what it means.'),
  plain('action', 'Theo turns the envelope over in his hands. He does not open it.'),
  plain('scene', 'EXT. LIGHTHOUSE GALLERY - CONTINUOUS'),
  plain('action', 'The great lamp sweeps the black water. Theo steps out onto the iron walkway, Maya close behind.'),
  plain('character', 'THEO'),
  plain('dialogue', 'Forty years I kept this light. Never once did that man send me a letter.'),
  plain('character', 'MAYA'),
  plain('dialogue', 'Then open it.'),
  plain('transition', 'CUT TO:'),
  plain('scene', ''),
]

export function sampleScript(id: string): Script {
  const now = Date.now()
  return {
    id,
    titlePage: {
      title: 'The Keeper',
      credit: 'Written by',
      author: 'Your Name',
      source: '',
      draftDate: new Date().toLocaleDateString(),
      contact: 'you@example.com',
    },
    content: blocksToJSON(blocks),
    settings: { ...DEFAULT_SETTINGS },
    cast: {
      MAYA: { color: '#3e63dd' },
      THEO: { color: '#f76b15', bg: '#fff1a6' },
    },
    createdAt: now,
    updatedAt: now,
  }
}

export function blankScript(id: string): Script {
  const now = Date.now()
  return {
    id,
    titlePage: { title: 'Untitled Screenplay', credit: 'Written by', author: '', source: '', draftDate: new Date().toLocaleDateString(), contact: '' },
    content: blocksToJSON([plain('transition', 'FADE IN:'), plain('scene', '')]),
    settings: { ...DEFAULT_SETTINGS },
    cast: {},
    createdAt: now,
    updatedAt: now,
  }
}
