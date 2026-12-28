# Zero Foods Indonesia Marketing

One dashboard for the marketing teams of **ZERO**, **Jenang Gemi** and **ZFIT**: plan and review posts, publish through Buffer, run campaigns with their own tracking links, build landing pages and articles, prepare live streams, and see what earned money.

It runs on its own, for example at `marketing.zerofoods.id/zero`, `/jenang-gemi` and `/zfit`. Accounting stays in Executive; this dashboard reads it.

## Try it in two minutes

You need Node 22.13 or newer. Nothing is sent anywhere: the demo has invented data and stand-ins for Buffer, YouTube, Facebook, Executive and the websites.

The code is the branch `claude/zero-foods-marketing` of the repository `official-zero-website`. It shares no file with that website and can move to a repository of its own at any time.

```bash
git clone --branch claude/zero-foods-marketing --single-branch https://github.com/Radish-Labs/official-zero-website.git zero-foods-marketing
```

```bash
cd zero-foods-marketing
```

```bash
npm install
```

```bash
npm run demo
```

Open http://localhost:4300. The password for everybody is `demo-marketing`.

| Sign in as | Can do |
|---|---|
| `owner` | everything, all brands |
| `sari` | manager of ZERO and ZFIT, sees profit |
| `dimas` | approves for ZERO and ZFIT |
| `putri` | makes ZERO posts, campaigns and pages, but cannot approve |
| `rani` | the same for ZFIT |
| `wulan` | manager of Jenang Gemi, sees profit |
| `agus` | makes posts, campaigns and pages for Jenang Gemi |

Every start begins with fresh data. `npm run demo -- --keep` goes on where you stopped. `PORT=4400 npm run demo` uses another port, with data of its own. A phone in the same Wi-Fi can open the demo too, at the address that the start prints.

### One file to pass on

```bash
npm run preview
```

makes `dist/preview.html`, about 6 MB: the whole dashboard with the invented data in one page. It opens in any current browser, also on a phone, without a server and without the internet. It is the same code as the demo. The small button at the right edge changes the person, lets Claude answer the posts that were sent back, and lets time pass. Closing the page forgets everything.

## Day to day

1. **Calendar** – Monday to Sunday, with the picture, account, time and state of every post. Drag a post to another day, or use its menu. Press `+` on a day to make one there, or drop photos and videos from the computer on it. The small button beside the number to review leaves only the calendar.
2. **Review** – "Start reviewing" shows one post at a time, as it will look on the platform. Approve, send back with a note, or hold. Claude or ChatGPT can work on what was sent back; it then returns for review, marked *Changed*.
3. **Approved is not published.** A person schedules an approved post, unless a manager switched on automatic publishing for that account. It is off for every account until then.
4. **Campaigns** – every placement gets its own link, so a sale can be traced to the exact post, story or bio.
5. **Profit** – what a campaign brought in after product cost, packing, other costs per order and advertising, from Executive's books.

## Documents

| | |
|---|---|
| [docs/PICTURES.md](docs/PICTURES.md) | what it looks like, on a computer and a phone |
| [docs/STATUS.md](docs/STATUS.md) | what works, what waits for an outside account, and what the owner has to decide |
| [docs/SETUP.md](docs/SETUP.md) | putting it on Hostinger, connecting Executive, the websites, Buffer, YouTube, Facebook, Claude and ChatGPT; staging, going back, backups |
| [docs/ATTRIBUTION.md](docs/ATTRIBUTION.md) | which campaign gets a sale, with examples, and what the rule cannot do |
| [docs/HOW-IT-COUNTS.md](docs/HOW-IT-COUNTS.md) | what counts as a sale, a cost and profit, and what is only an estimate |
| [docs/CONTRACTS.md](docs/CONTRACTS.md) | what the four systems tell each other |
| [docs/GUIDE.md](docs/GUIDE.md) | for whoever works on this code |

## Checks

```bash
npm run check
```

```bash
npm test
```

```bash
npm run e2e
```

`e2e` clicks through the dashboard in a real browser at desktop and phone size. `npm run e2e -- --at "2027-01-01 00:30"` does the same as if it were that moment in Jakarta, to find errors that only show at night or when a month ends.

```bash
npm run world:journey
```

This starts the real Executive and both real websites next to the dashboard, with empty databases and without internet, and follows a sale from the campaign link through the checkout and the ad cost to the profit page. `npm run world` only starts them, to look around. Both need checkouts of the three other repositories, PHP and MariaDB; the first lines of `tests/world/world.mjs` say where to put them.

## The other three repositories

Each has the branch `claude/vigilant-goodall-2lg0lf`:

| Repository | What it adds |
|---|---|
| `jenang-gemi-executive-dashboard` | campaign on every ad cost, shared costs, the list "Ads without a campaign", the feed for this dashboard, online payment |
| `official-zero-website` | remembers the campaign link up to the paid order; landing pages and articles from this dashboard, for ZERO and ZFIT |
| `official-Jenang-Gemi-Website` | the same for Jenang Gemi |

All of them behave as before until their settings are filled in.
