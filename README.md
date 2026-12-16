# FlashKart – High-Concurrency Flash Sale Backend

A flash-sale backend built with Node.js, TypeScript, Fastify, TypeORM, PostgreSQL, and Redis—designed to prevent overselling, expire reservations in 5 minutes, authenticate users with JWT, and keep payment processing outside database transactions.

---

## Tech Stack

- **Runtime & API:** Node.js, TypeScript, Fastify, Zod
- **Database:** PostgreSQL, TypeORM (with migrations)
- **Cache & Locking:** Redis (Lua atomic stock reservation, TTL expiry, distributed locks)
- **Auth & Docs:** JWT (`bcrypt` + `jsonwebtoken`), Swagger UI

---

## Setup Steps

### 1. Install dependencies
```bash
npm install
```

### 2. Configure environment variables
Copy `.env.example` to `.env` and update your PostgreSQL, Redis, and JWT values:
```bash
cp .env.example .env
```

### 3. Start Redis
```bash
docker compose up -d
```
Make sure PostgreSQL is running and the database from `.env` (`DB_DATABASE`, e.g. `flashkart_db`) exists.

### 4. Run database migrations
```bash
npm run migration:run
```

### 5. Start the server
```bash
# Development
npm run dev

# Or production build
npm run build
npm start
```

---

## Access APIs via Swagger UI

Once the server is running, open Swagger UI in your browser:

**`http://localhost:3000/`**

1. Call `POST /auth/register` (or `POST /auth/login`) in Swagger to get a JWT `token`.
2. Click **Authorize** at the top of Swagger UI and paste the token (`Bearer` auth).
3. Test `GET /products`, `PATCH /products/{id}`, `POST /cart/reserve`, `POST /order/checkout`, and `GET /health` directly from Swagger.

---

## Commands

| Command | Purpose |
|---|---|
| `npm run dev` | Run dev server (`tsx watch`) |
| `npm run build` | Compile TypeScript to `dist/` |
| `npm start` | Start compiled server |
| `npm test` | Run unit & concurrency tests |
| `npm run test:e2e` | Run live E2E test (requires PostgreSQL + Redis) |
| `npm run migration:run` | Run pending migrations |
| `npm run migration:revert` | Revert last migration |
