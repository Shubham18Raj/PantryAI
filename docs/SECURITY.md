# PantryAI — Security Guidelines

**Document Version:** 2.2
**Status:** Auth Security Controls Implemented (MVP Core In Progress)
**Date:** 2026-12-20

---

## 1. Purpose

This document defines the security controls for PantryAI across Phases 3–7 (MVP) and Phase 8 (post-MVP extensions). Security and testing are built into every implementation phase rather than deferred to the end.

Authentication security controls (Argon2id hashing, HS256 access JWTs, hashed rotating refresh cookies with atomic reuse detection, CSRF origin checks, auth rate limiting, Helmet/CORS, and unit/integration tests) are now implemented in `backend/`. Remaining controls (NoSQL sanitization middleware, `PUT`/`DELETE /auth/me`, feature RBAC/ownership checks, and AI safety boundaries) will be implemented in subsequent milestones.

## 2. Authentication, Sessions & Authorization

- **Password hashing:** Use **Argon2id** (tuning memory/time/parallelism to remain responsive inside 16 GB RAM); never store plaintext passwords or log credentials.
- **Access tokens:** Short-lived HS256 signed JWT access tokens (`15m`, `iss`/`aud`/`sub`/`tokenUse: "access"`/`tokenVersion` verified strictly) held **in frontend memory** (React Context) and sent via `Authorization: Bearer`. Do **not** store access or refresh tokens in `localStorage`. On password change, `tokenVersion` is incremented so all previously issued access JWTs fail immediately (`401`). *(Remaining limitation: ordinary single-session logout or `TOKEN_REUSE_DETECTED` does not bump `tokenVersion`, so already-issued access JWTs can remain valid for up to 15 minutes unless the account is marked `deleting` or deleted.)*
- **Refresh tokens (`sessions` collection):** Opaque CSPRNG refresh tokens (32 bytes / 256-bit entropy, `base64url`, `7d`) stored **hashed (SHA-256)** in a dedicated MongoDB `sessions` collection with a unique index on `tokenHash`, lookup indexes on `(userId, revokedAt, createdAt, tokenHash)` and `(userId, familyId)`, and a MongoDB TTL index on `expiresAt` (`expireAfterSeconds: 0`) for automatic cleanup. Maximum **5 active sessions** per user; overflow sessions are deterministically evicted oldest-first by `(createdAt, tokenHash)` with `revocationReason: "evicted"` so evicted devices receive `401 INVALID_REFRESH_TOKEN` without triggering false-positive reuse revocation. Delivered via `refreshToken` cookie: `HttpOnly; Path=/api/v1/auth; SameSite=Lax; Secure` (`COOKIE_SECURE` defaults to `true` in production and `false` in dev/test; `NODE_ENV` is required and `COOKIE_SECURE=false` when `NODE_ENV=production` is rejected at startup). Duplicate `refreshToken` cookies in a request are rejected rather than silently accepted.
- **Atomic rotation, reuse detection & logout race safety:** `POST /api/v1/auth/refresh` checks expiry **before** revocation (so expired tokens delete cleanly and never trigger false-positive reuse alerts), then uses an atomic conditional `findOneAndUpdate` to mark the presented hash `revokedAt`/`revocationReason: "rotated"`/`replacedByHash` before inserting the rotated child token in the same `familyId` (with best-effort rollback if child creation or JWT signing fails). Sequential replay of any unexpired revoked token (rotated or logged out)—or losing a concurrent refresh race on the same token—**immediately revokes all active sessions** for that user (`revocationReason: "reuse_detected"`) and clears the cookie (`401 TOKEN_REUSE_DETECTED`). Ordinary concurrent `refresh` + `logout` races on the same active token revoke only that session's `familyId` without kicking unrelated devices. On the frontend, **TanStack Query** / API client must use a **single-flight refresh queue** so concurrent `401`s on reload trigger only one refresh call.
- **Logout:** `POST /api/v1/auth/logout` authenticates via the **refresh cookie** (does **not** require an active access JWT), revokes active token(s) in that session's `familyId` (covering a concurrently rotated child), and **always clears the refresh cookie** (`Max-Age=0` and epoch `Expires`), including expired or invalid token cases. Duplicate `refreshToken` cookies are cleared and rejected with `400 INVALID_REFRESH_COOKIE`.
- **Same-origin cookie deployment & CSRF:**
  - Local dev uses the **Vite proxy** (`/api/v1` → `http://localhost:5000`); production prefers **same-origin reverse-proxy routing**.
  - **Future cross-site alternative only:** If frontend and backend are ever hosted on separate domains, switch to `SameSite=None; Secure` paired with explicit CSRF tokens (double-submit/synchronizer) and strict `Origin` allowlisting.
  - **CSRF checks:** Browser requests to cookie-authenticated state-changing endpoints (`/auth/refresh`, `/auth/logout`) must carry an `Origin` (or `Referer` fallback) matching `FRONTEND_URL`—mismatches return `403`. Automated/non-browser test clients without `Origin`/`Referer` are permitted **only** when `NODE_ENV !== "production"`.
