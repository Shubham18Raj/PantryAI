# PantryAI — Security Guidelines

**Document Version:** 2.1
**Status:** Finalized MVP Security Plan
**Date:** 2026-12-19

---

## 1. Purpose

This document defines the planned security controls for PantryAI across Phases 3–7 (MVP) and Phase 8 (post-MVP extensions). Security and testing are built into every implementation phase rather than deferred to the end.

No security controls are implemented yet because application code has not started.

## 2. Authentication, Sessions & Authorization

- **Password hashing:** Use **Argon2id** (tuning memory/time/parallelism to remain responsive inside 16 GB RAM); never store plaintext passwords or log credentials.
- **Access tokens:** Short-lived signed JWT access tokens (`15m`) held **in frontend memory** (React Context) and sent via `Authorization: Bearer`. Do **not** store access or refresh tokens in `localStorage`.
- **Refresh tokens:** Opaque random refresh tokens (`7d`) stored **hashed (SHA-256)** in `users.refreshTokens` (**max 5 active sessions** per user; prune expired entries on login/refresh and evict the oldest active session if exceeded). Delivered via cookie: `HttpOnly; Path=/api/v1/auth; SameSite=Lax; Secure` (`COOKIE_SECURE=true` in production, `false` on local HTTP dev).
- **Rotation & reuse detection:** `POST /api/v1/auth/refresh` marks the presented hash revoked (`revokedAt`, `replacedByHash`) and issues a new token in the same `familyId`, retaining rotated hashes until `expiresAt`. Replaying an already-rotated/revoked hash **immediately revokes all active sessions** for that user and clears the cookie (`401 TOKEN_REUSE_DETECTED`). On the frontend, **TanStack Query** / API client uses a **single-flight refresh queue** so concurrent `401`s on reload trigger only one refresh call.
- **Logout:** `POST /api/v1/auth/logout` authenticates via the **refresh cookie** (does **not** require an active access JWT), revokes the matching session if present, and **always clears the refresh cookie** (`Max-Age=0`), including expired or invalid token cases.
- **Same-origin cookie deployment & CSRF:**
  - Local dev uses the **Vite proxy** (`/api/v1` → `http://localhost:5000`); production prefers **same-origin reverse-proxy routing**.
  - **Future cross-site alternative only:** If frontend and backend are ever hosted on separate domains, switch to `SameSite=None; Secure` paired with explicit CSRF tokens (double-submit/synchronizer) and strict `Origin` allowlisting.
  - **CSRF checks:** Browser requests to cookie-authenticated state-changing endpoints (`/auth/refresh`, `/auth/logout`) must carry an `Origin` (or `Referer` fallback) matching `FRONTEND_URL`—mismatches return `403`. Automated/non-browser test clients without `Origin`/`Referer` are permitted **only** when `NODE_ENV !== "production"`.
- **Role-based access control (RBAC):** Enforce `role` (`"user"` / `"admin"`). Registration always assigns `"user"`. Only `"admin"` may write to `/api/v1/ingredients` or curated `/api/v1/recipes`.
- **Account deletion:** `DELETE /api/v1/auth/me` requires password confirmation, marks `accountStatus: "deleting"`, clears `refreshTokens` and the cookie immediately, deletes dependent collections in order without transactions, and removes the user document last (retriable if interrupted).
- **Ownership checks:** Scope all inventory, meal plan, favorite, history, conversation, and review mutation queries by authenticated `userId`.
- **Out of scope for MVP (note):** Email verification and forgot-password email flow (would require an external email service); document carefully before public release.

## 3. Environment Variables & Secrets

- Keep all secrets exclusively in local `.env` files (never committed).
- Maintain safe `.env.example` templates with placeholder values only (see [Deployment Guide §4](DEPLOYMENT.md#4-environment-configuration)).
- Never put secrets in `VITE_*` frontend variables—Vite bundles them into client JavaScript.
- Generate strong random secrets for `JWT_ACCESS_SECRET` (and future `ML_SERVICE_INTERNAL_KEY`).
- Rotate credentials immediately if exposed.

## 4. API & Input Security

- **Schema validation:** Validate body, params, and query strings strictly with **Zod** (reject unknown fields; validate `ObjectId` syntax before querying).
- **NoSQL operator injection:** Strip/reject keys starting with `$` or containing `.` across all incoming inputs.
- **Search safety:** Use MongoDB text indexes or properly escaped literal strings—never pass raw user regexes into queries (prevents ReDoS).
- **Rate limiting:** Apply tighter limits on `/api/v1/auth/*` (login/register/refresh) and `/api/v1/ai/*` (prevents local GPU/CPU exhaustion).
- **CORS:** Allowlist only `FRONTEND_URL` with credentials enabled; never use `*` with cookies.
- **Headers & payloads:** Set security headers (e.g., Helmet), enforce JSON body size limits, disable `X-Powered-By`, and suppress stack traces in client responses.
- **HTTP status discipline:** Return `400` for malformed syntax, `422` for validation errors, `401`/`403` for auth/access failures, and `503` for offline dependencies.

## 5. Database Security

- Bind local MongoDB Community Server to `127.0.0.1` only.
- Enforce unique indexes (`email`, `normalizedName`, `inventories.userId`, `favorites`, `reviews`, `mealplans`) and schema-level validation.
- Exclude `passwordHash` and `refreshTokens` from API projections by default.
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

**Document Status:** Revised MVP security plan. Controls will be implemented and tested incrementally starting in Phase 3.
