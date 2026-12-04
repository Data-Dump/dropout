# DROPOUT Cafe & Restro — QR Ordering & POS System

A production-ready QR ordering, Kitchen Display System (KDS), and restaurant management platform built for **DROPOUT Cafe & Restro**.

Powered by **Next.js 14 App Router**, **TypeScript**, **Tailwind CSS**, **shadcn/ui**, **Supabase** (PostgreSQL, Auth, Realtime, Storage), **Razorpay**, and **Vercel**.

---

## Key Features & Recent Updates

### Customer QR Menu & Dining Experience
- **Dynamic Table Management & Strict URL Validation (`/table/[tableId]`)**:
  - Tables are dynamically managed from the Admin Panel (add/remove tables, edit capacities, generate printable QR stand cards).
  - `/table/[tableId]` and `POST /api/orders` validate strictly against active tables in Supabase (`restaurant_tables`), preventing unauthorized or non-existent table numbers from connecting or placing orders.
- **Modern Cafe Menu (`/`, `/table/[tableId]`)**:
  - Warm linen/espresso aesthetic (`#FAF8F5`, `#211D1A`, `#C35B29`), FSSAI diet indicators (`veg`, `non-veg`, `egg`), variants/add-ons, parcel packing charges, chef instructions, and a dish photography representation disclaimer.
  - Persistent local food photography under `public/images/menu/` and Supabase Storage uploads via `/api/upload`.
- **Anonymous Table Feedback System**:
  - Accessible directly from the navbar (`Feedback` button), auto-selecting the dining table from the URL/store, letting guests submit anonymous dish and service feedback (`/api/feedback`), viewable in the Admin Panel.
- **Wrapping-Up / Online Ordering Pause Notice**:
  - SuperAdmin can pause or resume online ordering from Admin Overview or Settings (`/api/settings`), displaying a banner (*"We are wrapping up for the day..."*), disabling online checkout/adds on customer screens, and enforcing HTTP `403` on `POST /api/orders`.
- **Automatic Browser Compatibility Check & OS-Specific Redirects**:
  - Feature-detects ES6+, HTTPS/secure context, Web Storage (`localStorage`/`sessionStorage`), cookies, `fetch`/`postMessage`/WebCrypto APIs, popups/redirects, outdated browser floors, and in-app browsers (**Instagram**, **WhatsApp**, Facebook, Snapchat, X, TikTok, Android WebView `; wv)`, iOS WKWebView).
  - Displays a branded compatibility screen (**"Your browser may not support online payments!"**) with OS-specific actions:
    - **Android**: **Open in Chrome** (`intent://` handoff + menu fallback tip) & **Copy Website Link**.
    - **iPhone / iOS**: **Open in Safari** (`x-safari-` attempt + Share → Open in Safari instructions) & **Copy Website Link**.
  - Prevents launching Razorpay online checkout on incompatible browsers while keeping **Pay at Counter** accessible when core browsing works.

### Kitchen Display System (`/kitchen`)
- **Clean Bright Day-Only Layout**: Removed dark/night mode and clutter for effortless readability on kitchen phones/tablets with large touch-friendly controls (`min-h-[44px]`/`48px`).
- **Low-Latency Status Sync**: Optimistic bump-bar updates (`Accept ➔ Cooking ➔ Ready ➔ Done`) paired with Supabase Realtime and background polling (`4s`) without UI lag.
- **Admin Cancellation Alerts**: When an active order is cancelled from Admin, `/kitchen` triggers an alert toast, pins a prominent red **"Order Cancelled — Stop Cooking"** banner with the table/items until dismissed, strikes through items on the card, and provides a dedicated **Cancelled** filter tab.
- **Dedicated Kitchen Audio (`/order-ring-5sec.mp3`)**: Incoming kitchen orders play [`public/order-ring-5sec.mp3`](public/order-ring-5sec.mp3) (with Web Audio fallback if browser autoplay restricts audio).

### Admin & SuperAdmin Dashboard (`/admin`)
- **Supabase Auth & Strict RBAC**:
  - Zero hardcoded passwords or PINs in code. Authentication runs strictly through Supabase Auth (`/api/admin/login`, `/api/admin/session`, `/api/admin/logout`) with signed `HttpOnly`, `SameSite=Lax` session cookies (`STAFF_SESSION_SECRET`) and no-cache middleware headers on `/admin`, `/kitchen`, and `/api/admin`.
  - Role separation between **SuperAdmin** (full management, menu edits, table config, payments, cancellations, feedback, reports, online ordering toggle) and **Kitchen** staff.
