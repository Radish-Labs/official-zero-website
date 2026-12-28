# Working on this code

Read `docs/CONTRACTS.md` for how the four code bases talk to each other. This page is about this repository.

## Run it

```bash
npm install          # also builds
npm run demo         # everything offline with invented data, http://localhost:4300, password demo-marketing
npm run check        # types
npm test             # unit tests (tests/unit/*.test.ts, node:test)
npm run preview      # the demo as one file, dist/preview.html
```

**How one file can hold a server.** `dev/in-page/` bundles the page, the server, the stand-ins and the demo data for the browser. Node's own parts are replaced by small ones in `dev/in-page/node/` (files in memory, SQLite as WebAssembly, `http` without a network), and `network.mjs` answers every request inside the page; nothing can leave it. These packages belong to the preview alone, so they have their own `package.json` there. When the server starts to use a new part of Node, the build names the missing piece.

## Where things are

| | |
|---|---|
| `shared/` | rules and words that the server and the page both use: `posts.ts`, `platforms.ts`, `metrics.ts`, `formula.ts`, `time.ts` (Jakarta), `money.ts` (rupiah), `access.ts`, `schema.ts` |
| `server/core/` | config, SQLite, HTTP, sessions, jobs, permissions. Rarely changes |
| `server/modules/<part>/` | `index.ts` (`install(app)`), `service.ts` (what it does), `routes.ts` (for the browser), `tools.ts` (for Claude and ChatGPT), `facade.ts` (what other parts may call) |
| `client/app/`, `client/ui/`, `client/charts/`, `client/styles/` | the frame and the kit. Use these; do not make a second button |
| `client/features/<part>/` | one folder per page |
| `client/i18n/<part>.ts` | Indonesian texts of that part: `export const <part>: Record<string, string> = { 'English': 'Bahasa Indonesia' }`, added to `client/i18n/index.ts` |
| `dev/seed/<part>.ts`, `dev/fakes/<name>.ts` | demo data and stand-ins for outside services |

## Rules that keep it safe

- Every service function takes `(ctx, input)` and starts with `guard(ctx, need, scope)`. `need`: view, create, approve, manage, profit. `scope` is what an agent needs: read, content.write, assets.write, campaigns.write, pages.write, live.write, metrics.write, profit.read. Every SQL statement has `brand_id = ctx.brand`.
- Approving, publishing, auto-publish and keys also call `requirePerson(ctx.actor)`. No agent ever gets past that.
- A change writes the row, the `audit()` line and `touch(ctx, area)` in one `ctx.db.tx(() => …)` (synchronous; never `await` inside).
- `version` travels with every change; an old one gets a 409. That is no proof that somebody else changed words: a decision, a campaign and a new preview link make a new version too. The editor of pages looks into the newer one first (`meeting` in `client/features/pages/keep.ts`) and asks a person only when words were changed there and here.
- Never lose what a person wrote. Words of a post or a page stay on the device, outside of the component, per person and brand, until the server has them (`keep.ts` in `client/features/composer/` and `client/features/pages/`). The next opening takes them over, so nobody has to be held back from leaving. An editor that somebody left is old from then on: what it still has on its way never lands on newer words (`passed` in `client/features/pages/work.ts`).
- A page is always saved as it is. What is missing, too long or no link is a check (`pageIssues` and `tooLong` in `shared/pages.ts`). It names the place in the words of the screen, and only stops the page from being submitted, approved and published. A new limit for a text goes into `LIMITS` or `BLOCKS` there, never into the saving.
- What makes something new is sent with `make('/posts', …)` and not with `send('POST', …)`. The answer to it can get lost, and then people press again: the key that `make` sends along lets the server give the first answer again instead of making a second one (`client/app/once.ts`, `server/core/once.ts`). It does that only while the answer is still true, and until the same person changes what they made: then they know that it is there, and want another one. `server/core/trace.ts` reads the activity log for it, so a new kind of thing needs its first and its last entry in the two lists there. People also correct a word before they press again. For that the form of a post sends the id of its draft along: `createPosts` lets the new posts take the place of the ones that the try before made, and refuses with the code `arrived` when somebody already did something with those. The time of each press goes along (`X-ZFM-At`), so a first try that comes through late changes nothing any more.
- A day travels as `2026-12-25`. `t()` writes it for the reader, so the server never formats dates for people.
- Say what went wrong with `fail(status, 'Sentence.', vars, code)` or `check(ok, 'Sentence.', status)`. The sentence is shown to people and is the translation key.
- Unknown is `null`, never 0. Secrets are sealed with `seal(app.config.key, value, purpose)` and never leave the server.
- Outside services: their address comes from `app.config.endpoints.<name> ?? 'https://…'`, every call has a timeout, and nothing is reported as done before the service confirmed it.
- Background work goes through `app.jobs` (`on`, `every`, `add(kind, key, runAt, payload)`), never a bare timer. The host stops the process when idle and cuts requests after 120 seconds. A job that was cut off runs again, so a handler first looks at what is already done.
- Anything that needs a person is reported with `app.attention.push((ctx) => [...])` (type `Attention` in `shared/types.ts`).
- Tables are in `server/schema/`. A new column or table goes into the schema file of its part.

## Rules for the page

- It looks like Store Ops 2.00.02: Geist, near-black frame, one rounded panel, thin lines, light ink buttons, lavender only for the active place in the navigation. Tokens `--so-*`, no hard-coded colours. Status colours only as text, dot or thin border, always with a word. The word and the mark of a status are the same in every part (`STATUS` in `client/ui/status.ts`); what stands on the dark frame gets `on-frame`.
- `Page` gives title, note, `stats`, `actions` (use `Tool`). `Card`: `<section className="card">` with `card-head`. Lists: `Table`, numbers: `Kpis`, `Delta`, `Meter`, charts: `client/charts/` (`Figure`, `LineChart`, `ColumnChart`, `Bars`, `Funnel`, `Bridge`, `Spark`). Overlays: `Dialog`, `Sheet`, `Confirm`, `Menu`, `MoreMenu`, `Popover`, `Why`. Fields: `TextField`, `TextArea` (`PublicField` and `PublicArea` for what people read on a network or a website; pasting there takes out the marks of ChatGPT, such as `**`), `Select`, `MoneyField`, `DayField`, `MomentField`, `PeriodPicker`, `Segmented`, `Chip`, `Switch`, `Check`, `Search`, `DropZone` (with `anywhere`, files may also fall beside it; `useDropAnywhere` does that for a whole page, and `filesOf` reads what was dropped or pasted without the folders). States: `Ready`, `Empty`, `Alert`, `Worm`.
- Data: `useApi(at('/posts'))` with `at = useAt()`, changes with `send('POST', …)` inside `useAction`, then `refresh(at('/posts'))`; messages with `toast(...)` / `toastError(...)`. `useCan()('approve')` hides what somebody may not do; the server decides.
- Every text goes through `t('…')`. Short, plain words for a busy person: what it is, what to do. One main button per screen. Secondary options in the `MoreMenu`.
- Works with a thumb: `html[data-device='phone']`, `usePhone()`, targets of 44 px (a small link or button in a line gets the class `tap`), sheets from below, no hover-only information. Works with the keyboard. `fits(page, 'what')` in `tests/e2e/kit.mjs` finds what is cut, off the screen or too small for a thumb.
- Numbers: `idr`, `idrShort`, `num`, `numShort`, `percent`, `times` from `shared/money.ts`. Dates: `shared/time.ts`. Missing shows as “–”.
- Styles of a feature live in `client/features/<part>/<part>.css`, imported by its page, with one class prefix.
