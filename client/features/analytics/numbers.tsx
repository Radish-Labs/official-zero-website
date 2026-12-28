import { useEffect, useRef, useState } from 'react'
import { ApiError, api, make, refresh, send, useAction, useApi } from '../../app/api.ts'
import { useAt, useCan, useGo } from '../../app/session.tsx'
import { lang, t, tn } from '../../app/i18n.ts'
import { Button, MoneyField, Segmented, Select, TextField, cx, type Option } from '../../ui/controls.tsx'
import { Alert, Bone, Empty, Ready, TableWrap, ago, nameOf as whoIs } from '../../ui/data.tsx'
import { DayField, today } from '../../ui/dates.tsx'
import { Icon, PlatformIcon } from '../../ui/icons.tsx'
import { DropZone } from '../../ui/media.tsx'
import { Dialog, Sheet, usePhone } from '../../ui/overlay.tsx'
import { toast, toastError } from '../../ui/toast.tsx'
import { ADS, AD_KEYS, AD_NETWORKS, type AdNetwork } from '../../../shared/ads.ts'
import { ACCOUNT_KEYS, GROUPS, POST_KEYS, type Report, type ReportAccount } from '../../../shared/analytics.ts'
import type { AdCampaign, AdGroup, ImportPreview, ImportResult, ImportSettings, Role, TimeUnit } from '../../../shared/imports.ts'
import { METRICS, REPORTED, isMetric, type MetricKey } from '../../../shared/metrics.ts'
import type { Platform } from '../../../shared/platforms.ts'
import type { Stamp } from '../../../shared/types.ts'
import { readNumber } from '../../../shared/csv.ts'
import { addDays, type Day } from '../../../shared/time.ts'
import { nameOf, num, plainDay, platformName, saveFrom, say } from './bits.tsx'
import './analytics.css'

type Account = { id: string; platform: string; handle: string; archived?: boolean }
type Campaign = { id: string; code: string; name: string }
const accountOptions = (accounts: Account[]): Option[] => accounts.filter((a) => !a.archived).map((a) => ({ value: a.id, label: nameOf(a) }))
const codeAndName = (c: Campaign) => `${c.code} ${c.name}`
const networkOptions = AD_NETWORKS.map((value) => ({ value, label: ADS[value].name }))
const useAfter = () => {
  const at = useAt()
  return () => (refresh(at('/analytics')), refresh(at('/campaigns')))
}
/** Takes back a file or the numbers that somebody typed at once. What they replaced returns. */
export function useUndo() {
  const at = useAt()
  const after = useAfter()
  return ({ id, typed }: { id: number; typed: boolean }) =>
    send('DELETE', at(`/analytics/imports/${id}`))
      .then(() => (after(), toast(typed ? t('The typed numbers are undone') : t('The import is undone'))))
      .catch(toastError)
}

/* ---- A file from a network ---- */

/** Why a file has no numbers that anybody can read. Said here as well as by the server, because a film can be larger than what it takes. */
const noTable = ({ type }: File) =>
  type.startsWith('image/') ? 'This is a picture. Export the numbers as CSV or Excel.' : type.startsWith('video/') ? 'This is a video. Export the numbers as CSV or Excel.' : type === 'application/pdf' ? 'This is a PDF. Export the numbers as CSV or Excel.' : null

const PLACES: { platforms: Platform[]; text: string }[] = [
  { platforms: ['instagram', 'facebook'], text: 'Meta Business Suite on a computer: Insights, then Export.' },
  { platforms: ['tiktok'], text: 'TikTok Studio on a computer: Analytics, then Download data.' },
  { platforms: ['youtube'], text: 'YouTube Studio on a computer: Analytics, Advanced mode, then the download arrow.' },
]

const AD_ICONS: Record<AdNetwork, Platform[]> = { meta: ['instagram', 'facebook'], tiktok: ['tiktok'], google: [], shopee: ['shopee'] }

/**
 * `account` or `campaign` is what the numbers belong to when somebody comes from there. Whoever chooses ads gets them read as ads, also from
 * a report that names no campaign. Else the file itself says what it is about.
 */