- **Counter Order Alert Audio**: SuperAdmin receives a distinct **4-chime** Web Audio notification (~2.8s) on new orders instead of the loud kitchen bell, with a matching test/silence control in Live Orders.
- **Menu, Tables, Payments, Feedback & Reports**:
  - Full menu CRUD & stock toggles persisted via `/api/menu` and `/api/categories`.
  - Live floor grid, printable Table Stand QR codes, anonymous Table Feedback viewer, and financial reports (`/api/reports`) with CSV exports.

### Razorpay UPI Payment Confirmation & Webhooks
- **Server-Side Webhook (`/api/razorpay/webhook` & `/api/payments/razorpay-webhook`)**:
  - Verifies raw request bodies (`await req.text()`) against `x-razorpay-signature` using `RAZORPAY_WEBHOOK_SECRET` and constant-time HMAC-SHA256 (`crypto.timingSafeEqual`).
  - Handles `payment.captured`, `order.paid`, and `payment.failed` events so orders are marked `PAID` automatically even if a customer closes the browser or switches off their phone immediately after paying in PhonePe, GPay, or Paytm.
  - Supports UPI retries & delayed webhooks by tracking attempt chains (`raw_payload.razorpay_order_ids`), deduplicating via `x-razorpay-event-id` / event keys (`raw_payload.processed_event_ids`), validating integer-paise amounts and `INR` currency, and guaranteeing a delayed `payment.failed` never overwrites an already `PAID` order.
- **Multi-Layer Verification**:
  - Checkout callback (`/api/verify-payment`) acts as an additional verification mechanism alongside the authoritative webhook.
  - Order tracking (`/order/[orderId]`) polls `/api/payments/verify` and re-checks immediately on window focus/visibility resume so returning from a UPI app reflects confirmation right away.

---

## Technology Stack

| Layer | Technology |
|---|---|
| **Framework** | Next.js 14 (App Router) |
| **Language** | TypeScript |
| **Styling** | Tailwind CSS + `tailwindcss-animate` |
| **UI Components** | shadcn/ui + Radix UI primitives + Lucide React + Sonner |
| **Database & Auth** | Supabase (PostgreSQL, Auth, Realtime, Storage, RLS) |
| **Payments** | Razorpay Checkout + Server-Side HMAC Webhooks |
| **QR Generation** | `qrcode.react` |
| **Testing** | Node.js built-in test runner (`node --test`) |
| **Deployment** | Vercel |

---

## Project Directory Structure

