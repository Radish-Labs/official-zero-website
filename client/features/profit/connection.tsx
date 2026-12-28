import { refresh, send, useAction, useApi } from '../../app/api.ts'
import { useAt, useCan } from '../../app/session.tsx'
import { t, tn } from '../../app/i18n.ts'
import { Alert, Dot, Ready, ago } from '../../ui/data.tsx'
import { Button } from '../../ui/controls.tsx'
import { Icon } from '../../ui/icons.tsx'
import { toast, toastError } from '../../ui/toast.tsx'
import type { ExecutiveState } from '../../../shared/profit.ts'
import { num } from '../../../shared/money.ts'
import { dayWords, fromExecutive, monthLabel } from './words.tsx'
import './profit.css'

/** Reads everything from Executive again. Only people who may see profit can ask for it. */
export function useRefresh() {
  const at = useAt()
  return useAction(async () => {
    const state = await send<ExecutiveState>('POST', at('/profit/refresh'))
    for (const part of ['/profit', '/campaigns', '/analytics', '/overview']) refresh(at(part))
    if (state.running) toast(t('Executive is still answering. The numbers appear by themselves.'), { tone: 'info' })
    else if (state.state === 'ok') toast(t('Everything is up to date.'))
    else toast(state.state === 'failed' ? t('The last refresh did not work.') : t('Not everything could be read.'), { note: t(state.note), tone: 'error' })
  }, toastError)
}

const PARTS: Record<string, string> = { orders: 'Website orders', refunds: 'Refunds', sales: 'Sales of every channel', spend: 'Costs', company: 'Profit and Loss' }

/** The state of the link to Executive, for the Connections page. It never shows a key, only whether everything arrives. */
export function ExecutiveConnection() {
  const at = useAt()
  const can = useCan()
  const state = useApi<ExecutiveState>(at('/profit/connection'))
  const [again, busy] = useRefresh()
  return (
    <section className="card pf-link" aria-label="Executive">
      <Ready of={state}>
        {(s) => {
          const tone = !s.linked || s.state === 'failed' ? 'red' : s.state === 'part' || s.state === 'never' ? 'amber' : 'mint'
          return (
            <div className="stack">
              <header className="row top">
                <span className="pf-mark">
                  <Icon name="plug" />
                </span>
                <div className="grow">
                  <h2>Executive</h2>
                  <p className="soft">{t('Brings orders, product costs, spend and Profit and Loss, and takes the list of campaigns.')}</p>
                  <p className="state">
                    <Dot tone={tone} beat={s.running || busy} />
                    {!s.linked ? t('Not connected') : s.running ? t('Reading now …') : s.at ? t('Read {when}', { when: ago(s.at) }) : t('Not read yet')}
                    {s.from && ` · ${t('complete from {day}', { day: dayWords(s.from) })}`}
                  </p>
                </div>
                {s.linked && can('profit') && (
                  <Button small icon="refresh" busy={busy || s.running} onClick={() => void again()}>
                    {t('Refresh now')}
                  </Button>
                )}
              </header>
              {!s.linked && <Alert title={t('Whoever runs the server connects it once.')}>{t('It needs the address of Executive and its two keys in the settings of the server. The keys never show in this dashboard.')}</Alert>}
              {s.linked && (s.state === 'failed' || s.state === 'part') && (
                <Alert tone={s.state === 'failed' ? 'red' : 'amber'} title={s.state === 'failed' ? t('The last refresh did not work.') : t('A part of the last refresh did not work.')}>
                  {t(s.note)} {s.at ? t('The older numbers stay until it works again.') : ''}
                </Alert>
              )}
              {s.linked && (
                <ul className="pf-lines">
                  {s.parts.map((p) => (
                    <li key={p.id}>
                      <div>
                        <Dot tone={p.ok ? 'mint' : p.at ? 'amber' : 'red'} />
                        <span className="grow">
                          {t(PARTS[p.id] ?? p.id)}
                          {!p.ok && p.note && <small className="t-amber">{t(p.note)}</small>}
                        </span>
                        <span className="faint">{p.at ? ago(p.at) : t('never')}</span>
                      </div>
                    </li>
                  ))}
                  <li>
                    <div>
                      <Dot tone={!s.sends ? 'red' : s.campaigns.shared < s.campaigns.all ? 'amber' : 'mint'} />
                      <span className="grow">
                        {t('List of campaigns, sent to Executive')}
                        {!s.sends && <small className="t-amber">{t('The key for sending is missing, so nobody can choose a campaign for a charge there.')}</small>}
                      </span>
                      <span className="faint">{t('{n} of {all}', { n: num(s.campaigns.shared), all: num(s.campaigns.all) })}</span>
                    </div>
                  </li>
                </ul>
              )}
              {s.gaps.length > 0 && (
                <details className="pf-gaps">
                  <summary>{tn(s.gaps.length, 'Executive itself misses one thing', 'Executive itself misses {n} things')}</summary>
                  <ul className="pf-notes">
                    {s.gaps.map((g) => (
                      <li key={g.id}>
                        <Dot tone="amber" />
                        <span>
                          <strong>
                            {t(g.source)}
                            {g.month && `, ${monthLabel(g.month)}`}
                          </strong>
                          <br />
                          {fromExecutive(g.note)}
                        </span>
                      </li>
                    ))}
                  </ul>
                </details>
              )}
            </div>
          )
        }}
      </Ready>
    </section>
  )
}
export default ExecutiveConnection
