# Setting it up

Do it in this order. Every step works without the later ones, and nothing goes out to customers before you press the button for it.

1. [A test copy on Hostinger](#1-a-test-copy-on-hostinger)
2. [Executive: sales, costs, profit](#2-executive)
3. [The websites: campaign links, landing pages, articles](#3-the-websites)
4. [Buffer: publishing](#4-buffer)
5. [Claude and ChatGPT](#5-claude-and-chatgpt)
6. [YouTube and Facebook: live streams](#6-live-streams)
7. [Online payment through DOKU](#7-online-payment-through-doku)
8. [Going live, updates, going back, backups](#8-going-live-updates-going-back-backups)

## 1. A test copy on Hostinger

Any plan with Node.js apps works; Business or higher is comfortable, because all websites of the plan share its processes.

**The website.** hPanel → Websites → Add website → Node.js web app → Import Git repository. Choose the repository `official-zero-website` and in it the branch `claude/zero-foods-marketing`. The dashboard lives in that branch and shares no file with the website.

| Setting | Value |
|---|---|
| Domain | first a test address, for example `marketing-test.zerofoods.id` |
| Node version | 22 or 24 |
| Framework | Express (or Other) |
| Root directory | empty |
| Build script | `build` |
| Output directory | **empty** |
| Entry file | `server.js` |
| Package manager | npm |

**The settings.** Website → Environment variables. The list with explanations is in [`.env.example`](../.env.example). You need at least:

| Name | Value |
|---|---|
| `APP_ORIGIN` | the address, with `https://` and without a slash at the end |
| `APP_KEY` | the result of `openssl rand -base64 32`. It seals the keys of the other services. Keep a copy in your password manager |
| `SETUP_CODE` | a word of your own with at least 12 characters |
| `TICK_TOKEN` | the result of `openssl rand -hex 24` |
| `UV_THREADPOOL_SIZE` | `2` |
| `NODE_OPTIONS` | `--v8-pool-size=2` |

The data (database, photos, videos, backups) goes to `/home/<user>/zero-foods-marketing-data`, outside every release. **The test copy needs its own folder**: set `APP_HOME` to `/home/<user>/zero-foods-marketing-test`. The app refuses to start on the folder of another copy.

**The clock.** hPanel → Advanced → Cron jobs, every minute (`* * * * *`):

```bash
curl -fsS -m 110 -X POST -H "Authorization: Bearer YOUR_TICK_TOKEN" https://marketing-test.zerofoods.id/api/tick
```

Hostinger stops the app when nobody uses it. This wakes it, so that posts, reminders and numbers do not wait for a visitor. If your panel has no cron jobs for a Node website, make the job on one of your PHP websites; the command is the same.

**Previews.** Website → More actions → switch off previews for pull requests. They would use the same data folder.

**Who comes in.** Everybody signs in with their account for the Zero Foods Dashboards. The accounts are made on the accounts page in Executive (`https://admin.jenanggemi.com/accounts/`), and what somebody may do here is ticked there for each brand:

| On the accounts page | Here |
|---|---|
| Look | Viewer |
| Write | Creator |
| Publish | Approver |
| Social accounts | Manager |
| See profit | Profit |
| Master, or Admin with every box of Marketing ticked | Owner |

`https://marketing.zerofoods.id` asks Executive by itself. A test copy keeps its own sign-in, because Executive sends people back to one address only; to try the accounts there, set `ACCOUNTS_URL` and add its address in Executive. A sign-in ends 90 days after it began. Marketing asks about once a minute whether it still counts, and only a clear no ends it, so nobody is signed out while Executive is down. Somebody who worked here before keeps their posts and history: they are found by email address, and whoever set up the accounts in Executive gets the owner's place. An app such as Claude goes on after its person has signed in once with the account.

Until the accounts are switched on in Executive, and again if somebody switches back, the two paragraphs below count. If Executive is gone for good, `ACCOUNTS_URL=off` on the host brings this sign-in back.

**The owner.** Open the address, enter the setup code, choose name and password. The code works once; remove `SETUP_CODE` anyway. If the owner ever forgets the password: put a new `SETUP_CODE` on the host (one that was never used), start the app again, and on the sign-in page choose *Forgot the password?*, *I am the owner*. That signs out every device and every connected app of the owner. Everybody else gets a link from the manager of the brand.

**The team.** Invite the teams in Settings → Team: each person gets a link that works once. Somebody can be in several brands with a different role in each.

| Role | Can |
|---|---|
| Viewer | look |
| Creator | make posts, campaigns, pages; send them for review |
| Approver | also approve, send back, publish |
| Manager | also invite people, connect accounts, switch on automatic publishing |
| + Profit | also see product costs, margins and contribution of the brand |

The Profit and Loss of the whole company, with its salaries, is only shown to the owner.

## 2. Executive

Branch `claude/vigilant-goodall-2lg0lf` of `jenang-gemi-executive-dashboard`. Put the whole branch online in one go, pages and backend together. Its tables make themselves. Without the two tokens the new address answers 503 and nothing else changes.

**On an empty test copy of Executive**, open the dashboard, *Orders*, *Website orders*, *WhatsApp orders* and *Accounting* once each. These pages make their own tables on the first visit, and until then Executive tells Marketing that its numbers are not ready. The live Executive has them already.

1. Make two different tokens (`openssl rand -hex 24`).
2. In Executive's private settings file (`config.runtime.php`, next to the other keys):

```php
'marketing_read_token'  => 'FIRST TOKEN',
'marketing_write_token' => 'SECOND TOKEN',
```

3. In the marketing dashboard: `EXECUTIVE_URL` (for example `https://admin.jenanggemi.com`), `EXECUTIVE_READ_TOKEN`, `EXECUTIVE_WRITE_TOKEN`.
4. Connections → Executive → **Refresh now**. It shows what was read and up to which day.

**Before you trust a profit:** Connections → Executive names every shop with orders whose wallet was never imported, and every month that is not complete. Ads that were paid from such a wallet are missing in the costs. Two things are known today: ZFIT's Shopee wallet is not among the accounts that Executive imports, and TikTok ads that are paid from the shop balance are never imported, so somebody has to book them in Accounting. Also look at PHP's `memory_limit` for Executive (hPanel → PHP Configuration). Its accounting summary reads all wallet rows at once: a test with 66,600 of them failed with 128 MB. Choose 256 MB or more.

From then on Accounting asks for the campaign on every ad cost, and Finance → *Ads without a campaign* lists older ones. Until a campaign has its first cost there, the dashboard says that nobody knows what it costs. To stop Accounting from asking again, empty its table `marketing_campaigns`; taking the tokens away only cuts the connection.

## 3. The websites

Each website needs one line: where Marketing is. Without it, everything new answers “not found” and the shop is as before. **Emptying the line switches everything off again within seconds, without a deployment.**

**zerofoods.id** (ZERO and ZFIT). Next to the web root (not inside it) make `zero-marketing/config.php`:

```php
<?php return ['MARKETING_URL' => 'https://marketing.zerofoods.id'];
```

Careful: this repository can go live by itself when something is merged into `master` (`ZERO_AUTO_DEPLOY`). Try the branch on a staging address first.

**jenanggemi.com.** Next to the web root make `marketing-config.php` with the same line. After every new version of this website, open *Affiliate Profiles* in its admin dashboard once. That writes the affiliates' pages again; without it their buttons do nothing. This was so before, too.

Then in Marketing: open a page, press **Preview**, publish it, look at it on the website. Take it offline again and check that it is gone. If the website says “Halaman belum bisa dibuka” or “Halaman sedang tidak tersedia”, look at PHP's extensions (hPanel → PHP Configuration): both websites need `dom` and `curl`. More in `docs/MARKETING-INTEGRATION.md` of each website.

## 4. Buffer

You need a paid Buffer plan with the brand's channels connected in Buffer.

1. Buffer → Settings → API → make a personal key.
2. Marketing → Connections → **Connect Buffer**, paste the key. It is stored sealed and never shown again.
3. Choose which Buffer channel belongs to which account of the brand.
4. Automatic publishing stays **off** for every account. An approver schedules approved posts, or a manager switches it on for one account.

A post says “Scheduled” only after Buffer confirmed it, and “Live” only after the platform did. When an answer is lost, the dashboard first looks at Buffer before it sends anything again, so nothing goes out twice.

**Results of ads** need no key, and Buffer does not have them. Agree on two habits with whoever runs the ads:

1. Put the code of our campaign into the name of the campaign in the ads manager, for example `ZERO-0012 | Ramadan`. Then its results find our campaign by themselves.
2. Once a week, export one row **for each day** and bring the file in: Marketing → Analytics → Add numbers → Results of ads → **Import**. Meta: Breakdown, By time, Day, then Export table data. TikTok: a custom report with Campaign name and By Day. Google Ads: Campaigns, Segment, Time, Day. Shopee Ads: one single day for each file. **One file has to hold all ads of these days on this network.** A second one is not added to it, it takes its place; the page names the file whose numbers would go before you save.

What the ads cost still comes from Executive. The same file can be brought in again; it changes nothing.

## 5. Claude and ChatGPT

One address for all brands: `https://marketing.zerofoods.id/mcp`.

In the dashboard, Settings → Claude & ChatGPT → **Connect an app** shows the steps for both and copies the address. Claude has it under Customize → Connectors → Add custom connector, ChatGPT under Plugins. Not every ChatGPT plan offers it.

A page of this dashboard opens and asks which brands and which rights the app gets; never more than the person has. An app can read, write drafts, revise what was sent back, plan times, describe files, work out formulas, and prepare campaigns, pages and streams. It can also take back a planned stream, put a campaign away and delete drafts that it wrote. It **cannot** approve, publish, switch on automatic publishing, or connect accounts. Every step is listed in Settings → Claude & ChatGPT → Activity, and one button ends the access.

## 6. Live streams

The dashboard plans the stream, makes it on the platform, checks readiness, shows the state and collects the results. **It does not send video**: that is the work of an encoder (OBS, a phone app, an ATEM). The page shows the server address and the stream key to the people who may see them.

**YouTube.** Google Cloud console → new project → switch on *YouTube Data API v3* and *YouTube Analytics API* → OAuth consent screen → credentials → OAuth client, type Web application, redirect address:

```
https://marketing.zerofoods.id/api/live/callback/youtube
```

Put the ID and secret into `YOUTUBE_CLIENT_ID` and `YOUTUBE_CLIENT_SECRET`. The channel must be allowed to stream (first activation takes up to 24 hours). While the Google app is in test mode, its sign-in ends after 7 days; publish it, and have it verified by Google for permanent use.

**Facebook.** developers.facebook.com → new business app → Facebook Login, redirect address:

```
https://marketing.zerofoods.id/api/live/callback/facebook
```

Put the ID and secret into `FACEBOOK_APP_ID` and `FACEBOOK_APP_SECRET`. For Pages of people outside the app, Meta must review `pages_show_list`, `pages_read_engagement`, `pages_manage_posts`, `publish_video` and, for the numbers in Analytics, `read_insights`.

**Instagram, TikTok and Shopee** offer no public interface for starting a stream. Plan those here, go live in their own app, and enter the results afterwards. The page says so instead of pretending.

## 7. Online payment through DOKU

Orders on zerofoods.id can be paid online on EZkart's DOKU account. It is built, tested against a stand-in, and **off**.

**Ask DOKU first, in writing:** may EZkart's account collect for zerofoods.id? DOKU's help says that one account can hold several brands only when they belong to the [same legal company](https://docs.doku.com/get-started/manage-business/manage-multiple-brands). If they do, ask for a ZERO brand under EZkart's account: it gets its own Client ID, and payments never mix. If they do not, Zero Foods needs its own account; only the keys below change.

1. Get the **sandbox** Client ID and Secret Key from DOKU's back office, and a Biteship test token for shipping prices.
2. Enter them in Executive as described in `ZERO_COMMERCE_SETUP.md` of its branch, with `zero_payment_provider` = `doku` and `zero_payment_held_by` = `EZkart`.
3. Build the website's test copy with `VITE_ZERO_COMMERCE_ENABLED=true`.
4. Pay a test order with each payment method you want. Test payments never reach the books or the courier.
5. Only then: production keys, production mode, the switch on the live website.

Executive → Finance → *Online payments* shows how much money is still with EZkart, takes each transfer with DOKU's fee, and lists payments that need a look.

## 8. Going live, updates, going back, backups

**Going live.** Repeat step 1 for `marketing.zerofoods.id` with a new `APP_KEY`, new tokens and its own data folder, then steps 2 to 6. Keep the test copy.

**Updates.** Hostinger builds and starts the app again after every push to the branch that the website uses. When a build fails, the running version stays. The data is not touched by it: it lies outside every release. Before a new version changes the database, it first keeps a copy of it in `backups`, with a name that starts with `before-`. Let the test copy use the newest branch, and the live one a branch that you move only after you have looked.

**Going back.** Marketing: hPanel → Deployments → Roll back (the last two versions). The database only gains tables and columns, so an older version still runs on it. Websites: empty the `MARKETING_URL` line. A single landing page: Pages → History → publish an earlier version, or *Take it off the website* in its menu. Executive: remove the two tokens, and nothing is read or sent any more; empty the table `marketing_campaigns`, and Accounting stops asking for a campaign.

**Backups.** Every day the app copies its database into `backups` in the data folder: the last 14 days and the last 6 months. Photos and videos are not in it; Hostinger's own backup covers them. To put a copy back:

1. In hPanel's file manager, copy the file that you want from `backups` into the data folder itself, and name the copy `restore.sqlite`.
2. Start the app again: in hPanel, open *Resource usage*, press *Stop running processes*, then open the dashboard. Saving a changed environment variable starts it again, too.

The app checks the copy, puts it in place and keeps the database that was there in `backups`, as `replaced-…`. So a mistake can be undone the same way. A damaged file is refused and gets the name `restore-refused.sqlite`; then nothing changes. What people did after the moment of the copy is not in it. Posts that went out since then may stand in the calendar as not published yet. When somebody schedules one again, the dashboard first looks for it at Buffer and does not send it twice. Only a story without words cannot be recognized: look at Buffer yourself before you schedule that one again.

Keep `APP_KEY`: without it the connections must be made again. Never put a copy of the live database into the test copy while both have the same `APP_KEY`, because then both of them would publish.

**When something is wrong.** The Overview lists what needs a person: an expired key, a post that did not go out, numbers that are old. If the page itself does not open, look at the log in hPanel. The most common causes are a missing `APP_ORIGIN` and an output directory that is not empty.
