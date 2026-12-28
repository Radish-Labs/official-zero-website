import type { SVGProps } from 'react'
import { PLATFORMS, type Platform } from '../../shared/platforms.ts'

/**
 * The line icons of Store Ops, plus more in the same hand: 24 × 24, 2px strokes, round ends, few details.
 * Import other shapes from lucide-react, which draws the same way, and give them the class "ic".
 */
const paths = {
  overview: 'M5 4h5v7H5zM14 4h5v4h-5zM14 12h5v8h-5zM5 15h5v5H5z',
  calendar: 'M7 5h10a3 3 0 0 1 3 3v9a3 3 0 0 1-3 3H7a3 3 0 0 1-3-3V8a3 3 0 0 1 3-3zM4 10h16M8.5 3v4M15.5 3v4',
  library: 'M7 7h10a3 3 0 0 1 3 3v7a3 3 0 0 1-3 3H7a3 3 0 0 1-3-3v-7a3 3 0 0 1 3-3zM7 4h10M4.6 18.4l4-4a2 2 0 0 1 2.8 0l5.4 5.4M15.5 12h.01',
  campaigns: 'M4 10v4a1 1 0 0 0 1 1h2l9 4.5v-15L7 9H5a1 1 0 0 0-1 1zM7.5 15l1.2 4.5h2M19 9.5a3.5 3.5 0 0 1 0 5',
  pages: 'M7 4h7l5 5v8a3 3 0 0 1-3 3H7a3 3 0 0 1-3-3V7a3 3 0 0 1 3-3zM14 4v5h5M8 13h7M8 16.5h4',
  live: 'M12 13.5a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3zM8.5 15.5a5 5 0 0 1 0-7M15.5 8.5a5 5 0 0 1 0 7M5.6 18.4a9 9 0 0 1 0-12.8M18.4 5.6a9 9 0 0 1 0 12.8',
  analytics: 'M4 4v13a3 3 0 0 0 3 3h13M8 14l3.5-4 3 2.5L19 7',
  profit: 'M12 20a8 8 0 1 0 0-16 8 8 0 0 0 0 16zM14.8 9.3c-.5-.8-1.5-1.3-2.8-1.3-1.7 0-2.9.8-2.9 2s1.1 1.7 2.9 2 2.9.8 2.9 2-1.2 2-2.9 2c-1.4 0-2.4-.5-2.9-1.4M12 6.5V8M12 16v1.5',
  connections: 'M10 14l4-4M8.5 11.5 7 13a3 3 0 0 0 4.2 4.2l1.5-1.5M15.5 12.5 17 11a3 3 0 0 0-4.2-4.2l-1.5 1.5',
  settings:
    'M10.6 3.6a2.8 2.8 0 0 1 2.8 0l5 2.9a2.8 2.8 0 0 1 1.4 2.4v5.8a2.8 2.8 0 0 1-1.4 2.4l-5 2.9a2.8 2.8 0 0 1-2.8 0l-5-2.9a2.8 2.8 0 0 1-1.4-2.4V8.9a2.8 2.8 0 0 1 1.4-2.4zM14.5 12a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0z',
  menu: 'M6.5 4.5h2a2 2 0 0 1 2 2v2a2 2 0 0 1-2 2h-2a2 2 0 0 1-2-2v-2a2 2 0 0 1 2-2zM15.5 4.5h2a2 2 0 0 1 2 2v2a2 2 0 0 1-2 2h-2a2 2 0 0 1-2-2v-2a2 2 0 0 1 2-2zM6.5 13.5h2a2 2 0 0 1 2 2v2a2 2 0 0 1-2 2h-2a2 2 0 0 1-2-2v-2a2 2 0 0 1 2-2zM15.5 13.5h2a2 2 0 0 1 2 2v2a2 2 0 0 1-2 2h-2a2 2 0 0 1-2-2v-2a2 2 0 0 1 2-2z',
  team: 'M9 11.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zM2.5 20a6.5 6.5 0 0 1 13 0M16 4.5a3.5 3.5 0 0 1 0 7M18 14a6.5 6.5 0 0 1 3.5 6',
  person: 'M12 11.5a3.8 3.8 0 1 0 0-7.6 3.8 3.8 0 0 0 0 7.6zM5 20a7 7 0 0 1 14 0',
  globe: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM3.5 12h17M12 3c2.4 2.6 3.6 5.6 3.6 9s-1.2 6.4-3.6 9c-2.4-2.6-3.6-5.6-3.6-9S9.6 5.6 12 3z',
  moon: 'M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z',
  sun: 'M16 12a4 4 0 1 1-8 0 4 4 0 0 1 8 0zM12 2.5v2M12 19.5v2M4.6 4.6 6 6M18 18l1.4 1.4M2.5 12h2M19.5 12h2M4.6 19.4 6 18M18 6l1.4-1.4',
  logout: 'M14 4h4a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-4M10 16l-4-4 4-4M6 12h10',
  lock: 'M8 11V8a4 4 0 0 1 8 0v3M7.5 11h9a2.5 2.5 0 0 1 2.5 2.5v4a2.5 2.5 0 0 1-2.5 2.5h-9A2.5 2.5 0 0 1 5 17.5v-4A2.5 2.5 0 0 1 7.5 11zM12 14.5v2',
  key: 'M14.5 13.5a4.5 4.5 0 1 0-4.2-2.9L4 17v3h3l1-1v-2h2v-2h2l.8-.8c.5.2 1.1.3 1.7.3zM15.5 8.5h.01',
  close: 'M6 6l12 12M18 6 6 18',
  back: 'm15 18-6-6 6-6',
  next: 'm9 18 6-6-6-6',
  up: 'm6 15 6-6 6 6',
  down: 'm6 9 6 6 6-6',
  plus: 'M12 5v14M5 12h14',
  minus: 'M5 12h14',
  check: 'm5 12.5 4.5 4.5L19 7.5',
  search: 'M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM20 20l-4-4',
  filter: 'M4 7h16M7 12h10M10 17h4',
  more: 'M5.5 12h.01M12 12h.01M18.5 12h.01',
  clock: 'M20 12a8 8 0 1 1-16 0 8 8 0 0 1 16 0zM12 8v4l2.5 1.5',
  refresh: 'M19 12a7 7 0 1 1-2-4.9M19 5v3.5h-3.5',
  undo: 'M9 15l-4-4 4-4M5 11h9a4 4 0 0 1 0 8h-2',
  edit: 'M5 19h3.2L18.6 8.6a2 2 0 0 0 0-2.8l-.4-.4a2 2 0 0 0-2.8 0L5 15.8zM13.5 7.3l3.2 3.2',
  trash: 'M5 7h14M10 11v5M14 11v5M6.5 7l.7 10.6A2.5 2.5 0 0 0 9.7 20h4.6a2.5 2.5 0 0 0 2.5-2.4L17.5 7M9.5 7V5.5A1.5 1.5 0 0 1 11 4h2a1.5 1.5 0 0 1 1.5 1.5V7',
  copy: 'M10 8.5h7.5A1.5 1.5 0 0 1 19 10v8.5a1.5 1.5 0 0 1-1.5 1.5H10a1.5 1.5 0 0 1-1.5-1.5V10A1.5 1.5 0 0 1 10 8.5zM5.5 15.5A1.5 1.5 0 0 1 5 14.4V5.5A1.5 1.5 0 0 1 6.5 4H14a1.5 1.5 0 0 1 1.4 1',
  link: 'M10 14l4-4M8.5 11.5 7 13a3 3 0 0 0 4.2 4.2l1.5-1.5M15.5 12.5 17 11a3 3 0 0 0-4.2-4.2l-1.5 1.5',
  open: 'M11 5H7a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-4M14 4h6v6M20 4l-8.5 8.5',
  upload: 'M12 15V5M8 8.5 12 4.5l4 4M5 15v2a3 3 0 0 0 3 3h8a3 3 0 0 0 3-3v-2',
  download: 'M12 5v10M8 11.5l4 4 4-4M5 15v2a3 3 0 0 0 3 3h8a3 3 0 0 0 3-3v-2',
  image: 'M7 5h10a3 3 0 0 1 3 3v8a3 3 0 0 1-3 3H7a3 3 0 0 1-3-3V8a3 3 0 0 1 3-3zM4.6 17.6l4-4a2 2 0 0 1 2.8 0l5.2 5.2M15.5 9.5h.01',
  video: 'M6 6h7a3 3 0 0 1 3 3v6a3 3 0 0 1-3 3H6a3 3 0 0 1-3-3V9a3 3 0 0 1 3-3zM16 10.5l5-2.5v8l-5-2.5',
  play: 'M8 5.5v13l10.5-6.5z',
  pause: 'M8.5 6v12M15.5 6v12',
  sound: 'M4 10v4h3l4.5 4V6L7 10zM15.5 9.5a3.5 3.5 0 0 1 0 5M18 7a7 7 0 0 1 0 10',
  mute: 'M4 10v4h3l4.5 4V6L7 10zM16 10l4 4M20 10l-4 4',
  slides: 'M9 5h9a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H9a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2zM4 8v10a3 3 0 0 0 3 3h10',
  phone: 'M8 3h8a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2zM11 18h2',
  computer: 'M6 5h12a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2zM9 20h6M12 16v4',
  zoom: 'M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM20 20l-4-4M11 8.5v5M8.5 11h5',
  hold: 'M20 12a8 8 0 1 1-16 0 8 8 0 0 1 16 0zM10 9.5v5M14 9.5v5',
  send: 'M20 4 10.5 13.5M20 4l-6 16-3.5-6.5L4 10z',
  comment: 'M5 5h14a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-7l-4.5 3.5V17H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2z',
  heart: 'M12 19.5 5 12.6a4.3 4.3 0 0 1 0-6.1 4.3 4.3 0 0 1 6.1 0l.9.9.9-.9a4.3 4.3 0 0 1 6.1 0 4.3 4.3 0 0 1 0 6.1z',
  save: 'M7 4h10a1 1 0 0 1 1 1v15l-6-4-6 4V5a1 1 0 0 1 1-1z',
  share: 'M20 5 10 14M20 5l-5.5 15L10 14 4 9.5z',
  eye: 'M3 12s3.2-6 9-6 9 6 9 6-3.2 6-9 6-9-6-9-6zM14.5 12a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0z',
  info: 'M20 12a8 8 0 1 1-16 0 8 8 0 0 1 16 0zM12 11.5V16M12 8.5h.01',
  alert: 'M10.3 5.2 3.7 16.5A2 2 0 0 0 5.4 19.5h13.2a2 2 0 0 0 1.7-3L13.7 5.2a2 2 0 0 0-3.4 0zM12 10v3.5M12 16.5h.01',
  bot: 'M8 8h8a3 3 0 0 1 3 3v5a3 3 0 0 1-3 3H8a3 3 0 0 1-3-3v-5a3 3 0 0 1 3-3zM12 8V4.5M9.5 13v1M14.5 13v1M2.5 13v2M21.5 13v2',
  history: 'M5 12a7 7 0 1 0 2-4.9M5 5v3.5h3.5M12 8.5V12l2.5 1.5',
  receipt: 'M6 4h12v16l-3-2-3 2-3-2-3 2zM9 9h6M9 13h4',
  bag: 'M6 8h12l-1 11a1.5 1.5 0 0 1-1.5 1.4h-7A1.5 1.5 0 0 1 7 19zM9 8V7a3 3 0 0 1 6 0v1',
  package: 'M12 4 20 8l-8 4-8-4zM4 12l8 4 8-4M4 16l8 4 8-4',
  wallet: 'M6 6h11a2 2 0 0 1 2 2v1M6 6a2 2 0 0 0-2 2v8a3 3 0 0 0 3 3h11a2 2 0 0 0 2-2v-6a2 2 0 0 0-2-2H6a2 2 0 0 1-2-2M16 14h.01',
  target: 'M20 12a8 8 0 1 1-16 0 8 8 0 0 1 16 0zM16 12a4 4 0 1 1-8 0 4 4 0 0 1 8 0zM12 12h.01',
  cursor: 'M6 4.5 18.5 11l-5.6 1.9L11 18.5z',
  formula: 'M17 5h-4a3 3 0 0 0-3 2.5L8 18.5M7 11h7M14.5 14l5 5M19.5 14l-5 5',
  pin: 'M12 20.5s-6.5-5.4-6.5-10.5a6.5 6.5 0 0 1 13 0c0 5.1-6.5 10.5-6.5 10.5zM14.5 10a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0z',
  tag: 'M4.5 11.2V6.5a2 2 0 0 1 2-2h4.7a2 2 0 0 1 1.4.6l6.8 6.8a2 2 0 0 1 0 2.8l-4.7 4.7a2 2 0 0 1-2.8 0l-6.8-6.8a2 2 0 0 1-.6-1.4zM8.5 8.5h.01',
  qr: 'M5 5h5v5H5zM14 5h5v5h-5zM5 14h5v5H5zM14 14h2v2h-2zM19 14v2M17 19h2M14 19h.01',
  grip: 'M9 6h.01M15 6h.01M9 12h.01M15 12h.01M9 18h.01M15 18h.01',
  list: 'M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01',
  grid: 'M5 5h6v6H5zM13 5h6v6h-6zM5 13h6v6H5zM13 13h6v6h-6z',
  text: 'M5 6h14M5 12h14M5 18h8',
  star: 'M12 4.5l2.3 4.7 5.2.7-3.8 3.6.9 5.1L12 16.2l-4.6 2.4.9-5.1-3.8-3.6 5.2-.7z',
  bell: 'M6.5 16.5V11a5.5 5.5 0 0 1 11 0v5.5l1.5 1.5H5zM10.5 20.5h3',
  cloud: 'M8 18.5a4.5 4.5 0 0 1-.6-9 5.5 5.5 0 0 1 10.5 1.8A3.7 3.7 0 0 1 17.5 18.5z',
  plug: 'M9 4v4M15 4v4M7 8h10v3a5 5 0 0 1-10 0zM12 16v4',
  shield: 'M12 4l7 2.5v5c0 4.2-2.9 7.3-7 8.5-4.1-1.2-7-4.3-7-8.5v-5zM9 12l2.2 2.2L15 10.5',
  expand: 'M9 4H5a1 1 0 0 0-1 1v4M15 4h4a1 1 0 0 1 1 1v4M9 20H5a1 1 0 0 1-1-1v-4M15 20h4a1 1 0 0 0 1-1v-4',
  shrink: 'M9 4v4a1 1 0 0 1-1 1H4M15 4v4a1 1 0 0 0 1 1h4M9 20v-4a1 1 0 0 0-1-1H4M15 20v-4a1 1 0 0 1 1-1h4',
  repeat: 'M7 7h9a3 3 0 0 1 3 3v1M16 4l3 3-3 3M17 17H8a3 3 0 0 1-3-3v-1M8 20l-3-3 3-3',
  whatsapp: 'M4.5 19.5l1.2-3.9a8 8 0 1 1 3 2.9zM9.3 8.7c-.4 2.7 3.3 6.3 6 6l.6-1.5-2-1.1-.9.8c-.9-.4-1.7-1.2-2.1-2.1l.8-.9-1.1-2z',
} as const

