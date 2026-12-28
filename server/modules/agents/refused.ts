import type { IncomingMessage } from 'node:http'
import type { App } from '../../core/app.ts'
import { Reply } from '../../core/http.ts'

/**
 * Shown when an app asks for access with an address that is not Claude's, ChatGPT's or this computer's. The person may not be signed in, so
 * this is a page of its own, without scripts, in the language of the browser. It never sends anybody back to the app.
 */
export function refusedPage(app: App, req: IncomingMessage, code: string): Reply {
  const id = /^\s*(id|in)\b/i.test(String(req.headers['accept-language'] ?? ''))
  const later = code === 'temporarily_unavailable'
  const words = later
    ? id
      ? { title: 'Aplikasi belum bisa diperiksa', note: 'Kami tidak bisa menghubungi pembuat aplikasi ini. Tidak ada yang diizinkan.', help: 'Coba lagi sebentar lagi, dari aplikasinya.', go: 'Buka dasbor' }
      : { title: 'The app could not be checked', note: 'We could not reach the maker of this app. Nothing was allowed.', help: 'Try again in a minute, from the app.', go: 'Open the dashboard' }
    : id
    ? { title: 'Aplikasi ini tidak dapat dihubungkan', note: 'Permintaan ini tidak berasal dari Claude, ChatGPT, atau aplikasi di komputer ini, atau alamat kembalinya salah. Tidak ada yang diizinkan.', help: 'Ingin menghubungkan Claude atau ChatGPT? Langkahnya ada di Pengaturan → Claude & ChatGPT.', go: 'Buka dasbor' }
    : { title: 'This app cannot be connected', note: 'This request does not come from Claude, ChatGPT or an app on this computer, or its return address is wrong. Nothing was allowed.', help: 'Do you want to connect Claude or ChatGPT? The steps are in Settings → Claude & ChatGPT.', go: 'Open the dashboard' }
  const html = `<!doctype html><html lang="${id ? 'id' : 'en'}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>${words.title}</title><style>
:root{color-scheme:dark light}body{margin:0;min-height:100svh;display:grid;place-items:center;padding:24px;background:#141414;color:#ededed;font:14px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif;text-align:center}
main{max-width:400px}h1{margin:0 0 12px;font-size:22px;line-height:1.25;letter-spacing:-.02em}p{margin:0 0 14px;color:#a8a8a8;text-wrap:balance}
a{display:inline-block;margin-top:10px;padding:12px 22px;border-radius:999px;background:#ededed;color:#141414;font-weight:600;text-decoration:none}
@media (prefers-color-scheme:light){body{background:#f2f2f2;color:#161616}p{color:#525252}a{background:#161616;color:#f2f2f2}}
</style></head><body><main><h1>${words.title}</h1><p>${words.note}</p><p>${words.help}</p><a href="${app.config.origin}/">${words.go}</a></main></body></html>`
  return new Reply(html, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Frame-Options': 'DENY', 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'" }, later ? 503 : 400)
}
