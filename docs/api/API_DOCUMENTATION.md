# PantryAI — API Documentation

**API Style:** REST
**Data Format:** JSON
**Backend:** Node.js (LTS) + Express.js + Mongoose + Zod
**Authentication:** Argon2id + Access JWT (`15m`, memory, `Authorization: Bearer`) + Rotating Refresh Cookie (`7d`, `HttpOnly`, `SameSite=Lax`, `Path=/api/v1/auth`)
**Base URL (Development):** `http://localhost:5000/api/v1` (via Vite dev proxy from `http://localhost:5173`)
**Document Version:** 2.1
**Status:** Finalized MVP API Design (Pending Implementation)
**Date:** 2026-12-19

---

## 1. Introduction

This document defines the planned MVP REST API for PantryAI under `/api/v1`. Every endpoint corresponds directly to the 10 MongoDB collections and modules described in [Database Design](../database/DATABASE_DESIGN.md) and [System Architecture](../architecture/SYSTEM_ARCHITECTURE.md).

Core endpoints work independently of Ollama. No endpoints are implemented yet.

## 2. API Conventions

- **Route ordering:** Register static paths (`/search`, `/recommend`, `/expiring`, `/conversations`) **before** parameterized paths (`/:id`) in Express so dynamic matchers do not capture literal route names.
- **Casing:** Enums, `diet`, `allergens`, `cuisine`, `difficulty`, `mealType`, `status`, and `unit` values are lowercase.
- **Pagination:** List and search endpoints accept `?page=1&limit=20` (server-capped, e.g., `limit <= 50`) and return `meta`.
- **NoSQL safety:** Reject unknown fields and MongoDB operator keys (`$`, `.`) in bodies, params, and queries.

### Standard Response Envelopes

Success (single resource or action):

```json
{
  "success": true,
  "message": "Request completed successfully",
  "data": {}
}
```

Success (paginated list):

```json
{
  "success": true,
  "message": "Recipes retrieved successfully",
  "data": [],
  "meta": {
    "page": 1,
    "limit": 20,
    "total": 42,
    "totalPages": 3
  }
}
```

*(On `POST /api/v1/recipes/recommend`, `meta` may also include `unresolvedIngredients: string[]`.)*

Error:

```json
{
  "success": false,
  "message": "Validation failed",
  "code": "VALIDATION_ERROR",
  "errors": [
    {
      "field": "quantity",
      "message": "Quantity must be greater than 0"
    }
  ]
}
```

### `400` vs. `422` Usage

- **`400 Bad Request`:** Currently returned by the centralized error handler for malformed JSON (`INVALID_JSON`), invalid identifiers (`INVALID_RESOURCE_ID`), and Zod/Mongoose validation errors (`VALIDATION_ERROR`).
- **`422 Unprocessable Entity`:** Planned target for schema/domain validation errors once validation error codes are aligned across feature modules.

## 3. Health Endpoint

Base path: `/api/v1/health`

| Method | Endpoint | Description | Auth | Role | Success |
|---|---|---|---|---|---|
| GET | `/` | Non-sensitive dependency readiness (`database`, `ollama`). Uses short `OLLAMA_HEALTH_TIMEOUT_MS` (`1500` ms) and skips probing when `OLLAMA_ENABLED=false` | No | Public | 200 (or 503 if DB down) |

Example response (`ollama` may be `"up"`, `"down"`, or `"disabled"`):

```json
{
  "success": true,
  "message": "Service status",
  "data": {
    "status": "ok",
    "database": "up",
    "ollama": "down"
  }
}
```

## 4. Authentication & User APIs

Base path: `/api/v1/auth`

