import { diffArrays } from 'diff'
import { RotateCcw, Save, Trash2, Undo2 } from 'lucide-react'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { documentText, type DocNode } from '../lib/document'
import { deleteSnapshot, listSnapshots, saveSnapshot, type Snapshot } from '../lib/snapshots'
import { ELEMENT_LABELS, uid, type ElementType } from '../lib/types'
import { Modal } from './Popover'

type JNode = DocNode

interface Line {
  label: string
  text: string
}

/** Short names for the blocks of a general document. */
const DOC_LABELS: Record<string, string> = { heading: 'Heading', bulletList: 'List', orderedList: 'List', taskList: 'Checklist', table: 'Table', blockquote: 'Quote', horizontalRule: 'Line', pageBreak: 'Break' }

const lineOf = (n: JNode): Line =>
  !n.type || n.type === 'block'
    ? {
        label: ELEMENT_LABELS[(n.attrs?.type ?? 'action') as ElementType].split(' ')[0],
        text: (n.content ?? []).map((c) => (c.type === 'hardBreak' ? '\n' : (c.text ?? ''))).join(''),
      }
    : { label: DOC_LABELS[n.type] ?? 'Text', text: documentText({ content: [n] }) + (hasPicture(n) ? ' [picture]' : '') }

const hasPicture = (n: JNode): boolean => n.type === 'image' || !!n.content?.some(hasPicture)

interface Row {
  kind: 'same' | 'removed' | 'added' | 'changed'
  left?: Line & { node: unknown }
  right?: Line
  /** Index in the current script after which a removed line would be restored (-1 = at the top). */
  anchor: number
}

function buildRows(oldNodes: JNode[], newNodes: JNode[]): Row[] {
  const key = (n: JNode) => {
    const l = lineOf(n)
    return `${l.label}\u0001${l.text}`
  }
  const parts = diffArrays(oldNodes.map(key), newNodes.map(key))
  const rows: Row[] = []
  let oi = 0
  let ni = 0
  for (let p = 0; p < parts.length; p++) {
    const part = parts[p]
    const count = part.value.length
    if (!part.added && !part.removed) {
      for (let k = 0; k < count; k++) {
        rows.push({ kind: 'same', left: { ...lineOf(oldNodes[oi]), node: oldNodes[oi] }, right: lineOf(newNodes[ni]), anchor: ni })
        oi++
        ni++
      }
    } else if (part.removed) {
      const next = parts[p + 1]
      const addedCount = next?.added ? next.value.length : 0
      const pairs = Math.max(count, addedCount)
      const anchorBase = ni - 1
      for (let k = 0; k < pairs; k++) {
        const left = k < count ? { ...lineOf(oldNodes[oi + k]), node: oldNodes[oi + k] } : undefined
        const right = k < addedCount ? lineOf(newNodes[ni + k]) : undefined
        rows.push({ kind: left && right ? 'changed' : left ? 'removed' : 'added', left, right, anchor: anchorBase + Math.min(k, addedCount) })
      }
      oi += count
      ni += addedCount
      if (next?.added) p++
    } else {
      for (let k = 0; k < count; k++) {
        rows.push({ kind: 'added', right: lineOf(newNodes[ni]), anchor: ni })
        ni++
      }
    }
  }
  return rows
}

