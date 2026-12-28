import type { PlaceProps } from '../../app/app.tsx'
import { List } from './list.tsx'
import { One } from './one.tsx'
import './campaigns.css'

export default function Place({ rest }: PlaceProps) {
  return rest[0] ? <One key={rest[0]} id={rest[0]} /> : <List />
}