| Method | Endpoint | Description | Auth | Role | Success |
|---|---|---|---|---|---|
| POST | `/register` | Register a new user (`role` forced to `"user"`; hashes password with Argon2id; sets `7d` `HttpOnly` refresh cookie) *(implemented)* | No | Public | 201 |
| POST | `/login` | Authenticate, return `15m` access JWT, set `7d` `HttpOnly` refresh cookie (max 5 active sessions) *(implemented)* | No | Public | 200 |
| POST | `/refresh` | Validate `HttpOnly` refresh cookie, detect reuse, atomically rotate token & issue new `15m` access JWT *(implemented)* | Refresh cookie | Active user | 200 |
| POST | `/logout` | Authenticate via refresh cookie (does **not** require active access JWT), revoke session if matched, and **always clear cookie** *(implemented)* | Refresh cookie (optional/expired accepted) | Any | 200 |
| GET | `/me` | Get authenticated user profile and preferences *(implemented)* | Yes | Owner | 200 |
| PUT | `/me` | Update display `name` and/or `preferences` (dot-path per-field merge) *(implemented)* | Yes | Owner | 200 |
| PATCH | `/password` | Change password (`currentPassword` verified; revokes all sessions with `password_changed`; increments `tokenVersion`; clears cookie) *(implemented)* | Yes | Owner | 200 |
| DELETE | `/me` | Mark `accountStatus: "deleting"`, delete sessions, run ordered idempotent cleanup without transactions (password required) *(implemented)* | Yes | Owner | 200 |

### `POST /api/v1/auth/register` Request & Response

Request:

```json
{
  "name": "Sample User",
  "email": "user@example.com",
  "password": "strong_password"
}
```

Response `data` (`201`):

```json
{
  "accessToken": "jwt_access_token_15m",
  "user": {
    "id": "ObjectId",
    "name": "Sample User",
    "email": "user@example.com",
    "role": "user"
  }
}
```

*(Also sets `refreshToken` cookie: `HttpOnly; SameSite=Lax; Path=/api/v1/auth; Max-Age=604800`; `Secure` when `COOKIE_SECURE=true` — required in production. Duplicate emails return `409 EMAIL_ALREADY_EXISTS`. Passwords must be 12–128 characters and not whitespace-only.)*

### `POST /api/v1/auth/login` Request & Response

Request:

```json
{
  "email": "user@example.com",
  "password": "strong_password"
}
```

Response `data` (`200`): same shape as `/register` (`accessToken` + `user`, sets rotating `refreshToken` cookie). Nonexistent emails, wrong passwords, and `"deleting"` accounts return the same `401 INVALID_CREDENTIALS` response after constant-parameter Argon2id verification.

### `POST /api/v1/auth/refresh` Response

Requires a single `HttpOnly` `refreshToken` cookie (empty body). Atomically rotates the refresh token in the dedicated `sessions` collection (preserving `familyId`, enforcing a deterministic max of 5 active sessions, and using a TTL index on `expiresAt`) and returns:

```json
{
  "accessToken": "new_jwt_access_token_15m"
}
```

Error codes (`401`, cookie always cleared with `Max-Age=0` and epoch `Expires`): `REFRESH_TOKEN_REQUIRED`, `REFRESH_TOKEN_EXPIRED` (checked before revocation so expired tokens never trigger false-positive reuse alerts), `INVALID_REFRESH_TOKEN` (including duplicate `refreshToken` cookies, evicted tokens, or ordinary concurrent logout races), and `TOKEN_REUSE_DETECTED`. Sequential replay of any unexpired revoked token (rotated or logged out)—or losing a concurrent refresh race—returns `401` (`TOKEN_REUSE_DETECTED`) and revokes **all** active sessions for that user. Browser requests with mismatched `Origin`/`Referer` (`Origin` takes precedence over `Referer`), or missing both in production, return `403` (`CSRF_ORIGIN_MISMATCH` / `CSRF_ORIGIN_REQUIRED`).

*(Note: Stateless `15m` access JWTs include a `tokenVersion` claim. On `PATCH /password`, `tokenVersion` is incremented so previously issued access JWTs are rejected immediately; on ordinary single-session `POST /logout` or `TOKEN_REUSE_DETECTED`, access JWTs remain valid until expiration unless the account is marked `deleting` or `tokenVersion` changes.)*

### `POST /api/v1/auth/logout` Response

