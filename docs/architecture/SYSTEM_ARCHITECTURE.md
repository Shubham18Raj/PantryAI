# PantryAI — System Architecture

**Document:** System Architecture
**Project:** PantryAI
**Version:** 2.1
**Status:** Finalized MVP Architecture (Pending Implementation)
**Date:** 2026-12-19

---

## 1. Introduction

PantryAI is a planned AI-powered cooking assistant and smart kitchen management platform. It helps users discover recipes from available ingredients, track kitchen inventory and expiry dates, reduce food waste, plan weekly meals, and optionally chat with a locally hosted AI assistant.

The architecture cleanly separates:
- **MVP Core (Phases 1–7):** React + Vite + Tailwind CSS (React Router, TanStack Query, React Context & Hooks), Node.js + Express (`/api/v1`, Zod validation, Argon2id hashing), MongoDB Community + Mongoose, deterministic recipe/substitution logic, and optional local Ollama (`qwen3:1.7b`).
- **Post-MVP Extensions (Phase 8):** Python + FastAPI ML service, ingredient image recognition, and ChromaDB/RAG semantic search.

No application code has been implemented yet.

## 2. Architectural Goals

1. **Deterministic core reliability:** Core recipe discovery, expiry tracking, substitutions, and meal planning must work when Ollama is disabled or offline.
2. **Hardware realism:** Fit comfortably inside **16 GB RAM** and **4 GB VRAM** (NVIDIA RTX 3050 Laptop GPU) without simultaneous GPU-heavy workloads.
3. **Practical modularity:** Keep MVP small enough for a student project while preserving clean boundaries for future services.
4. **Zero mandatory paid services:** Rely on free, open-source, locally runnable tools.
5. **Security by design:** Build authentication, RBAC, input validation, allergen safety filtering, and testing into every phase.
6. **Privacy:** Keep user inventory, preferences, and optional AI inference local by default.

## 3. High-Level Architecture

### MVP Components (Solid) vs. Post-MVP Components (Dotted)

```mermaid
flowchart TB
    U[User] --> FE["React + Vite + Tailwind Frontend"]

    FE -->|"Same-Origin REST (/api/v1 via Vite Proxy / Reverse Proxy)"| BE["Node.js + Express Backend"]

    BE --> AUTH["Auth & RBAC (15m JWT + Rotating Refresh Cookie)"]
    BE --> BL["Application Business Logic (Zod Validated)"]
    BE --> DB[(MongoDB Community + Mongoose)]

    BL --> RE["Deterministic Recipe Matching & Expiry Engine"]
    BL --> SUB["Deterministic Substitution Lookup"]
    BL --> INV["Inventory Batch & Expiry Management"]
    BL --> MP["Meal Planning & Cooking History"]

    BL -->|"Optional Local HTTP (127.0.0.1:11434)"| AI["Ollama Runtime (Optional)"]
    AI --> LLM["Qwen3 1.7B (4-bit, Single GPU Model)"]

    BL -.->|"Phase 8 Internal HTTP + Key"| ML["Python FastAPI ML Service"]
    ML -.-> CV["Ingredient Image Recognition (CPU/ONNX-first)"]
    ML -.-> RAG["RAG & Semantic Search Pipeline"]
    RAG -.-> CH[(ChromaDB Embedded Persistent)]
    RAG -.-> EMB["Nomic Embed Text (CPU / Sequential)"]
    RAG -.-> AI
```

Dotted connections represent **post-MVP (Phase 8)** services. They are **not** required for the MVP. Note that RAG and ChromaDB belong inside the Python FastAPI service rather than directly inside Node.js, because ChromaDB runs natively embedded in Python.

## 4. Frontend Architecture

**Technology:** React.js + Vite + Tailwind CSS, **React Router** (routing), **TanStack Query** (API/server-state caching & single-flight retry/refresh integration), and **React Context + Hooks** (auth access JWT in memory and local UI state). Local dev uses the **Vite proxy** to forward `/api/v1` to `http://localhost:5000` so requests are same-origin.

### Main Interface Modules (MVP)

