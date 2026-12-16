# Quick Runs Rewards: digital stamp card

A stamp card for Quick Runs Cayman clients that lives in **Apple Wallet** and **Google Wallet**.
Clients don't download an app. They open a link, tap "Add to Wallet", and the card stays on their phone.

This is a separate project from the website. The website only needs a link to it.

## How it works

| Who | What they do | Page |
|---|---|---|
| Client | Enters name + phone, gets the card, adds it to their wallet | `/` (sign-up) → `/card` |
| Driver | Scans the client's QR code, types the ride amount, taps **Add stamp** | `/staff` |
| Admin | Sees all cards, history, resends cards on WhatsApp, fixes mistakes, manages staff | `/admin` |

**Rules (change them in Vercel settings, see the end of this guide):**
- 1 stamp per ride of **CI$12 or more** (`STAMP_RULE=per_ride`). Or 1 stamp per CI$12 spent (`per_amount`).
- **10 stamps** = reward. The driver taps **Reward used** and the card starts again at 0.
- Rides under CI$12 are rejected automatically.
- A second stamp on the same card within 10 minutes asks the driver to confirm (prevents double taps).
- When a stamp is added, the client's card updates by itself. On iPhone, a message appears on the lock screen
  (e.g. "Stamp added: 7 / 10. 3 more stamps to your reward."). On Android, the card updates; Google decides
  whether to show a notification.

## What it runs on (all have free tiers)

- **Vercel**: hosts the pages and the small server code (`api/` folder).
- **Supabase**: the database (cards, stamps, staff).
- **Apple Developer Program**: US$99/year. Needed to sign Apple Wallet cards.
- **Google Wallet API**: free.

---

## Setup

Do the steps in order. Never put any key or password in this repository: they go into Vercel's settings only.

### 1. Database (Supabase)

1. Create a free account at supabase.com and a new project (choose the region closest to Cayman, e.g. US East).
2. Open **SQL Editor**, paste the whole file `supabase/migrations/001_loyalty.sql`, and click **Run**.
3. Still in SQL Editor, create your own admin login (pick a 6–10 digit PIN only you know):
   ```sql
   select create_staff('Your Name', '482915', 'admin');
   ```
4. Go to **Project Settings → API** and copy the **Project URL** and the **service_role** key.
   The service_role key is a master key: only ever paste it into Vercel.

### 2. Hosting (Vercel)

1. In Vercel, **Add New → Project** and import this repository. Framework preset: **Other**. No build command.
2. Add the environment variables from `.env.example` (Settings → Environment Variables).
   For now you need: `BASE_URL`, `SESSION_SECRET`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `REWARD_TEXT`.
   - `BASE_URL`: start with the free address Vercel gives you (e.g. `https://quick-runs-loyalty.vercel.app`).
   - `SESSION_SECRET`: any long random text. You can generate one with `openssl rand -hex 32`.
3. Deploy. Open `/admin` and log in with the PIN from step 1.
   The sign-up and stamping already work at this point. The card page says wallet cards are "being set up" until you finish steps 3 and 4.

**Your own address (recommended before launch):** in Vercel → Settings → Domains, add `loyalty.quickruns.ky`.
Vercel shows the exact DNS record to add where `quickruns.ky` is managed. It only adds the `loyalty` address and does not touch the website.
Then change `BASE_URL` to `https://loyalty.quickruns.ky` and redeploy. **Do this before giving out real cards**: every Apple card
remembers the address it was issued from.

### 3. Apple Wallet

1. Enroll in the Apple Developer Program (developer.apple.com/programs, US$99/year).
   Note your **Team ID** (Membership details page) → `APPLE_TEAM_ID`.
2. Go to **Certificates, Identifiers & Profiles → Identifiers → +** and choose **Pass Type IDs**.
   Use an identifier like `pass.ky.quickruns.loyalty` → `APPLE_PASS_TYPE_ID`.
3. Make a certificate request. On any computer with OpenSSL (Mac/Linux terminal):
   ```bash
   openssl req -new -newkey rsa:2048 -nodes -keyout pass.key -out pass.csr -subj "/CN=Quick Runs Cayman Pass"
   ```
   Keep `pass.key` safe. It is the private key.
4. Open the Pass Type ID you created → **Create Certificate** → upload `pass.csr` → download `pass.cer`. Convert it:
   ```bash
   openssl x509 -inform DER -in pass.cer -out pass.pem
   ```