Authenticates via the `refreshToken` cookie (no access JWT required), revokes active session(s) in that token's `familyId` (so a concurrently rotated child is also revoked without touching unrelated devices), retains revoked hashes until expiry for reuse detection, and always clears the cookie (`Max-Age=0` and epoch `Expires`). Returns `200` with `data: {}`. Duplicate `refreshToken` cookies clear the cookie and return `400 INVALID_REFRESH_COOKIE`.

### `GET /api/v1/auth/me` Response

Requires `Authorization: Bearer <accessToken>`. Returns `200` with:

```json
{
  "user": {
    "id": "ObjectId",
    "name": "Sample User",
    "email": "user@example.com",
    "role": "user",
    "preferences": {
      "diet": [],
      "cuisines": [],
      "allergies": [],
      "excludedIngredients": []
    },
    "createdAt": "ISO-8601 Date",
    "updatedAt": "ISO-8601 Date"
  }
}
```

### Auth Rate Limits

In addition to the general `/api/v1` limiter (`100` req / `15m` per IP):
- `POST /api/v1/auth/register`: `10` req / `15m` per IP (`429 RATE_LIMIT_EXCEEDED`, independent quota).
- `POST /api/v1/auth/login`: `10` req / `15m` per IP (`429 RATE_LIMIT_EXCEEDED`, independent quota).
- `POST /api/v1/auth/refresh` and `POST /api/v1/auth/logout`: `30` req / `15m` per IP (`429 RATE_LIMIT_EXCEEDED`).
- `PATCH /api/v1/auth/password` and `DELETE /api/v1/auth/me` *(applied after `authenticate`)*:
  - Per-IP limiter (`ipKeyGenerator`): `20` req / `15m` (`429 RATE_LIMIT_EXCEEDED`).
  - Per-user limiter (`req.user.id`): `10` req / `15m` (`429 RATE_LIMIT_EXCEEDED`).

### `PUT /api/v1/auth/me` Request Example

```json
{
  "name": "Sample User",
  "preferences": {
    "diet": ["vegetarian"],
    "cuisines": ["indian"],
    "allergies": ["peanuts"],
    "excludedIngredients": ["cilantro"]
  }
}
```

Merges `preferences` per field using dot-path `$set` so omitting `allergies` preserves saved food-safety allergies. Send `"allergies": []` explicitly to clear them. Rejects empty payloads and privileged fields (`email`, `role`, `accountStatus`, `tokenVersion`) with `400 VALIDATION_ERROR`.

### `PATCH /api/v1/auth/password` Request & Behavior

```json
{
  "currentPassword": "current_password",
  "newPassword": "new_strong_password_12+_chars"
}
```

Verifies `currentPassword` (`401 INVALID_CURRENT_PASSWORD` on mismatch), rejects identical passwords (`400 VALIDATION_ERROR`), acquires the per-user session lock, revokes all active sessions (`revocationReason: "password_changed"`), conditionally updates `passwordHash` and increments `tokenVersion` (immediately invalidating old access JWTs), clears the `refreshToken` cookie, and returns `200` with `data: {}`. Revoked sessions are never restored if the subsequent password update fails.

### `DELETE /api/v1/auth/me` Request & Behavior

Request:

```json
{
  "password": "current_password"
}
```

Response `data` (`200`): `{ "deleted": true }` (refresh cookie cleared). Wrong password returns `401 INVALID_CREDENTIALS`. Accounts locked in `accountStatus: "deleting"` immediately fail auth checks (`401`) while ordered, lock-guarded cleanup completes. Interrupted deletions are recovered via the trusted CLI script `npm run cleanup:deleting-accounts` or the non-blocking startup recovery sweep (never via an HTTP endpoint).

Auth responses never include `passwordHash`, `tokenVersion`, or session hash data. Token rotation, reuse detection, CSRF rules, and cookie deployment are detailed in [Security Guidelines](../SECURITY.md).

## 5. Ingredient Catalog APIs

Base path: `/api/v1/ingredients`

