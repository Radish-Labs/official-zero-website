import { useEffect, useRef, useState, type RefObject } from 'react'
import { tn } from '../app/i18n.ts'
import { layerOpen } from './overlay.tsx'
import { toast } from './toast.tsx'

export const holdsFiles = ({ dataTransfer }: { dataTransfer: DataTransfer | null }) => !!dataTransfer?.types.includes('Files')

/** The files that somebody let go of or pasted. A folder among them cannot be sent, so it is called by its name, and the others go on. */
export function filesOf(data: DataTransfer): File[] {
  const folders: string[] = []
  const files = [...data.items].flatMap((item) => {
    const file = item.kind === 'file' && item.getAsFile()
    if (file && item.webkitGetAsEntry?.()?.isDirectory) folders.push(file.name)
    else if (file) return file
    return []
  })
  if (folders.length) toast(tn(folders.length, '“{name}” is a folder. Drop the files inside it instead.', '{n} of these are folders. Drop the files inside them instead.', { name: folders[0] }), { tone: 'error' })
  return files
}

/**
 * Takes files that somebody brings from the computer and drops anywhere on the page. It tells what `placeOf` says about the spot under
 * the pointer while they are above the page, for a hint, and null when nobody holds any. A dialog on top takes its own files: it says
 * with `part`, which is something inside it, that it is the one.
 */
export function useDropAnywhere(active: boolean, onFiles: (files: File[], place: string) => void, placeOf: (under: Element) => string = () => '', part?: RefObject<Element | null>): string | null {
  const [over, setOver] = useState<string | null>(null)
  const latest = useRef({ onFiles, placeOf })
  latest.current = { onFiles, placeOf }
  useEffect(() => {
    if (!active) return
    let timer: ReturnType<typeof setTimeout>
    const carries = (event: DragEvent) => holdsFiles(event) && !layerOpen(part?.current)
    // A message can lie over the day that somebody aims at, and nobody means the message.
    const place = ({ clientX, clientY }: DragEvent) => latest.current.placeOf(document.elementsFromPoint(clientX, clientY).find((one) => !one.closest('.toasts')) ?? document.body)
    const moving = (event: DragEvent) => {
      if (!carries(event)) return
      event.preventDefault()
      event.dataTransfer!.dropEffect = 'copy'
      setOver(place(event))
      clearTimeout(timer)
      // Some browsers tell only three times a second that files are still above the page.
      timer = setTimeout(() => setOver(null), 800)
    }
    const gone = (event: DragEvent) => event.relatedTarget === null && setOver(null)
    const drop = (event: DragEvent) => {
      if (!carries(event)) return
      event.preventDefault()
      clearTimeout(timer)
      setOver(null)
      const files = filesOf(event.dataTransfer!)
      if (files.length) latest.current.onFiles(files, place(event))
    }
    addEventListener('dragover', moving)
    addEventListener('dragleave', gone)
    addEventListener('drop', drop)
    return () => {
      clearTimeout(timer)
      removeEventListener('dragover', moving)
      removeEventListener('dragleave', gone)
      removeEventListener('drop', drop)
    }
  }, [active])
  return over
}

/** A file that falls beside everything that takes files would make the browser leave the dashboard and show the file. Here it does nothing. */
export function keepPage() {
  for (const kind of ['dragover', 'drop'] as const)
    addEventListener(kind, (event) => {
      if (event.defaultPrevented || !holdsFiles(event)) return
      event.preventDefault()
      event.dataTransfer!.dropEffect = 'none'
    })
}