export type IconName = keyof typeof paths

export function Icon({ name, size, ...rest }: { name: IconName; size?: number } & Omit<SVGProps<SVGSVGElement>, 'name'>) {
  return (
    <svg viewBox="0 0 24 24" className="ic" aria-hidden="true" {...(size ? { style: { width: size, height: size } } : {})} {...rest}>
      <path d={paths[name]} />
    </svg>
  )
}

/** The panel icon of the sidebar. Its arrow turns around when the sidebar is narrow. */
export const PanelIcon = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <rect x="4" y="5" width="16" height="14" rx="3.5" />
    <path d="M9.5 5v14" />
    <path className="chev" d="M16 10l-2 2 2 2" />
  </svg>
)

/** Simple single-colour marks for the platforms. They always come with the name or the account beside them. */
const glyphs: Record<Platform, React.ReactNode> = {
  instagram: (
    <g fill="none" stroke="currentColor" strokeWidth="2">
      <rect x="4" y="4" width="16" height="16" rx="5" />
      <circle cx="12" cy="12" r="3.7" />
      <path d="M16.6 7.4h.01" strokeWidth="2.6" strokeLinecap="round" />
    </g>
  ),
  tiktok: <path fill="currentColor" d="M13 3h3.1c.3 2.4 1.7 3.9 4 4.1v3.1c-1.5 0-2.8-.4-4-1.2v6.1c0 3.6-2.6 6-5.8 6S4.6 18.5 4.6 15.5c0-3.3 2.8-5.9 6.4-5.5v3.2c-1.8-.3-3.2.8-3.2 2.3 0 1.4 1.1 2.5 2.6 2.5s2.6-1.1 2.6-2.9z" />,
  facebook: <path fill="currentColor" d="M13.7 21v-7.6h2.6l.5-3.2h-3.1V8.1c0-.9.4-1.7 1.8-1.7h1.5V3.6c-.4-.1-1.3-.2-2.3-.2-2.6 0-4.3 1.6-4.3 4.4v2.4H7.5v3.2h2.9V21z" />,
  youtube: <path fill="currentColor" fillRule="evenodd" d="M6.5 5.5h11A3.5 3.5 0 0 1 21 9v6a3.5 3.5 0 0 1-3.5 3.5h-11A3.5 3.5 0 0 1 3 15V9a3.5 3.5 0 0 1 3.5-3.5zM10 9v6l5.2-3z" />,
  threads: (
    <path
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      d="M18.8 8.5C18.1 5.6 15.9 4 12.5 4 8 4 5.5 7 5.5 12s2.5 8 7 8c3.7 0 6.2-1.9 6.2-4.7 0-2.6-2.3-4-5.3-4-2.7 0-4.4 1.1-4.4 2.9 0 1.5 1.2 2.5 3 2.5 2.4 0 3.7-1.6 3.7-4.3 0-2.6-1.3-4-3.5-4-1.5 0-2.5.5-3.2 1.6"
    />
  ),
  x: <path fill="currentColor" d="M4 4h4.9l3.9 5.4L17.5 4h2.2l-5.9 6.8L20.5 20h-4.9l-4.3-5.9L6.2 20H4l6.3-7.3zm3.1 1.7 9.3 12.6h1.3L8.5 5.7z" />,
  linkedin: <path fill="currentColor" d="M5.9 4.1a1.9 1.9 0 1 1 0 3.8 1.9 1.9 0 0 1 0-3.8zM4.3 9.5h3.2V20H4.3zM9.8 9.5h3v1.4c.5-.9 1.6-1.7 3.2-1.7 3 0 3.7 1.9 3.7 4.6V20h-3.2v-5.6c0-1.4-.2-2.6-1.7-2.6s-1.8 1.2-1.8 2.5V20H9.8z" />,
  shopee: (
    <g fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M5 8h14l-1 10.5a1.7 1.7 0 0 1-1.7 1.5H7.7A1.7 1.7 0 0 1 6 18.5zM8.7 8a3.3 3.3 0 0 1 6.6 0" />
      <path d="M14.2 11.8c-.5-.6-1.2-.9-2.2-.9-1.3 0-2.2.6-2.2 1.5 0 1 .9 1.3 2.2 1.6s2.3.7 2.3 1.7-1 1.6-2.3 1.6c-1 0-1.9-.4-2.4-1.1" strokeWidth="1.7" />
    </g>
  ),
}
/** The mark of a network. `named` is for places where no word beside it says which one it is: a screen reader then hears its name. */
export function PlatformIcon({ platform, size = 15, named }: { platform: Platform; size?: number; named?: boolean }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} style={{ flex: 'none' }} {...(named ? { role: 'img', 'aria-label': PLATFORMS[platform].name } : { 'aria-hidden': true })}>
      {glyphs[platform]}
    </svg>
  )
}
