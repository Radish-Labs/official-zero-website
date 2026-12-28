// What the server expects to find everywhere. esbuild puts these two names into every file that uses them.
import { Buffer as Plain } from 'buffer'

const process = {
  env: {},
  argv: [],
  platform: 'browser',
  version: 'v22.0.0',
  versions: {},
  browser: true,
  cwd: () => '/app',
  umask: () => 0,
  on: () => process,
  once: () => process,
  off: () => process,
  emitWarning: (text) => console.warn(text),
  nextTick: (work, ...rest) => queueMicrotask(() => work(...rest)),
}

// The package knows base64 but not base64url, which the server uses for every secret.
const isUrl = (encoding) => typeof encoding === 'string' && encoding.toLowerCase() === 'base64url'
const { from, byteLength, isEncoding } = Plain
const { toString } = Plain.prototype
Plain.from = (value, encoding, length) => from(value, isUrl(encoding) ? 'base64' : encoding, length)
Plain.byteLength = (value, encoding) => byteLength(value, isUrl(encoding) ? 'base64' : encoding)
Plain.isEncoding = (encoding) => isUrl(encoding) || isEncoding(encoding)
Plain.prototype.toString = function (encoding, start, end) {
  if (!isUrl(encoding)) return toString.call(this, encoding, start, end)
  return toString.call(this, 'base64', start, end).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

globalThis.process ??= process
globalThis.Buffer ??= Plain
export { process, Plain as Buffer }
