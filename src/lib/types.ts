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
  'parenthetical',
  'dialogue',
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
}

export interface TitlePage {
  title: string
  credit: string
  author: string
  source: string
  draftDate: string
  contact: string
}

export interface CastColor {
  color?: string
  bg?: string
}

export interface ScriptSettings {
  sceneNumbers: boolean
  autoColor: boolean
  autoColorInText: boolean
  exportClean: boolean
}

export interface Script {
  id: string
  titlePage: TitlePage
  /** TipTap JSON document. */
  content: unknown
  settings: ScriptSettings
  cast: Record<string, CastColor>
  createdAt: number
  updatedAt: number
}

export const DEFAULT_SETTINGS: ScriptSettings = {
  sceneNumbers: false,
  autoColor: true,
  autoColorInText: true,
  exportClean: false,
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
