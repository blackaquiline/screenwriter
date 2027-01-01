import {
  BookOpen, Briefcase, Building2, Camera, Car, Cat, Clapperboard, Coffee, Crown, Dog, Drama, Feather, Film, Flame, Folder, FolderKanban, Gem, Ghost, Globe, Heart,
  House, Lightbulb, Map, Megaphone, Mic, Moon, Mountain, Music, Notebook, Plane, Popcorn, Puzzle, Rocket, Skull, Sparkles, Star, Sun, Sword, Ticket, TreePine, Trophy, Tv, Video, Zap,
  type LucideIcon,
} from 'lucide-react'
import { useState } from 'react'
import type { Container, ContainerRow } from '../lib/libraryModel'
import { TEXT_COLORS } from '../lib/types'
import { CustomColor, EmojiSearch } from './CastPickers'
import { Modal } from './Popover'

/** The icon and color of a project, and the window to change them. Folders all look the same. */

const DEFAULT_ICON = 'folder'
/** Stored by these names, so a name can't change once people use it. */
const ICONS: Record<string, { label: string; Icon: LucideIcon }> = {
  [DEFAULT_ICON]: { label: 'Project folder', Icon: FolderKanban },
  clapperboard: { label: 'Clapperboard', Icon: Clapperboard },
  film: { label: 'Film', Icon: Film },
  video: { label: 'Video camera', Icon: Video },
  camera: { label: 'Camera', Icon: Camera },
  tv: { label: 'TV', Icon: Tv },
  drama: { label: 'Theater masks', Icon: Drama },
  popcorn: { label: 'Popcorn', Icon: Popcorn },
  ticket: { label: 'Ticket', Icon: Ticket },
  megaphone: { label: 'Megaphone', Icon: Megaphone },
  mic: { label: 'Microphone', Icon: Mic },
  music: { label: 'Music', Icon: Music },
  book: { label: 'Book', Icon: BookOpen },
  notebook: { label: 'Notebook', Icon: Notebook },
  feather: { label: 'Feather', Icon: Feather },
  lightbulb: { label: 'Light bulb', Icon: Lightbulb },
  puzzle: { label: 'Puzzle piece', Icon: Puzzle },
  briefcase: { label: 'Briefcase', Icon: Briefcase },
  star: { label: 'Star', Icon: Star },
  heart: { label: 'Heart', Icon: Heart },
  sparkles: { label: 'Sparkles', Icon: Sparkles },
  zap: { label: 'Lightning', Icon: Zap },
  flame: { label: 'Flame', Icon: Flame },
  trophy: { label: 'Trophy', Icon: Trophy },
  crown: { label: 'Crown', Icon: Crown },
  gem: { label: 'Gem', Icon: Gem },
  sword: { label: 'Sword', Icon: Sword },
  skull: { label: 'Skull', Icon: Skull },
  ghost: { label: 'Ghost', Icon: Ghost },
  rocket: { label: 'Rocket', Icon: Rocket },
  plane: { label: 'Plane', Icon: Plane },
  car: { label: 'Car', Icon: Car },
  map: { label: 'Map', Icon: Map },
  globe: { label: 'Globe', Icon: Globe },
  mountain: { label: 'Mountain', Icon: Mountain },
  tree: { label: 'Tree', Icon: TreePine },
  house: { label: 'House', Icon: House },
  building: { label: 'Building', Icon: Building2 },
  sun: { label: 'Sun', Icon: Sun },
  moon: { label: 'Moon', Icon: Moon },
  coffee: { label: 'Coffee', Icon: Coffee },
  dog: { label: 'Dog', Icon: Dog },
  cat: { label: 'Cat', Icon: Cat },
}
const COLORS = [...TEXT_COLORS, { name: 'Gray', value: '#6b7079' }]

type Look = Pick<Container, 'kind' | 'icon' | 'color'> & { id: string }

const isEmoji = (icon: string | undefined): icon is string => !!icon && /[^\x20-\x7e]/.test(icon)

/** Until someone picks a color, a project gets one from its id, so it is the same everywhere. */
const colorOf = (c: Look) =>
  c.kind === 'folder' ? 'var(--muted)' : (c.color ?? TEXT_COLORS[[...c.id].reduce((n, ch) => n + ch.charCodeAt(0), 0) % TEXT_COLORS.length].value)