5. Download Apple's **Worldwide Developer Relations – G4** intermediate certificate from apple.com/certificateauthority and convert it:
   ```bash
   openssl x509 -inform DER -in AppleWWDRCAG4.cer -out wwdr.pem
   ```
6. In Vercel, set `APPLE_PASS_CERT` = contents of `pass.pem`, `APPLE_PASS_KEY` = contents of `pass.key`,
   `APPLE_WWDR_CERT` = contents of `wwdr.pem`. (If pasting multi-line text is awkward, paste the base64 of the file instead:
   `base64 -i pass.pem`.) Redeploy.
7. Test: sign up on your iPhone, tap **Add to Apple Wallet**, stamp it from `/staff`, and check that the card updates within a minute.

The Pass Type ID certificate expires after about a year. Apple emails you before it does. Renew it, repeat steps 3–6, and redeploy.

### 4. Google Wallet

1. Open the Google Pay & Wallet Console (pay.google.com/business/console), set up **Google Wallet API**, and fill in the
   business profile. Copy your **Issuer ID** → `GOOGLE_ISSUER_ID`.
2. In Google Cloud Console: create a project, enable **Google Wallet API**, create a **service account**, and create a
   **JSON key** for it. Paste the whole JSON into `GOOGLE_SERVICE_ACCOUNT_JSON`.
3. Back in the Wallet console, under **Users**, invite the service account's email address with **Developer** access.
4. Redeploy. The program is created in Google Wallet automatically the first time someone opens a card page.
5. New Google accounts start in **demo mode**: only you and the test users you add in the console can save the card,
   and it shows "[TEST ONLY]". When it looks right, click **Request publishing access** in the console. Google reviews it
   and removes the test label once approved.

### 5. Before launch

- Set `REWARD_TEXT` to the exact reward (e.g. `CI$12 off your next ride`). It appears on every card.
- Replace the "Add to Apple Wallet" / "Add to Google Wallet" buttons on `public/card.html` with the **official badges**
  (Apple's "Add to Apple Wallet" guidelines on developer.apple.com/wallet, and Google's Google Wallet brand guidelines). Both companies ask for their official artwork.
- For sharper cards, run `python3 scripts/make_images.py path/to/original-logo.png` with the original high-resolution logo
  (on a black background), then commit the new images.
- Read the terms on the sign-up page (`public/index.html`) and adjust them to your policy.
- Add a "Get your loyalty card" button on quickruns.ky that links to the loyalty address.
- A printed QR code pointing to the sign-up page (car seat backs, receipts, flyers) gets the most sign-ups.

---

## Day to day

**Drivers:** open `/staff` on your phone (Share → Add to Home Screen makes it an icon), log in with your PIN once.
Tap **Scan card QR code**, point at the client's card, type the fare, tap **Add stamp**.
If the camera doesn't work, type the 8-letter card number shown under the QR code.
When a card is full, the page shows **Reward ready**: apply the discount, then tap **Reward used. Start new card**.

**Admin:** `/admin` shows every card. Click one to see its history, **Send card on WhatsApp** if a client lost it,
**Fix stamps** (a reason is required and saved), or **Cancel card**. Add drivers under **Add staff**. Each person gets
their own PIN, so the history shows who stamped what. Deactivating someone logs them out immediately.

## Changing the rules

In Vercel → Settings → Environment Variables, then redeploy:

| Variable | Default | Meaning |
|---|---|---|
| `LOYALTY_MIN_AMOUNT` | `12` | CI$ a ride must reach to earn a stamp |
| `STAMP_RULE` | `per_ride` | `per_ride` = 1 stamp per ride; `per_amount` = 1 stamp per CI$12 spent |
| `LOYALTY_GOAL` | `10` | stamps for a reward. If you change it, re-run `scripts/make_images.py` with the new number |
| `REWARD_TEXT` | `Discount on your next booking` | shown on the card |

Cards already in clients' wallets pick up the new wording the next time they're stamped.

## Security

- Only the server talks to the database. Every table has row level security on with no public access.
- Staff PINs are stored hashed. 8 wrong PINs from one connection locks login for 15 minutes.
- Staff logins are HttpOnly cookies that last 14 hours.
- Each card link has a secret 48-character token, so card links can't be guessed. Treat a card link like the card itself.

## For developers

```bash
npm install
npm test        # unit tests; set TEST_DATABASE_URL to an empty Postgres database to run the end-to-end test too
```
`scripts/dev-server.mjs` runs the whole app locally against a plain Postgres database (see the comment at the top of the file).
