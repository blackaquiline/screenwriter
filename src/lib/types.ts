export type ElementType =
  | 'scene'
  | 'action'
  | 'character'
  | 'parenthetical'
  | 'dialogue'
  | 'transition'
  | 'shot'

export const ELEMENT_ORDER: ElementType[] = [
  'scene',
  'action',
  'character',
  'dialogue',
  'parenthetical',
  'transition',
  'shot',
]

export const ELEMENT_LABELS: Record<ElementType, string> = {
  scene: 'Scene Heading',
  action: 'Action',
  character: 'Character',
  parenthetical: 'Parenthetical',
  dialogue: 'Dialogue',
  transition: 'Transition',
  shot: 'Shot',
}

export interface ElementSpec {
  /** Indent from the 1.5in left text margin, in characters (1 char = 0.1in at Courier 12pt). */
  indent: number
  /** Max line width in characters. */
  width: number
  /** Blank lines before the element (dropped at the top of a page). */
  spaceBefore: number
  upper: boolean
  align: 'left' | 'right'
}

/** Industry-standard US Letter screenplay geometry. */
export const ELEMENT_SPECS: Record<ElementType, ElementSpec> = {
  scene: { indent: 0, width: 60, spaceBefore: 1, upper: true, align: 'left' },
  action: { indent: 0, width: 60, spaceBefore: 1, upper: false, align: 'left' },
  character: { indent: 22, width: 38, spaceBefore: 1, upper: true, align: 'left' },
  parenthetical: { indent: 16, width: 25, spaceBefore: 0, upper: false, align: 'left' },
  dialogue: { indent: 10, width: 35, spaceBefore: 0, upper: false, align: 'left' },
  transition: { indent: 0, width: 60, spaceBefore: 1, upper: true, align: 'right' },
  shot: { indent: 0, width: 60, spaceBefore: 1, upper: true, align: 'left' },
}

/**
 * Dual dialogue: two speeches side by side. The 6in text area splits into two
 * columns; indents here are from the start of the column. The right column starts
 * DUAL_RIGHT_COLUMN characters in from the left margin.
 */
export const DUAL_SPECS: Partial<Record<ElementType, { indent: number; width: number }>> = {
  character: { indent: 6, width: 24 },
  parenthetical: { indent: 3, width: 22 },
  dialogue: { indent: 0, width: 28 },
}
export const DUAL_RIGHT_COLUMN = 31

export const PAGE = {
  widthIn: 8.5,
  heightIn: 11,
  leftIn: 1.5,
  rightIn: 1,
  topIn: 1,
  bottomIn: 1,
  /** 9in of text area at 6 lines per inch. */
  linesPerPage: 54,
}

export interface RunStyle {
  b?: boolean
  i?: boolean
  u?: boolean
  color?: string
  bg?: string
}

export interface Run extends RunStyle {
  text: string
}

export interface Block {
  type: ElementType
  runs: Run[]
  /** On a character cue: this speech sits beside the speech right before it (dual dialogue). */
  dual?: boolean
}

export interface TitlePage {
  title: string
  credit: string
  author: string
  source: string
  draftDate: string
  contact: string
}

/* ---------- Cover page designer ---------- */

/** A text box on the cover. Position and width are in inches from the page's top left corner. */
export interface CoverTextItem {
  id: string
  kind: 'text'
  x: number
  y: number
  w: number
  /** Rich text as TipTap JSON (paragraphs with bold, italic, underline, font, size, color, alignment). */
  doc: unknown
  /** Title page field this box shows. Its text is kept in step with the script's title page. */
  field?: keyof TitlePage
  /** Show the text in capitals (the typed text is kept as is). */
  caps?: boolean
}

/** A picture on the cover. Position and size are in inches. */
export interface CoverImageItem {
  id: string
  kind: 'image'
  x: number
  y: number
  w: number
  h: number
  /** Compressed JPEG or PNG data URL. */
  src: string
  opacity?: number
}

export type CoverItem = CoverTextItem | CoverImageItem

/** The designed cover page. Items are listed back to front. */
export interface CoverDesign {
  v: 1
  items: CoverItem[]
}

export interface CastColor {
  color?: string
  bg?: string
  /** Shown beside the character's name on screen. Never printed or exported. */
  emoji?: string
}

/** A named group of characters in the cast panel, such as "Family" or "Police". */
export interface CastGroup {
  id: string
  name: string
  /** Character names in the group. A character is in at most one group. */
  members: string[]
  /** Folded shut in the cast panel. */
  collapsed?: boolean
}

export interface ScriptSettings {
  sceneNumbers: boolean
  autoColor: boolean
  autoColorInText: boolean
  exportClean: boolean
  /** Show every scene heading in bold, on screen and in the PDF. */
  boldSceneHeadings?: boolean
}

/* ---------- Documents ---------- */

export type HAlign = 'left' | 'center' | 'right'

/** Page setup and defaults of a general document (like a Word or Google Docs file). */
export interface DocSettings {
  paper: 'letter' | 'legal' | 'a4' | 'a5' | 'tabloid'
  landscape: boolean
  /** Inches. */
  margins: { top: number; bottom: number; left: number; right: number }
  /** Default text look, used wherever the writer hasn't picked something else. */
  font: string
  /** Points. */
  fontSize: number
  lineHeight: number
  header: string
  headerAlign: HAlign
  footer: string
  footerAlign: HAlign
  pageNumbers: 'none' | 'top-right' | 'bottom-center' | 'bottom-right'
  /** "3" or "Page 3 of 12". */
  numberOfTotal: boolean
  /** Leave the header, footer and page number off page 1. */
  skipFirst: boolean
}

