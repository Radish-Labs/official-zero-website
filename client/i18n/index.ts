import { shell } from './shell.ts'
import { analytics } from './analytics.ts'

/** Each part of the dashboard has its own file, so that two people never edit the same one. */
export const indonesian: Record<string, string> = Object.assign({}, shell, analytics)