*(Register `/search` before `/:id`.)*

| Method | Endpoint | Description | Auth | Role | Success |
|---|---|---|---|---|---|
| GET | `/` | List ingredients (paginated, optional `category`) | No | Public | 200 |
| GET | `/search` | Search by name or alias (`?q=&category=&page=&limit=`) | No | Public | 200 |
| GET | `/:id` | Get ingredient details including `unitConversions` and `allergens` | No | Public | 200 |
| POST | `/` | Create ingredient in catalog | Yes | Admin | 201 |
| PUT | `/:id` | Update ingredient metadata (propagates `name`/`allergens` changes to affected `recipes`) | Yes | Admin | 200 |
| DELETE | `/:id` | Delete ingredient (blocked with `409` if referenced by active `recipes` or user `inventories.items[]`) | Yes | Admin | 200 |

## 6. Recipe APIs

Base path: `/api/v1/recipes`

In MVP, recipes are curated and preloaded via seed script or `admin` operations. **No community recipe publishing in MVP.**

*(Register `/search` and `/recommend` before `/:id`.)*

| Method | Endpoint | Description | Auth | Role | Success |
|---|---|---|---|---|---|
| GET | `/` | List published curated recipes (paginated, filterable) | No | Public | 200 |
| GET | `/search` | Text + filter search (`?q=&cuisine=&difficulty=&maxTime=&diet=&excludeAllergens=&page=&limit=`) | No | Public | 200 |
| POST | `/recommend` | Deterministic recipe matching & expiry-priority ranking | Conditional (`useInventory: true` requires auth) | Public / Owner | 200 |
| GET | `/:id` | Get full recipe details, nutrition estimate, and aggregated `averageRating` / `reviewCount` | No | Public | 200 |
| POST | `/` | Create a curated recipe | Yes | Admin | 201 |
| PUT | `/:id` | Update a curated recipe | Yes | Admin | 200 |
| DELETE | `/:id` | Soft-unpublish (`isPublished: false`) by default | Yes | Admin | 200 |

### `POST /api/v1/recipes/recommend` Request

```json
{
  "ingredientIds": ["65f1a2b3c4d5e6f7a8b9c0d1"],
  "ingredients": ["potato", "onion"],
  "useInventory": true,
  "prioritizeExpiring": true,
  "preferences": {
    "maxCookingTime": 30,
    "difficulty": "easy",
    "diet": ["vegetarian"],
    "allergies": ["peanuts"],
    "cuisines": ["indian"]
  },
  "page": 1,
  "limit": 20
}
```

- **Deduplication & precedence:** When multiple sources are provided, the engine takes the **union** of `ingredientIds[]`, resolved `ingredients[]` (normalized/alias fallback), and non-expired inventory batches (`useInventory: true`, requires valid JWT), deduplicated by `ingredientId`.
- **Quantity checks:** Run **only** for ingredients with known quantities from `useInventory: true` (comparing against recipe default `servings` in `canonicalUnit`).
- **Diet & allergen merging:** `preferences` merges **per field** for authenticated users—omitting `preferences.allergies` preserves saved user allergies (explicitly sending `[]` is required to clear them for a single query). Diet hierarchy: `"vegan"` satisfies `"vegetarian"`, `"dairy-free"`, and `"eggetarian"`; `"gluten-free"` and `"nut-free"` match explicitly.
- **Zero-required guard:** If `totalRequiredIngredients === 0`, return `coveragePercent: 0` (avoid divide-by-zero).
- **Unresolved fallback terms:** Returned in `meta.unresolvedIngredients`.

### `POST /api/v1/recipes/recommend` Response Item Shape

