// Entry point for Hostinger and for `npm start`. CommonJS on purpose: the host loads it with require().
const http = require('node:http')

const ready = import('./dist/server.mjs').then((app) => app.start())
ready.catch((error) => console.error('Startup check failed:', error.message))

const server = http.createServer({ maxHeaderSize: 16384, requestTimeout: 110000, headersTimeout: 15000 }, async (req, res) => {
  try {
    const { handle } = await ready
    await handle(req, res)
  } catch {
    if (!res.headersSent) res.writeHead(503, { 'Cache-Control': 'no-store', 'Content-Type': 'text/plain; charset=utf-8' })
    res.end('The marketing dashboard could not start. Check the server log.')
  }
})
server.listen(process.env.PORT || 3000, '0.0.0.0')

// Every update ends this process while the next one takes over. The running job, and then the answers that waited for it, get a few seconds.
process.once('SIGTERM', async () => {
  const answered = new Promise((done) => server.close(done))
  await ready.then((app) => app.stop()).catch(() => {})
  setTimeout(() => process.exit(), 1000)
  await answered
  process.exit()
})
