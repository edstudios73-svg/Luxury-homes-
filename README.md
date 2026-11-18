# Aurelia Residence

Short-stay booking website for **Aurelia Residence**, a company that owns and manages apartments and houses in Ghana.
Guests search the company's own inventory, reserve instantly, pay with Mobile Money or card, and manage
bookings from their account. Staff run everything from a private administration dashboard.

- **Frontend:** HTML5, CSS3 and vanilla JavaScript modules, with no framework or build step. It uses a black-and-white glassmorphism design system.
- **Backend:** Node.js 22+ with zero npm dependencies. It uses the built-in `node:http`, `node:sqlite` and `node:crypto` modules and serves both the API and the frontend from one origin.

```
frontend/
  pages/            HTML pages. Public site has two sections: / (residence catalogue) and /bookings (sign in,
                    manage, pay); plus /properties/<slug>, the /booking checkout, auth and legal pages, /admin
  css/              reset · variables (design tokens) · global · components · animations · pages · dashboard · responsive
  js/               app, navigation, api, utils, components, calendar, search, home, property-details, bookings,
                    booking (checkout), payment, confirmation, authentication, info, dashboard-shell, admin
  assets/           fonts (self-hosted), icons (SVG sprite), images
backend/
  src/server.js     HTTP server, static files, security headers, CSRF and routing
  src/db/           schema.sql (incl. double-booking triggers) and database access
  src/routes/       public, auth, account (customer), bookings & payments, admin
  src/services/     auth, pricing, properties, bookings, payments, notifications, settings, uploads, jobs
  src/payments/     paystack, flutterwave, dev-sandbox adapters
  scripts/          create-admin, seed-demo, backup
  test/             node:test suite
```

## Run locally

```bash
cd backend
cp .env.example .env          # defaults: development, dev payment sandbox, emails logged to console
npm run create-admin -- --email you@example.com --name "Your Name"
npm run seed:demo             # optional, clearly labelled demonstration listings
npm start                     # http://localhost:8080
npm test                      # 34 tests: pricing rules, double-booking, payments, webhooks, auth, RBAC, CSRF
```

No `npm install` is needed. Requires Node.js ≥ 22.13.

In development, verification and password-reset emails are printed to the server console and stored in the `email_outbox` table.

## Booking flow and guarantees

1. The guest picks dates on the property page. The calendar shows unavailable nights, and the server quotes the price.
2. The server validates the 24-hour advance rule, the 1–30 night limit, guest capacity and availability.
3. The guest reserves, and a `pending_payment` booking is created with a reference (`LH-XXXX-XXXX`). The dates are held for the payment deadline set in the admin settings (30 minutes by default).
4. The guest pays. The server initialises the transaction with the gateway, and the booking moves to `payment_processing`.
5. The gateway redirects back to `/payment-callback`, and the server **verifies the transaction directly with the gateway**. A booking becomes `confirmed` only when the amount and currency match. Signed webhooks trigger the same verification.
6. A background job releases unpaid holds (`expired`), marks finished stays `completed`, and checks with the gateway once more before releasing a hold that is still processing.

**Double bookings** are blocked in three layers:

- Writes run in `BEGIN IMMEDIATE` transactions.
- The application checks availability before writing.
- `BEFORE INSERT/UPDATE` triggers in `schema.sql` abort any overlapping active booking or admin date block, even if application code is bypassed.

If a payment arrives after its hold expired and someone else has booked the dates, the booking is cancelled and a full refund is requested automatically.

Booking statuses: `pending_payment`, `payment_processing`, `confirmed`, `expired`, `cancelled`, `completed`.

## Payments

| Provider | `PAYMENT_PROVIDER` | Secrets (server only) |
| --- | --- | --- |
| Paystack (Mobile Money + cards, GHS) | `paystack` | `PAYSTACK_SECRET_KEY` |
| Flutterwave | `flutterwave` | `FLUTTERWAVE_SECRET_KEY`, `FLUTTERWAVE_WEBHOOK_HASH` |
| Development sandbox (no money moves) | `dev-sandbox` | none; the server refuses to start with it when `NODE_ENV=production` |

