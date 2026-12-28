import { useState, type ReactNode } from 'react'
import { useApi } from '../../app/api.ts'
import { useAt, useGo } from '../../app/session.tsx'
import { useQuery } from '../../app/router.tsx'
import { Settings } from '../../app/settings.tsx'
import { t, tn } from '../../app/i18n.ts'
import { Button } from '../../ui/controls.tsx'
import { Dot, ago } from '../../ui/data.tsx'
import { Icon, type IconName } from '../../ui/icons.tsx'
import { Sheet } from '../../ui/overlay.tsx'
import { LiveConnections, useConnectAnswer } from '../live/connection.tsx'
import { ExecutiveConnection } from '../profit/connection.tsx'
import type { LiveService } from '../../../shared/live.ts'
import type { ExecutiveState } from '../../../shared/profit.ts'
import '../live/live.css'

/** One service in one line: what it does, how it is, and one button for everything else. */
function Line({ icon, name, tone, state, onOpen }: { icon: IconName; name: string; tone?: 'mint' | 'amber' | 'red'; state: ReactNode; onOpen: () => void }) {
  return (
    <div className="setting cn-service">
      <span className="cn-mark">
        <Icon name={icon} size={18} />
      </span>
      <div>
        <strong>{name}</strong>
        <small className="state">
          <Dot tone={tone} ring={!tone} />
          {state}
        </small>
      </div>
      <Button small onClick={onOpen}>{t('Open')}</Button>
    </div>
  )
}

/** YouTube and Facebook can be started from here. The visit to Google or Facebook ends on this page again. */
function Live() {
  const at = useAt()
  const go = useGo()
  const [query, change] = useQuery()
  useConnectAnswer()
  const found = useApi<{ services: LiveService[] }>(at('/live/connections')).data?.services
  const words = (service: LiveService) => {
    const name = service.provider === 'facebook' ? 'Facebook' : 'YouTube'
    const works = service.connections.some((one) => one.state === 'ok')
    return works ? t('{name} is connected', { name }) : service.connections.length ? t('{name} needs a look', { name }) : t('{name} is not connected', { name })
  }
  const states = found?.flatMap((service) => service.connections.map((one) => one.state)) ?? []
  const setup = query.get('setup')
  return (
    <>
      <Line icon="live" name={t('Live streams')} tone={!states.length ? undefined : states.every((state) => state === 'ok') ? 'mint' : 'amber'} state={found?.map(words).join(' · ') ?? ' '} onOpen={() => change({ setup: 'all' })} />
      {setup && (
        <Sheet title={t('Connections for live streams')} note={t('Only YouTube and Facebook let a dashboard run a live.')} close={() => change({ setup: null })}>
          <LiveConnections only={setup === 'youtube' || setup === 'facebook' ? setup : undefined} back={go('/connections')} />
        </Sheet>
      )}
    </>
  )
}

/** Orders, product costs and spend come from Executive. It stays the only place where money is booked. */
function Executive() {
  const at = useAt()
  const [open, setOpen] = useState(false)
  const s = useApi<ExecutiveState>(at('/profit/connection')).data
  const tone = !s ? undefined : !s.linked || s.state === 'failed' ? 'red' : s.state === 'ok' ? 'mint' : 'amber'
  return (
    <>
      <Line icon="profit" name="Executive" tone={tone} state={!s ? ' ' : !s.linked ? t('Not connected') : s.at ? t('Orders, costs and spend read {when}', { when: ago(s.at) }) : t('Not read yet')} onOpen={() => setOpen(true)} />
      {open && (
        <Sheet title="Executive" note={t('The accounting stays there. This dashboard only reads it.')} close={() => setOpen(false)}>
          <ExecutiveConnection />
        </Sheet>
      )}
    </>
  )
}

/** People look for Claude here too. Everything about it is in the settings, because a connection can reach several brands. */
function Assistants() {
  const [open, setOpen] = useState(false)
  const found = useApi<{ connections: { state: string }[] }>('/api/agents').data?.connections.filter((one) => one.state === 'on' || one.state === 'paused')
  return (
    <>
      <Line icon="spark" name="Claude & ChatGPT" tone={found?.length ? 'mint' : undefined} state={!found ? ' ' : found.length ? tn(found.length, '1 app is connected', '{n} apps are connected') : t('Not connected')} onOpen={() => setOpen(true)} />
      {open && <Settings start="agents" close={() => setOpen(false)} />}
    </>
  )
}

/** Everything other than Buffer that this dashboard talks to. */
export const Services = () => (
  <>
    <Executive />
    <Live />
    <Assistants />
  </>
)