export function ImportDialog({ accounts, campaigns = [], account, campaign, ads = !!campaign, onType, close }: { accounts: Account[]; campaigns?: Campaign[]; account?: string; campaign?: Campaign; ads?: boolean; onType: () => void; close: () => void }) {
  const at = useAt()
  const phone = usePhone()
  const after = useAfter()
  const undo = useUndo()
  const [file, setFile] = useState<File | null>(null)
  const [about, setAbout] = useState<'accounts' | 'ads'>(ads ? 'ads' : 'accounts')
  const start: Partial<ImportSettings> = about === 'ads' ? { kind: 'ads', campaignId: campaign?.id } : { accountId: account }
  const [wish, setWish] = useState(start)
  const [look, setLook] = useState<ImportPreview | null>(null)
  const [wrong, setWrong] = useState<ApiError | null>(null)
  const [reading, setReading] = useState(false)
  const turn = useRef(0)
  const address = (path: string, settings: Partial<ImportSettings>) => at(`${path}?name=${encodeURIComponent(file!.name)}&settings=${encodeURIComponent(JSON.stringify(settings))}`)
  const upload = <T,>(path: string, settings: Partial<ImportSettings>, once?: { content: string }) => api<T>(address(path, settings), { method: 'POST', raw: file!, headers: { 'Content-Type': 'application/octet-stream' }, once })
  useEffect(() => {
    if (!file) return
    const mine = ++turn.current
    setReading(true)
    upload<ImportPreview>('/analytics/imports/look', wish)
      .then((found) => mine === turn.current && (setLook(found), setWrong(null)))
      .catch((error: ApiError) => mine === turn.current && setWrong(error))
      .finally(() => mine === turn.current && setReading(false))
  }, [file, wish])
  const [save, busy] = useAction(async () => {
    const result = await upload<ImportResult>('/analytics/imports', { ...look!.settings }, { content: `${file!.name} ${file!.size} ${file!.lastModified}` })
    after()
    toast(tn(result.values, '{n} number saved', '{n} numbers saved', { n: num(result.values) }), {
      action: { label: t('Undo'), run: () => void undo({ id: result.run, typed: false }) },
    })
    close()
  }, toastError)
  const choose = ([file]: File[]) => {
    const other = noTable(file)
    setFile(other ? null : file)
    setLook(null)
    setWrong(other ? new ApiError(t(other), 415) : null)
    setWish(start)
  }
  const fresh = look ? look.counts.values - look.counts.same : 0
  const ready = !!(look?.settings.kind === 'ads' ? look.settings.network : look?.settings.accountId) && fresh > 0 && !wrong
  const code = (campaign ?? campaigns[0])?.code
  return (
    <Dialog
      size={look ? 'huge' : 'wide'}
      className="is-long"
      title={campaign ? t('Results of ads') : t('Import numbers')}
      note={campaign ? codeAndName(campaign) : look ? undefined : t('From a file that you exported from a network, as CSV or Excel')}
      close={close}
      footer={
        look ? (
          <>
            <Button kind="plain" onClick={() => (setFile(null), setLook(null), setWrong(null))}>{t('Other file')}</Button>
            <Button kind="main" busy={busy} disabled={!ready || reading} onClick={() => void save()}>{ready ? tn(fresh, 'Save {n} number', 'Save {n} numbers', { n: num(fresh) }) : t('Save')}</Button>
          </>
        ) : undefined
      }
    >
      {look ? (
        <div className={cx('stack loose', reading && 'is-old')}>
          {wrong && <Alert tone="red" title={wrong.message} />}
          <Mapping look={look} accounts={accounts} only={!!campaign} change={(next) => setWish({ ...look.settings, ...next })} />
        </div>
      ) : (
        <div className="stack loose">
          {wrong && <Alert tone="red" title={wrong.message} />}
          <DropZone className="an-drop" accept=".csv,.tsv,.txt,.xlsx" multiple={false} onFiles={choose} label={t('Choose a file')}>
            <Icon name="upload" />
            {file && reading ? <strong>{t('Reading {name}…', { name: file.name })}</strong> : !phone && <strong>{t('Drop a file here')}</strong>}
          </DropZone>
          {!campaign && <Segmented value={about} onChange={setAbout} label={t('What the file is about')} options={[{ value: 'accounts', label: t('Accounts and posts') }, { value: 'ads', label: t('Ads') }]} />}
          <ul className="an-places">
            {about === 'accounts'
              ? PLACES.filter((p) => accounts.some((a) => p.platforms.includes(a.platform as Platform))).map((p) => <From key={p.text} icons={p.platforms} text={t(p.text)} />)
              : AD_NETWORKS.map((network) => <From key={network} icons={AD_ICONS[network]} text={t(ADS[network].hint)} />)}
          </ul>
          {about === 'accounts' ? (
            <Template accounts={accounts} account={account} />
          ) : (
            <>
              {code && <p className="soft an-tip">{t('Put the code of our campaign in its name there, for example {code}. Then its rows find it by themselves.', { code })}</p>}
              <div className="an-template">
                <div>
                  <strong>{t('No export at hand?')}</strong>
                  <small>{t('Type what the ads manager shows for one day.')}</small>
                </div>
                <Button small icon="edit" onClick={onType}>{t('Type numbers')}</Button>
              </div>
            </>
          )}
        </div>
      )}
    </Dialog>
  )
}

