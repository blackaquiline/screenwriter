import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as RPointerEvent } from 'react'
import type { ChainedCommands, Editor } from '@tiptap/core'
import { Placeholder } from '@tiptap/extensions'
import { EditorContent, useEditor } from '@tiptap/react'
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  ArrowDown,
  ArrowUp,
  Bold,
  BringToFront,
  CaseUpper,
  GripVertical,
  ImagePlus,
  Italic,
  LayoutTemplate,
  Minus,
  Plus,
  Redo2,
  SendToBack,
  Trash2,
  Type,
  Underline,
  Undo2,
  ZoomIn,
  ZoomOut,
} from 'lucide-react'
import {
  COVER_FONTS,
  COVER_IMAGE_BUDGET,
  COVER_SIZES,
  FIELD_LABELS,
  PAGE_H_IN,
  PAGE_W_IN,
  PX_PER_IN,
  compressImage,
  coverExtensions,
  coverFor,
  coverImageBytes,
  defaultCover,
  formatBytes,
  newImageItem,
  newTextItem,
  titlePageFromCover,
} from '../lib/cover'
import { TEXT_COLORS, type CoverDesign, type CoverItem, type CoverTextItem, type Script, type TitlePage } from '../lib/types'
import { MOD } from './Modals'
import { Popover } from './Popover'

const PAGE_W = PAGE_W_IN * PX_PER_IN
const PAGE_H = PAGE_H_IN * PX_PER_IN
const SNAP_IN = 0.08
const NO_HISTORY = 'none'
const ZOOM_LEVELS = [0.25, 0.33, 0.5, 0.67, 0.75, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3]
const ZOOM_MIN = 0.25

type DragMode = 'move' | 'w' | 'e' | 'nw' | 'ne' | 'sw' | 'se'

/** One rich text box on the cover. */
function TextBox({
  item,
  index,
  selected,
  onSelect,
  onChange,
  onStartDrag,
  register,
  onTx,
}: {
  item: CoverTextItem
  index: number
  selected: boolean
  onSelect: (id: string) => void
  onChange: (id: string, patch: Partial<CoverTextItem>) => void
  onStartDrag: (e: RPointerEvent, id: string, mode: DragMode) => void
  register: (id: string, ed: Editor | null) => void
  onTx: () => void
}) {
  const editor = useEditor({
    extensions: [
      // No per-box undo: the designer keeps one history for the whole page.
      ...coverExtensions(),
      Placeholder.configure({ placeholder: item.field ? FIELD_LABELS[item.field] : 'Type here' }),
    ],
    content: item.doc as object,
    editorProps: { attributes: { class: 'cover-text-content', spellcheck: 'true' } },
    onUpdate: ({ editor }) => onChange(item.id, { doc: editor.getJSON() }),
    onFocus: () => onSelect(item.id),
    onTransaction: onTx,
  })
  useEffect(() => {
    register(item.id, editor)
    return () => register(item.id, null)
  }, [editor, item.id, register])

  return (
    <div
      className={`cover-item cover-text ${selected ? 'selected' : ''}`}
      data-id={item.id}
      style={{
        left: item.x * PX_PER_IN,
        top: item.y * PX_PER_IN,
        width: item.w * PX_PER_IN,
        zIndex: index + 1,
        textTransform: item.caps ? 'uppercase' : undefined,
      }}
      onPointerDown={(e) => {
        e.stopPropagation()
        onSelect(item.id)
      }}
    >
      <button
        type="button"
        className="cover-grip"
        title="Drag to move"
        aria-label="Move text box"
        onPointerDown={(e) => {
          e.preventDefault()
          e.stopPropagation()
          onSelect(item.id)
          onStartDrag(e, item.id, 'move')
        }}
      >
        <GripVertical size={13} />
      </button>
      <EditorContent editor={editor} />
      {(['w', 'e'] as const).map((m) => (
        <span
          key={m}
          className={`cover-edge cover-edge-${m}`}
          title="Drag to change the width"
          onPointerDown={(e) => {
            e.preventDefault()
            e.stopPropagation()
            onSelect(item.id)
            onStartDrag(e, item.id, m)
          }}
        />
      ))}
    </div>
  )
}

