# PantryAI — Deployment and Environment Guide

**Document Version:** 2.3
**Status:** Backend Core, Auth, Catalog, Pantry, Meal Plans, Favorites & Reviews Implemented (Local MVP In Progress)
**Date:** 2026-12-20

---

## 1. Overview

PantryAI will initially be developed, profiled, and tested **locally on Windows** inside the target hardware budget (**16 GB RAM, NVIDIA RTX 3050 Laptop GPU with 4 GB VRAM**). Public deployment applies cleanly to the **non-AI MVP core** only and will be evaluated after Phase 7 testing.

Backend core setup, MongoDB connection, authentication/session/profile APIs, curated recipe & ingredient catalogs, pantry inventory, recipe availability/recommendations, meal planning & shopping lists, favorites, recipe reviews, account-deletion cleanup, and automated unit/integration tests are implemented in `backend/`. Frontend (`client/`), cooking history, and optional AI/ML features are pending.

## 2. Development Environment & Planned Runtime Pins

Planned tools (exact versions pinned during Phase 2 setup):

- **OS:** Windows.
- **Node.js:** Current LTS (e.g., 20.x or 22.x LTS) + npm.
- **Database:** MongoDB Community Server (7.x or 8.x), bound to `127.0.0.1:27017`.
- **Optional AI:** Ollama (`127.0.0.1:11434`) with `qwen3:1.7b` (4-bit quantized).
- **Version control:** Git + GitHub.
- **Post-MVP only (Phase 8):** Python (3.11 or 3.12 recommended for ML wheel compatibility) + FastAPI + ChromaDB.

Native local processes are preferred over Docker Desktop + WSL2 during MVP development, because WSL2/Docker overhead consumes significant RAM on a 16 GB Windows laptop.

## 3. Local Services & Resource Guidance

| Service | Phase | Default Address | Hardware / Memory Guidance |
|---|---|---|---|
| React + Vite frontend | MVP | `http://localhost:5173` | Lightweight dev server; Vite proxy forwards `/api/v1` → `localhost:5000` (same-origin cookies) |
| Express backend (`/api/v1`) | MVP | `http://localhost:5000` | Low RAM footprint (Mongoose, Zod, Argon2id) |
| MongoDB Community | MVP | `mongodb://127.0.0.1:27017/pantryai` | **Cap WiredTiger cache to ~1–2 GB** (`storage.wiredTiger.engineConfig.cacheSizeGB: 1` in `mongod.cfg` for Windows service, or `--wiredTigerCacheSizeGB 1` CLI). Note: total process RSS exceeds the cache cap (~1.3×–1.5×). |
| Ollama (`qwen3:1.7b`) | MVP (Optional) | `http://127.0.0.1:11434` | ~2.0–2.5 GB VRAM with `num_ctx: 2048`; only GPU workload |
| FastAPI ML / ChromaDB | Post-MVP (8a/8b) | `http://127.0.0.1:8000` | Internal only; prefer CPU/ONNX to avoid VRAM contention |

All internal services (MongoDB, Ollama, future FastAPI) must bind to loopback (`127.0.0.1`) during local development.

## 4. Environment Configuration

Planned `.env.example` templates (no real secrets committed):

### Frontend (`client/.env.example`)
Public values only — never place secrets in `VITE_*` variables:
- `VITE_API_BASE_URL=/api/v1` *(uses Vite dev proxy in development and same-origin reverse proxy in production)*

### Backend (`backend/.env.example`)
- `NODE_ENV=development` *(REQUIRED — startup fails closed if missing or invalid; accepts `development` | `test` | `production`)*
- `PORT=5000`
- `TRUST_PROXY=0` *(reverse-proxy hop count `0`–`10`; `0` disables `trust proxy`; never set boolean `true`)*
- `FRONTEND_URL=http://localhost:5173`
- `MONGODB_URI=mongodb://127.0.0.1:27017/pantryai`
- `MONGODB_TEST_URI=mongodb://127.0.0.1:27017/pantryai_test` *(isolated test database; test runner refuses non-test URIs)*
- `JWT_SECRET=<random-secret-at-least-32-bytes>` *(REQUIRED — minimum 32 UTF-8 bytes)*
- `JWT_ISSUER=pantryai-api`
- `JWT_AUDIENCE=pantryai-client`
- `COOKIE_SECURE=false` *(defaults to `true` in production and `false` in dev/test; setting `false` when `NODE_ENV=production` is rejected at startup)*
- `OLLAMA_ENABLED=false` *(set `true` to enable local AI)*
- `OLLAMA_BASE_URL=http://127.0.0.1:11434`
- `OLLAMA_HEALTH_TIMEOUT_MS=1500` *(short probe timeout for `/api/v1/health`)*