const From = ({ icons, text }: { icons: Platform[]; text: string }) => (
  <li>
    <span className="row">{icons.length ? icons.map((x) => <PlatformIcon key={x} platform={x} />) : <Icon name="search" />}</span>
    {text}
  </li>
)

function Template({ accounts, account }: { accounts: Account[]; account?: string }) {
  const at = useAt()
  const options = accountOptions(accounts)
  const [id, setId] = useState(account ?? options[0]?.value ?? '')
  const [kind, setKind] = useState<'days' | 'posts'>('days')
  return (
    <div className="an-template">
      <div>
        <strong>{t('No export at hand?')}</strong>
        <small>{t('Download a table with the right columns, fill it in and choose it above.')}</small>
      </div>
      <Select small aria-label={t('Account')} value={id} onChange={setId} options={options} />
      <Segmented value={kind} onChange={setKind} label={t('Rows')} options={[{ value: 'days', label: t('By day') }, { value: 'posts', label: t('By post') }]} />
      <Button small icon="download" disabled={!id} onClick={() => saveFrom(at(`/analytics/template?account=${id}&kind=${kind}&lang=${lang()}`))}>{t('Download table')}</Button>
    </div>
  )
}

const UNITS: { value: TimeUnit; label: string }[] = [{ value: 's', label: 'Seconds' }, { value: 'min', label: 'Minutes' }, { value: 'h', label: 'Hours' }, { value: 'ms', label: 'Milliseconds' }]

/** What the columns of a file about ads can say besides numbers. */
const AD_ROLES: { value: Role; label: string }[] = [{ value: 'day', label: 'Day' }, { value: 'start', label: 'First day' }, { value: 'end', label: 'Last day' }, { value: 'campaign', label: 'Name of the campaign' }, { value: 'adset', label: 'Name of the ad set' }, { value: 'ad', label: 'Name of the ad' }, { value: 'currency', label: 'Currency' }]

/** Whose numbers would go: 'Kenal.csv, what Putri typed in for 22 Dec'. */
function olderOnes(older: ImportPreview['older']): string {
  const names = [...new Set(older.map((o) => (o.typed ? t('what {name} typed in for {day}', { name: whoIs(o.by), day: plainDay(o.day!) }) : o.name)))]
  return names.length > 3 ? t('{names} and {n} more', { names: names.slice(0, 3).join(', '), n: names.length - 3 }) : names.join(', ')
}