export interface Script {
  /** 'document' for a general document. Files without it are screenplays. */
  kind?: 'document'
  /** Documents only: page setup. */
  doc?: DocSettings
  /** Documents only: page count when last saved, for the file list. */
  pages?: number
  id: string
  titlePage: TitlePage
  /** New documents only: the title still follows the first line of text (see autoTitled in document.ts). */
  autoTitle?: true
  /** Designed cover page. Scripts without one use the standard title page layout. */
  cover?: CoverDesign
  /** TipTap JSON document. */
  content: unknown
  settings: ScriptSettings
  cast: Record<string, CastColor>
  /** Cast panel order: 'auto' (most cues first, the default) or the custom order in castOrder. */
  castSort?: 'auto' | 'custom'
  /** Character names in the user's chosen order. */
  castOrder?: string[]
  /** Cast panel groups, in display order. Characters in no group are listed after them. */
  castGroups?: CastGroup[]
  board?: BeatBoard
  stash?: StashItem[]
  notes?: StoryNotes
  comments?: CommentThread[]
  /** Table read voice per character (and "__narrator__"), by voiceURI. */
  voices?: Record<string, string>
  /** Words and grammar issues "Ignore"d by the spell checker in this script. */
  spellIgnore?: string[]
  /** Google Drive backup file ids. */
  drive?: { jsonId?: string; fountainId?: string; lastBackup?: number }
  createdAt: number
  updatedAt: number
  /** When the file was archived. Archived files stay out of the main lists but keep everything. */
  archivedAt?: number
}

export const DEFAULT_SETTINGS: ScriptSettings = {
  sceneNumbers: false,
  autoColor: true,
  autoColorInText: true,
  exportClean: false,
  boldSceneHeadings: false,
}

export const TEXT_COLORS = [
  { name: 'Red', value: '#e5484d' },
  { name: 'Orange', value: '#f76b15' },
  { name: 'Gold', value: '#b58900' },
  { name: 'Green', value: '#2f9e64' },
  { name: 'Teal', value: '#0f9b8e' },
  { name: 'Blue', value: '#3e63dd' },
  { name: 'Purple', value: '#8e4ec6' },
  { name: 'Pink', value: '#d6409f' },
]

export const HIGHLIGHT_COLORS = [
  { name: 'Yellow', value: '#fff1a6' },
  { name: 'Green', value: '#c8f0d2' },
  { name: 'Blue', value: '#cfe2ff' },
  { name: 'Pink', value: '#ffd5e6' },
  { name: 'Purple', value: '#e4d8ff' },
  { name: 'Orange', value: '#ffdcbf' },
]

/* ---------- Phase 2: story development ---------- */

export interface Storyline {
  id: string
  name: string
  color: string
}

export interface Act {
  id: string
  title: string
}

export interface BeatCard {
  id: string
  actId: string
  title: string
  synopsis: string
  storylineId?: string
  /** Stable id of a scene heading this card stands for. */
  sceneId?: string
}

export interface BeatBoard {
  acts: Act[]
  cards: BeatCard[]
  storylines: Storyline[]
  /** When on, reordering linked cards reorders the scenes in the script. */
  syncOrder: boolean
}

export interface StashItem {
  id: string
  title: string
  /** Block nodes as TipTap JSON. */
  content: unknown[]
  createdAt: number
}

export interface Note {
  id: string
  title: string
  body: string
  /** What kind of note it is. Missing when it has no label. */
  label?: NoteLabel
}

export type NoteLabel = 'scrap' | 'note' | 'comment' | 'idea'

export const NOTE_LABELS: { id: NoteLabel; name: string; color: string }[] = [
  { id: 'scrap', name: 'Scrap', color: '#e5484d' },
  { id: 'note', name: 'Note', color: '#3e63dd' },
  { id: 'comment', name: 'Comment', color: '#8e4ec6' },
  { id: 'idea', name: 'Idea', color: '#2f9e64' },
]

export type NoteTab = 'characters' | 'locations' | 'general'

export type StoryNotes = Record<NoteTab, Note[]>

export const STORYLINE_COLORS = ['#3e63dd', '#e5484d', '#2f9e64', '#f76b15', '#8e4ec6', '#0f9b8e', '#d6409f', '#b58900']

export const uid = () => Math.random().toString(36).slice(2, 10)

export function defaultBoard(): BeatBoard {
  return {
    acts: [
      { id: uid(), title: 'Act One' },
      { id: uid(), title: 'Act Two' },
      { id: uid(), title: 'Act Three' },
    ],
    cards: [],
    storylines: [
      { id: uid(), name: 'A Story', color: STORYLINE_COLORS[0] },
      { id: uid(), name: 'B Story', color: STORYLINE_COLORS[1] },
      { id: uid(), name: 'C Story', color: STORYLINE_COLORS[2] },
    ],
    syncOrder: true,
  }
}

export function defaultNotes(): StoryNotes {
  return { characters: [], locations: [], general: [] }
}

/* ---------- Phase 3 ---------- */

export type BreakdownCategory = 'cast' | 'props' | 'wardrobe' | 'vfx' | 'locations'

export const BREAKDOWN_CATEGORIES: { id: BreakdownCategory; label: string; color: string }[] = [
  { id: 'cast', label: 'Cast', color: '#e5484d' },
  { id: 'props', label: 'Props', color: '#8e4ec6' },
  { id: 'wardrobe', label: 'Wardrobe', color: '#0f9b8e' },
  { id: 'vfx', label: 'VFX', color: '#3e63dd' },
  { id: 'locations', label: 'Locations', color: '#2f9e64' },
]

export interface CommentMessage {
  id: string
  text: string
  at: number
}

export interface CommentThread {
  id: string
  quote: string
  createdAt: number
  resolved: boolean
  messages: CommentMessage[]
}
