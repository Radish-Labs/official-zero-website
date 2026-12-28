import type { ReactNode } from 'react'

/**
 * Outside services other than Buffer: YouTube and Facebook for lives, Executive for ads, the websites. Each part of the dashboard
 * adds its own entry here. `render` gives one or more rows with the class "setting", so they stand under each other like the row
 * of Buffer. `title` is an English sentence that is also its translation key.
 */
export type Service = { id: string; title: string; render: () => ReactNode }

export const SERVICES: Service[] = []