/** `only`: somebody came for the ads of a campaign, so the file is about nothing else. */
function Mapping({ look, accounts, only, change }: { look: ImportPreview; accounts: Account[]; only: boolean; change: (next: Partial<ImportSettings>) => void }) {
  const s = look.settings
  const ads = s.kind === 'ads'
  const [more, setMore] = useState(look.unsure.includes('order'))
  const [touched, setTouched] = useState<number[]>([])
  const [every, setEvery] = useState(false)
  const allowed: MetricKey[] = ads ? AD_KEYS : s.kind === 'days' ? [...ACCOUNT_KEYS, 'ctr'] : POST_KEYS
  const roles: Option[] = [
    { value: 'skip', label: t('Leave out') },
    ...(ads
      ? AD_ROLES.map((role) => ({ value: role.value, label: t(role.label) }))
      : [
          ...(s.kind === 'days' ? [{ value: 'day', label: t('Day') }] : [{ value: 'link', label: t('Link of the post') }, { value: 'id', label: t('Number of the post') }, { value: 'title', label: t('Text of the post') }, { value: 'posted', label: t('Went live on') }, { value: 'day', label: t('Counted on') }]),
          { value: 'account', label: t('Account name') },
        ]),
    ...GROUPS.flatMap((g) => g.keys.filter((k) => allowed.includes(k)).map((k) => ({ value: k as string, label: t(METRICS[k].label), group: t(g.label) }))),
  ]
  const c = look.counts
  const used = look.columns.filter((x) => isMetric(x.role) && x.samples.length)
  // An export can have thirty columns. The ones that nobody needs are one tap away.
  const extra = look.columns.filter((x) => (x.role === 'skip' || !x.samples.length) && !touched.includes(x.index))
  const short = !every && extra.length > 3 && extra.length < look.columns.length
  const replaces = c.replaced > 0 && tn(c.replaced, '{n} number replaces an older one: {names}.', '{n} numbers replace older ones: {names}.', { n: num(c.replaced), names: olderOnes(look.older) })
  return (
    <>
      <div className="an-file">
        <Icon name="pages" />
        <div className="grow">
          <strong className="clip">{look.file.name}</strong>
          <small>{tn(c.rows, '{n} row', '{n} rows', { n: num(c.rows) })}{look.span && ` · ${look.span.from === look.span.to ? t('counted on {day}', { day: plainDay(look.span.from) }) : `${plainDay(look.span.from)} – ${plainDay(look.span.to)}`}`}</small>
        </div>
      </div>
      <div className="an-form is-three">
        {ads ? (
          <Select label={t('Where the ads ran')} value={s.network} onChange={(network) => change({ network: network as AdNetwork })} empty={s.network ? undefined : t('Choose a network')} options={networkOptions} wrong={s.network ? null : t('Whose ads are these?')} />
        ) : (
          <Select label={t('Account')} value={s.accountId} onChange={(accountId) => change({ accountId })} empty={s.accountId ? undefined : t('Choose an account')} options={accountOptions(accounts)} wrong={s.accountId ? null : t('Whose numbers are these?')} />
        )}
        {!only && <Select label={t('Each row is')} value={s.kind} onChange={(kind) => change({ kind: kind as 'days', roles: undefined, header: undefined })} options={[...(accounts.length ? [{ value: 'days', label: t('One day of the account') }, { value: 'posts', label: t('One post') }] : []), { value: 'ads', label: t('One day of an ad') }]} />}
        {look.file.sheets.length > 1 && <Select label={t('Sheet')} value={s.sheet} onChange={(sheet) => change({ sheet, roles: undefined, header: undefined })} options={look.file.sheets.map((x) => ({ value: x, label: x }))} />}
      </div>
      {look.unsure.includes('span') && <Alert tone="amber" title={t('This report needs one row for each day')}>{s.network ? t(ADS[s.network].hint) : undefined}</Alert>}
      {ads && s.network && replaces && <Alert title={replaces}>{t('One file has to hold all {network} of these days. A second one is not added to it, it takes its place.', { network: ADS[s.network].name })}</Alert>}
      {look.ads && !!look.ads.groups.length && <OurCampaigns {...look.ads} choose={(key, id) => change({ chosen: { ...s.chosen, [key]: id } })} />}
      <div className="stack tight">
        <span className="an-label">{t('Columns')}</span>
        <ul className="an-columns">
          {(short ? look.columns.filter((x) => !extra.includes(x)) : look.columns).map((column) => (
            <li key={column.index} className={column.role === 'skip' ? 'is-out' : undefined}>
              <div>
                <strong className="clip">{column.name || t('Column {n}', { n: column.index + 1 })}</strong>
                <small className="clip">{column.samples.filter(Boolean).slice(0, 3).join(' · ') || t('empty')}</small>
              </div>
              <Select small aria-label={t('Meaning of {name}', { name: column.name || String(column.index + 1) })} value={column.role} onChange={(role) => (setTouched([...touched, column.index]), change({ roles: { ...s.roles, [column.index]: role as Role } }))} options={roles} />
              {s.units[column.index] && <Select small aria-label={t('Unit of time')} value={s.units[column.index]} onChange={(unit) => change({ units: { ...s.units, [column.index]: unit as TimeUnit } })} options={UNITS.map((u) => ({ value: u.value, label: t(u.label) }))} />}
            </li>
          ))}
        </ul>
        {short && <div className="row"><Button small kind="plain" icon="down" onClick={() => setEvery(true)}>{t('{n} more columns are empty or left out', { n: extra.length })}</Button></div>}
        {look.unsure.includes('columns') && <Alert tone="amber" title={s.kind !== 'posts' ? t('Say which column has the day and which ones have numbers.') : t('Say which column has the link or the text of the post, and which ones have numbers.')} />}
      </div>
      <div className="row"><Button small kind="plain" icon={more ? 'up' : 'down'} onClick={() => setMore(!more)}>{t('Dates and numbers in this file')}</Button></div>
      {more && (
        <div className="an-form is-three">
          <Select label={t('Dates look like')} value={s.order} onChange={(order) => change({ order: order as ImportSettings['order'] })} hint={look.unsure.includes('order') ? t('Please check. The file does not make this clear.') : undefined} options={[{ value: 'dmy', label: t('Day first: 31/12/2026') }, { value: 'mdy', label: t('Month first: 12/31/2026') }, { value: 'ymd', label: t('Year first: 2026-12-31') }]} />
          {!ads && <Select label={t('Clock of the file')} value={s.zone} onChange={(zone) => change({ zone: zone as ImportSettings['zone'] })} options={[{ value: 'Asia/Jakarta', label: t('Jakarta') }, { value: 'America/Los_Angeles', label: t('California (Meta, YouTube)') }, { value: 'UTC', label: t('World time (TikTok)') }]} />}
          <Select label={t('Decimals')} value={s.decimal} onChange={(decimal) => change({ decimal: decimal as ImportSettings['decimal'] })} options={[{ value: '', label: t('Work it out') }, { value: ',', label: '1.234,5' }, { value: '.', label: '1,234.5' }]} />
          {s.kind === 'posts' && <DayField label={t('Counted on')} value={s.asOf} max={today()} onChange={(day) => day && change({ asOf: day })} hint={t('The day on which you made the file.')} />}
        </div>
      )}
      {!!used.length && !!look.rows.length && (
        <div className="stack tight">
          <span className="an-label">{ads ? t('Added up by day and campaign') : t('First rows')}</span>
          <TableWrap>
            <table className="table an-look">
              <thead>
                <tr>
                  <th>{s.kind === 'posts' ? t('Post') : t('Day')}</th>
                  {ads && <th>{t('Campaign')}</th>}
                  {used.map((x) => <th key={x.index} className="num">{t(METRICS[x.role as MetricKey].label)}</th>)}
                </tr>
              </thead>
              <tbody>
                {look.rows.slice(0, 5).map((row) => (
                  <tr key={row.line + row.label} className={row.problem ? 'is-off' : undefined}>
                    <td>
                      <span className="clip">{s.kind !== 'posts' && row.day ? plainDay(row.day, true) : row.label || MISSING_ROW}</span>
                      {row.problem && <small className="t-amber">{t(row.problem)}</small>}
                    </td>
                    {ads && <td><span className="clip">{row.label}</span></td>}
                    {used.map((x) => <td key={x.index} className="num">{say(row.values[x.role as MetricKey], METRICS[x.role as MetricKey].unit)}</td>)}
                  </tr>
                ))}
              </tbody>
            </table>
          </TableWrap>
        </div>
      )}
      <div className="stack tight an-said">
        {!ads && replaces && <p className="soft">{replaces}</p>}
        {c.same > 0 && <p className="faint">{tn(c.same, '{n} number is already here with the same value.', '{n} numbers are already here with the same value.', { n: num(c.same) })}</p>}
        {c.twice > 0 && <p className="t-amber">{tn(c.twice, '{n} row is in the file twice. The last one counts.', '{n} rows are in the file twice. The last ones count.', { n: num(c.twice) })}</p>}
        {look.problems.slice(0, 6).map((p) => (
          <p key={p.text + JSON.stringify(p.vars ?? {})} className="t-amber">
            {t(p.text, p.vars)} {p.n > 1 && <span className="faint">{t('{n} times', { n: num(p.n) })}</span>}
          </p>
        ))}
        {!!look.ads?.totals && <p className="faint">{tn(look.ads.totals, '{n} row is the sum of the others, so it is left out.', '{n} rows are sums of the others, so they are left out.', { n: num(look.ads.totals) })}</p>}
        {ads && <p className="faint">{t('Reach is left out, because people cannot be added up. What the ads cost comes from Executive.')}</p>}
      </div>
    </>
  )
}
const MISSING_ROW = '–'