export function ContainerIcon({ c, size = 14 }: { c: Look; size?: number }) {
  const label = c.kind === 'project' ? 'Project' : 'Folder'
  if (c.kind === 'project' && isEmoji(c.icon))
    return (
      <span role="img" aria-label={label} className="flex flex-none items-center justify-center leading-none" style={{ width: size, height: size, fontSize: size * 0.9 }}>
        {c.icon}
      </span>
    )
  const { Icon } = c.kind === 'folder' ? { Icon: Folder } : (ICONS[c.icon ?? DEFAULT_ICON] ?? ICONS[DEFAULT_ICON])
  return <Icon size={size} className="flex-none" style={{ color: colorOf(c) }} aria-label={label} />
}

export function ContainerTile({ c, large = false }: { c: Look; large?: boolean }) {
  return (
    <span className={`flex flex-none items-center justify-center rounded-lg ${large ? 'h-11 w-11' : 'h-9 w-9'}`} style={{ background: `color-mix(in srgb, ${colorOf(c)} 15%, transparent)` }}>
      <ContainerIcon c={c} size={large ? 24 : 18} />
    </span>
  )
}

export function ProjectLookModal({ c, onSave, onClose }: { c: ContainerRow; onSave: (look: Pick<Container, 'icon' | 'color'>) => void; onClose: () => void }) {
  const [icon, setIcon] = useState(c.icon)
  const [color, setColor] = useState(c.color)
  const look = { ...c, icon, color }
  const shownColor = colorOf(look)
  const title = 'mb-1.5 text-[11px] font-semibold text-[var(--muted)] uppercase'
  return (
    <Modal title="Change icon and color" onClose={onClose} width={420}>
      <div className="space-y-4">
        <div className="flex items-center gap-3">
          <ContainerTile c={look} large />
          <span className="min-w-0 truncate text-[17px] font-bold">{c.name}</span>
        </div>
        <div role="group" aria-label="Color">
          <div className={title}>Color</div>
          <div className="flex flex-wrap gap-2">
            {COLORS.map((t) => (
              <button
                key={t.value}
                className={`swatch ${shownColor === t.value ? 'selected' : ''}`}
                style={{ background: t.value }}
                title={t.name}
                aria-label={t.name}
                aria-pressed={shownColor === t.value}
                onClick={() => setColor(t.value)}
              />
            ))}
          </div>
          <CustomColor label="color" value={shownColor} presets={COLORS.map((t) => t.value)} onChange={setColor} />
        </div>
        <div role="group" aria-label="Icon">
          <div className={title}>Icon</div>
          <div className="grid grid-cols-[repeat(auto-fill,minmax(32px,1fr))] gap-1">
            {Object.entries(ICONS).map(([key, { label, Icon }]) => {
              const on = !isEmoji(icon) && (icon ?? DEFAULT_ICON) === key
              return (
                <button
                  key={key}
                  className={`flex h-8 items-center justify-center rounded-md hover:bg-[var(--hover)] ${on ? 'bg-[var(--accent-soft)] ring-2 ring-[var(--accent)]' : 'text-[var(--muted)]'}`}
                  style={on ? { color: shownColor } : undefined}
                  title={label}
                  aria-label={label}
                  aria-pressed={on}
                  onClick={() => setIcon(key === DEFAULT_ICON ? undefined : key)}
                >
                  <Icon size={18} />
                </button>
              )
            })}
          </div>
        </div>
        <EmojiSearch max={1} title="Or use an emoji" current={isEmoji(icon) ? icon : undefined} onPick={setIcon} />
      </div>
      <div className="mt-5 flex items-center gap-2">
        <button
          className="ui-btn mr-auto disabled:opacity-50"
          disabled={!icon && !color}
          onClick={() => {
            setIcon(undefined)
            setColor(undefined)
          }}
        >
          Use defaults
        </button>
        <button className="ui-btn" onClick={onClose}>
          Cancel
        </button>
        <button className="ui-btn !bg-[var(--accent)] !text-white" onClick={() => onSave({ icon, color })}>
          Save
        </button>
      </div>
    </Modal>
  )
}