```json
{
  "recipe": {
    "_id": "ObjectId",
    "name": "Vegetable Pulao",
    "cuisine": "indian",
    "difficulty": "easy",
    "cookingTime": 30,
    "servings": 2,
    "dietaryTags": ["vegetarian", "gluten-free"],
    "allergens": [],
    "nutrition": {
      "perServing": true,
      "calories": 350,
      "protein": 8,
      "carbohydrates": 60,
      "fat": 9,
      "source": "curated-estimate"
    }
  },
  "coveragePercent": 100,
  "matchScore": 112,
  "matchedIngredients": [
    { "ingredientId": "ObjectId", "name": "Rice" },
    { "ingredientId": "ObjectId", "name": "Potato" }
  ],
  "missingRequiredIngredients": [],
  "insufficientQuantityIngredients": [
    {
      "ingredientId": "ObjectId",
      "name": "Carrot",
      "requiredQuantity": 2,
      "availableQuantity": 1,
      "unit": "piece",
      "reason": "insufficient_quantity"
    }
  ],
  "expiringIngredientsUsed": [
    { "ingredientId": "ObjectId", "name": "Potato", "expiryDate": "2026-12-22T00:00:00.000Z" }
  ]
}
```

All scores and percentages are computed deterministically from actual recipe and inventory data. *(Exact expiry-priority bonus weights allow `matchScore` to exceed `100` and will be tuned in Phase 5.)*

## 7. Inventory APIs

Base path: `/api/v1/inventory`

*(Register `/expiring` and `/items` explicitly.)*

| Method | Endpoint | Description | Auth | Role | Success |
|---|---|---|---|---|---|
| GET | `/` | Get user's inventory batches populated with ingredient names and unit info | Yes | Owner | 200 |
| GET | `/expiring` | Get batches expiring within `?days=7` plus expired batches labeled by status | Yes | Owner | 200 |
| POST | `/items` | Add a new inventory batch (does not overwrite existing batches with different expiry dates) | Yes | Owner | 201 |
| PUT | `/items/:id` | Update a specific batch by its subdocument `_id` | Yes | Owner | 200 |
| DELETE | `/items/:id` | Remove a specific batch by its subdocument `_id` | Yes | Owner | 200 |

### `POST /api/v1/inventory/items` Request

```json
{
  "ingredientId": "65f1a2b3c4d5e6f7a8b9c0d1",
  "quantity": 2,
  "unit": "kg",
  "expiryDate": "2027-01-10"
}
```

The backend verifies that `ingredientId` exists, `quantity > 0`, and `unit` is valid in that ingredient's `unitConversions` (or equals `canonicalUnit`). `expiryDate` may be `null` (when provided, normalized to `YYYY-MM-DDT00:00:00.000Z`).

### `PUT /api/v1/inventory/items/:id` Request

All fields optional (at least one required):

```json
{
  "quantity": 1.5,
  "unit": "kg",
  "expiryDate": "2027-01-12"
}
```

### `GET /api/v1/inventory/expiring?days=7` Response Item Shape

```json
{
  "itemId": "ObjectId",
  "ingredientId": "ObjectId",
  "name": "Potato",
  "quantity": 1.5,
  "unit": "kg",
  "expiryDate": "2026-12-22T00:00:00.000Z",
  "daysRemaining": 3,
  "expiryStatus": "expiring_soon"
}
```

`expiryStatus` is one of `"expired"`, `"expiring_soon"`, or `"fresh"`. Items remain usable through `23:59:59.999Z` of their `expiryDate` calendar day.

## 8. Substitutions & Optional AI Assistant APIs

Base path: `/api/v1/ai`

| Method | Endpoint | Description | Auth | Role | Success |
|---|---|---|---|---|---|
| POST | `/substitute` | Deterministic substitution lookup filtered by diet/allergens; optional AI explanation (`useAi: true`) | No (Auth used if applying saved preferences) | Public / Owner | 200 |
| POST | `/chat` | Send message to local Ollama (`qwen3:1.7b`); creates a new conversation if `conversationId` is omitted | Yes | Owner | 200 |
| GET | `/conversations` | List user's saved AI chat threads (paginated) | Yes | Owner | 200 |
| GET | `/conversations/:id` | Get a conversation and its messages | Yes | Owner | 200 |
| DELETE | `/conversations/:id` | Delete a conversation and cascade-delete its messages | Yes | Owner | 200 |
| POST | `/generate-recipe` | Generate a structured recipe draft using Ollama (not auto-saved to curated `recipes`) | Yes | Owner | 200 |