/** The campaigns as the ad account calls them, each with ours next to it. What no code and no name answered stands first. */
function OurCampaigns({ groups, campaigns, choose }: { groups: AdGroup[]; campaigns: AdCampaign[]; choose: (key: string, id: string) => void }) {
  const [all, setAll] = useState(false)
  const options = campaigns.map((c): Option => ({ value: c.id, label: codeAndName(c), group: c.archived ? t('Archived') : undefined }))
  const shown = all || groups.length <= 6 ? groups : groups.slice(0, 5)
  const how = { code: t('found by its code'), name: t('found by its name'), person: '', '': t('not found by code or name') }
  return (
    <div className="stack tight">
      <span className="an-label">{t('Our campaign for each one in the file')}</span>
      <ul className="an-columns is-campaigns">
        {shown.map((g) => (
          <li key={g.key} className={g.by && !g.campaignId ? 'is-out' : undefined}>
            <div>
              <strong className="clip" title={g.name}>{g.name || t('The whole file')}</strong>
              <small className={g.by ? undefined : 't-amber'}>{[tn(g.rows, '{n} row', '{n} rows', { n: num(g.rows) }), how[g.by]].filter(Boolean).join(', ')}</small>
            </div>
            <Select small aria-label={t('Our campaign for {name}', { name: g.name || t('The whole file') })} value={g.campaignId} onChange={(id) => choose(g.key, id)} empty={t('Leave out')} options={options} />
          </li>
        ))}
      </ul>
      {shown.length < groups.length && <div className="row"><Button small kind="plain" icon="down" onClick={() => setAll(true)}>{t('Show all {n}', { n: num(groups.length) })}</Button></div>}
    </div>
  )
}