1. **Authentication & Profile:** Register, login, logout, profile update, dietary preferences, cuisines, and allergy settings.
2. **Dashboard:** Expiry alerts, top inventory-based recipe recommendations, weekly meal plan summary, and Ollama availability indicator.
3. **Ingredient Catalog & Inventory:** Browse/search master ingredients, add/edit/remove separate inventory batches with quantities, units, and expiry dates. *(Image upload UI is Post-MVP.)*
4. **Recipe Explorer:** Browse and search curated recipes with filters (cuisine, difficulty, max time, diet, allergen exclusions) and static estimated nutrition details.
5. **Recipe Recommendations:** View match coverage %, matched/missing ingredients, insufficient quantities, and expiring ingredients used.
6. **Substitutions:** Look up deterministic ingredient alternatives filtered by diet/allergies (with optional AI explanation when Ollama is online).
7. **Meal Planner & History:** Create/update weekly meal plans, mark meals `planned`/`cooked`/`skipped`, and log cooking history.
8. **Optional AI Cooking Assistant:** Chat threads (`conversations`), structured recipe generation, and clear offline/fallback banners when Ollama is unavailable.

The frontend must **never** communicate directly with MongoDB, Ollama, or any future FastAPI/ChromaDB service.

## 5. Backend Architecture

**Technology:** Node.js (LTS) + Express.js with **Mongoose** (MongoDB ODM), **Zod** (input and AI output validation), and **Argon2id** (password hashing). Base path: `/api/v1`.

### MVP Backend Modules

| Module | API Base Path | Responsibility |
|---|---|---|
| Health | `/api/v1/health` | Non-sensitive MongoDB and Ollama readiness status |
| Authentication & User | `/api/v1/auth` | Register, login, refresh, logout, profile/preferences, account deletion |
| Ingredients | `/api/v1/ingredients` | Public catalog read/search; admin-only CRUD + unit metadata |
| Recipes | `/api/v1/recipes` | Public curated recipe read/search; admin-only CRUD in MVP |
| Recipe Engine | `/api/v1/recipes/recommend` | Deterministic unit-aware, allergen-safe, expiry-aware matching |
| Inventory | `/api/v1/inventory` | User-owned batched inventory CRUD and expiring-items view |
| Substitutions & AI | `/api/v1/ai` | Deterministic substitutions (always on) + optional Ollama chat/conversations/recipe generation |
| Meal Planner | `/api/v1/mealplans` | User-owned weekly meal plans |
| Favorites | `/api/v1/favorites` | Save/remove favorite recipes |
| Reviews | `/api/v1/reviews` | Recipe ratings (1–5) and comments (one per user per recipe) |
| Cooking History | `/api/v1/history` | Track cooked meals and optional link to meal plans |

### Standard Request Flow

1. Receive HTTP request under `/api/v1`.
2. Apply security middleware (CORS, rate limits, body size limits, request logging without secrets).
3. Validate route params, query strings, and request body against strict schemas (blocking NoSQL operator injection).
4. Authenticate JWT access token and check role (`user`/`admin`) or resource ownership where required.
5. Execute business logic against MongoDB (or deterministic config/Ollama if applicable).
6. Format JSON using the standard response envelope (`success`, `message`, `data`, optional `meta` / `errors`).
7. Handle errors centrally without leaking stack traces or internal URLs.

## 6. Database Architecture

**Technology:** MongoDB Community Server (`pantryai`), local development WiredTiger cache capped at ~1–2 GB.

### Planned MVP Collections (10)

| Collection | Purpose |
|---|---|
| `users` | Accounts, `accountStatus`, roles (`user`/`admin`), dietary/allergy preferences, bounded rotating refresh tokens |
| `ingredients` | Master catalog with normalized names, aliases, unit conversions, and allergens |
| `recipes` | Curated, preloaded recipes with `servings`, `dietaryTags`, `allergens`, and static nutrition |
| `inventories` | One document per user containing dated ingredient batches (`items[]` with `_id`) |
| `mealplans` | Weekly meal plans per user (`planned`, `cooked`, `skipped`) |
| `favorites` | Saved recipes per user |
| `reviews` | Ratings (1–5) and comments (unique per user and recipe) |
| `cookinghistory` | Recorded cooking activity with optional `mealPlanId` link |
| `conversations` | Optional AI chat thread metadata (`title`, `model`, timestamps) |
| `chatmessages` | Messages belonging to a `conversationId` |

