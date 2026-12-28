import { useState } from 'react'
import { useApi } from '../../app/api.ts'
import { t, tn } from '../../app/i18n.ts'
import { useMe } from '../../app/session.tsx'
import { Button, Segmented } from '../../ui/controls.tsx'
import { Ready, ago } from '../../ui/data.tsx'
import { Icon } from '../../ui/icons.tsx'
import { Dialog } from '../../ui/overlay.tsx'
import { BRANDS } from '../../../shared/brands.ts'
import { num } from '../../../shared/money.ts'
import { Activity } from './activity.tsx'
import { ConnectionSheet, day, type Connection } from './connection.tsx'
import { HowToConnect } from './connect.tsx'
import { VoiceEditor } from './voice.tsx'
import './agents.css'

type Part = 'connections' | 'activity' | 'voice'

/** Settings → Claude & ChatGPT. */
export function AgentSettings() {
  const [part, setPart] = useState<Part>('connections')
  return (
    <div className="stack loose ag-tab">
      <Segmented
        label={t('What do you want to see?')}
        value={part}
        onChange={setPart}
        options={[
          { value: 'connections', label: t('Connected apps') },
          { value: 'activity', label: t('Activity') },
          { value: 'voice', label: t('Brand voice') },
        ]}
      />
      {part === 'connections' && <Connections />}
      {part === 'activity' && <Activity />}
      {part === 'voice' && <VoiceEditor />}
    </div>
  )
}

const STATE = { paused: ['is-amber', 'Paused'], expired: ['', 'Expired'], off: ['', 'Ended'] } as const

function Connections() {
  const me = useMe()
  const agents = useApi<{ address: string; connections: Connection[] }>('/api/agents')
  const [open, setOpen] = useState<string | null>(null)
  const [adding, setAdding] = useState(false)
  return (
    <Ready of={agents}>
      {({ address, connections }) => {
        const working = connections.filter((c) => c.state === 'on' || c.state === 'paused')
        const past = connections.filter((c) => !working.includes(c))
        const mine = working.some((c) => c.person.me)
        const chosen = connections.find((c) => c.id === open)
        return (
          <div className="stack loose">
            {mine ? (
              <div className="row ag-intro">
                <p className="soft grow">{t('These apps work here with the rights of their person. They never approve or publish.')}</p>
                <Button kind="main" icon="plus" onClick={() => setAdding(true)}>{t('Connect')}</Button>
              </div>
            ) : (
              <p className="soft">{t('Claude and ChatGPT can write posts, revise what was sent back and answer questions about your results. A person still approves and publishes everything.')}</p>
            )}
            {!mine && <HowToConnect address={address} />}
            {working.length > 0 && (
              <section className="ag-part">
                {!mine && <h4>{t('Connected by your team')}</h4>}
                <List of={working} onOpen={setOpen} />
              </section>
            )}
            {past.length > 0 && (
              <section className="ag-part is-past">
                <h4>{t('Ended in the last 30 days')}</h4>
                <List of={past} onOpen={setOpen} />
              </section>
            )}
            {me.owner && working.length > 0 && <p className="faint">{t('You see every connection, because you are the owner.')}</p>}
            {adding && (
              <Dialog title={t('Connect an app')} close={() => setAdding(false)}>
                <HowToConnect address={address} />
              </Dialog>
            )}
            {chosen && <ConnectionSheet connection={chosen} close={() => setOpen(null)} />}
          </div>
        )
      }}
    </Ready>
  )
}

const List = ({ of, onOpen }: { of: Connection[]; onOpen: (id: string) => void }) => (
  <div className="stack tight">
    {of.map((c) => {
      const state = c.state === 'on' ? null : STATE[c.state]
      const soon = c.state === 'on' && c.expiresAt - Date.now() < 14 * 86_400_000
      return (
        <button key={c.id} type="button" className="setting" onClick={() => onOpen(c.id)}>
          <span className="face"><Icon name="bot" /></span>
          <div>
            <strong>
              {c.name} {!c.person.me && <span className="faint">{t('for {name}', { name: c.person.name })}</span>}
            </strong>
            <small>
              {c.brands.map((b) => BRANDS[b.id].name).join(', ')} · {c.usedAt ? t('last used {when}', { when: ago(c.usedAt) }) : t('not used yet')}
              {soon && <span className="t-amber"> · {t('ends {day}', { day: day(c.expiresAt) })}</span>}
            </small>
          </div>
          {state ? <span className={`pill ${state[0]}`}>{t(state[1])}</span> : c.calls > 0 && <span className="ag-count">{tn(c.calls, '{n} request', '{n} requests', { n: num(c.calls) })}</span>}
          <Icon name="next" size={14} className="faint" />
        </button>
      )
    })}
  </div>
)
