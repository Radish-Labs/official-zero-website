/**
 * What a piece of work carries along with it. A page has no way to follow work through its waiting, so everything that runs at the same
 * time shares the newest one. The server only uses it to recognise a change that is sent again after a lost connection, and inside a page
 * no connection gets lost.
 */
export class AsyncLocalStorage {
  #now
  run(store, work, ...rest) {
    const before = this.#now
    this.#now = store
    const back = () => { if (this.#now === store) this.#now = before }
    let out
    try { out = work(...rest) } catch (error) { back(); throw error }
    if (typeof out?.then !== 'function') return back(), out
    return Promise.resolve(out).finally(back)
  }
  getStore() { return this.#now }
}