export function DraftsModal({
  scriptId,
  pages,
  noun = 'script',
  getContent,
  onRestoreLine,
  onRestoreDraft,
  onClose,
}: {
  scriptId: string
  pages: number
  noun?: string
  getContent: () => { content?: unknown[] }
  onRestoreLine: (node: unknown, afterIndex: number) => void
  onRestoreDraft: (content: unknown) => void
  onClose: () => void
}) {
  const [snaps, setSnaps] = useState<Snapshot[]>([])
  const [name, setName] = useState('')
  const [selected, setSelected] = useState<string | null>(null)
  const [onlyChanges, setOnlyChanges] = useState(true)
  const [version, setVersion] = useState(0)
  const [confirmRestore, setConfirmRestore] = useState(false)

  const refresh = useCallback(() => listSnapshots(scriptId).then((s) => {
    setSnaps(s)
    setSelected((cur) => cur ?? s[0]?.id ?? null)
  }), [scriptId])
  useEffect(() => {
    refresh()
  }, [refresh])

  const save = async () => {
    const label = name.trim() || `Draft ${snaps.filter((s) => !s.auto).length + 1}`
    const snap: Snapshot = { id: uid(), scriptId, name: label, createdAt: Date.now(), content: getContent(), pages }
    await saveSnapshot(snap)
    setName('')
    setSelected(snap.id)
    refresh()
  }

  const snap = snaps.find((s) => s.id === selected)
  const rows = useMemo(() => {
    if (!snap) return []
    const oldNodes = ((snap.content as { content?: JNode[] }).content ?? []) as JNode[]
    const newNodes = (getContent().content ?? []) as JNode[]
    return buildRows(oldNodes, newNodes)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [snap, version])
  const changes = rows.filter((r) => r.kind !== 'same').length
  const shown = onlyChanges ? rows.filter((r, i) => r.kind !== 'same' || rows[i - 1]?.kind !== 'same' || rows[i + 1]?.kind !== 'same') : rows

  return (
    <Modal title="Drafts & snapshots" onClose={onClose} width={1120}>
      <div className="flex gap-5" style={{ height: '70vh' }}>
        <div className="flex w-64 flex-none flex-col">
          <div className="mb-3 flex gap-2">
            <input className="ui-input" placeholder={`Draft ${snaps.filter((s) => !s.auto).length + 1}`} value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && save()} />
            <button className="ui-btn flex-none !bg-[var(--accent)] !text-white" onClick={save} title={`Save a snapshot of the ${noun} as it is now`}>
              <Save size={14} /> Save
            </button>
          </div>
          <p className="mb-2 text-[11.5px] text-[var(--muted)]">Your {noun} also saves itself every few seconds. Snapshots are named copies you can compare against and restore from.</p>
          <div className="thin-scroll flex-1 space-y-1 overflow-y-auto">
            {snaps.length === 0 && <p className="py-4 text-center text-[12.5px] text-[var(--faint)]">No snapshots yet.</p>}
            {snaps.map((s) => (
              <div
                key={s.id}
                className={`group flex cursor-pointer items-center gap-2 rounded-lg px-2.5 py-2 ${s.id === selected ? 'bg-[var(--accent-soft)]' : 'hover:bg-[var(--hover)]'}`}
                onClick={() => {
                  setSelected(s.id)
                  setConfirmRestore(false)
                }}
              >
                <div className="min-w-0 flex-1">
                  <div className={`truncate text-[13px] font-medium ${s.id === selected ? 'text-[var(--accent)]' : ''}`}>
                    {s.name}
                    {s.auto && <span className="ml-1.5 rounded bg-[var(--hover)] px-1 text-[10px] font-normal text-[var(--muted)]">auto</span>}
                  </div>
                  <div className="text-[11px] text-[var(--faint)]">
                    {new Date(s.createdAt).toLocaleString()} · {s.pages} pg
                  </div>
                </div>
                <button
                  className="ui-icon-btn !h-6 !w-6 opacity-0 group-hover:opacity-100"
                  title="Delete snapshot"
                  onClick={async (e) => {
                    e.stopPropagation()
                    await deleteSnapshot(s.id)
                    if (selected === s.id) setSelected(null)
                    refresh()
                  }}
                >
                  <Trash2 size={13} />
                </button>
              </div>
            ))}
          </div>
        </div>

        <div className="flex min-w-0 flex-1 flex-col">
          {!snap ? (
            <div className="flex flex-1 items-center justify-center text-[13px] text-[var(--muted)]">Save a snapshot, then pick it here to compare it with the current {noun}.</div>
          ) : (
            <>
              <div className="mb-2 flex flex-none items-center gap-3">
                <div className="text-[13px]">
                  <b>{snap.name}</b> <span className="text-[var(--muted)]">vs. current {noun}</span> · <span className="text-[var(--muted)]">{changes ? `${changes} changed lines` : 'no differences'}</span>
                </div>
                <div className="flex-1" />
                <label className="flex items-center gap-1.5 text-[12.5px] text-[var(--muted)]">
                  <input type="checkbox" checked={onlyChanges} onChange={(e) => setOnlyChanges(e.target.checked)} /> Only changes
                </label>
                {confirmRestore ? (
                  <button
                    className="ui-btn !bg-[#e5484d] !text-white"
                    onClick={() => {
                      onRestoreDraft(snap.content)
                      setConfirmRestore(false)
                      setVersion((v) => v + 1)
                      refresh()
                    }}
                  >
                    Replace the {noun} with “{snap.name}”
                  </button>
                ) : (
                  <button className="ui-btn border border-[var(--border)]" onClick={() => setConfirmRestore(true)} title={`The current ${noun} is saved as a snapshot first`}>
                    <RotateCcw size={14} /> Restore this draft
                  </button>
                )}
              </div>
              <div className="grid flex-none grid-cols-2 gap-2 border-b border-[var(--border)] pb-1 text-[11px] font-semibold text-[var(--muted)] uppercase">
                <span>{snap.name}</span>
                <span>Current {noun}</span>
              </div>
              <div className="thin-scroll flex-1 overflow-y-auto font-mono text-[12px]">
                {shown.map((r, i) => {
                  const prev = shown[i - 1]
                  const gap = onlyChanges && prev && rows.indexOf(r) - rows.indexOf(prev) > 1
                  return (
                    <div key={i}>
                      {gap && <div className="py-1 text-center text-[10.5px] text-[var(--faint)]">⋯</div>}
                      <div className="grid grid-cols-2 gap-2">
                        <DiffCell line={r.left} tone={r.kind === 'removed' || r.kind === 'changed' ? 'del' : r.kind === 'same' ? 'same' : 'empty'}>
                          {r.left && r.kind !== 'same' && (
                            <button
                              className="ui-btn !h-6 !px-1.5 !text-[11px] text-[var(--accent)]"
                              title="Put this back where it was"
                              onClick={() => {
                                onRestoreLine(r.left!.node, r.anchor)
                                setVersion((v) => v + 1)
                              }}
                            >
                              <Undo2 size={12} /> Restore
                            </button>
                          )}
                        </DiffCell>
                        <DiffCell line={r.right} tone={r.kind === 'added' || r.kind === 'changed' ? 'add' : r.kind === 'same' ? 'same' : 'empty'} />
                      </div>
                    </div>
                  )
                })}
              </div>
            </>
          )}
        </div>
      </div>
    </Modal>
  )
}

function DiffCell({ line, tone, children }: { line?: Line; tone: 'same' | 'del' | 'add' | 'empty'; children?: React.ReactNode }) {
  const bg = tone === 'del' ? 'bg-[#e5484d1a]' : tone === 'add' ? 'bg-[#2f9e641f]' : ''
  return (
    <div className={`group flex min-h-[26px] items-start gap-2 rounded px-2 py-1 ${bg}`}>
      {line ? (
        <>
          <span className="w-16 flex-none pt-px text-[10px] font-sans text-[var(--faint)] uppercase">{line.label}</span>
          <span className={`min-w-0 flex-1 whitespace-pre-wrap ${tone === 'same' ? 'text-[var(--muted)]' : ''}`}>{line.text || <i className="text-[var(--faint)]">(blank)</i>}</span>
          {children}
        </>
      ) : null}
    </div>
  )
}