- **Role-based access control (RBAC):** Enforce `role` (`"user"` / `"admin"`). Registration always assigns `"user"`. Only `"admin"` may write to `/api/v1/ingredients` or curated `/api/v1/recipes`.
- **Password change:** `PATCH /api/v1/auth/password` verifies `currentPassword` (`401 INVALID_CURRENT_PASSWORD`), acquires the per-user session lock, revalidates user state and unchanged `passwordHash`, revokes all active sessions with `revocationReason: "password_changed"`, conditionally updates `passwordHash` and increments `tokenVersion` (immediately invalidating old access JWTs), and clears the refresh cookie to force re-login. If the password update fails after revocation, revoked sessions are never restored.
- **Login / password-change race protection:** `login()` revalidates `accountStatus === "active"`, `passwordHash`, and `tokenVersion` inside the per-user session lock before creating a session.
- **Account deletion & recovery:** `DELETE /api/v1/auth/me` requires password confirmation (`401 INVALID_CREDENTIALS`), acquires the per-user session lock, revalidates `accountStatus === "active"` and unchanged `passwordHash`, atomically marks `accountStatus: "deleting"` + `deletionStartedAt`, deletes verified dependent records strictly scoped by `userId` in order (**`sessions` → `pantryitems` → `mealplans` → `favorites` → `reviews`**) with `assertLockOwned()` before each write, and removes the `User` document last. Never expose an unauthenticated HTTP cleanup endpoint. Interrupted deletions stay locked in `accountStatus: "deleting"` and are recovered via the trusted CLI script (`npm run cleanup:deleting-accounts`) or the non-blocking startup sweep in `server.js` (guarded against overlapping in-process sweeps).
- **Ownership & public review privacy:** Scope all pantry, meal plan, favorite, history, conversation, and review mutation queries strictly by authenticated `userId` (`req.user.id`), returning `404` on cross-user access to avoid resource enumeration. Public review listings (`GET /api/v1/reviews/recipe/:recipeId`) batch-fetch active authors and expose only display `name` (never `email`, `role`, or `userId`), falling back to `"Deleted user"` if unavailable.
- **Out of scope for MVP (note):** Email verification and forgot-password email flow (would require an external email service); document carefully before public release.

## 3. Environment Variables & Secrets