*(Note: Access-token lifetime `15m` and refresh-token lifetime `7d` are hardcoded security constants in `backend/src/utils/jwt.js` and `backend/src/utils/refreshToken.js`. Planned future Ollama/feature variables such as `OLLAMA_MODEL`, `OLLAMA_NUM_CTX`, `OLLAMA_THINK`, `OLLAMA_TIMEOUT_MS`, `EXPIRING_SOON_DAYS`, and `LOG_LEVEL` are not yet loaded by `backend/src/config/env.js`.)*

### Ollama Server Environment Variables *(Native Ollama Process — Not Backend `.env`)*
- `OLLAMA_HOST=127.0.0.1:11434` *(loopback binding default on Windows)*
- `OLLAMA_CONTEXT_LENGTH=2048` *(optional server-side default context cap)*

### Post-MVP ML Service (`ml-service/.env.example` — Phase 8 Only)
- `ML_SERVICE_HOST=127.0.0.1`
- `ML_SERVICE_PORT=8000`
- `ML_SERVICE_URL=http://127.0.0.1:8000` *(consumed by Express)*
- `ML_SERVICE_INTERNAL_KEY=<random-shared-secret>`
- `CHROMA_PERSIST_DIR=./chroma_db`
- `OLLAMA_EMBED_MODEL=nomic-embed-text`
- `MAX_UPLOAD_SIZE_MB=5`

## 5. Local Development Startup Sequence (MVP)

1. Start MongoDB Community Server (with WiredTiger cache capped at ~1–2 GB).
2. *(Optional)* Start Ollama with `qwen3:1.7b` if testing AI endpoints; verify `127.0.0.1:11434` binding.
3. Load the curated recipe and ingredient datasets idempotently into the local development database (`pantryai`). Always run `--dry-run` before writing:
   - **Recipes dry run:** `npm --prefix backend run seed:recipes -- --dry-run`
   - **Recipes seed:** `npm --prefix backend run seed:recipes`
   - **Ingredients dry run:** `npm --prefix backend run seed:ingredients -- --dry-run`
   - **Ingredients seed:** `npm --prefix backend run seed:ingredients`
   - Both seed scripts refuse to run when `NODE_ENV=production`, reject non-local hosts or unexpected database names, and abort before writing on conflicts (`seed:ingredients` uses `$setOnInsert`-only inserts and fails closed on differing records lacking `isCurated: true`). *(No production override flag is provided.)*
4. Run the automated backend test suite against the isolated `pantryai_test` database:
   - `npm --prefix backend test`
5. Start the Node.js + Express backend (`http://localhost:5000/api/v1`). On startup (outside `NODE_ENV=test`), a non-blocking recovery sweep finishes any stale `accountStatus: "deleting"` accounts. Run manually anytime via `npm --prefix backend run cleanup:deleting-accounts`.
6. Start the React + Vite frontend (`http://localhost:5173`) once implemented.

Core application features must remain usable when step 2 (Ollama) is skipped.

## 6. Repository, Data & `.gitignore` Hygiene

- Never commit `.env` files, credentials, model weights, raw/private datasets, local databases, or generated artifacts.
- Root `.gitignore` excludes `.env`, `.env.*` (keeping `!.env.example`), model weights, local databases (`*.sqlite`, `*.sqlite3`, `*.db`, `*.db-wal`, `*.db-shm`), `uploads/`, and `chroma_db/`.
- Source and license-check the initial curated recipe/ingredient dataset before committing or seeding; keep large raw datasets outside Git.

## 7. Future Deployment Strategy & Free-Tier Realism