```text
dropout-pos/
├── public/
│   ├── images/menu/                        # Local food item imagery
│   └── order-ring-5sec.mp3                 # Kitchen incoming-order ring
├── src/
│   ├── app/
│   │   ├── admin/                          # Staff/SuperAdmin dashboard
│   │   ├── api/
│   │   │   ├── admin/                      # Supabase Auth session routes (login/logout/session)
│   │   │   ├── categories/                 # Menu categories API
│   │   │   ├── create-order/               # Server Razorpay order creation & retry guard
│   │   │   ├── feedback/                   # Anonymous table feedback API
│   │   │   ├── menu/                       # Menu CRUD & availability API
│   │   │   ├── orders/                     # Server-authoritative orders API
│   │   │   ├── payments/                   # Payments ledger, verify, and webhook routes
│   │   │   ├── razorpay/webhook/           # Primary Razorpay S2S webhook endpoint
│   │   │   ├── reports/                    # Financial & itemized analytics API
│   │   │   ├── settings/                   # Online ordering pause/resume toggle API
│   │   │   ├── tables/                     # Dynamic dining table CRUD API
│   │   │   ├── upload/                     # Menu image upload (Supabase Storage)
│   │   │   └── verify-payment/             # Checkout callback signature verification
│   │   ├── kitchen/                        # Kitchen Display System (KDS)
│   │   ├── order/[orderId]/                # Customer receipt & live payment/order status
│   │   ├── table/[tableId]/                # Table-validated QR landing menu
│   │   ├── layout.tsx                      # Root providers, Toaster, BrowserCompatibilityGuard
│   │   └── page.tsx                        # Menu homepage
│   ├── components/
│   │   ├── admin/                          # AdminAuthGate, Dashboard, TableGrid, QRDialog, views/
│   │   ├── checkout/                       # CheckoutModal (Razorpay + Pay at Counter + Compat gate)
│   │   ├── common/                         # Navbar, Footer, FeedbackModal, TableSelectorModal, BrowserCompatibilityGuard
│   │   ├── kitchen/                        # KitchenDashboardClient, OrderTicketCard
│   │   ├── menu/                           # MenuItemCard, MenuItemModal, CartDrawer
│   │   └── ui/                             # Base UI primitives
│   ├── lib/
│   │   ├── audio.ts                        # Kitchen MP3 bell & SuperAdmin 4-chime alert
│   │   ├── auth/staff-session.ts           # Signed HttpOnly cookie verification
│   │   ├── browser/compatibility.ts        # Feature detection, in-app browser & OS deep-link helpers
│   │   ├── payments/
│   │   │   ├── razorpay.ts                 # Razorpay client & HMAC signature helpers
│   │   │   ├── razorpay-client.ts          # Browser Checkout wrapper
│   │   │   ├── razorpay-webhook-handler.ts # Shared webhook HTTP handler
│   │   │   └── reconcile.ts                # Idempotent payment settlement & retry reconciliation
│   │   ├── security/                       # Rate limiter & input sanitization
│   │   ├── store/restaurant-store.tsx      # Shared realtime & API state provider
│   │   └── supabase/                       # Client/admin SDKs, Storage & schema.sql
│   └── middleware.ts                       # No-cache headers on staff routes
├── tests/
│   ├── alias-loader.mjs                    # ESM loader for @/ path resolution in Node tests
│   ├── browser-compatibility.test.ts       # Browser, OS, and in-app WebView scenario tests
│   └── razorpay-webhook.test.ts            # Webhook signature, retry, phone-off & idempotency tests
├── .env.example                            # Environment variable template
└── README.md
```

---

## Getting Started

### 1. Prerequisites
- Node.js 20+ (tested on Node 24)
- npm

### 2. Installation
```bash
git clone https://github.com/Data-Dump/dropout.git
cd dropout-pos
npm install
```

### 3. Environment Variables
Copy `.env.example` to `.env.local` for local development, and configure production secrets in **Vercel Project Settings → Environment Variables**:
```bash
cp .env.example .env.local
```

Key environment variables:
- **Supabase**: `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY` (server-only)
- **Auth & Staff**: `STAFF_SESSION_SECRET`, `SUPERADMIN_EMAIL`, `KITCHEN_EMAIL` (staff users are created in Supabase Dashboard → Authentication → Users)
- **Razorpay**:
  - `RAZORPAY_KEY_ID` & `NEXT_PUBLIC_RAZORPAY_KEY_ID`
  - `RAZORPAY_KEY_SECRET` (server-only, never exposed in frontend code)
  - `RAZORPAY_WEBHOOK_SECRET` (server-only, matching the secret configured in Razorpay Dashboard → Webhooks)
- **App URL & Store**: `NEXT_PUBLIC_APP_URL`, `NEXT_PUBLIC_CAFE_NAME`, `NEXT_PUBLIC_CURRENCY_SYMBOL`

### 4. Razorpay Webhook Setup (Vercel / Production)
1. In **Razorpay Dashboard → Settings → Webhooks → Add New Webhook**:
   - **Webhook URL**: `https://<your-vercel-domain>/api/razorpay/webhook`
   - **Secret**: Same secret value stored in Vercel as `RAZORPAY_WEBHOOK_SECRET`
   - **Active Events**: `payment.captured`, `order.paid`, `payment.failed`
2. Ensure `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, and `RAZORPAY_WEBHOOK_SECRET` are saved in Vercel Production environment variables and redeploy.

### 5. Running Locally, Testing & Building
```bash
# Development server
npm run dev

# Automated payment webhook & browser compatibility test suite
npm test

# Production build & type/lint verification
npm run build
npm run start
```

---

## License
Private and confidential. Built for **DROPOUT Cafe & Restro**.