- Keep all secrets exclusively in local `.env` files (never committed).
- Maintain safe `.env.example` templates with placeholder values only (see [Deployment Guide §4](DEPLOYMENT.md#4-environment-configuration)).
- Never put secrets in `VITE_*` frontend variables—Vite bundles them into client JavaScript.
- Generate strong random secrets for `JWT_SECRET` (minimum 32 UTF-8 bytes; paired with `JWT_ISSUER` and `JWT_AUDIENCE`; note older docs referenced `JWT_ACCESS_SECRET`) and future `ML_SERVICE_INTERNAL_KEY`.
- Rotate credentials immediately if exposed.

## 4. API & Input Security

- **Schema validation:** Validate body, params, and query strings strictly with **Zod** (reject unknown fields; validate `ObjectId` syntax before querying).
- **NoSQL operator injection:** Strip/reject keys starting with `$` or containing `.` across all incoming inputs.
- **Search safety:** Use MongoDB text indexes or properly escaped literal strings—never pass raw user regexes into queries (prevents ReDoS).
- **Rate limiting:** General `/api/v1` limiter (`100` req / `15m`) plus separate tighter limiters for `/api/v1/auth/register` (`10` req / `15m`), `/api/v1/auth/login` (`10` req / `15m`), `/api/v1/auth/refresh` & `/logout` (`30` req / `15m`), post-auth limiters on `PATCH /api/v1/auth/password` and `DELETE /api/v1/auth/me` (`20` req / `15m` per IP via `ipKeyGenerator` + `10` req / `15m` per authenticated `req.user.id`), and a post-auth per-user limiter on review write routes (`POST /api/v1/reviews/recipe/:recipeId`, `PATCH /api/v1/reviews/:id`, `DELETE /api/v1/reviews/:id`: **`30` req / `15m` per `req.user.id`**). Express `trust proxy` uses a validated integer hop count (`TRUST_PROXY`, default `0`; never boolean `true`). Tighter `/api/v1/ai/*` limits are planned for Phase 6. *(Current limitation: `express-rate-limit` uses the default in-memory `MemoryStore`, suitable for a single local MVP process only; switch to a shared store before horizontal scaling.)*
- **CORS:** Allowlist only `FRONTEND_URL` with credentials enabled; never use `*` with cookies.
- **Headers & payloads:** Set security headers (e.g., Helmet), enforce JSON body size limits, disable `X-Powered-By`, and suppress stack traces in client responses.
- **HTTP status discipline:** Return `400` for malformed syntax (currently also used for Zod/Mongoose validation errors), `422` (planned target for domain/schema validation alignment), `401`/`403` for auth/access failures, and `503` for offline dependencies.

## 5. Database Security

- Bind local MongoDB Community Server to `127.0.0.1` only.
- Enforce unique indexes (`email`, `normalizedName`, `pantryitems (userId, ingredientId)`, `favorites (userId, recipeId)`, `reviews (userId, recipeId)`) and schema-level validation.
- Exclude `passwordHash` and session `tokenHash` / `replacedByHash` values from API projections by default (and keep legacy `refreshTokens` stripped defensively in `User.toJSON`).
- Never expose database URIs or credentials to the frontend.
- Plan ordered, transaction-free user-data deletion (`DELETE /api/v1/auth/me`) via `accountStatus: "deleting"` locking and idempotent retry cleanup.

## 6. AI Security & Allergen Safety (MVP Optional Ollama)

- **Network isolation:** Bind Ollama strictly to `127.0.0.1:11434`. Never expose it to the public network or frontend.
- **Prompt injection defense:** Keep fixed system prompts separate from untrusted user text and database strings; delimit user content clearly; cap prompt length and chat history depth.
- **Output handling:** Treat all LLM responses as untrusted. Strip `<think>...</think>` blocks, enforce structured JSON schema validation for generated recipes, and render text safely escaped (no raw HTML injection).
- **No code execution:** Never execute model-generated code, commands, or dynamic queries.
- **Allergen & food-safety boundary:** Never rely on Qwen3 1.7B for allergy safety filtering—enforce hard allergen exclusion deterministically in Express using ingredient/recipe `allergens[]`. Always attach safety disclaimers to AI outputs.
- **Data minimization:** Do not send emails, passwords, tokens, or unnecessary personal fields to Ollama.

## 7. Post-MVP Security Requirements (Phase 8 — FastAPI, CV & Uploads)

File uploads are **not** part of the MVP. When Phase 8a (ingredient image recognition) is added:

- **Internal service auth & binding:** Bind FastAPI to `127.0.0.1:8000` and require a matching `X-Internal-Key` header (`ML_SERVICE_INTERNAL_KEY`) on every request from Express.
- **Upload validation:** Allow only explicit image types (`jpeg`, `png`, `webp`) verified by **file magic bytes** (not filename or client MIME header). Enforce max file size (`MAX_UPLOAD_SIZE_MB`, e.g., 5 MB) and max pixel dimensions (guards against image decompression bombs before decoding in OpenCV/Pillow).
- **Privacy & storage:** Stream recognition images in memory rather than storing user kitchen photos on disk; if temporary files are ever unavoidable, use server-generated UUID names outside web roots with guaranteed cleanup in `finally` blocks. Strip EXIF metadata (e.g., GPS location) before any processing/logging.

## 8. Privacy

- Collect only essential user data (`name`, `email`, password hash, cooking preferences, inventory, optional history/chats).
- Never log passwords, tokens, refresh cookies, or full chat contents in server logs.
- Give users direct delete controls for inventory items, meal plans, history entries, AI conversations, and their account.

## 9. Repository & Dependency Hygiene

- Never commit `.env` files, secrets, model weights, local databases, uploaded images, or vector DB directories.
- Root `.gitignore` already excludes `.env`, `.env.*` (with `!.env.example`), model weights, local databases (`*.sqlite`, `*.sqlite3`, `*.db`, `*.db-wal`, `*.db-shm`), `uploads/`, and `chroma_db/`.
- Keep dependencies updated and run periodic vulnerability audits (`npm audit`, and `pip-audit` if Phase 8 Python is added) plus GitHub secret scanning where available.

## 10. Security Testing (Integrated Across Phases 3–7)

- Authentication, Argon2id hashing, refresh-token rotation, **reuse detection** (revoking all sessions), cookie-based logout (including expired access JWT), and `401`/`403` RBAC tests.
- CSRF `Origin`/`Referer` rejection tests (browser mismatch → `403`; automated test client handling when `NODE_ENV !== "production"`).
- Ordered idempotent account-deletion locking & retry tests (against `MONGODB_TEST_URI`).
- Cross-user ownership/IDOR tests (inventory, meal plans, favorites, reviews, history, conversations).
- NoSQL operator injection (`$ne`, `$gt`) and ReDoS/search escaping tests.
- Allergen-exclusion guarantee tests in deterministic matching and substitutions.
- AI prompt-injection handling, malformed-JSON rejection, timeout, and offline-fallback tests (with mocked Ollama).
- Rate-limit, CORS, and cookie flag checks.
- *(Phase 8)* Upload MIME/magic-byte/oversize/corrupt-image and internal-key rejection tests.

---

**Document Status:** Authentication milestone controls implemented and tested (`backend/tests/`). Remaining MVP controls will be implemented incrementally as feature modules are added.
