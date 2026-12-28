import './calendar.css'
import type { PlaceProps } from '../../app/app.tsx'
import { usePhone } from '../../ui/overlay.tsx'
import { Desk } from './desk.tsx'
import { Phone } from './phone.tsx'
import { useCalendar } from './use-calendar.tsx'

/** The heart of the dashboard: what goes out when, and what waits for a decision. */
export default function Place(_: PlaceProps) {
  const phone = usePhone()
  const calendar = useCalendar()
  return phone ? <Phone calendar={calendar} /> : <Desk calendar={calendar} />
}