### `POST /api/v1/ai/substitute` Request & Response

Request:

```json
{
  "ingredientId": "65f1a2b3c4d5e6f7a8b9c0d1",
  "diet": ["vegan"],
  "allergies": ["peanuts"],
  "context": "baking",
  "useAi": false
}
```

Response `data`:

```json
{
  "source": "deterministic",
  "ingredient": "butter",
  "substitutes": [
    {
      "name": "olive oil",
      "ratio": "3/4 volume",
      "notes": "Works well for roasting and sautéing.",
      "allergens": []
    }
  ],
  "aiExplanation": null,
  "disclaimer": "Always verify allergens and food safety before cooking."
}
```

If `useAi: true` and Ollama is unavailable, the endpoint still returns `200` with deterministic results and `aiUnavailable: true`.

### `POST /api/v1/ai/chat` Request & Response

Request:

```json
{
  "conversationId": null,
  "message": "What can I cook using potatoes and onions?"
}
```

Response `data`:

```json
{
  "conversationId": "65f1a2b3c4d5e6f7a8b9c099",
  "reply": "...",
  "model": "qwen3:1.7b",
  "disclaimer": "AI suggestions may be inaccurate. Verify cooking temperatures and allergens."
}
```

### `POST /api/v1/ai/generate-recipe` Request & Response

Request:

```json
{
  "ingredientIds": ["65f1a2b3c4d5e6f7a8b9c0d1"],
  "useInventory": true,
  "diet": ["vegetarian"],
  "allergies": ["peanuts"],
  "cuisines": ["indian"],
  "difficulty": "easy",
  "maxCookingTime": 30,
  "servings": 2
}
```

Response `data`:

```json
{
  "aiGenerated": true,
  "savedToCatalog": false,
  "model": "qwen3:1.7b",
  "recipe": {
    "name": "Spiced Potato Onion Fry",
    "description": "...",
    "cuisine": "indian",
    "difficulty": "easy",
    "cookingTime": 20,
    "servings": 2,
    "dietaryTags": ["vegetarian"],
    "ingredients": [
      { "name": "Potato", "quantity": 300, "unit": "g" }
    ],
    "instructions": ["..."]
  },
  "disclaimer": "AI-generated draft. Verify quantities, cooking times, and allergens."
}
```

If Ollama is disabled, offline, or times out, `/chat` and `/generate-recipe` return `503 Service Unavailable` with `code: "AI_SERVICE_UNAVAILABLE"`. Invalid/malformed model output that fails Zod schema validation deterministically returns `502 Bad Gateway` with `code: "AI_INVALID_OUTPUT"`.

## 9. Meal Planning APIs

Base path: `/api/v1/mealplans`

| Method | Endpoint | Description | Auth | Role | Success |
|---|---|---|---|---|---|
| GET | `/` | List user's meal plans (paginated; optional `?weekStartDate=`) | Yes | Owner | 200 |
| GET | `/:id` | Get meal plan details | Yes | Owner | 200 |
| POST | `/` | Create a weekly meal plan (`weekStartDate` normalized to Monday `00:00:00.000Z`; `409` if duplicate week) | Yes | Owner | 201 |
| PUT | `/:id` | **Full replacement** of `meals[]` array (preserving valid existing `meal._id` values when supplied) | Yes | Owner | 200 |
| DELETE | `/:id` | Delete a meal plan | Yes | Owner | 200 |

### `POST /api/v1/mealplans` Request Example

```json
{
  "weekStartDate": "2026-12-21",
  "meals": [
    {
      "date": "2026-12-21",
      "mealType": "lunch",
      "recipeId": "ObjectId",
      "servings": 2,
      "status": "planned"
    }
  ]
}
```

`PUT /api/v1/mealplans/:id` accepts `{ "meals": [...] }` and replaces the week's meals list cleanly (validating each `recipeId`, `mealType`, `servings > 0`, and `status`).

