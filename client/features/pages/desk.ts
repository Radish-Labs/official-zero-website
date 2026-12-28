import { createContext, useContext } from 'react'
import type { BrandId } from '../../../shared/brands.ts'
import type { PageChoices, PageIssue, PageKind, PageMedia } from '../../../shared/pages.ts'

/** What every form in the editor needs to know about the page around it. */
export type DeskValue = {
  id: string
  brand: BrandId
  kind: PageKind
  media: PageMedia
  /** Loads the addresses of pictures that were just chosen, so that the preview can show them. */
  learn: (assetIds: string[]) => Promise<void>
  choices: PageChoices | undefined
  issues: PageIssue[]
}
export const DeskContext = createContext<DeskValue | null>(null)
export const useDesk = () => {
  const desk = useContext(DeskContext)
  if (!desk) throw new Error('No editor')
  return desk
}
