/**
 * Named draft snapshots, kept in IndexedDB so they don't crowd the localStorage
 * quota used for the live scripts.
 */

export interface Snapshot {
  id: string
  scriptId: string
  name: string
  createdAt: number
  content: unknown
  pages: number
  auto?: boolean
}

const DB = 'screenwriter'
const STORE = 'snapshots'

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1)
    req.onupgradeneeded = () => {
      const store = req.result.createObjectStore(STORE, { keyPath: 'id' })
      store.createIndex('scriptId', 'scriptId')
    }
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}

function run<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return open().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const tx = db.transaction(STORE, mode)
        const req = fn(tx.objectStore(STORE))
        req.onsuccess = () => resolve(req.result)
        req.onerror = () => reject(req.error)
      }),
  )
}

export async function listSnapshots(scriptId: string): Promise<Snapshot[]> {
  const all = await run<Snapshot[]>('readonly', (s) => s.index('scriptId').getAll(scriptId))
  return all.sort((a, b) => b.createdAt - a.createdAt)
}

export const saveSnapshot = (snap: Snapshot) => run('readwrite', (s) => s.put(snap))
export const deleteSnapshot = (id: string) => run('readwrite', (s) => s.delete(id))

/** For a file that was deleted for good. */
export async function deleteSnapshotsOf(scriptId: string) {
  for (const s of await listSnapshots(scriptId)) await deleteSnapshot(s.id)
}
