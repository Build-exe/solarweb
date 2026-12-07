# Solar Store — Phase 2

This phase adds:
- Product catalogue with search and category filtering
- Browser-persisted cart
- Checkout form and server-side product-price calculation
- Razorpay order creation, checkout signature verification, and webhook handling
- Custom solar quotation requests
- Basic environment-provisioned admin sign-in
- Admin dashboard for summary metrics, order statuses, and quotation statuses
- MySQL schema migration

## Requirements
- Node.js 20+
- MySQL 8+
- Razorpay account and API keys for live online payments

## Setup
1. If starting fresh, run `database/phase1-schema.sql` (see Phase 1 starter) or use the Phase 1 schema first.
2. Run `database/phase2.sql` against the same `solar_store` database.
3. Copy `.env.example` to `.env`.
4. Set MySQL credentials, a strong random `JWT_SECRET` (at least 32 characters), `ADMIN_EMAIL`, and a unique `ADMIN_PASSWORD`.
5. Install and run:
   ```bash
   npm install
   npm run dev
   ```
6. Open `http://localhost:5000`; admin page: `http://localhost:5000/admin.html`.

## Add actual products
Use MySQL Workbench or a trusted database client. Prices use integer paise: ₹10,000 = `1000000`. Use actual, supplier-verified product names, specifications, stock, images, warranty and prices. Category IDs can be found with:
```sql
SELECT id, name, slug FROM categories;
```
For complete system packages, add a category such as:
```sql
INSERT IGNORE INTO categories(name,slug) VALUES('Complete Solar Systems','solar-systems');
```
Then insert products with that category ID. Do not publish unverified efficiency, warranty or savings claims.

## Razorpay configuration
Set:
- `RAZORPAY_KEY_ID`
- `RAZORPAY_KEY_SECRET`
- `RAZORPAY_WEBHOOK_SECRET`

Configure the Razorpay webhook URL as `https://YOUR_DOMAIN/api/payments/razorpay-webhook`, and subscribe to the payment-captured / order-paid events supported by your account. Use test keys and test mode before live payments. Never put secret keys in frontend JavaScript or Git.

### Important production limitations to resolve
- Shipping and tax are intentionally zero in this starter. Do not go live until shipping, GST treatment, invoicing, product categories, and pricing rules have been configured with the client/accountant.
- The webhook handler is a starter and needs a production review for idempotency, inventory reservation/release, partial failures, refunds and reconciliation before handling real money.
- Pending orders can remain if customers close checkout. Add expiry/cancellation jobs and stock reservation policy.
- Admin login uses environment credentials and JWT bearer tokens; add stronger account management, MFA, audit logging and secure session/token strategy before launch.
- This phase does not include customer registration, customer order history, invoice generation, shipping integrations, SMS/email notifications, product CRUD, or refund administration.
- Add a privacy policy, terms, returns, warranty, consent/data retention rules, backups, monitoring, and a security review.
- Confirm serviceable PIN codes and installation partner coverage. Do not claim nationwide installation until the business has verified coverage.
- Verify current government subsidy rules with official sources and never guarantee eligibility.

## Useful endpoints
- `GET /api/health`
- `GET /api/categories`
- `GET /api/products?search=panel`
- `GET /api/products?category=solar-panels`
- `POST /api/quotes`
- `POST /api/checkout/create`
- `POST /api/checkout/verify`
- `POST /api/payments/razorpay-webhook`
- `POST /api/admin/login`
- `GET /api/admin/summary` (Bearer token)
- `GET /api/admin/orders` (Bearer token)
- `PATCH /api/admin/orders/:id/status` (Bearer token)
- `GET /api/admin/quotes` (Bearer token)
- `PATCH /api/admin/quotes/:id/status` (Bearer token)