/* ---- Numbers typed by hand ---- */

const TYPED_ACCOUNT: MetricKey[] = ['followers', 'views', 'reach', 'interactions', 'likes', 'comments', 'shares', 'saves', 'clicks', 'profile_visits', 'follows', 'unfollows', 'watch_ms']
const TYPED_POST: MetricKey[] = ['views', 'reach', 'likes', 'comments', 'shares', 'saves', 'clicks', 'watch_ms', 'plays', 'retention']

/** For everything that a network only shows in its app. Empty fields stay unknown; they are never saved as zero. */
export function TypeDialog({ accounts = [], campaigns = [], post, campaign, close }: { accounts?: Account[]; campaigns?: Campaign[]; post?: { id: string; title: string; platform: string; born: Day }; campaign?: Campaign; close: () => void }) {
  const at = useAt()
  const after = useAfter()
  const undo = useUndo()
  const usable = accountOptions(accounts)
  const [id, setId] = useState(campaign?.id ?? usable[0]?.value ?? campaigns[0]?.id ?? '')
  const ads = !post && [campaign, ...campaigns].some((c) => c?.id === id)
  const [network, setNetwork] = useState<AdNetwork | ''>('')
  const [day, setDay] = useState<Day>(post ? today() : addDays(today(), -1))
  const [texts, setTexts] = useState<Record<string, string>>({})
  const platform = post?.platform ?? accounts.find((a) => a.id === id)?.platform ?? ''
  const known = REPORTED[platform] ?? []
  const keys = ads ? AD_KEYS : (post ? TYPED_POST : TYPED_ACCOUNT).filter((k) => known.includes(k) || (post && k === 'reach') || (platform === 'youtube' && k === 'retention'))
  const read = (key: MetricKey): number | null | undefined => {
    const text = (texts[key] ?? '').trim()
    if (!text) return undefined
    const n = METRICS[key].unit === 'number' ? readNumber(text) : readNumber(text.replace('%', ''), ',')
    if (n === null || n < 0) return null
    if (key === 'est_orders') return Math.round(n * 100) / 100
    return key === 'watch_ms' ? Math.round(n * 3600_000) : METRICS[key].unit === 'percent' ? n / 100 : Math.round(n)
  }
  const values = Object.fromEntries(keys.map((k) => [k, read(k)]).filter(([, v]) => v !== undefined))
  const bad = Object.values(values).some((v) => v === null)
  const [save, busy] = useAction(async () => {
    const result = await make<{ run: number; saved: number; kept: MetricKey[]; platform: string }>(at('/analytics/numbers'), { ...(post ? { postId: post.id } : ads ? { campaignId: id, network } : { accountId: id }), day, values })
    after()
    toast(tn(result.saved, '{n} number saved', '{n} numbers saved'), {
      note: result.kept.length ? t('{platform} reported these itself, so they stay: {names}', { platform: result.platform, names: result.kept.map((k) => t(METRICS[k].label)).join(', ') }) : undefined,
      action: { label: t('Undo'), run: () => void undo({ id: result.run, typed: true }) },
    })
    close()
  }, toastError)
  return (
    <Dialog
      className="is-long"
      title={t('Type numbers')}
      note={post ? post.title : campaign ? codeAndName(campaign) : t('Read them from the app of the network. Leave a field empty when you do not know it.')}
      close={close}
      footer={
        <>
          <Button kind="plain" onClick={close}>{t('Cancel')}</Button>
          <Button kind="main" busy={busy} disabled={bad || !Object.keys(values).length || (!post && !id) || (ads && !network)} onClick={() => void save()}>{t('Save')}</Button>
        </>
      }
    >
      <div className="stack">
        {!post && !campaign && (
          <Select
            label={campaigns.length ? t('Whose numbers') : t('Account')}
            value={id}
            onChange={setId}
            options={campaigns.length ? [...usable.map((o) => ({ ...o, group: t('Accounts') })), ...campaigns.map((c) => ({ value: c.id, label: codeAndName(c), group: t('Ads of a campaign') }))] : usable}
          />
        )}
        <div className="an-form">
          {ads && <Select label={t('Where the ads ran')} value={network} onChange={(next) => setNetwork(next as AdNetwork)} empty={network ? undefined : t('Choose a network')} options={networkOptions} hint={t('All its ads there on this day, added up')} />}
          <DayField label={post ? t('Total until') : t('Day')} value={day} min={post?.born} max={today()} onChange={(next) => next && setDay(next)} />
          {keys.map((k) => METRICS[k].unit === 'idr' ? (
            <MoneyField key={k} label={t(METRICS[k].label)} value={values[k] ?? null} onChange={(amount) => setTexts({ ...texts, [k]: amount === null ? '' : String(amount) })} />
          ) : (
            <TextField key={k} label={k === 'watch_ms' ? t('Watch time in hours') : METRICS[k].unit === 'percent' ? t('{name} in %', { name: t(METRICS[k].label) }) : t(METRICS[k].label)} mono inputMode="decimal" value={texts[k] ?? ''} onChange={(text) => setTexts({ ...texts, [k]: text })} wrong={values[k] === null ? t('This is not a number.') : null} />
          ))}
        </div>
      </div>
    </Dialog>
  )
}

