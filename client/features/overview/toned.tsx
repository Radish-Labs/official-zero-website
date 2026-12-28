import type { ReactNode } from 'react'

/** A value with its change underneath, inside a table cell. */
export const Toned = ({ children }: { children: ReactNode }) => <span className="tg-cell">{children}</span>