Evaluate hosting only after MVP passes Phase 7 testing:

- **Static Frontend (React/Vite build):** Suitable for free-tier static hosting.
- **Backend API (Node.js/Express):** Suitable for free/hobby hosting, keeping cold starts and memory limits in mind.
- **Database (MongoDB):** Free-tier managed MongoDB (e.g., Atlas M0 within its storage/connection limits) or self-hosted MongoDB.
- **Same-origin cookie routing (preferred):** Serve the built frontend and proxy `/api/v1` under the **same origin** via reverse proxy so `HttpOnly; SameSite=Lax; Secure; Path=/api/v1/auth` cookies work reliably without cross-site cookie issues.
- **Cross-site alternative (future only):** Hosting frontend and API on separate origins requires switching cookies to `SameSite=None; Secure` plus explicit CSRF tokens and strict `Origin` allowlisting.
- **Local AI (Ollama + Qwen3 1.7B) & Post-MVP CV/RAG:** **Cannot realistically run 24/7 on free cloud tiers** (free tiers generally lack GPUs, offer ~512 MB RAM, and spin down when idle). Any public demo should run the **non-AI deterministic core** with `OLLAMA_ENABLED=false` unless separate local/dedicated hardware is provided. No paid AI API is required.

## 8. Production Readiness Checklist (Before Any Public Hosting)

- HTTPS enabled and `COOKIE_SECURE=true`.
- Production secrets generated and rotated.
- CORS restricted strictly to the production frontend origin.
- Database authentication, least-privilege user, network allowlist, and backups configured.
- Rate limits, security headers, logging (no secrets/PII), and centralized error handling verified.
- `OLLAMA_ENABLED=false` (unless dedicated private AI hardware is configured).
- Automated auth/RBAC, allergen-safety, and validation tests passing.
- Seed data licensing verified.

## 9. Unified Project Roadmap

Matches [System Architecture §13](architecture/SYSTEM_ARCHITECTURE.md#13-unified-project-roadmap):

| Phase | Scope |
|---|---|
| Phase 1 | Architecture and documentation *(current stage)* |
| Phase 2 | Repository setup, GitHub hygiene, `.env.example`, linting/CI basics, runtime version pins, dataset sourcing & licensing |
| Phase 3 | Backend (`/api/v1`), MongoDB schemas/indexes, seed script, auth/RBAC, unit/integration tests, security baseline |
| Phase 4 | React + Vite + Tailwind frontend, auth UI, ingredient catalog, batched inventory & expiry UI, recipe explorer |
| Phase 5 | Deterministic matching, expiry priority, deterministic substitutions, meal plans, favorites, reviews, cooking history |
| Phase 6 | Optional Ollama + Qwen3 1.7B integration, chat conversations, structured recipe generation, offline/timeout fallback tests |
| Phase 7 | MVP end-to-end testing, security hardening, RAM/VRAM profiling, core non-AI deployment evaluation |
| Phase 8 | Post-MVP enhancements (8a FastAPI/CV, 8b ChromaDB/RAG, 8c dynamic nutrition, 8d ML, 8e community/voice/etc.) |

## 10. Current Status

PantryAI has implemented backend Milestones 1–10 in `backend/`: Express setup, MongoDB connection, `User`/`Session`/`SessionLock`/`Recipe`/`Ingredient`/`PantryItem`/`MealPlan`/`Favorite`/`Review` models, auth & profile APIs (`/api/v1/auth/*`), public recipe & ingredient read APIs (`/api/v1/recipes/*`, `/api/v1/ingredients/*`), curated seed scripts (`seed:recipes`, `seed:ingredients`), authenticated pantry CRUD (`/api/v1/pantry/*`), recipe availability & recommendations, meal planning & dynamic shopping lists (`/api/v1/meal-plans/*`), favorites (`/api/v1/favorites/*`), reviews with dynamic rating aggregation & per-user write rate limiting (`/api/v1/reviews/*`), ordered account-deletion cleanup, and automated unit/integration tests. Frontend (`client/`), cooking history, and optional AI/ML features have not started yet.

---

**Document Status:** Updated MVP deployment and environment guide.
