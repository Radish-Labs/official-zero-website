import { useState } from 'react'
import { t } from '../../app/i18n.ts'
import { useBrand, useSession } from '../../app/session.tsx'
import { Button, CopyButton, Segmented } from '../../ui/controls.tsx'
import { Alert } from '../../ui/data.tsx'
import { usePhone } from '../../ui/overlay.tsx'

/** The address and the few steps, for one app at a time. The rest of the way happens in the app itself. */
export function HowToConnect({ address }: { address: string }) {
  const { mode } = useSession()
  const brand = useBrand()
  const phone = usePhone()
  const [app, setApp] = useState<'claude' | 'chatgpt'>('claude')
  const name = app === 'claude' ? 'Claude' : 'ChatGPT'
  const link = `https://claude.ai/customize/connectors?${new URLSearchParams({ modal: 'add-custom-connector', connectorName: 'Zero Foods Marketing', connectorUrl: address })}`
  const open = <Button kind="main" icon="open" href={link}>{t('Open Claude')}</Button>
  // A phone is too narrow for the address and the button side by side, and half an address helps nobody.
  const copy = phone ? (
    <>
      <p className="ag-address">{address}</p>
      <div className="row">
        {app === 'claude' && open}
        <CopyButton text={address} kind={app === 'claude' ? 'ghost' : 'main'} />
      </div>
    </>
  ) : (
    <>
      <div className="combo">
        <input readOnly value={address} className="mono" onFocus={(e) => e.target.select()} aria-label={t('Address of this connection')} />
        <CopyButton text={address} small kind={app === 'claude' ? 'ghost' : 'main'} />
      </div>
      {app === 'claude' && open}
    </>
  )
  return (
    <div className="ag-how">
      <Segmented
        label={t('Which app?')}
        value={app}
        onChange={setApp}
        options={[
          { value: 'claude', label: 'Claude' },
          { value: 'chatgpt', label: 'ChatGPT' },
        ]}
      />
      {app === 'claude' ? (
        <ol>
          <li>
            <strong>{t('Add this address in Claude')}</strong>
            <p>{t('The button opens Claude with everything filled in. By hand it is under Customize → Connectors → Add custom connector.')}</p>
            {copy}
          </li>
          <li>
            <strong>{t('Press Add, then Connect')}</strong>
            <p>{t('When it asks how to sign in, keep what is chosen.')}</p>
          </li>
          <li>
            <strong>{t('Choose here what Claude may do')}</strong>
            <p>{t('This dashboard opens and asks you. Then press Allow.')}</p>
          </li>
        </ol>
      ) : (
        <ol>
          <li>
            <strong>{t('Copy this address')}</strong>
            {copy}
          </li>
          <li>
            <strong>{t('Add it in ChatGPT, in the browser')}</strong>
            <p>{t('Open Plugins, press the plus and choose Add custom MCP server. Paste the address, choose OAuth and create it.')}</p>
            <p className="faint">{t('Not every ChatGPT plan has this. If you do not see it, ask whoever manages your ChatGPT account.')}</p>
          </li>
          <li>
            <strong>{t('Choose here what ChatGPT may do')}</strong>
            <p>{t('This dashboard opens and asks you. Then press Allow.')}</p>
          </li>
        </ol>
      )}
      <p className="ag-try">
        {t('Then ask {app}:', { app: name })} <q>{t('What needs my attention in {brand} today?', { brand: brand.name })}</q>
      </p>
      {mode !== 'live' && <Alert title={t('This copy runs on one computer')}>{t('Claude and ChatGPT can only reach the real dashboard on the internet.')}</Alert>}
    </div>
  )
}