Configure the gateway webhook URL as `https://<your-domain>/api/payments/webhook/paystack` (or `/flutterwave`).
To add Hubtel, implement the same adapter interface in `backend/src/payments/` and register it in `index.js`.

Refunds are requested automatically on eligible cancellations and processed by an authorised administrator. An administrator either pays the refund out through the gateway API, or marks it refunded if the money was returned another way.

## Administration

Roles: `customer`, `staff`, `admin`. Administrators have every permission. Staff get only the permissions assigned to them:
properties, bookings, refunds, customers, reports, content, settings, staff.
Every admin API call checks the permission on the server, and `/admin` itself redirects anyone who is not staff.

From the dashboard you can:

- add, edit and publish properties
- upload photographs (type checked by magic bytes, 8 MB limit, random file names)
- set pricing (nightly, weekly and monthly rates, plus fees), amenities and house rules
- close dates for maintenance
- manage bookings and cancellations, refunds, customers, reviews, contact messages and staff
- view reports (revenue, occupancy, monthly performance, payment channels) and export payments as CSV
- edit company contact details, social links, booking policy and FAQs

## Content rules

- **No invented company data.** Contact details, address and social links are empty until an administrator enters them. The website hides empty fields.
- **Testimonials** are real guest reviews of completed stays, approved and featured by staff. Nothing is shown until real reviews exist.
- **Destinations and categories** are derived from the published inventory.
- **Demo data** (`npm run seed:demo`) is flagged `is_demo` and labelled "Demo listing" everywhere. Remove it before launch with `npm run seed:demo:remove`.
  Demo photography comes from Unsplash (Unsplash License).

## Security summary

- Passwords are hashed with scrypt.
- Sessions use a random token in an HttpOnly, SameSite=Lax cookie (marked Secure over HTTPS). Only a hash of the token is stored.
- CSRF protection: state-changing API calls need an `X-Requested-With` header and a same-origin `Origin` header.
- Security headers: strict CSP, `X-Frame-Options`, `nosniff`, and HSTS in production.
- Server-side validation on every input. Parameterised SQL only. CSV exports are protected against formula injection.
- Rate limits on login, registration, password reset, bookings, payments and the contact form. The limiter is in-memory, so use a shared store if you run several instances.
- Webhooks are verified (Paystack HMAC-SHA512, Flutterwave secret hash), then re-verified with the gateway API.
- An audit log records sensitive actions.

## Deploying to production

1. Run on a server with Node 22 behind a reverse proxy (nginx/Caddy) with HTTPS.
2. Set `NODE_ENV=production`, `APP_URL=https://your-domain`, `TRUST_PROXY=1`, payment keys and `EMAIL_PROVIDER=resend` + `RESEND_API_KEY` + `EMAIL_FROM` (or adapt `services/notifications.js` to your email provider).
3. Keep `DATABASE_PATH`, `UPLOAD_DIR` and `BACKUP_DIR` on persistent storage outside the web root.
4. Schedule backups, for example with cron: `0 2 * * * cd /srv/luxury-homes/backend && npm run backup`. Copy `BACKUP_DIR` off the server.
5. Run the app under a process manager (systemd/pm2) using `npm start`.
6. Launch checklist:
   - Remove demo data.
   - Enter the real contact details in **Admin → Settings**.
   - Have a legal adviser review the privacy policy, terms and cancellation policy (including Ghana's Data Protection Act, 2012).
   - Test one real low-value payment and refund with the gateway.

SQLite in WAL mode suits a single server. Database access goes through `src/db/index.js`, and the overlap rule lives in `schema.sql`. To move to PostgreSQL, use an `EXCLUDE USING gist` constraint on `daterange(check_in, check_out)`.
