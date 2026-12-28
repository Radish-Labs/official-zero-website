// SQLite in the browser, with the part of node:sqlite that the dashboard uses.
import init from '@sqlite.org/sqlite-wasm'
import { existsSync, writeFileSync } from './fs.mjs'

let sqlite
/** Has to be ready before the first database is opened. */
export async function loadSqlite(binary) {
  sqlite = await init({
    print: () => {},
    printErr: () => {},
    instantiateWasm: (imports, done) => {
      void WebAssembly.instantiate(binary, imports).then(({ instance, module }) => done(instance, module))
      return {}
    },
  })
}

/** Two connections to one file see the same data. */
const known = new Map()

export class DatabaseSync {
  constructor(path) {
    this.db = known.get(path) ?? new sqlite.oo1.DB(':memory:', 'c')
    if (path === ':memory:') return
    known.set(path, this.db)
    // As with the real one there is a file from now on. The stand-in for Executive looks for it before it reads the campaigns.
    if (!existsSync(path)) writeFileSync(path, '')
  }
  exec(sql) {
    const { capi } = sqlite
    if (capi.sqlite3_exec(this.db.pointer, sql, 0, 0, 0)) throw this.wrong()
  }
  prepare(sql) {
    // The nightly copy of the database has nowhere to go in here.
    const copy = sql.match(/^VACUUM INTO '(.+)'$/)
    if (copy) return { run: () => (writeFileSync(copy[1], 'copy'), { changes: 0, lastInsertRowid: 0 }) }
    return new StatementSync(this, sql)
  }
  close() {}
  wrong() {
    const { capi } = sqlite
    return Object.assign(new Error(capi.sqlite3_errmsg(this.db.pointer)), { code: 'ERR_SQLITE_ERROR', errcode: capi.sqlite3_extended_errcode(this.db.pointer) })
  }
}

class StatementSync {
  constructor(home, sql) {
    this.home = home
    this.it = home.db.prepare(sql)
    this.at = this.it.pointer
    this.names = null
  }
  start(values) {
    const { capi } = sqlite
    capi.sqlite3_reset(this.at)
    capi.sqlite3_clear_bindings(this.at)
    values.forEach((value, i) => {
      // Node sends every number as a decimal number, and the column decides what it becomes. Doing the same keeps every result the same.
      if (typeof value === 'number') capi.sqlite3_bind_double(this.at, i + 1, value)
      else if (value === null) capi.sqlite3_bind_null(this.at, i + 1)
      else if (typeof value === 'string' || typeof value === 'bigint' || value instanceof Uint8Array) this.it.bind(i + 1, value)
      else throw new TypeError(`Provided value cannot be bound to SQLite parameter ${i + 1}.`)
    })
  }
  step() {
    const { capi } = sqlite
    const code = capi.sqlite3_step(this.at)
    if (code === capi.SQLITE_ROW) return true
    if (code === capi.SQLITE_DONE) return false
    throw this.home.wrong()
  }
  row() {
    const { capi } = sqlite
    this.names ??= Array.from({ length: capi.sqlite3_column_count(this.at) }, (_, i) => capi.sqlite3_column_name(this.at, i))
    const row = {}
    this.names.forEach((name, i) => {
      const type = capi.sqlite3_column_type(this.at, i)
      row[name] = type === capi.SQLITE_NULL ? null : type === capi.SQLITE_TEXT ? capi.sqlite3_column_text(this.at, i) : type === capi.SQLITE_BLOB ? this.it.getBlob(i) : capi.sqlite3_column_double(this.at, i)
    })
    return row
  }
  end() {
    sqlite.capi.sqlite3_reset(this.at)
  }
  get(...values) {
    this.start(values)
    try {
      return this.step() ? this.row() : undefined
    } finally {
      this.end()
    }
  }
  all(...values) {
    this.start(values)
    const rows = []
    try {
      while (this.step()) rows.push(this.row())
      return rows
    } finally {
      this.end()
    }
  }
  run(...values) {
    this.start(values)
    try {
      while (this.step());
      return { changes: sqlite.capi.sqlite3_changes(this.home.db.pointer), lastInsertRowid: Number(sqlite.capi.sqlite3_last_insert_rowid(this.home.db.pointer)) }
    } finally {
      this.end()
    }
  }
}