/* ---- Where the numbers come from ---- */

type Source = { accountId: string; platform: Platform; handle: string; via: 'network' | 'buffer' | ''; state: 'off' | 'waiting' | 'running' | 'ok' | 'part' | 'failed'; note: string; vars: { platform: string }; at: number | null; nextAt: number | null; posts: boolean; account: boolean }
type Import = { id: number; typed: boolean; name: string; at: number; platform: string | null; handle: string | null; ads: AdNetwork | null; left: number; values?: number; replaced?: number; from?: Day; to?: Day; by?: Stamp; undone?: number }

/** `onImport` gets the account that the file is about, or 'ads'. */
export function SourcesSheet({ report, close, onImport, onType }: { report: Report; close: () => void; onImport: (target?: string) => void; onType: () => void }) {
  const at = useAt()
  const go = useGo()
  const can = useCan()
  const after = useAfter()
  const undo = useUndo()
  const sources = useApi<Source[]>(at('/analytics/sources'))
  const files = useApi<Import[]>(at('/analytics/imports'))
  const connected = sources.data?.some((s) => s.state !== 'off')
  // The page looks for changes every 20 seconds. Whoever pressed the button is watching the list now, so it looks more often for a while.
  const [looks, setLooks] = useState(0)
  useEffect(() => {
    if (!looks) return
    const timer = setTimeout(() => void sources.reload().finally(() => setLooks(looks - 1)), 2000)
    return () => clearTimeout(timer)
  }, [looks])
  const [read, busy] = useAction(async () => {
    const { asked } = await send<{ asked: number }>('POST', at('/analytics/read'))
    after()
    setLooks(10)
    toast(tn(asked, 'Reading {n} account. New numbers show by themselves.', 'Reading {n} accounts. New numbers show by themselves.'))
  }, toastError)
  return (
    <Sheet title={t('Where the numbers come from')} close={close} footer={can('create') ? <><Button icon="upload" onClick={() => onImport()}>{t('Import numbers')}</Button><Button icon="edit" onClick={onType}>{t('Type numbers')}</Button></> : undefined}>
      <div className="stack loose">
        <Ready of={sources} wait={<div className="stack tight">{[0, 1, 2].map((i) => <Bone key={i} height={64} borderRadius={20} />)}</div>}>
          {(list) => (
            <div className="stack tight">
              {list.map((s) => {
                const a = report.accounts.find((x) => x.id === s.accountId)
                return (
                  <div key={s.accountId} className="setting an-source">
                    <PlatformIcon platform={s.platform} size={18} />
                    <div>
                      <strong className="clip">{s.handle}</strong>
                      <small className={cx(s.state === 'failed' && 't-amber')}>{stateOf(s, a)}</small>
                    </div>
                    {s.state === 'off' && (can('manage') ? <Button small to={go('/connections')}>{t('Connect')}</Button> : can('create') ? <Button small onClick={() => onImport(s.accountId)}>{t('Import')}</Button> : null)}
                    {s.state === 'failed' && can('manage') && <Button small to={go('/connections')}>{t('Check')}</Button>}
                  </div>
                )
              })}
              {connected && can('create') && (
                <div className="row">
                  <Button small kind="plain" icon="refresh" busy={busy} onClick={() => void read()}>{t('Read now')}</Button>
                </div>
              )}
            </div>
          )}
        </Ready>
        <div className="setting an-ads">
          <Icon name="campaigns" size={18} />
          <div>
            <strong>{t('Results of ads')}</strong>
            <small>{t('From a file of the ads manager, or typed. They stay with the campaign.')}</small>
          </div>
          {can('create') && <Button small onClick={() => onImport('ads')}>{t('Import')}</Button>}
        </div>
        <div className="stack tight">
          <span className="an-label">{t('Files and typed numbers')}</span>
          {files.data?.length ? (
            <ul className="an-files">
              {files.data.map((one) => (
                <li key={one.id}>
                  <Icon name={one.typed ? 'edit' : 'pages'} />
                  <div className="grow">
                    <strong className="clip">{one.typed ? `${one.name || t('The whole account')}, ${plainDay(one.to!)}` : one.name}</strong>
                    <small>
                      {one.ads ? `${ADS[one.ads].name} · ` : one.platform && one.handle ? `${platformName(one.platform)} ${one.handle} · ` : ''}
                      {one.undone ? t('undone') : tn(one.values ?? one.left, '{n} number', '{n} numbers', { n: num(one.values ?? one.left) })}
                      {one.by ? ` · ${one.typed ? t('typed in by {name}', { name: whoIs(one.by) }) : whoIs(one.by)}` : ''} · {ago(one.at)}
                    </small>
                  </div>
                  {!one.undone && one.left > 0 && can('create') && <Button small kind="plain" onClick={() => void undo(one)}>{t('Undo')}</Button>}
                </li>
              ))}
            </ul>
          ) : (
            <Empty small icon="pages" title={t('Nothing yet')} />
          )}
        </div>
      </div>
    </Sheet>
  )
}

function stateOf(s: Source, a: ReportAccount | undefined): string {
  const last = a?.newest ? t('Numbers until {day}', { day: plainDay(a.newest) }) : t('No numbers yet')
  if (s.state === 'off') return `${t('Not connected')} · ${last}`
  if (s.state === 'waiting') return `${t('The first reading comes soon')} · ${last}`
  if (s.state === 'running') return t('Reading now…')
  if (s.state === 'failed') return t(s.note || 'The last reading did not work.', s.vars)
  return `${last} · ${s.at ? t('read {when}', { when: ago(s.at) }) : ''}${s.via === 'buffer' ? ` · ${t('through Buffer, posts only')}` : ''}`
}
