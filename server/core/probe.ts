import { closeSync, openSync, readSync, statSync } from 'node:fs'

/** What a media file really is, read from its own bytes. The name and the type that the sender gives are never trusted. */
export type Probe = {
  kind: 'image' | 'video' | 'document'
  mime: string
  ext: string
  width: number | null
  height: number | null
  durationMs: number | null
  /** 'avc1', 'hvc1', 'vp09', … A film without one has no picture that anybody could play. */
  codec: string | null
  audio: boolean | null
}

/** How phones and some browsers keep photos: in the boxes of a film, but it is none. The sequences belong to them. */
const PHONE_PHOTOS = new Set(['heic', 'heix', 'heim', 'heis', 'hevc', 'hevx', 'hevm', 'hevs', 'mif1', 'msf1', 'avif', 'avis'])

/** What the first twelve bytes say that a file is. */
export function sortOf(head: Buffer): 'png' | 'jpg' | 'gif' | 'webp' | 'heic' | 'pdf' | 'film' | null {
  const type = head.toString('latin1', 0, 12)
  if (type.startsWith('\x89PNG\r\n\x1a\n')) return 'png'
  if (head[0] === 0xff && head[1] === 0xd8) return 'jpg'
  if (/^GIF8[79]a/.test(type)) return 'gif'
  if (type.startsWith('RIFF') && type.slice(8) === 'WEBP') return 'webp'
  if (type.startsWith('%PDF-')) return 'pdf'
  if (type.slice(4, 8) === 'ftyp') return PHONE_PHOTOS.has(type.slice(8)) ? 'heic' : 'film'
  return null
}

export function probe(file: string): Probe | null {
  const fd = openSync(file, 'r')
  try {
    const size = statSync(file).size
    const head = read(fd, 0, Math.min(size, 65_536))
    if (head.length < 12) return null
    const sort = sortOf(head)
    // A file that was cut off before its size has none, and then it is damaged.
    if (sort === 'png') return head.length < 24 ? image('image/png', 'png', null, null) : image('image/png', 'png', head.readUInt32BE(16), head.readUInt32BE(20))
    if (sort === 'jpg') {
      const box = jpegSize(fd, size)
      return image('image/jpeg', 'jpg', box?.[0] ?? null, box?.[1] ?? null)
    }
    if (sort === 'gif') return image('image/gif', 'gif', head.readUInt16LE(6), head.readUInt16LE(8))
    if (sort === 'webp') {
      const box = webpSize(head)
      return image('image/webp', 'webp', box?.[0] ?? null, box?.[1] ?? null)
    }
    if (sort === 'heic') return image('image/heic', 'heic', null, null)
    if (sort === 'pdf') return { kind: 'document', mime: 'application/pdf', ext: 'pdf', width: null, height: null, durationMs: null, codec: null, audio: null }
    if (sort === 'film') return movie(fd, size, head.toString('latin1', 8, 12))
    return null
  } finally {
    closeSync(fd)
  }
}

const image = (mime: string, ext: string, width: number | null, height: number | null): Probe => ({ kind: 'image', mime, ext, width, height, durationMs: null, codec: null, audio: null })

function read(fd: number, at: number, length: number): Buffer {
  const out = Buffer.alloc(length)
  return out.subarray(0, readSync(fd, out, 0, length, at))
}

function jpegSize(fd: number, size: number): [number, number] | null {
  let at = 2
  for (let i = 0; i < 400 && at + 9 < size; i++) {
    const part = read(fd, at, 9)
    if (part[0] !== 0xff) return null
    const mark = part[1]
    if (mark === 0xff) {
      at++
      continue
    }
    if (mark >= 0xc0 && mark <= 0xcf && mark !== 0xc4 && mark !== 0xc8 && mark !== 0xcc) return [part.readUInt16BE(7), part.readUInt16BE(5)]
    at += 2 + part.readUInt16BE(2)
  }
  return null
}