export function CoverDesigner({ script, onSave, onClose }: { script: Script; onSave: (cover: CoverDesign, titlePage: TitlePage) => void; onClose: () => void }) {
  const initial = useMemo(() => coverFor(script), [script])
  const [items, setItems] = useState<CoverItem[]>(initial.items)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [dirty, setDirty] = useState(false)
  /** Zoom: a fixed level (1 = actual size) or 'fit' to show the whole page. */
  const [zoom, setZoom] = useState<number | 'fit'>(1)
  const [fitScale, setFitScale] = useState(0.7)
  const scale = zoom === 'fit' ? fitScale : zoom
  const [guides, setGuides] = useState<{ v: boolean; h: boolean }>({ v: false, h: false })
  const [notice, setNotice] = useState<string | null>(null)
  const [confirmReset, setConfirmReset] = useState(false)
  const [, setTick] = useState(0)
  const editors = useRef(new Map<string, Editor>())
  const stageRef = useRef<HTMLDivElement>(null)
  const pageRef = useRef<HTMLDivElement>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  const itemsRef = useRef(items)
  itemsRef.current = items

  const selected = items.find((it) => it.id === selectedId) ?? null
  const ed = selected?.kind === 'text' ? (editors.current.get(selected.id) ?? null) : null
  const imageBytes = coverImageBytes(items)

  const register = useCallback((id: string, e: Editor | null) => {
    if (e) editors.current.set(id, e)
    else editors.current.delete(id)
  }, [])
  const bump = useCallback(() => setTick((n) => n + 1), [])

  /* ---------- Undo history ---------- */
  // One history for the whole page: text, formatting, pictures and layout. Typing in a box (or
  // nudging, or sliding opacity) within a second counts as one step; a drag is one step.
  const past = useRef<CoverItem[][]>([])
  const future = useRef<CoverItem[][]>([])
  const lastStep = useRef<{ key: string; at: number } | null>(null)
  /** Bumped on undo and redo so the text boxes reload their content. */
  const [rev, setRev] = useState(0)

  const record = useCallback((key?: string) => {
    if (key === NO_HISTORY) return
    const now = Date.now()
    const last = lastStep.current
    if (key && last && last.key === key && now - last.at < 1000) {
      last.at = now
      return
    }
    past.current.push(itemsRef.current)
    if (past.current.length > 200) past.current.shift()
    future.current = []
    lastStep.current = key ? { key, at: now } : null
  }, [])

  const change = useCallback(
    (fn: (list: CoverItem[]) => CoverItem[], key?: string) => {
      record(key)
      const next = fn(itemsRef.current)
      itemsRef.current = next
      setItems(next)
      setDirty(true)
    },
    [record],
  )

  const update = useCallback(
    (id: string, patch: Partial<CoverItem>, key?: string) => change((list) => list.map((it) => (it.id === id ? ({ ...it, ...patch } as CoverItem) : it)), key),
    [change],
  )
  const updateText = useCallback((id: string, patch: Partial<CoverTextItem>) => update(id, patch, `text:${id}`), [update])

  const travel = (from: React.RefObject<CoverItem[][]>, to: React.RefObject<CoverItem[][]>) => {
    const prev = from.current.pop()
    if (!prev) return
    to.current.push(itemsRef.current)
    lastStep.current = null
    itemsRef.current = prev
    setItems(prev)
    setRev((n) => n + 1)
    setDirty(true)
    if (selectedId && !prev.some((it) => it.id === selectedId)) setSelectedId(null)
  }
  const undo = () => travel(past, future)
  const redo = () => travel(future, past)

  // The zoom that fits the whole page in the window.
  useLayoutEffect(() => {
    const el = stageRef.current
    if (!el) return
    const fit = () => {
      const s = Math.min((el.clientWidth - 64) / PAGE_W, (el.clientHeight - 48) / PAGE_H, 2)
      setFitScale(Math.max(ZOOM_MIN, s))
    }
    fit()
    const ro = new ResizeObserver(fit)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const zoomBy = useCallback(
    (dir: 1 | -1) =>
      setZoom((z) => {
        const cur = z === 'fit' ? fitScale : z
        const next = dir > 0 ? ZOOM_LEVELS.find((l) => l > cur + 0.001) : [...ZOOM_LEVELS].reverse().find((l) => l < cur - 0.001)
        return next ?? cur
      }),
    [fitScale],
  )

  // Keep the same part of the page in the middle of the window when the zoom changes.
  const prevScale = useRef(scale)
  useLayoutEffect(() => {
    const el = stageRef.current
    const prev = prevScale.current
    prevScale.current = scale
    if (!el || prev === scale) return
    const r = scale / prev
    el.scrollLeft = (el.scrollLeft + el.clientWidth / 2) * r - el.clientWidth / 2
    el.scrollTop = (el.scrollTop + el.clientHeight / 2) * r - el.clientHeight / 2
  }, [scale])

  // Ctrl/Cmd + scroll wheel over the page zooms.
  useEffect(() => {
    const el = stageRef.current
    if (!el) return
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return
      e.preventDefault()
      zoomBy(e.deltaY < 0 ? 1 : -1)
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [zoomBy])

  useEffect(() => {
    if (!notice) return
    const t = setTimeout(() => setNotice(null), 6000)
    return () => clearTimeout(t)
  }, [notice])

  // A picture or nothing is selected: leave any text box, so keys go to the page and moving layers can't refocus text.
  useEffect(() => {
    const sel = itemsRef.current.find((it) => it.id === selectedId)
    if (sel?.kind === 'text') return
    const active = document.activeElement as HTMLElement | null
    if (active?.closest?.('.ProseMirror')) active.blur()
  }, [selectedId])

  /* ---------- Dragging ---------- */
  const startDrag = useCallback(
    (e: RPointerEvent, id: string, mode: DragMode) => {
      const start = itemsRef.current.find((it) => it.id === id)
      if (!start) return
      const sx = e.clientX
      const sy = e.clientY
      const k = PX_PER_IN * scale
      const aspect = start.kind === 'image' ? start.h / start.w : 1
      let moved = false
      const move = (ev: PointerEvent) => {
        const dx = (ev.clientX - sx) / k
        const dy = (ev.clientY - sy) / k
        let patch: Partial<CoverItem> = {}
        let v = false
        let h = false
        if (mode === 'move') {
          let x = start.x + dx
          let y = start.y + dy
          const height = start.kind === 'image' ? start.h : (pageRef.current?.querySelector<HTMLElement>(`[data-id="${id}"]`)?.offsetHeight ?? 0) / PX_PER_IN
          if (!ev.altKey) {
            if (Math.abs(x + start.w / 2 - PAGE_W_IN / 2) < SNAP_IN) {
              x = PAGE_W_IN / 2 - start.w / 2
              v = true
            }
            if (height && Math.abs(y + height / 2 - PAGE_H_IN / 2) < SNAP_IN) {
              y = PAGE_H_IN / 2 - height / 2
              h = true
            }
          }
          patch = { x, y }
        } else if (start.kind === 'text') {
          if (mode === 'e') patch = { w: Math.max(0.5, start.w + dx) }
          else if (mode === 'w') {
            const w = Math.max(0.5, start.w - dx)
            patch = { w, x: start.x + start.w - w }
          }
        } else {
          const left = mode === 'nw' || mode === 'sw'
          const top = mode === 'nw' || mode === 'ne'
          let w = Math.max(0.2, start.w + (left ? -dx : dx))
          let hh = Math.max(0.2, start.h + (top ? -dy : dy))
          if (!ev.shiftKey) {
            // Keep the picture's proportions; follow whichever way the pointer moved more.
            if (Math.abs(dx) * aspect > Math.abs(dy)) hh = w * aspect
            else w = hh / aspect
          }
          patch = { w, h: hh, x: left ? start.x + start.w - w : start.x, y: top ? start.y + start.h - hh : start.y }
        }
        setGuides({ v, h })
        if (!moved) record()
        moved = true
        update(id, patch, NO_HISTORY)
      }
      const up = () => {
        window.removeEventListener('pointermove', move)
        window.removeEventListener('pointerup', up)
        setGuides({ v: false, h: false })
      }
      window.addEventListener('pointermove', move)
      window.addEventListener('pointerup', up)
    },
    [scale, update, record],
  )

  /* ---------- Items ---------- */
  const select = useCallback((id: string | null) => setSelectedId(id), [])

  const removeSelected = () => {
    if (!selected) return
    change((list) => list.filter((it) => it.id !== selected.id))
    setSelectedId(null)
  }

  const reorder = (to: 'front' | 'back' | 'up' | 'down') => {
    if (!selected) return
    change((list) => {
      const i = list.findIndex((it) => it.id === selected.id)
      const next = list.filter((_, k) => k !== i)
      const at = to === 'front' ? next.length : to === 'back' ? 0 : to === 'up' ? Math.min(next.length, i + 1) : Math.max(0, i - 1)
      next.splice(at, 0, list[i])
      return next
    })
  }

  const addText = () => {
    const it = newTextItem(PAGE_W_IN / 2 - 1.5, PAGE_H_IN / 2 - 0.2)
    change((list) => [...list, it])
    setSelectedId(it.id)
    setTimeout(() => editors.current.get(it.id)?.chain().focus().selectAll().run(), 50)
  }

  const addImages = async (files: File[], at?: { x: number; y: number }) => {
    const pics = files.filter((f) => f.type.startsWith('image/'))
    if (!pics.length) return
    let used = coverImageBytes(itemsRef.current)
    for (const f of pics) {
      try {
        const { src, width, height } = await compressImage(f)
        if (used + src.length > COVER_IMAGE_BUDGET) {
          setNotice(`There's no room for "${f.name}". Pictures on a cover can use up to ${formatBytes(COVER_IMAGE_BUDGET)} so the script stays quick to save and sync. Remove a picture to make room.`)
          break
        }
        used += src.length
        const it = newImageItem(src, width, height, at)
        change((list) => [...list, it])
        setSelectedId(it.id)
      } catch (err) {
        setNotice(err instanceof Error ? err.message : "That picture couldn't be added.")
      }
    }
  }

  const resetLayout = () => {
    if (!confirmReset) {
      setConfirmReset(true)
      setTimeout(() => setConfirmReset(false), 3500)
      return
    }
    setConfirmReset(false)
    const tp = titlePageFromCover({ v: 1, items }, script.titlePage)
    const pictures = items.filter((it) => it.kind === 'image')
    change(() => [...pictures, ...defaultCover(tp).items])
    setSelectedId(null)
  }

  const save = () => {
    const cover: CoverDesign = { v: 1, items }
    onSave(cover, titlePageFromCover(cover, script.titlePage))
    onClose()
  }

  /* ---------- Keyboard and paste ---------- */
  useEffect(() => {
    const inText = () => !!(document.activeElement as HTMLElement | null)?.closest?.('.ProseMirror')
    const inField = () => !!(document.activeElement as HTMLElement | null)?.closest?.('input, select, textarea')
    const onKey = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey
      const k = e.key.toLowerCase()
      if (mod && !e.altKey && !inField() && (k === 'z' || (k === 'y' && !e.shiftKey))) {
        e.preventDefault()
        e.stopPropagation()
        if (k === 'y' || e.shiftKey) redo()
        else undo()
        return
      }
      if (mod && !e.altKey && (e.key === '=' || e.key === '+' || e.key === '-' || e.key === '0')) {
        e.preventDefault()
        if (e.key === '0') setZoom(1)
        else zoomBy(e.key === '-' ? -1 : 1)
        return
      }
      if (e.key === 'Escape') {
        if (inText()) (document.activeElement as HTMLElement).blur()
        else if (selectedId) setSelectedId(null)
        else if (!dirty) onClose()
        return
      }
      if (inText() || inField() || !selected) return
      if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault()
        removeSelected()
        return
      }
      const step = e.shiftKey ? 0.25 : 0.05
      const d = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key]
      if (d) {
        e.preventDefault()
        update(selected.id, { x: selected.x + d[0], y: selected.y + d[1] }, `nudge:${selected.id}`)
      }
    }
    const onPaste = (e: ClipboardEvent) => {
      const files = Array.from(e.clipboardData?.files ?? []).filter((f) => f.type.startsWith('image/'))
      if (!files.length) return
      e.preventDefault()
      e.stopPropagation()
      void addImages(files)
    }
    document.addEventListener('keydown', onKey, true)
    document.addEventListener('paste', onPaste, true)
    return () => {
      document.removeEventListener('keydown', onKey, true)
      document.removeEventListener('paste', onPaste, true)
    }
  })

  /* ---------- Formatting ---------- */
  /** Apply to the selected words, or to the whole box when nothing is selected. */
  const fmt = (fn: (c: ChainedCommands) => ChainedCommands) => {
    if (!ed) return
    lastStep.current = null // formatting is its own undo step, not part of the typing before it
    const { from, to, empty } = ed.state.selection
    if (empty || !ed.isFocused) fn(ed.chain().focus().selectAll()).setTextSelection({ from, to }).run()
    else fn(ed.chain().focus()).run()
    bump()
  }
  const textStyle = ed?.getAttributes('textStyle') ?? {}
  const curSize = parseFloat(String(textStyle.fontSize ?? '12')) || 12
  const curFont = COVER_FONTS.find((f) => textStyle.fontFamily && f.css === textStyle.fontFamily)?.id ?? 'courier'
  const curAlign = (['left', 'center', 'right'] as const).find((a) => ed?.isActive({ textAlign: a })) ?? 'left'
  const stepSize = (dir: 1 | -1) => {
    const next = dir > 0 ? COVER_SIZES.find((s) => s > curSize) : [...COVER_SIZES].reverse().find((s) => s < curSize)
    if (next) fmt((c) => c.setFontSize(`${next}pt`))
  }
  const isText = selected?.kind === 'text'
  const isImage = selected?.kind === 'image'

  const btn = (active: boolean, disabled: boolean) =>
    `ui-icon-btn ${active ? '!bg-[var(--accent-soft)] !text-[var(--accent)]' : ''} ${disabled ? 'pointer-events-none opacity-35' : ''}`
  const keep = (e: React.MouseEvent) => e.preventDefault()

  const pagePoint = (clientX: number, clientY: number) => {
    const r = pageRef.current!.getBoundingClientRect()
    return { x: (clientX - r.left) / (PX_PER_IN * scale), y: (clientY - r.top) / (PX_PER_IN * scale) }
  }

  return (
    <div className="cover-designer fixed inset-0 z-[100] flex flex-col bg-[var(--app)]">
      {/* Top bar */}
      <div className="flex flex-none items-center gap-2 border-b border-[var(--border)] bg-[var(--panel)] px-3 py-2">
        <h2 className="mr-2 text-[14px] font-semibold whitespace-nowrap">Cover page</h2>
        <button className="ui-btn border border-[var(--border)]" onMouseDown={keep} onClick={addText} title="Add a text box">
          <Type size={14} /> Text
        </button>
        <button className="ui-btn border border-[var(--border)]" onMouseDown={keep} onClick={() => fileRef.current?.click()} title="Add a picture or logo (you can also drop or paste one onto the page)">
          <ImagePlus size={14} /> Picture
        </button>
        <span className="mx-1 h-6 w-px bg-[var(--border)]" />
        <button className={btn(false, !past.current.length)} onMouseDown={keep} onClick={undo} title={`Undo (${MOD}+Z)`} aria-label="Undo">
          <Undo2 size={15} />
        </button>
        <button className={btn(false, !future.current.length)} onMouseDown={keep} onClick={redo} title={`Redo (${MOD}+Shift+Z)`} aria-label="Redo">
          <Redo2 size={15} />
        </button>
        <span className="mx-1 h-6 w-px bg-[var(--border)]" />

        {/* Text formatting */}
        <select
          className="ui-input !h-8 !w-[150px] !py-0 text-[13px]"
          disabled={!isText}
          value={curFont}
          aria-label="Font"
          onChange={(e) => {
            const f = COVER_FONTS.find((x) => x.id === e.target.value)!
            fmt((c) => (f.id === 'courier' ? c.unsetFontFamily() : c.setFontFamily(f.css)))
          }}
        >
          {COVER_FONTS.map((f) => (
            <option key={f.id} value={f.id}>
              {f.label}
            </option>
          ))}
        </select>
        <div className={`flex items-center ${isText ? '' : 'pointer-events-none opacity-35'}`}>
          <button className="ui-icon-btn" onMouseDown={keep} onClick={() => stepSize(-1)} aria-label="Smaller text" title="Smaller">
            <Minus size={13} />
          </button>
          <select
            className="ui-input !h-8 !w-[62px] !px-1 !py-0 text-center text-[13px]"
            value={COVER_SIZES.includes(curSize) ? curSize : ''}
            aria-label="Text size"
            onChange={(e) => fmt((c) => c.setFontSize(`${e.target.value}pt`))}
          >
            {!COVER_SIZES.includes(curSize) && <option value="">{curSize}</option>}
            {COVER_SIZES.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
          <button className="ui-icon-btn" onMouseDown={keep} onClick={() => stepSize(1)} aria-label="Bigger text" title="Bigger">
            <Plus size={13} />
          </button>
        </div>
        <button className={btn(!!ed?.isActive('bold'), !isText)} onMouseDown={keep} onClick={() => fmt((c) => c.toggleBold())} title="Bold" aria-label="Bold">
          <Bold size={15} />
        </button>
        <button className={btn(!!ed?.isActive('italic'), !isText)} onMouseDown={keep} onClick={() => fmt((c) => c.toggleItalic())} title="Italic" aria-label="Italic">
          <Italic size={15} />
        </button>
        <button className={btn(!!ed?.isActive('underline'), !isText)} onMouseDown={keep} onClick={() => fmt((c) => c.toggleUnderline())} title="Underline" aria-label="Underline">
          <Underline size={15} />
        </button>
        <button
          className={btn(isText && !!(selected as CoverTextItem).caps, !isText)}
          onMouseDown={keep}
          onClick={() => selected && update(selected.id, { caps: !(selected as CoverTextItem).caps })}
          title="All capitals"
          aria-label="All capitals"
        >
          <CaseUpper size={16} />
        </button>
        <Popover
          title="Text color"
          trigger={() => (
            <span className={btn(false, !isText)} aria-label="Text color">
              <span className="block h-4 w-4 rounded-full border border-black/20" style={{ background: textStyle.color || '#111' }} />
            </span>
          )}
        >
          {(close) => (
            <div className="w-[176px] p-2">
              <div className="grid grid-cols-5 gap-1.5">
                {[{ name: 'Black', value: '' }, { name: 'Gray', value: '#6b7079' }, ...TEXT_COLORS].map((c) => (
                  <button
                    key={c.name}
                    title={c.name}
                    className="h-6 w-6 rounded-full border border-black/15"
                    style={{ background: c.value || '#111' }}
                    onMouseDown={keep}
                    onClick={() => {
                      fmt((ch) => (c.value ? ch.setColor(c.value) : ch.unsetColor()))
                      close()
                    }}
                  />
                ))}
              </div>
              <label className="mt-2 flex items-center justify-between text-[12px] text-[var(--muted)]">
                Custom
                <input type="color" className="h-6 w-10 cursor-pointer" onChange={(e) => fmt((ch) => ch.setColor(e.target.value))} />
              </label>
            </div>
          )}
        </Popover>
        <span className="mx-1 h-6 w-px bg-[var(--border)]" />
        {(
          [
            ['left', AlignLeft],
            ['center', AlignCenter],
            ['right', AlignRight],
          ] as const
        ).map(([a, Icon]) => (
          <button key={a} className={btn(isText && curAlign === a, !isText)} onMouseDown={keep} onClick={() => fmt((c) => c.setTextAlign(a))} title={`Align ${a}`} aria-label={`Align ${a}`}>
            <Icon size={15} />
          </button>
        ))}
        <span className="mx-1 h-6 w-px bg-[var(--border)]" />

        {/* Arrange */}
        <button className={btn(false, !selected)} onMouseDown={keep} onClick={() => reorder('front')} title="Bring to front" aria-label="Bring to front">
          <BringToFront size={15} />
        </button>
        <button className={btn(false, !selected)} onMouseDown={keep} onClick={() => reorder('up')} title="Bring forward" aria-label="Bring forward">
          <ArrowUp size={15} />
        </button>
        <button className={btn(false, !selected)} onMouseDown={keep} onClick={() => reorder('down')} title="Send backward" aria-label="Send backward">
          <ArrowDown size={15} />
        </button>
        <button className={btn(false, !selected)} onMouseDown={keep} onClick={() => reorder('back')} title="Send to back" aria-label="Send to back">
          <SendToBack size={15} />
        </button>
        {isImage && (
          <label className="ml-1 flex items-center gap-1.5 text-[12px] text-[var(--muted)]" title="Opacity">
            Opacity
            <input
              type="range"
              min={10}
              max={100}
              value={Math.round((selected.opacity ?? 1) * 100)}
              onChange={(e) => update(selected.id, { opacity: Number(e.target.value) / 100 }, `opacity:${selected.id}`)}
              className="w-20"
            />
          </label>
        )}
        <button className={btn(false, !selected)} onMouseDown={keep} onClick={removeSelected} title="Delete" aria-label="Delete">
          <Trash2 size={15} />
        </button>

        <div className="ml-auto flex items-center gap-2">
          <button className="ui-btn whitespace-nowrap" onMouseDown={keep} onClick={resetLayout} title="Put the title, credit, author, source, contact and date back in the standard screenplay layout. Pictures stay.">
            <LayoutTemplate size={14} /> {confirmReset ? 'Click again to reset' : 'Standard layout'}
          </button>
          <button className="ui-btn" onClick={onClose}>
            Cancel
          </button>
          <button className="ui-btn !bg-[var(--accent)] !text-white" onClick={save}>
            Save
          </button>
        </div>
      </div>

      {/* Page */}
      <div
        ref={stageRef}
        className="relative flex min-h-0 flex-1 items-start overflow-auto px-8 py-6 thin-scroll"
        onPointerDown={() => {
          ;(document.activeElement as HTMLElement | null)?.blur?.()
          setSelectedId(null)
        }}
      >
        <div style={{ width: PAGE_W * scale, height: PAGE_H * scale, margin: '0 auto' }} className="flex-none">
          <div
            ref={pageRef}
            className="cover-page"
            style={{ width: PAGE_W, height: PAGE_H, transform: `scale(${scale})` }}
            onPointerDown={(e) => {
              e.stopPropagation()
              if (e.target === e.currentTarget) {
                ;(document.activeElement as HTMLElement | null)?.blur?.()
                setSelectedId(null)
              }
            }}
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault()
              const files = Array.from(e.dataTransfer.files)
              if (files.length) void addImages(files, pagePoint(e.clientX, e.clientY))
            }}
          >
            {guides.v && <div className="cover-guide-v" />}
            {guides.h && <div className="cover-guide-h" />}
            {items.map((it, i) =>
              it.kind === 'text' ? (
                <TextBox
                    key={`${it.id}:${rev}`}
                    item={it}
                    index={i}
                    selected={it.id === selectedId}
                    onSelect={select}
                    onChange={updateText}
                    onStartDrag={startDrag}
                    register={register}
                    onTx={bump}
                  />
              ) : (
                <div
                  key={it.id}
                  data-id={it.id}
                  className={`cover-item cover-image ${it.id === selectedId ? 'selected' : ''}`}
                  style={{ left: it.x * PX_PER_IN, top: it.y * PX_PER_IN, width: it.w * PX_PER_IN, height: it.h * PX_PER_IN, zIndex: i + 1 }}
                  onPointerDown={(e) => {
                    e.preventDefault()
                    e.stopPropagation()
                    ;(document.activeElement as HTMLElement | null)?.blur?.()
                    setSelectedId(it.id)
                    startDrag(e, it.id, 'move')
                  }}
                >
                  <img src={it.src} alt="" draggable={false} style={{ opacity: it.opacity ?? 1 }} />
                  {it.id === selectedId &&
                    (['nw', 'ne', 'sw', 'se'] as const).map((m) => (
                      <span
                        key={m}
                        className={`cover-handle cover-handle-${m}`}
                        onPointerDown={(e) => {
                          e.preventDefault()
                          e.stopPropagation()
                          startDrag(e, it.id, m)
                        }}
                      />
                    ))}
                </div>
              ),
            )}
          </div>
        </div>
        {notice && (
          <div className="absolute bottom-4 left-1/2 max-w-md -translate-x-1/2 rounded-lg bg-[var(--text)] px-4 py-2.5 text-[12.5px] text-[var(--panel)] shadow-lg" onPointerDown={(e) => e.stopPropagation()}>
            {notice}
          </div>
        )}
      </div>

      {/* Footer */}
      <div className="flex flex-none flex-wrap items-center gap-x-4 gap-y-1 border-t border-[var(--border)] bg-[var(--panel)] px-4 py-1.5 text-[11.5px] text-[var(--muted)]">
        <span>Click text to edit it. Drag the grip to move a text box and its sides to change its width.</span>
        <span>Drag pictures to move them and their corners to resize (hold Shift to stretch, Alt to skip snapping).</span>
        <span className="ml-auto flex items-center gap-1 whitespace-nowrap">
          <button className="ui-icon-btn !h-6 !w-6" onClick={() => zoomBy(-1)} title={`Zoom out (${MOD}+-)`} aria-label="Zoom out">
            <ZoomOut size={14} />
          </button>
          <select
            className="ui-input !h-6 !w-[92px] !px-1 !py-0 text-[12px]"
            aria-label="Zoom"
            value={zoom === 'fit' ? 'fit' : String(zoom)}
            onChange={(e) => setZoom(e.target.value === 'fit' ? 'fit' : Number(e.target.value))}
          >
            {zoom !== 'fit' && !ZOOM_LEVELS.includes(zoom) && <option value={String(zoom)}>{Math.round(zoom * 100)}%</option>}
            {ZOOM_LEVELS.map((l) => (
              <option key={l} value={String(l)}>
                {Math.round(l * 100)}%
              </option>
            ))}
            <option value="fit">Fit page{zoom === 'fit' ? ` (${Math.round(fitScale * 100)}%)` : ''}</option>
          </select>
          <button className="ui-icon-btn !h-6 !w-6" onClick={() => zoomBy(1)} title={`Zoom in (${MOD}+=)`} aria-label="Zoom in">
            <ZoomIn size={14} />
          </button>
          <button className="ui-btn !h-6 !px-2 text-[12px]" onClick={() => setZoom(1)} title={`Actual size (${MOD}+0)`}>
            100%
          </button>
        </span>
        <span className="whitespace-nowrap" title="Pictures are shrunk and compressed when added so scripts stay quick to save and sync">
          Pictures: {formatBytes(imageBytes)} of {formatBytes(COVER_IMAGE_BUDGET)}
        </span>
      </div>
      <input
        ref={fileRef}
        type="file"
        accept="image/png,image/jpeg,image/gif,image/webp,image/svg+xml"
        multiple
        hidden
        onChange={(e) => {
          void addImages(Array.from(e.target.files ?? []))
          e.target.value = ''
        }}
      />
    </div>
  )
}
