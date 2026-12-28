// The files of the dashboard, kept in memory. Only the functions that the dashboard uses.
import { Readable, Writable } from './stream.mjs'

const files = new Map()
const folders = new Set(['/'])
const open = new Map()
let next = 10

const clean = (path) => (String(path).replace(/^file:\/\//, '').replace(/\/+/g, '/').replace(/(.)\/$/, '$1') || '/').replace(/^(?!\/)/, '/app/')
const above = (path) => path.replace(/\/[^/]*$/, '') || '/'
const problem = (code, what, path) => Object.assign(new Error(`${code}: ${what} '${path}'`), { code, path })
const bytes = (data, encoding) => (typeof data === 'string' ? Buffer.from(data, encoding) : Buffer.from(data.buffer ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength) : data))
const read = (path) => {
  const file = files.get(clean(path))
  if (!file) throw problem('ENOENT', 'no such file or directory, open', path)
  return file
}
const write = (path, data) => {
  const at = clean(path)
  if (!folders.has(above(at))) throw problem('ENOENT', 'no such file or directory, open', path)
  files.set(at, { data, mtimeMs: Date.now() })
}

export const existsSync = (path) => files.has(clean(path)) || folders.has(clean(path))
export function statSync(path, { throwIfNoEntry = true } = {}) {
  const at = clean(path)
  const file = files.get(at)
  if (!file && !folders.has(at)) {
    if (!throwIfNoEntry) return undefined
    throw problem('ENOENT', 'no such file or directory, stat', path)
  }
  return { size: file?.data.length ?? 0, mtimeMs: file?.mtimeMs ?? 0, mode: 0o600, isFile: () => !!file, isDirectory: () => !file }
}
export function mkdirSync(path) {
  let at = clean(path)
  while (!folders.has(at)) {
    folders.add(at)
    at = above(at)
  }
}
export function readdirSync(path) {
  const at = clean(path)
  if (!folders.has(at)) throw problem('ENOENT', 'no such file or directory, scandir', path)
  return [...files.keys(), ...folders].filter((one) => one !== at && above(one) === at).map((one) => one.slice(at.length).replace(/^\//, '')).sort()
}
export function readFileSync(path, options) {
  const { data } = read(path)
  const encoding = typeof options === 'string' ? options : options?.encoding
  return encoding ? data.toString(encoding) : Buffer.from(data)
}
export function writeFileSync(path, data, options = {}) {
  if (options.flag === 'wx' && files.has(clean(path))) throw problem('EEXIST', 'file already exists, open', path)
  write(path, bytes(data, typeof options === 'string' ? options : options.encoding))
}
export const appendFileSync = (path, data) => write(path, files.has(clean(path)) ? Buffer.concat([read(path).data, bytes(data)]) : bytes(data))
export const copyFileSync = (from, to) => write(to, read(from).data)
export function renameSync(from, to) {
  write(to, read(from).data)
  files.delete(clean(from))
}
export function rmSync(path, { recursive = false, force = false } = {}) {
  const at = clean(path)
  if (!existsSync(at) && !force) throw problem('ENOENT', 'no such file or directory, rm', path)
  files.delete(at)
  if (recursive) for (const kept of [files, folders]) for (const one of kept.keys()) if (one === at || one.startsWith(at + '/')) kept.delete(one)
}
export const unlinkSync = (path) => rmSync(path)
export const realpathSync = clean
export function openSync(path) {
  open.set(next, { file: read(path), at: 0 })
  return next++
}
export const closeSync = (fd) => void open.delete(fd)
export function readSync(fd, target, offset = 0, length = target.length - offset, position = null) {
  const handle = open.get(fd)
  const from = position ?? handle.at
  const part = handle.file.data.subarray(from, from + length)
  target.set(part, offset)
  if (position === null) handle.at += part.length
  return part.length
}
export function createReadStream(path, { start = 0, end = Infinity } = {}) {
  let data
  return new Readable({
    read() {
      try {
        data ??= read(path).data.subarray(start, end + 1)
        this.push(data)
        this.push(null)
      } catch (error) {
        this.destroy(error)
      }
    },
  })
}
export function createWriteStream(path) {
  const parts = []
  return new Writable({
    write(part, _, done) {
      parts.push(Buffer.from(part))
      done()
    },
    final(done) {
      write(path, Buffer.concat(parts))
      done()
    },
  })
}
export const promises = {
  async open(path) {
    const fd = openSync(path)
    return {
      stat: async () => ({ size: open.get(fd).file.data.length }),
      read: async (target, offset, length, position) => ({ bytesRead: readSync(fd, target, offset, length, position), buffer: target }),
      close: async () => closeSync(fd),
    }
  },
  readFile: async (path, options) => readFileSync(path, options),
  writeFile: async (path, data, options) => writeFileSync(path, data, options),
}
export default { existsSync, statSync, mkdirSync, readdirSync, readFileSync, writeFileSync, appendFileSync, copyFileSync, renameSync, rmSync, unlinkSync, realpathSync, openSync, closeSync, readSync, createReadStream, createWriteStream, promises }