Deterministic ingredient substitutions for MVP live in a versioned, curated backend configuration/JSON dataset rather than an extra MongoDB collection.

See [Database Design](../database/DATABASE_DESIGN.md) for schemas, unit conversion rules, indexing, and deletion rules.

## 7. Deterministic Recipe Matching & Substitution Engine

Core discovery runs entirely in Node.js without AI dependencies.

### Matching Workflow

1. Resolve and deduplicate ingredients from the **union** of `ingredientIds[]`, `ingredients[]` (normalized/alias fallback), and non-expired inventory batches when `useInventory: true`.
2. When `useInventory: true`, sum non-expired batch quantities per `ingredientId` in `canonicalUnit` (`g`, `ml`, or `piece`). *(Quantity checks run only for ingredients with known quantities from inventory.)*
3. Apply hard filters: `isPublished: true`, requested `diet[]` (using diet hierarchy: `"vegan"` satisfies `"vegetarian"`, `"dairy-free"`, and `"eggetarian"`; `"gluten-free"` and `"nut-free"` are matched explicitly), `maxCookingTime`, `difficulty`, and **strict allergen exclusion**. Partial `preferences` payloads merge per field so omitting `allergies` preserves saved user allergies.
4. Compute required ingredient coverage (returning `0` if `totalRequiredIngredients === 0` to prevent divide-by-zero):
   `Coverage (%) = (Matched Required Ingredients / Total Required Ingredients) × 100`
5. Verify quantities when convertible to `canonicalUnit` (recipe default `servings`); flag non-convertible or insufficient quantities transparently rather than assuming a full match.
6. Apply an expiry-priority ranking bonus for recipes using inventory batches expiring within `EXPIRING_SOON_DAYS` (default `7`; usable through end of expiry day `23:59:59.999Z`).
7. Return ranked recipes with `coveragePercent`, `matchScore`, `matchedIngredients`, `missingRequiredIngredients`, `insufficientQuantityIngredients`, and `expiringIngredientsUsed` (objects containing `ingredientId` and `name`, plus quantities where applicable).

### Deterministic Substitutions

`POST /api/v1/ai/substitute` checks a curated substitution map first, filtering out any alternative that violates the user's `allergens[]` or `diet[]`. Optional Ollama explanations are appended only when requested and available.

## 8. Optional Local AI Architecture

**Technology:** Ollama (`http://127.0.0.1:11434`) running **only `qwen3:1.7b`** (4-bit quantized) in MVP.

- Supports conversational cooking chat, structured recipe generation (tagged `aiGenerated: true`, not auto-saved to curated `recipes`), and optional substitution explanations.
- Uses modest context (`num_ctx` 2048–4096), request timeouts, disabled/stripped thinking mode (`<think>...</think>`), and strict backend schema validation.
- Provides clear food-safety and allergen disclaimers because a 1.7B model can hallucinate quantities, temperatures, or allergen advice.
- Never replaces deterministic matching, unit conversion, or allergen filtering.

See [AI/ML Architecture](../ai-ml/AI_ML_ARCHITECTURE.md) for hardware budgets, fallback matrix, and post-MVP roadmap.

## 9. Security Architecture

Security is integrated from Phase 3 onward (not deferred):
- Short-lived access JWTs (`15m`, in memory) + rotating `HttpOnly` refresh cookies (`7d`, `Path=/api/v1/auth`, `SameSite=Lax`, `Secure` in prod, max 5 active sessions) with reuse detection and cookie-based logout.
- Same-origin dev (Vite proxy) and same-origin reverse-proxy production routing preferred; CSRF checks verify `Origin`/`Referer` on browser cookie endpoints.
- Ordered, idempotent account deletion (`accountStatus: "deleting"`) without requiring MongoDB transactions.
- Role-based access control (`admin` for catalog/curated recipe writes) and ownership verification on all user resources.
- Strict schema validation, NoSQL operator sanitization, escaped search queries, rate limiting, CORS allowlist, and centralized error handling.
- Loopback-only Ollama binding (`127.0.0.1`), prompt-injection boundaries, and strict output validation.
- Secrets stored exclusively in local `.env` files with `.env.example` templates.

