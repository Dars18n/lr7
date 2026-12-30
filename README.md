# LR7 Unisex Salon

Website, online booking and owner dashboard in one program. On your own computer it needs [Node.js](https://nodejs.org) 24 and nothing else.

## Start it

```
npm start
```

- Website: http://localhost:3000
- Dashboard: http://localhost:3000/admin

The first time you open the dashboard it asks for a setup code. The code is in `data\setup-code.txt`. Choose your own password there. If you forget it later, run `npm run set-password`.

To try the dashboard with invented customers, run `npm run demo` and open http://localhost:3100/admin (password `demo-salon-only`). It uses its own data, follows this computer's clock and starts fresh each time.

To show how it works, put http://localhost:3100/book and the practice dashboard in two windows side by side. Book an appointment in one, and it appears in the other within a few seconds.

## Before you open to customers

The site is in **preview**: it shows a notice, asks search engines to stay away and includes labelled sample reviews. Replace these in the dashboard, then turn preview off in Settings.

| What | Where it came from | Where to change it |
| --- | --- | --- |
| Address, phone, email, Instagram, hours | The reference page. The phone number is a fictional 555 number | Settings, Hours |
| Time zone (New York), currency (USD), country code (1) | Chosen to match that address | Settings |
| Four prices and durations | The reference page | Services |
| All other prices, durations and descriptions | Placeholders | Services |
| Photos | Free stock from Unsplash, loaded from their servers | Services, Website |
| About text, "Why guests choose LR7", common questions | Drafted for you. Check that every statement is true | Website. The "Why" text is in `server/pages.js` |

Real reviews come from customers: once you mark an appointment completed, their booking page lets them write one, and you choose whether to publish it.

## WhatsApp or SMS messages

Until a provider is connected, messages are written and listed under Messages, but **not sent**. Copy `.env.example` to `.env`, fill in one provider, and restart.

- **SMS through Twilio:** `NOTIFY_PROVIDER=twilio-sms`, plus the account SID, auth token and sending number.
- **WhatsApp through Twilio:** `NOTIFY_PROVIDER=twilio-whatsapp`, plus the same three and approved templates.
- **WhatsApp Cloud API from Meta:** `NOTIFY_PROVIDER=meta-whatsapp`, plus the token, phone number ID and approved templates.

WhatsApp only lets a business write first with an approved template. Create one for each `TEMPLATE_...` line in `.env`, with these variables in this order:

- Customer templates (`CONFIRMED`, `RECEIVED`, `REMINDER`, `RESCHEDULED`, `CANCELLED`, `DECLINED`): 1 name, 2 salon, 3 service, 4 date, 5 time, 6 address, 7 reference, 8 link to the booking.
- `OWNER_NEW`: 1 name, 2 phone, 3 service, 4 date, 5 time, 6 reference.
- `OWNER_REQUEST`: the same six, then 7 what they asked for.

Example for `CONFIRMED`: *Hello {{1}}, your appointment at {{2}} is confirmed. Service: {{3}}. Date: {{4}}. Time: {{5}}. Address: {{6}}. Reference: {{7}}. View or change it: {{8}} We look forward to seeing you.*

Add your own number in Settings to get a message for every booking. Reminders go out 24 and 2 hours before by default, and only while the program is running.

## Putting it online with Vercel

Vercel keeps no files between visits, so there the bookings and photos live in an online database, [Turso](https://turso.tech). The site switches to it by itself when the database is connected. Your computer keeps using its own `data` folder, and nothing from that folder is uploaded.

1. In [Vercel](https://vercel.com/new), sign in with GitHub and import this repository. Leave the build settings as they are.
2. Under **Environment Variables**, add two secrets of your own. Use long random ones from a password manager, and never put them in this repository:
   - `SETUP_CODE`: asked for once, when you choose the owner password.
   - `CRON_SECRET`: letters and numbers only. It protects the daily job.
3. Press **Deploy**. The site will say "Almost there", because it has no database yet.
4. In the project, open **Storage**, add **Turso** from the Marketplace, choose the free plan and connect it to this project. Pick the region nearest to where Vercel runs the site, which is Washington, D.C. (US East) unless you change it. This adds `TURSO_DATABASE_URL` and `TURSO_AUTH_TOKEN` for you.
5. Under **Deployments**, open the menu on the latest one and choose **Redeploy**.
6. Open `/admin` on your new address, enter the `SETUP_CODE` and choose the owner password.

With your own domain, also add `PUBLIC_URL`, such as `https://yoursalon.com`, so links in messages use it.

**Cost.** Vercel's free plan is for non-commercial use, so a working salon needs [Pro](https://vercel.com/pricing), $20 a month when this was written. Turso's [free plan](https://turso.tech/pricing) allows 5 GB and is ample for one salon.

**Reminders.** The free plan runs scheduled jobs once a day, which is too rare for reminders 24 and 2 hours before. On Pro, change `schedule` in `vercel.json` to `*/10 * * * *`. Put the WhatsApp or SMS settings from `.env.example` under Environment Variables too.

**Forgotten password.** Put the two `TURSO_...` values in a `.env` file on your computer, run `npm install` once, then `npm run set-password`. Remove them afterwards, or `npm start` will use the live data.

## Or on your own server

Use a host that runs Node.js 24 all the time and keeps its disk. Run **one** copy, behind HTTPS. In `.env` set `PUBLIC_URL` to your real address, and `TRUST_PROXY=1` if a proxy sits in front.

Everything is in the `data` folder (bookings, customers, uploaded photos). Back it up daily with the program stopped, and never put it or `.env` in a public place.

## Tests

`npm install` once, then `npm test`. The Vercel tests run two servers against a stand-in for the online database.
