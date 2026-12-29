# BecheDaw.com API Server

Express + TypeScript API for the BecheDaw community marketplace. MongoDB stores users, categories, listings, orders, payments, reviews, and seller applications. Better Auth manages authentication.

## Main features

- Better Auth email/password authentication with MongoDB adapter
- Better Auth JWT/JWKS plugin for external API token verification
- Express middleware supporting Better Auth session cookies and Bearer JWTs
- Role authorization for admin, buyer, and approved seller routes
- Public approved-listing search, filters, sorting, and pagination
- Seller applications and admin listing moderation
- Orders, reviews, payment checkout and Stripe webhook verification
- Gemini-powered shopping assistant restricted to real marketplace listings
- Admin analytics built with MongoDB aggregation pipelines

## Environment

Create `.env` in the server directory (never commit it):

```env
PORT=5000
CLIENT_URL=http://localhost:3000
MONGODB_URI=your_mongodb_connection_string
MONGODB_DB_NAME=bechedaw
BETTER_AUTH_SECRET=replace_with_a_long_random_secret
BETTER_AUTH_URL=http://localhost:5000
GEMINI_API_KEY=your_gemini_api_key
STRIPE_SECRET_KEY=
STRIPE_WEBHOOK_SECRET=
STRIPE_CURRENCY=bdt
```

Use a different strong `BETTER_AUTH_SECRET` in production and set `BETTER_AUTH_URL` and `CLIENT_URL` to the deployed HTTPS origins.

## Local development

```bash
npm install
npm run dev
```

Health check: `GET http://localhost:5000/api/health`

## Build and production

```bash
npm run typecheck
npm run build
npm start
```

## Security and deployment notes

- Never commit `.env`, MongoDB credentials, Gemini keys, Stripe keys, or test passwords.
- Configure Stripe webhook endpoint as `/api/payments/webhook` and verify successful payment events before updating orders.
- The Better Auth JWT plugin exposes signed tokens and JWKS under the auth route. Protected Express APIs verify Bearer tokens against the Better Auth JWKS and issuer/audience.
- The frontend can continue using secure Better Auth session cookies; protected requests should attach the JWT where available.
- Test CORS, HTTPS cookies, auth refresh, role boundaries, and payment callbacks in the deployed environment.
# BecheDaw-Server
