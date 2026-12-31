import { Fragment, useState } from 'react'
import { CONTACT_EMAIL, LEGAL, LEGAL_UPDATED, SITE_NAME, type LegalPage } from '../lib/legal'
import { Modal } from './Popover'

function LegalModal({ page, onClose }: { page: LegalPage; onClose: () => void }) {
  const { title, intro, sections } = LEGAL[page]
  return (
    <Modal title={title} onClose={onClose} width={640}>
      <div className="space-y-3 text-[13.5px] leading-relaxed">
        <p className="text-[12px] text-[var(--muted)]">Last updated {LEGAL_UPDATED}</p>
        <p>{intro}</p>
        {sections.map((s) => (
          <section key={s.heading} className="space-y-2 pt-2">
            <h3 className="text-[14px] font-semibold">{s.heading}</h3>
            {s.body.map((b, i) =>
              typeof b === 'string' ? (
                <p key={i}>
                  <Linked text={b} />
                </p>
              ) : (
                <ul key={i} className="list-disc space-y-1 pl-5">
                  {b.map((point) => (
                    <li key={point}>
                      <Linked text={point} />
                    </li>
                  ))}
                </ul>
              ),
            )}
          </section>
        ))}
      </div>
      <div className="mt-5 flex justify-end">
        <button className="ui-btn border border-[var(--border)]" onClick={onClose}>
          Close
        </button>
      </div>
    </Modal>
  )
}

const Linked = ({ text }: { text: string }) =>
  text.split(CONTACT_EMAIL).map((part, i) => (
    <Fragment key={i}>
      {i > 0 && (
        <a className="text-[var(--accent)] underline" href={`mailto:${CONTACT_EMAIL}`}>
          {CONTACT_EMAIL}
        </a>
      )}
      {part}
    </Fragment>
  ))

/** The line at the bottom of the Home page. The public homepage has the same links (worker/index.ts). */
export function LegalFooter() {
  const [page, setPage] = useState<LegalPage | null>(null)
  const link = 'hover:text-[var(--accent)] hover:underline'
  return (
    <>
      <footer className="flex flex-none flex-wrap items-center justify-center gap-x-5 gap-y-1 border-t border-[var(--border)] bg-[var(--panel)] px-4 py-2 text-[12px] text-[var(--muted)] sm:justify-between">
        <span>
          © {new Date().getFullYear()} {SITE_NAME}
        </span>
        <nav className="flex items-center gap-4" aria-label="About this site">
          <button className={link} aria-haspopup="dialog" onClick={() => setPage('privacy')}>
            Privacy
          </button>
          <button className={link} aria-haspopup="dialog" onClick={() => setPage('terms')}>
            Terms
          </button>
          {/* /home always shows the page signed-out visitors see; / would come back here. */}
          <a className={link} href="/home">
            Public homepage
          </a>
        </nav>
      </footer>
      {page && <LegalModal page={page} onClose={() => setPage(null)} />}
    </>
  )
}