function webpSize(head: Buffer): [number, number] | null {
  if (head.length < 30) return null
  const form = head.toString('latin1', 12, 16)
  if (form === 'VP8X') return [1 + head.readUIntLE(24, 3), 1 + head.readUIntLE(27, 3)]
  if (form === 'VP8 ') return [head.readUInt16LE(26) & 0x3fff, head.readUInt16LE(28) & 0x3fff]
  if (form === 'VP8L') {
    const bits = head.readUInt32LE(21)
    return [1 + (bits & 0x3fff), 1 + ((bits >> 14) & 0x3fff)]
  }
  return null
}

/**
 * Finds the moov box and reads length, size and codec from it. Works wherever the box sits in the file. It often stands in front, and then
 * a film that was cut off looks whole. Only its pictures end behind the end of the file, so these are looked at too.
 */
function movie(fd: number, size: number, brand: string): Probe {
  const quick = brand.startsWith('qt')
  const out: Probe = { kind: 'video', mime: quick ? 'video/quicktime' : 'video/mp4', ext: quick ? 'mov' : 'mp4', width: null, height: null, durationMs: null, codec: null, audio: false }
  let at = 0
  for (let i = 0; i < 20_000 && at + 8 <= size; i++) {
    const head = read(fd, at, 16)
    let length = head.readUInt32BE(0)
    const type = head.toString('latin1', 4, 8)
    if (length === 1 && head.length >= 16) length = Number(head.readBigUInt64BE(8))
    if (length === 0) length = size - at
    if (length < 8) break
    if (type === 'moov' && length < 64_000_000) moov(read(fd, at + 8, length - 8), out)
    if (type === 'mdat' && at + length > size) return { ...out, codec: null }
    at += length
  }
  return out
}

function* boxes(data: Buffer): Generator<[string, Buffer]> {
  let at = 0
  while (at + 8 <= data.length) {
    let length = data.readUInt32BE(at)
    let start = at + 8
    if (length === 1 && at + 16 <= data.length) {
      length = Number(data.readBigUInt64BE(at + 8))
      start = at + 16
    }
    if (length === 0) length = data.length - at
    if (length < 8 || at + length > data.length) return
    yield [data.toString('latin1', at + 4, at + 8), data.subarray(start, at + length)]
    at += length
  }
}

function moov(data: Buffer, out: Probe) {
  for (const [type, body] of boxes(data)) {
    const long = body[0] === 1
    if (type === 'mvhd' && body.length >= (long ? 32 : 20)) {
      const scale = body.readUInt32BE(long ? 20 : 12)
      const length = long ? Number(body.readBigUInt64BE(24)) : body.readUInt32BE(16)
      // Programs that record in pieces do not know the length when they write this, and leave a zero.
      if (scale && length) out.durationMs = Math.round((length / scale) * 1000)
    }
    if (type !== 'trak') continue
    let handler = ''
    let box: [number, number] | null = null
    let codec = ''
    for (const [name, part] of boxes(body)) {
      if (name === 'tkhd') {
        const base = part[0] === 1 ? 88 : 76
        if (part.length >= base + 8) {
          const [w, h] = [part.readUInt32BE(base) / 65536, part.readUInt32BE(base + 4) / 65536]
          // A phone video lies on its side and carries a quarter turn in its matrix.
          const turn = part.readInt32BE(part[0] === 1 ? 52 : 40) === 0 && part.readInt32BE(part[0] === 1 ? 56 : 44) !== 0
          box = turn ? [Math.round(h), Math.round(w)] : [Math.round(w), Math.round(h)]
        }
      }
      if (name === 'mdia')
        for (const [inner, content] of boxes(part)) {
          if (inner === 'hdlr') handler = content.toString('latin1', 8, 12)
          if (inner === 'minf')
            for (const [k, v] of boxes(content))
              if (k === 'stbl') for (const [k2, v2] of boxes(v)) if (k2 === 'stsd' && v2.length >= 16) codec = v2.toString('latin1', 12, 16)
        }
    }
    if (handler === 'vide') out.codec = codec || null
    if (handler === 'vide' && box?.[0]) [out.width, out.height] = box
    if (handler === 'soun') out.audio = true
  }
}