See [Security Guidelines](../SECURITY.md).

## 10. Error Handling & Reliability

| Condition | Expected Behavior |
|---|---|
| MongoDB unavailable | Fail readiness check (`/api/v1/health`), return controlled `503` without stack trace |
| Ollama disabled / offline / timeout | Core app unaffected; `/chat` and `/generate-recipe` return `503` (`AI_SERVICE_UNAVAILABLE`); `/substitute` falls back to deterministic map |
| Invalid ObjectId or malformed JSON | Return `400` |
| Schema/domain validation failure | Return `422` with structured `errors[]` |
| Unknown or unconvertible ingredient unit | Flag clearly in recommendation output rather than fabricating match accuracy |
| Missing/expired auth token | Return `401`; unauthorized role/owner returns `403` |

## 11. Hardware & Deployment Summary

- **Target dev machine:** 16 GB RAM, RTX 3050 Laptop GPU (4 GB VRAM), Windows.
- **No simultaneous GPU-heavy workloads.** MongoDB WiredTiger cache capped at ~1–2 GB; Ollama serves only Qwen3 1.7B.
- **Initial environment:** Local development only.
- **Future cloud hosting:** Free-tier hosting applies realistically only to the **non-AI core** (static frontend, Node API, free-tier MongoDB such as Atlas M0). Local Ollama AI and Phase 8 ML/CV/RAG require local or dedicated hardware.

See [Deployment Guide](../DEPLOYMENT.md).

## 12. Post-MVP Architecture Extensions (Phase 8)

Deferred cleanly behind optional boundaries:
- **Phase 8a — Python/FastAPI ML Service & Ingredient Image Recognition:** Separate internal HTTP service protected by `ML_SERVICE_INTERNAL_KEY` and bound to `127.0.0.1`. Evaluate lightweight CPU/ONNX Runtime models so inference never contends with Ollama for 4 GB VRAM. Will add `POST /api/v1/ingredients/recognize` (Express) and `POST /predict/ingredients` + `GET /health` (FastAPI).
- **Phase 8b — Semantic Search & RAG:** Nomic Embed Text (run on CPU or sequentially) + ChromaDB in Python embedded persistent mode inside FastAPI, with an explicit MongoDB recipe-sync workflow (upsert/delete on recipe updates or scheduled re-index).
- **Phase 8c — Dynamic Nutrition Estimation:** Ingredient-level calculations using a free public dataset (e.g., USDA FoodData Central).
- **Phase 8d — Personalized ML Recommendations:** Scikit-learn or similar classical ML only once real user history/review data supports evaluation against the deterministic baseline.
- **Phase 8e — Product Expansion:** Community recipe publishing, voice assistant, multilingual support, and food-waste analytics (optional cost tracking only if pricing data is later added).

## 13. Unified Project Roadmap

This roadmap is shared across all PantryAI documents:

| Phase | Scope |
|---|---|
| Phase 1 | Architecture and documentation *(current stage)* |
| Phase 2 | Repository setup, GitHub hygiene, `.env.example`, linting/CI basics, runtime version pins, dataset sourcing & licensing |
| Phase 3 | Backend (`/api/v1`), MongoDB schemas/indexes, seed script, auth/RBAC, unit/integration tests, security baseline |
| Phase 4 | React + Vite + Tailwind frontend, auth UI, ingredient catalog, batched inventory & expiry UI, recipe explorer |
| Phase 5 | Deterministic matching, expiry priority, deterministic substitutions, meal plans, favorites, reviews, cooking history |
| Phase 6 | Optional Ollama + Qwen3 1.7B integration, chat conversations, structured recipe generation, offline/timeout fallback tests |
| Phase 7 | MVP end-to-end testing, security hardening, RAM/VRAM profiling, core non-AI deployment evaluation |
| Phase 8 | Post-MVP enhancements (8a FastAPI/CV, 8b ChromaDB/RAG, 8c nutrition estimation, 8d ML, 8e community/voice/etc.) |

---

**Document Status:** Revised MVP architecture proposal. Implementation has not started.
