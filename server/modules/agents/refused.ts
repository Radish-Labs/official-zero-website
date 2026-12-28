import type { IncomingMessage } from 'node:http'
import type { App } from '../../core/app.ts'
import { Reply } from '../../core/http.ts'

/** Heading, what happened, what to do, and the button. This page has both languages itself, because the browser's texts are not loaded here. */
const WORDS = {
  later: {
    en: ['The app could not be checked', 'We could not reach the maker of this app. Nothing was allowed.', 'Try again in a minute, from the app.', 'Open the dashboard'],
    id: ['Aplikasi belum bisa diperiksa', 'Kami tidak bisa menghubungi pembuat aplikasi ini. Tidak ada yang diizinkan.', 'Coba lagi sebentar lagi, dari aplikasinya.', 'Buka dasbor'],
  },
  never: {
    en: ['This app cannot be connected', 'This request does not come from Claude, ChatGPT or an app on this computer, or its return address is wrong. Nothing was allowed.', 'Do you want to connect Claude or ChatGPT? The steps are in Settings → Claude & ChatGPT.', 'Open the dashboard'],
    id: ['Aplikasi ini tidak dapat dihubungkan', 'Permintaan ini tidak berasal dari Claude, ChatGPT, atau aplikasi di komputer ini, atau alamat kembalinya salah. Tidak ada yang diizinkan.', 'Ingin menghubungkan Claude atau ChatGPT? Langkahnya ada di Pengaturan → Claude & ChatGPT.', 'Buka dasbor'],
  },
}

/**
 * Shown when an app asks for access with an address that is not Claude's, ChatGPT's or this computer's. The person may not be signed in, so
 * this is a page of its own, without scripts, in the language of the browser. It never sends anybody back to the app.
 */
export function refusedPage(app: App, req: IncomingMessage, code: string): Reply {
  const lang = /^\s*(id|in)\b/i.test(String(req.headers['accept-language'] ?? '')) ? 'id' : 'en'
  const later = code === 'temporarily_unavailable'
  const [heading, what, help, go] = WORDS[later ? 'later' : 'never'][lang]
  const html = `<!doctype html><html lang="${lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>${heading}</title><style>
:root{color-scheme:dark light}body{margin:0;min-height:100svh;display:grid;place-items:center;padding:24px;background:#141414;color:#ededed;font:14px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif;text-align:center}
main{max-width:400px}h1{margin:0 0 12px;font-size:22px;line-height:1.25;letter-spacing:-.02em}p{margin:0 0 14px;color:#a8a8a8;text-wrap:balance}
a{display:inline-block;margin-top:10px;padding:12px 22px;border-radius:999px;background:#ededed;color:#141414;font-weight:600;text-decoration:none}
@media (prefers-color-scheme:light){body{background:#f2f2f2;color:#161616}p{color:#525252}a{background:#161616;color:#f2f2f2}}
</style></head><body><main><h1>${heading}</h1><p>${what}</p><p>${help}</p><a href="${app.config.origin}/">${go}</a></main></body></html>`
  return new Reply(html, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Frame-Options': 'DENY', 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'" }, later ? 503 : 400)
}