## 10. Favorites APIs

Base path: `/api/v1/favorites`

| Method | Endpoint | Description | Auth | Role | Success |
|---|---|---|---|---|---|
| GET | `/` | Get saved recipes (paginated) | Yes | Owner | 200 |
| POST | `/:recipeId` | Save a recipe (`409` if already saved) | Yes | Owner | 201 |
| DELETE | `/:recipeId` | Remove a favorite | Yes | Owner | 200 |

## 11. Review APIs

Base path: `/api/v1/reviews`

| Method | Endpoint | Description | Auth | Role | Success |
|---|---|---|---|---|---|
| GET | `/recipe/:recipeId` | Get recipe reviews (paginated) | No | Public | 200 |
| POST | `/recipe/:recipeId` | Submit a review (1 per user per recipe; `409` if duplicate) | Yes | Owner | 201 |
| PUT | `/:id` | Update own review | Yes | Owner | 200 |
| DELETE | `/:id` | Delete own review (or any review if Admin) | Yes | Owner / Admin | 200 |

### `POST /api/v1/reviews/recipe/:recipeId` & `PUT /api/v1/reviews/:id` Request

```json
{
  "rating": 5,
  "comment": "Easy to prepare and flavorful."
}
```

`rating` is required (integer `1`–`5`); `comment` is optional (length-capped).

## 12. Cooking History APIs

Base path: `/api/v1/history`

| Method | Endpoint | Description | Auth | Role | Success |
|---|---|---|---|---|---|
| GET | `/` | List user's cooking history (paginated, newest first) | Yes | Owner | 200 |
| POST | `/` | Log a cooked recipe (`recipeId`, `servings`, optional `cookedAt`, `notes`, `mealPlanId`) | Yes | Owner | 201 |
| DELETE | `/:id` | Delete a history entry | Yes | Owner | 200 |

## 13. HTTP Status Codes

| Status | Meaning |
|---|---|
| 200 | Request succeeded |
| 201 | Resource created |
| 204 | Success with no response body (optional for deletes) |
| 400 | Malformed JSON, invalid `ObjectId`, or bad query syntax |
| 401 | Missing or invalid/expired authentication token |
| 403 | Authenticated but insufficient role or not resource owner |
| 404 | Resource not found |
| 409 | Conflict (duplicate email, favorite, review, or weekly meal plan) |
| 422 | Schema or domain validation error |
| 429 | Rate limit exceeded |
| 500 | Unexpected internal server error |
| 502 | Invalid upstream response (e.g., malformed Ollama output) |
| 503 | Required or requested service unavailable (MongoDB or Ollama offline) |

## 14. Post-MVP API Extensions (Phase 8 — Not Part of MVP)

When Phase 8 begins, the following internal and public contracts will be finalized:

- **Ingredient Image Recognition (Phase 8a):**
  - Public Express endpoint: `POST /api/v1/ingredients/recognize` (Auth required, `multipart/form-data`, strict MIME/magic-byte/size/dimension validation, streamed in-memory without persisting user photos).
  - Internal FastAPI contract (bound to `127.0.0.1:8000`, authenticated with `X-Internal-Key` matching `ML_SERVICE_INTERNAL_KEY`):
    - `GET /health`
    - `POST /predict/ingredients` (multipart image → predicted ingredient candidates + confidence scores)
- **Semantic Search & RAG (Phase 8b):**
  - `GET /api/v1/recipes/semantic-search` proxying to FastAPI/ChromaDB (falling back to keyword search when unavailable).
- **Dynamic Nutrition Estimation (Phase 8c):**
  - Endpoint to estimate nutrition from ingredient quantities using a public dataset.
- **Future Additions (Phase 8e):** Community recipe publishing, recipe image upload, voice assistant.

The frontend must never call FastAPI, ChromaDB, or Ollama directly.

---

**Document Status:** Revised MVP API proposal. No endpoints are implemented yet.
