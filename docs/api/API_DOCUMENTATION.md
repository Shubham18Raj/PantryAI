# PantryAI — API Documentation

**API Style:** REST
**Data Format:** JSON
**Backend:** Node.js (LTS) + Express.js + Mongoose + Zod
**Authentication:** Argon2id + Access JWT (`15m`, memory, `Authorization: Bearer`) + Rotating Refresh Cookie (`7d`, `HttpOnly`, `SameSite=Lax`, `Path=/api/v1/auth`)
**Base URL (Development):** `http://localhost:5000/api/v1` (via Vite dev proxy from `http://localhost:5173`)
**Document Version:** 2.2
**Status:** Synchronized with Implemented Backend (Commit `ab05d86`)
**Last Updated:** 2026-12-23

---

## 1. Introduction

This document describes the PantryAI REST API under `/api/v1`, clearly distinguishing **implemented** Express endpoints from **planned / deferred** endpoints. Core features and deterministic substitution checks work independently of Ollama.

## 2. API Conventions

- **Route ordering:** Register static and nested paths (`/search`, `/recommend`, `/expiring`, `/:id/substitutions`, `/recipe/:recipeId/me`) **before** parameterized paths (`/:id`) in Express so dynamic matchers do not capture literal route names.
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

*(On `GET /api/v1/recipes/recommend`, `meta` includes additional recommendation metadata described in Section 6.)*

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

## 3. Health Endpoint *(Planned — Root `GET /` Status Implemented)*

The backend currently exposes a root status endpoint at `GET /` returning `200 OK` with `{ "success": true, "message": "PantryAI API is running", "data": { "service": "PantryAI API", "status": "ok" } }`. The dedicated readiness route below is planned and not yet registered in `backend/src/app.js`.

Planned base path: `/api/v1/health`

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

*(Register `/search` and `/:id/substitutions` before `/:id`.)*

| Method | Endpoint | Description | Auth | Role | Success |
|---|---|---|---|---|---|
| GET | `/` | List ingredients (paginated, optional `category`) | No | Public | 200 |
| GET | `/search` | Search by name or alias (`?q=&category=&page=&limit=`) | No | Public | 200 |
| GET | `/:id` | Get ingredient details including `unitConversions` and `allergens` | No | Public | 200 |
| GET | `/:id/substitutions` | Deterministic pantry-aware ingredient substitutions for the authenticated user | Yes | Owner | 200 |
| POST | `/` | Create ingredient in catalog *(Planned / Deferred)* | Yes | Admin | 201 |
| PUT | `/:id` | Update ingredient metadata *(Planned / Deferred)* | Yes | Admin | 200 |
| DELETE | `/:id` | Delete ingredient *(Planned / Deferred)* | Yes | Admin | 200 |

### `GET /api/v1/ingredients/:id/substitutions` *(Authenticated)*

Requires a valid Bearer access token (`401` if missing/invalid). Evaluates curated substitutions from `substitutions.seed.json` (**29 rules, 54 candidates**) strictly against the authenticated user's allergies, dietary preferences, `excludedIngredients`, and pantry stock (`userId` always derived from `req.user.id`).

**Route parameter:**
- `:id` — strict 24-character hex MongoDB `ObjectId` (`400 INVALID_RESOURCE_ID` if malformed).

**Query parameters** (strict Zod schema; unknown keys and `userId` rejected with `400 VALIDATION_ERROR`):
- `context` (optional, default `"general"`) — culinary context enum (`general`, `baking`, `sauteing`, `roasting`, `frying`, `stir-fry`, `boiling`, `simmering`, `soup`, `curry`, `sauce`, `salad`, `dressing`, `marinade`, `beverage`, `dessert`, `breakfast`, `bowl`, `side`, `thickening`, `spread`, `topping`, `garnish`, `whipping`, `scrambling`, `omelet`, `raw`, `breading`).
- `quantity` & `unit` (optional, **must be provided together**; positive finite number `<= 1,000,000`, trimmed unit `1–30` chars).
- `expiringSoonDays` (optional integer `1`–`30`, default `7`).

**Example request:**
`GET /api/v1/ingredients/6765f1a2b3c4d5e6f7a8b901/substitutions?context=sauteing&quantity=2&unit=tbsp&expiringSoonDays=7`

**Example `200 OK` response** *(illustrative example: `pantry` stock values such as `250 ml`, `"fresh"`, and `daysRemaining: 45` are sample values, and only the first ranked substitute `Olive Oil` is shown for brevity — `Vegetable Oil` is also returned when eligible and not excluded)*:

```json
{
  "success": true,
  "message": "Ingredient substitutions retrieved successfully.",
  "data": {
    "source": {
      "name": "Unsalted Butter",
      "normalizedName": "unsalted butter",
      "category": "dairy",
      "quantity": 2,
      "unit": "tbsp",
      "hasCuratedRule": true
    },
    "recipeContext": {
      "slug": null,
      "name": null,
      "category": null,
      "primaryContext": "sauteing",
      "detectedContexts": ["sauteing"],
      "contextSource": "explicit"
    },
    "safetyNotice": "Declared allergen metadata cannot guarantee the absence of cross-contamination. Always verify product labels, food freshness, and safe cooking temperatures.",
    "substitutes": [
      {
        "name": "Olive Oil",
        "normalizedName": "olive oil",
        "category": "oil",
        "contextMatchType": "specific",
        "baseCompatibilityScore": 88,
        "ratio": {
          "sourceAmount": 1,
          "sourceUnit": "tbsp",
          "targetAmount": 0.75,
          "targetUnit": "tbsp",
          "confidence": "approximate",
          "notes": "Adjust to taste for savory cooking."
        },
        "suggestedQuantity": {
          "quantity": 1.5,
          "unit": "tbsp",
          "isPrecise": false,
          "dependsOnRecipe": false
        },
        "pantry": {
          "status": "available_sufficient",
          "hasExpiredOnly": false,
          "availableQuantity": 250,
          "availableUnit": "ml",
          "requiredQuantity": 1.5,
          "requiredUnit": "tbsp",
          "availableCanonical": 250,
          "requiredCanonical": 22.5,
          "shortfallCanonical": 0,
          "canonicalUnit": "ml",
          "expiryStatus": "fresh",
          "daysRemaining": 45,
          "isLowStock": false,
          "reason": "sufficient_quantity"
        },
        "compatibility": {
          "culinaryFunctions": ["fat", "richness", "browning"],
          "tasteDifference": "Adds mild fruity and savory olive notes instead of butter's sweet dairy richness.",
          "textureDifference": "Liquid oil texture.",
          "cookingAdjustment": "Suitable for sautéing."
        },
        "safety": {
          "allergenMetadataVerified": true,
          "allergens": [],
          "compatibleDiets": ["vegan", "vegetarian", "eggetarian", "non-vegetarian", "gluten-free", "dairy-free", "nut-free"]
        }
      }
    ],
    "excludedCountByReason": {
      "allergy": 0,
      "unverifiedAllergens": 0,
      "diet": 0,
      "excludedIngredient": 0,
      "context": 0
    }
  }
}
```

**Error responses:** `400 INVALID_RESOURCE_ID` (malformed `:id`), `400 VALIDATION_ERROR` (invalid context, unpaired `quantity`/`unit`, invalid `quantity`/`unit`, out-of-range `expiringSoonDays`, `userId`, or unknown keys), `401 AUTHENTICATION_REQUIRED` / `AUTHENTICATION_FAILED` / `INVALID_ACCESS_TOKEN` / `ACCESS_TOKEN_EXPIRED`, `404 INGREDIENT_NOT_FOUND`, `429 RATE_LIMIT_EXCEEDED`, `500 INTERNAL_SERVER_ERROR`.

*(Read-only; never performs database writes, never exposes `userId`, emails, pantry `_id`, or private pantry `notes`.)*

## 6. Recipe APIs

Base path: `/api/v1/recipes`

In MVP, recipes are curated and preloaded via the idempotent CLI seed script (`npm run seed:recipes`). **No community recipe publishing or admin write routes are implemented in this milestone.** All three implemented endpoints below are public, read-only, rate-limited under the general `/api/v1` limiter (`100` requests / `15` minutes per IP), and return only published recipes (`isPublished: true`).

*(Route ordering: `/search` and `/recommend` are registered before `/:id/availability` and `/:id` so literal segments are never captured as ID parameters.)*

### Implemented Endpoints

| Method | Endpoint | Description | Auth | Role | Success |
|---|---|---|---|---|---|
| GET | `/` | List published recipes (paginated, filterable, sortable) | No | Public | 200 |
| GET | `/search` | MongoDB `$text` search with the same filters, sorting, and pagination | No | Public | 200 |
| GET | `/recommend` | Deterministic pantry-based recipe recommendations with scoring breakdown | Yes | Owner | 200 |
| GET | `/:id` | Get full details for a single published recipe | No | Public | 200 |
| GET | `/:id/availability` | Deterministic ingredient availability check against the authenticated user's pantry | Yes | Owner | 200 |
| GET | `/:id/substitutions` | Deterministic substitutions for one ingredient in a published recipe | Yes | Owner | 200 |

### Planned / Deferred Endpoints *(Not Yet Implemented)*

- `POST /api/v1/recipes`, `PUT /api/v1/recipes/:id`, `DELETE /api/v1/recipes/:id` — admin CRUD (deferred beyond current MVP milestone).

### Query Parameters (`GET /` and `GET /search`)

Unknown query keys, repeated single-value params (arrays), malformed integers, out-of-range values (never silently clamped), unsupported enums, and empty allergen entries are rejected with HTTP `400 VALIDATION_ERROR`.

| Parameter | Type / Format | Required | Default | Rules |
|---|---|---|---|---|
| `q` | String | Required on `/search` only | — | Trimmed, 1–100 chars. Passed to MongoDB `$text: { $search: q }` (matches whole stemmed words only). |
| `cuisine` | String | No | — | Trimmed, lowercased, 2–50 chars. Exact match. |
| `category` | String | No | — | Trimmed, lowercased enum: `breakfast`, `lunch`, `dinner`, `snack`, `dessert`, `beverage`, `side`, `soup`, `salad`. |
| `diet` | String | No | — | Trimmed, lowercased enum matching `User.preferences.diet`: `vegetarian`, `vegan`, `eggetarian`, `non-vegetarian`, `gluten-free`, `dairy-free`, `nut-free`. |
| `difficulty` | String | No | — | Trimmed, lowercased enum: `easy`, `medium`, `hard`. |
| `maxCookingTime` | Strict integer string | No | — | `0`–`1440` minutes (`cookingTime <= maxCookingTime`). |
| `excludeAllergens` | Comma-separated string | No | — | Each trimmed/lowercased entry 2–40 chars (max 20 entries, deduplicated; empty entries rejected). Excludes recipes containing **any** listed allergen (`$nin`). |
| `page` | Strict integer string | No | `1` | `1`–`1000`. |
| `limit` | Strict integer string | No | `12` | `1`–`50`. |
| `sort` | String | No | `newest` *(relevance on `/search` if omitted)* | Enum: `newest`, `cookingTime`, `name` (case-sensitive). |

### Dietary Filter & Sorting Behavior

- **Dietary hierarchy:**
  - `diet=vegetarian` matches recipes tagged `vegetarian` **or** `vegan` (`{ dietaryTags: { $in: ["vegetarian", "vegan"] } }`).
  - `diet=vegan` matches `vegan` recipes **only** (`{ dietaryTags: "vegan" }`) so dairy/honey vegetarian dishes are never returned.
  - `diet=eggetarian` and all other dietary tags use **exact matching only**. `eggetarian` never automatically matches `vegetarian` or `vegan`, and vice versa.
- **Sorting:**
  - `GET /`: `newest` (`createdAt` desc, `_id` desc), `cookingTime` (`cookingTime` asc, `_id` asc), `name` (`name` asc, `_id` asc).
  - `GET /search`: when `sort` is omitted, results rank by MongoDB `$meta: "textScore"` (`name` weight `5`, `description` weight `1`) with `createdAt: -1, _id: -1` tie-breakers. Passing `sort=newest`, `sort=cookingTime`, or `sort=name` explicitly overrides relevance sorting with the requested sort order.

### Public Response Sanitization

Even on lean queries, explicit projections and allowlist formatters ensure internal fields (`_id`, `__v`, `createdBy`, `isPublished`, and text-search `score`) are **never** exposed. `_id` is mapped to string `id`.

### Example: `GET /api/v1/recipes?cuisine=indian&difficulty=easy&maxCookingTime=30&diet=vegetarian&excludeAllergens=peanuts,dairy&page=1&limit=12&sort=cookingTime`

**200 OK**

```json
{
  "success": true,
  "message": "Recipes retrieved successfully.",
  "data": [
    {
      "id": "6765f1a2b3c4d5e6f7a8b9c0",
      "slug": "quick-vegetable-poha",
      "name": "Quick Vegetable Poha",
      "description": "Light flattened rice tossed with mustard seeds, green peas, potato, turmeric, fresh lemon juice, and cilantro for a warm weekday breakfast.",
      "category": "breakfast",
      "cuisine": "indian",
      "difficulty": "easy",
      "prepTime": 10,
      "cookingTime": 15,
      "servings": 2,
      "dietaryTags": ["vegan", "vegetarian", "dairy-free", "gluten-free", "nut-free"],
      "allergens": [],
      "imageUrl": null,
      "isCurated": true,
      "createdAt": "2026-12-20T10:00:00.000Z"
    }
  ],
  "meta": {
    "page": 1,
    "limit": 12,
    "total": 1,
    "totalPages": 1
  }
}
```

When no recipes match (or `total === 0`), the endpoint returns `200` with `data: []` and `meta.totalPages: 0`.

### Example: `GET /api/v1/recipes/:id`

**200 OK**

```json
{
  "success": true,
  "message": "Recipe retrieved successfully.",
  "data": {
    "id": "6765f1a2b3c4d5e6f7a8b9c0",
    "slug": "quick-vegetable-poha",
    "name": "Quick Vegetable Poha",
    "description": "Light flattened rice tossed with mustard seeds, green peas, potato, turmeric, fresh lemon juice, and cilantro for a warm weekday breakfast.",
    "category": "breakfast",
    "cuisine": "indian",
    "difficulty": "easy",
    "prepTime": 10,
    "cookingTime": 15,
    "servings": 2,
    "dietaryTags": ["vegan", "vegetarian", "dairy-free", "gluten-free", "nut-free"],
    "allergens": [],
    "imageUrl": null,
    "isCurated": true,
    "createdAt": "2026-12-20T10:00:00.000Z",
    "ingredients": [
      {
        "ingredientId": null,
        "name": "flattened rice",
        "quantity": 1.5,
        "unit": "cup",
        "notes": "rinsed and drained",
        "required": true
      }
    ],
    "instructions": [
      "Rinse the flattened rice briefly in a colander until softened and set aside to drain for 5 minutes."
    ],
    "nutrition": {
      "perServing": true,
      "calories": 265,
      "protein": 5,
      "carbohydrates": 42,
      "fat": 9,
      "source": "PantryAI estimate"
    },
    "source": {
      "name": "PantryAI Curated",
      "url": null,
      "license": "original",
      "attribution": "Original recipe authored for PantryAI."
    },
    "updatedAt": "2026-12-20T10:00:00.000Z"
  }
}
```

*(Optional fields `category`, `prepTime`, `imageUrl`, `nutrition`, `source`, `ingredients[].ingredientId`, `ingredients[].quantity`, `ingredients[].unit`, and `ingredients[].notes` may be `null` when unavailable.)*

### `GET /api/v1/recipes/:id/availability` *(Authenticated)*

Requires a valid Bearer access token (`401` if missing/invalid). Evaluates one published recipe (`404 RECIPE_NOT_FOUND` if missing or unpublished; `400 INVALID_RESOURCE_ID` if malformed) strictly against the authenticated user's own `pantryitems` (never exposes another user's pantry data, `userId`, `_id`, `__v`, or `createdBy`).

- **Matching priority (deterministic, no AI/fuzzy matching):**
  1. Exact `ingredientId` match when set (`matchMethod: "id"`). Never falls back to name/alias when an explicit `ingredientId` is absent from pantry.
  2. Exact normalized `Ingredient.normalizedName` fallback (`matchMethod: "name"`), then `Ingredient.aliases` (`matchMethod: "alias"`). Multiple distinct pantry matches report `status: "ambiguous"`.
- **Expiry rules:** Expired pantry items (`daysRemaining < 0`) report `status: "expired"` and never count as available. Items expiring today (`daysRemaining === 0`) remain usable.
- **Unit conversions:** Uses exact intra-dimension conversions or explicit per-ingredient `unitConversions` overrides only. Incompatible dimensions or unknown/missing units report `status: "unit_mismatch"` without inventing quantities.
- **Deterministic 4-pass stock allocation (anti-double-count):**
  1. Required ingredients with explicit quantities (deduct exact canonical amounts).
  2. Required ingredients with unspecified quantities (`quantity: null`).
  3. Optional ingredients with explicit quantities.
  4. Optional ingredients with unspecified quantities (`quantity: null`).
  Results in `ingredients[]` are always returned in the **original recipe order**.
- **Shared unquantified stock uncertainty:** Unspecified-quantity lines never invent deductions. If usable stock remains, they return `status: "available"`; if higher-priority allocations exhausted stock, they return `status: "insufficient"` with `reason: "already_allocated"`. When multiple recipe lines share one pantry item and at least one has `quantity: null`, every affected line sets `sharedUnquantifiedStock: true` and unquantified available lines use `reason: "shared_unquantified_stock"`.
- **Metrics semantics:**
  - `availabilityPercent` (`0`–`100`): Rounded percentage of **required** ingredient lines with `status: "available"`. It measures line-level readiness, **not** partial quantity coverage (`insufficient`, `expired`, `missing`, `unit_mismatch`, and `ambiguous` required lines contribute `0%`). Returns `0` when `requiredCount === 0`.
  - `isCookable` (`boolean`): `true` only when `requiredCount > 0` and every required ingredient line is `available`. Optional ingredients do **not** affect `availabilityPercent` or `isCookable`.

**200 OK**

```json
{
  "success": true,
  "message": "Recipe availability calculated successfully.",
  "data": {
    "recipe": {
      "id": "6765f1a2b3c4d5e6f7a8b9c0",
      "slug": "quick-vegetable-poha",
      "name": "Quick Vegetable Poha",
      "servings": 2
    },
    "isCookable": false,
    "availabilityPercent": 50,
    "summary": {
      "totalIngredients": 3,
      "requiredCount": 2,
      "optionalCount": 1,
      "availableRequiredCount": 1,
      "missingRequiredCount": 0,
      "insufficientRequiredCount": 1,
      "expiredRequiredCount": 0,
      "unitMismatchRequiredCount": 0,
      "ambiguousRequiredCount": 0,
      "missingOptionalCount": 1
    },
    "ingredients": [
      {
        "name": "salt",
        "required": true,
        "recipeQuantity": null,
        "recipeUnit": null,
        "matchMethod": "id",
        "sharedUnquantifiedStock": true,
        "status": "insufficient",
        "reason": "already_allocated",
        "conversion": {
          "canonicalUnit": "ml",
          "requiredQuantity": null,
          "availableQuantity": 0,
          "shortfallQuantity": null
        },
        "pantryItem": {
          "id": "6765f1a2b3c4d5e6f7a8b9d2",
          "ingredientId": "6765f1a2b3c4d5e6f7a8b9c1",
          "ingredientName": "Salt",
          "quantity": 2,
          "unit": "tsp",
          "expiryDate": null,
          "daysRemaining": null,
          "expiryStatus": "no_expiry"
        }
      }
    ]
  }
}
```

Ingredient statuses: `"available"`, `"insufficient"`, `"missing"`, `"expired"`, `"unit_mismatch"`, `"ambiguous"`.

### `GET /api/v1/recipes/recommend` *(Authenticated)*

Requires a valid Bearer access token (`401` if missing/invalid). Reuses the exact `recipeAvailabilityService` matching, conversion, expiry, and 4-pass allocation rules across all eligible published recipes.

**Query parameters** (strict Zod validation; unknown keys rejected with `400 VALIDATION_ERROR`):
- `cuisine`, `category`, `diet`, `difficulty`, `maxCookingTime` (`0`–`1440`), `excludeAllergens` (comma-separated, max 20)
- `expiringSoonDays` (`1`–`90`, default `7`) — controls the recommendation expiry bonus only (does not alter Step 7 availability expiry status)
- `onlyCookable` (`"true"`/`"false"`, default `false`)
- `usePreferences` (`"true"`/`"false"`, default `true`)
- `page` (`1`–`1000`, default `1`), `limit` (`1`–`50`, default `12`)

**Preference & safety rules:**
- **Saved allergies (`User.preferences.allergies`)** are **always** enforced as hard exclusions and unioned with query `excludeAllergens`, even when `usePreferences=false`. *(Matching uses declared recipe allergen metadata only; it does not guarantee protection against undeclared allergens or cross-contamination.)*
- **Saved dietary preferences (`User.preferences.diet`)** apply when `usePreferences=true` and are **intersected** with any query `diet` (never weakened — e.g., saved `vegan` + query `vegetarian` returns only `vegan` recipes).
- **Saved excluded ingredients (`User.preferences.excludedIngredients`)** apply as exact normalized hard exclusions when `usePreferences=true`.
- **Saved cuisines (`User.preferences.cuisines`)** add a `+5` ranking bonus when `usePreferences=true`. An explicit `cuisine` query parameter remains a hard filter.

**Scoring formula** *(named constants in `recipeRecommendationService.js`)*:

`score = availabilityScore + cookableBonus + expiryBonus + cuisinePreferenceBonus - missingPenalty - insufficientPenalty - expiredPenalty - unitMismatchPenalty - ambiguousPenalty`

- `availabilityScore`: `availabilityPercent * 0.6` (`0`–`60`)
- `cookableBonus`: `+25` if `isCookable === true`
- `expiryBonus`: `+10` per unique expiring-soon required pantry item used, `+3` per unique expiring-soon optional pantry item used, capped at **`+25`** (expired items never earn bonuses; each pantry item is counted at most once)
- `cuisinePreferenceBonus`: `+5` if `recipe.cuisine` matches saved preferences
- Penalties (required lines only): missing `-8`, insufficient `-4`, expired `-6`, unit mismatch `-2`, ambiguous `-2`
- Recipes with `requiredCount === 0` are excluded.
- Tie-breaking order: `score` desc → `isCookable` desc → `availabilityPercent` desc → `missingRequiredCount` asc → `cookingTime` asc → `name` asc → `id` asc.
- Empty pantry returns eligible published recipes with `availabilityPercent: 0` (unless `onlyCookable=true`).

**Scaling note:** For the MVP catalog, all eligible published candidates are scored in memory before pagination to guarantee exact global ranking and pagination metadata. Larger catalogs (thousands+ recipes) should introduce a bounded candidate pre-filter in a future iteration.

**200 OK** response shape includes `data: [{ recipe, recommendation: { score, isCookable, availabilityPercent, scoreBreakdown, expiringIngredientsUsed, summary } }]` and `meta: { page, limit, total, totalPages, expiringSoonDays, preferencesApplied, effectiveAllergens }`. Public fields only (never exposes `userId`, `createdBy`, `isPublished`, `_id`, or `__v`).

### `GET /api/v1/recipes/:id/substitutions` *(Authenticated)*

Requires a valid Bearer access token (`401` if missing/invalid). Evaluates curated substitutions for one ingredient belonging to the specified published recipe, strictly scoped to `req.user.id`.

**Route parameter:**
- `:id` — strict 24-character hex MongoDB `ObjectId` (`400 INVALID_RESOURCE_ID` if malformed).

**Query parameters** (strict Zod schema `recipeSubstitutionQuerySchema`; unknown keys rejected with `400 VALIDATION_ERROR`):
- `ingredient` (**required**) — ingredient name/alias (trimmed `1–80` chars) or 24-hex `ObjectId`. Recipe lines with `ingredientId: null` are resolved safely through the `Ingredient` catalog.
- `context` (optional) — validated culinary context enum; when omitted, context is conservatively inferred from recipe category, ingredient notes, and instructions (falling back to `"general"` when uncertain).
- `expiringSoonDays` (optional integer `1`–`30`, default `7`).

**Authoritative recipe quantities:** Client-supplied `quantity`, `unit`, and `userId` query parameters are **rejected** with `400 VALIDATION_ERROR`. Suggested substitute quantities are always calculated from the published recipe's own quantity and unit.

**Safety & pantry behavior:**
- Declared user allergies (normalized across canonical aliases plus custom raw strings) are unconditionally excluded using the union of curated `verifiedAllergens` and live `Ingredient.allergens`.
- Missing or unverified allergen metadata fails closed (`excludedCountByReason.unverifiedAllergens`).
- Ordinary `diet` (vegan satisfies vegetarian; eggetarian distinct) and `excludedIngredients` are filtered separately from allergies.
- Pantry availability statuses: `available_sufficient`, `available_low_stock`, `quantity_unknown`, `unavailable` (expired-only stock is marked `unavailable` with `hasExpiredOnly: true`).
- Ranked deterministically: fresh sufficient → low-stock / expiring-soon / partial shortfall → quantity unknown → unavailable.

**Response envelope (`200 OK`):** Same `data` structure as `GET /api/v1/ingredients/:id/substitutions`, with `recipeContext` populated (`slug`, `name`, `category`, `primaryContext`, `detectedContexts`, `contextSource`).

**Error responses:**

| Status | Code | When |
|---|---|---|
| `400` | `INVALID_RESOURCE_ID` | Malformed recipe `:id`. |
| `400` | `VALIDATION_ERROR` | Missing/blank `ingredient`, invalid `context`/`expiringSoonDays`, attempted `quantity`/`unit`/`userId` override, or unknown query keys. |
| `401` | `AUTHENTICATION_REQUIRED` / `AUTHENTICATION_FAILED` | Missing, invalid, or expired Bearer access token (`INVALID_ACCESS_TOKEN` / `ACCESS_TOKEN_EXPIRED` when token verification fails). |
| `404` | `RECIPE_NOT_FOUND` | Recipe does not exist or has `isPublished: false`. |
| `404` | `RECIPE_INGREDIENT_NOT_FOUND` | Requested ingredient does not belong to the recipe. |
| `404` | `INGREDIENT_NOT_FOUND` | Requested ingredient could not be resolved in the catalog. |
| `409` | `AMBIGUOUS_INGREDIENT` | Ingredient alias or recipe lines matched multiple entries. |
| `429` | `RATE_LIMIT_EXCEEDED` | General `/api/v1` IP rate limit exceeded. |

### Error Responses

| Status | Code | When |
|---|---|---|
| `400` | `VALIDATION_ERROR` | Invalid or unknown query parameters on `/` or `/search` (includes `errors: [{ field, message }]`). |
| `400` | `INVALID_RESOURCE_ID` | `:id` is not a strict 24-character hex MongoDB `ObjectId`. |
| `404` | `RECIPE_NOT_FOUND` | Recipe does not exist or has `isPublished: false`. |
| `429` | `RATE_LIMIT_EXCEEDED` | General `/api/v1` IP rate limit exceeded. |
| `500` | `INTERNAL_SERVER_ERROR` | Unexpected database/server error (details never leaked in production/test). |

```json
{
  "success": false,
  "message": "Recipe not found.",
  "code": "RECIPE_NOT_FOUND"
}
```

## 7. Pantry Inventory APIs *(Implemented)*

Base path: `/api/v1/pantry` *(supersedes the legacy `/api/v1/inventory` batch draft)*

All six endpoints require a valid Bearer access token (`401` if missing/invalid) and scope every read/write strictly by `req.user.id`. Accessing or modifying another user's pantry item returns `404` without leaking existence. Unknown fields and `userId` injection are rejected with `400 VALIDATION_ERROR`.

*(Route ordering: `/expiring` is registered before `/:id` so it is never captured as an ID param.)*

| Method | Endpoint | Description | Auth | Role | Success |
|---|---|---|---|---|---|
| GET | `/expiring` | Get authenticated user's pantry items expiring within `?days=7` (`1–90`) plus already-expired items | Yes | Owner | 200 |
| POST | `/` | Add an ingredient to the user's pantry (`409` if the user already has that ingredient) | Yes | Owner | 201 |
| GET | `/` | List authenticated user's pantry items (paginated, filterable, sortable) | Yes | Owner | 200 |
| GET | `/:id` | Get one pantry item belonging to the authenticated user | Yes | Owner | 200 |
| PATCH | `/:id` | Partially update `quantity`, `unit`, `expiryDate`, `lowStockThreshold`, or `notes` | Yes | Owner | 200 |
| DELETE | `/:id` | Remove a pantry item belonging to the authenticated user | Yes | Owner | 200 |

### `POST /api/v1/pantry` Request

```json
{
  "ingredientId": "65f1a2b3c4d5e6f7a8b9c0d1",
  "quantity": 2,
  "unit": "kg",
  "expiryDate": "2027-01-10",
  "lowStockThreshold": 0.5,
  "notes": "Organic bag"
}
```

- One pantry item per `(userId, ingredientId)` enforced by a unique compound index.
- `quantity` must be a finite number `> 0` and `<= 1,000,000`.
- `unit` is normalized (lowercase/trimmed, `1–30` chars) and validated against the referenced `Ingredient`'s supported units and conversion rules (no invented conversions).
- `expiryDate` is optional/nullable; valid ISO dates/datetimes normalize to UTC calendar midnight (`YYYY-MM-DDT00:00:00.000Z`). Past dates are allowed so expired stock can be tracked. Impossible/rollover dates (e.g., `2026-02-31`, `2026-02-31T00:00:00.000Z`) are rejected.
- `lowStockThreshold` is optional/nullable (finite `>= 0`), interpreted in the same unit as `quantity`.
- `notes` is optional/nullable trimmed string (max `200` chars).

### `PATCH /api/v1/pantry/:id` Rules

- Partial update of `quantity`, `unit`, `expiryDate`, `lowStockThreshold`, and/or `notes` (at least one required).
- When `unit` changes, `lowStockThreshold` (a non-negative number or `null`) must be explicitly supplied to keep threshold semantics consistent with the new unit.

### Listing & Expiry Filters

- `GET /api/v1/pantry` supports `page` (`1–1000`, default `1`), `limit` (`1–50`, default `12`), `sort` (`updated`, `expiry`, `name`), plus category/expiry/low-stock filters validated strictly by `pantryValidators.js`.
- `expiryStatus` is computed in UTC calendar days: `"expired"` (`daysRemaining < 0`), `"expiring_soon"` (`0 <= daysRemaining <= windowDays`), `"fresh"`, or `"no_expiry"`. Items remain usable through `23:59:59.999Z` of their `expiryDate` UTC day.

## 8. Meal Planning & Shopping List APIs *(Implemented)*

Base path: `/api/v1/meal-plans` *(supersedes the legacy `/api/v1/mealplans` weekly-replacement draft)*

All nine endpoints require a valid Bearer access token (`401` if missing/invalid) and scope every read/write strictly by `req.user.id`. Accessing or modifying another user's plan, meal slot, or shopping list returns `404` without leaking existence. Unknown fields, `userId` injection, and `recipeId` edits on `PATCH` are rejected with `400 VALIDATION_ERROR`.

Public responses map `_id` → `id` and never expose `userId`, `_id`, `__v`, `createdBy`, or `isPublished`.

| Method | Endpoint | Description | Auth | Role | Success |
|---|---|---|---|---|---|
| POST | `/` | Create a new meal plan (`name`, `startDate`, `endDate`) | Yes | Owner | 201 |
| GET | `/` | List authenticated user's meal plans (paginated, optional `activeOn`) | Yes | Owner | 200 |
| GET | `/:id` | Get plan details with scheduled meals sorted deterministically and public recipe summaries | Yes | Owner | 200 |
| PATCH | `/:id` | Update `name`, `startDate`, and/or `endDate` (rejects shrinking over existing meals with `409`) | Yes | Owner | 200 |
| DELETE | `/:id` | Delete a meal plan and all embedded meals atomically | Yes | Owner | 200 |
| POST | `/:id/meals` | Add a published recipe to a `(date, mealType)` slot | Yes | Owner | 201 |
| PATCH | `/:id/meals/:mealId` | Update `date`, `mealType`, `servings`, `status`, or `notes` on a scheduled meal | Yes | Owner | 200 |
| DELETE | `/:id/meals/:mealId` | Remove a scheduled meal atomically via `$pull` | Yes | Owner | 200 |
| GET | `/:id/shopping-list` | Dynamically calculate missing, insufficient, unconvertible, and ambiguous ingredients | Yes | Owner | 200 |

### Request Validation & Key Parameters

- **`POST /`** — `{ name, startDate, endDate }`: `name` trimmed `1–100` chars; `startDate`/`endDate` strict ISO date/datetime strings normalized to UTC midnight (`endDate >= startDate`, `1–31` inclusive calendar dates; impossible/rollover dates rejected).
- **`GET /`** — query params: optional `activeOn` (strict ISO date/datetime → UTC midnight matching `startDate <= activeOn <= endDate`), `page` (`1–1000`, default `1`), `limit` (`1–50`, default `12`). Sorted deterministically by `{ startDate: -1, _id: -1 }`.
- **`PATCH /:id`** — at least one of `{ name, startDate, endDate }`. Single-date updates are validated against the existing counterpart date and guarded atomically against concurrent date changes and orphaned meals (`409 MEAL_PLAN_DATE_CONFLICT`).
- **`POST /:id/meals`** — `{ date, mealType, recipeId, servings?, notes? }`: `mealType` ∈ `breakfast | lunch | dinner | snack`; `recipeId` must reference a published `Recipe` (`404 RECIPE_NOT_FOUND`); `servings` optional integer `1–50` (defaults to `recipe.servings`); `notes` optional nullable trimmed string max `200`. Enforces `startDate <= date <= endDate`, max `100` meals per plan, and no duplicate `(date, mealType, recipeId)` atomically via MongoDB single-document conditional `findOneAndUpdate`.
- **`PATCH /:id/meals/:mealId`** — at least one of `{ date, mealType, servings, status, notes }`; `status` ∈ `planned | cooked | skipped`. Uses `arrayFilters` and conditional `$and` / `$not: $elemMatch` filters to prevent concurrent duplicate slot moves (`409 DUPLICATE_MEAL_SLOT` / `409 MEAL_UPDATE_CONFLICT`). `recipeId` changes are rejected.
- **`GET /:id` unavailable recipes:** Meals referencing a recipe that was later unpublished or deleted return `recipe: null`, and their IDs appear in `meta.unavailableRecipes`.

### `GET /api/v1/meal-plans/:id/shopping-list?includeOptional=false`

Calculated dynamically without mutating any `PantryItem`, `Recipe`, or `MealPlan` records:

- **Query parameter:** `includeOptional` strict `"true"` / `"false"` string, default `false`.
- **Eligible meals:** Includes only `status === "planned"`. `cooked` and `skipped` meals are excluded. Optional recipe ingredients are excluded unless `includeOptional=true`.
- **Ingredient resolution priority (4 batch reads, cached per distinct recipe):**
  1. Explicit `ingredientId` → exact `Ingredient` catalog ID only (never falls back to name if missing).
  2. Exact catalog `normalizedName`.
  3. Exact catalog alias.
  4. Unlinked exact normalized name (never deducts pantry stock).
  - Multiple catalog matches mark the group `ambiguous` without guessing or deducting stock. Different names resolving to the same canonical `Ingredient` ID (e.g., `"aloo"` and `"potato"`) aggregate into one group even with an empty pantry.
- **Serving scaling & conversions:** Scales each quantified ingredient by `meal.servings / recipe.servings` (guarded against non-positive/non-finite servings — invalid `recipe.servings` skips division and reports `invalid_recipe_servings` in `meta.unavailableRecipes` and `unconvertibleEntries`). Uses dimension-safe `convertToCanonical()` only; never guesses cross-dimension or size conversions.
- **Pantry allocation & expiry:** Allocates each `PantryItem` at most once per canonical `Ingredient` group. Expired stock (`daysRemaining < 0`) is excluded from usable stock and surfaced via `expiredStock: true` and `expiredPantry`. Unconvertible pantry units are flagged in `unconvertibleEntries` and never treated as usable.
- **Deterministic primary status precedence:**
  1. `ambiguous` — catalog identity is ambiguous.
  2. `unconvertible` — any required entry is unconvertible or unspecified (`"to taste"`), even if convertible stock alone covers the known portion.
  3. `unavailable` — no usable stock exists for an otherwise measurable requirement (missing or expired).
  4. `insufficient` — usable stock covers part of the measurable requirement.
  5. `sufficient` — fully covered (omitted from `items[]`, counted in `summary.coveredCount`).
  - `shortfallQuantity`, `expiredStock`, `expiredPantry`, `hasUnspecifiedQuantity`, `unconvertibleEntries`, `unspecifiedEntries`, `needsManualReview`, and `sources` are preserved independently of primary status.
- **Response structure (`200 OK`):** `data: { items, summary: { totalGroups, toBuyCount, unavailableCount, insufficientCount, unconvertibleCount, ambiguousCount, coveredCount } }` and `meta: { mealPlanId, mealsEvaluated, includeOptional, unavailableRecipes }`.

### Error Responses

| Status | Code | When |
|---|---|---|
| `400` | `VALIDATION_ERROR` | Invalid body/query, unknown fields, `userId` injection, invalid/rollover dates, reversed or `> 31`-day range, empty `PATCH`. |
| `400` | `INVALID_RESOURCE_ID` | `:id` or `:mealId` is not a strict 24-hex MongoDB `ObjectId`. |
| `400` | `MEAL_DATE_OUT_OF_RANGE` | Meal `date` falls outside `[startDate, endDate]`. |
| `401` | `AUTHENTICATION_REQUIRED` / `AUTHENTICATION_FAILED` | Missing, invalid, or expired Bearer access token. |
| `404` | `MEAL_PLAN_NOT_FOUND` | Plan does not exist or belongs to another user. |
| `404` | `MEAL_NOT_FOUND` | Meal slot does not exist in the owned plan. |
| `404` | `RECIPE_NOT_FOUND` | Referenced recipe does not exist or has `isPublished: false`. |
| `409` | `DUPLICATE_MEAL_SLOT` | Duplicate `(date, mealType, recipeId)` combination in the same plan. |
| `409` | `MEAL_PLAN_DATE_CONFLICT` | Date update would orphan existing scheduled meals or dates changed concurrently. |
| `409` | `MEAL_PLAN_LIMIT_EXCEEDED` | Plan already contains `100` meals. |
| `409` | `MEAL_UPDATE_CONFLICT` / `MEAL_PLAN_CONFLICT` | Concurrent modification conflict; refresh and retry. |

### Account Deletion Cleanup

Account deletion (`DELETE /api/v1/auth/me` and recovery sweep) deletes user-owned dependent collections in strict order: **`sessions` → `pantryitems` → `mealplans` → `favorites` → `reviews` → `users`**. Shared `recipes` and `ingredients` are never deleted. Interrupted deletions remain locked in `accountStatus: "deleting"` and retry idempotently via the startup recovery sweep or `npm run cleanup:deleting-accounts`.

## 9. AI Assistant & Substitution Integration APIs *(Implemented)*

Base path: `/api/v1/ai`

All AI endpoints require Bearer authentication (`401` if missing/invalid). `POST /api/v1/ai/chat` is protected by a per-user rate limiter (**20 requests / 15 minutes** per authenticated `req.user.id`).

*(Standalone deterministic substitutions are served at `GET /api/v1/recipes/:id/substitutions` and `GET /api/v1/ingredients/:id/substitutions`; see Sections 5 and 6.)*

### Implemented Endpoints

| Method | Endpoint | Description | Auth | Role | Success |
|---|---|---|---|---|---|
| GET | `/status` | Check local Ollama availability and configured model status | Yes | Owner | 200 |
| POST | `/chat` | Non-streaming kitchen-aware cooking chat with deterministic recipe and substitution safeguards | Yes | Owner | 200 |

### Planned / Deferred Endpoints *(Not Yet Implemented)*

- `POST /api/v1/ai/substitute`, `GET/DELETE /api/v1/ai/conversations`, and `POST /api/v1/ai/generate-recipe` are deferred beyond the current milestone.

### `GET /api/v1/ai/status`

Returns `{ success: true, message, data: { enabled, provider, ollamaAvailable, model, modelInstalled, message } }`. Reflects local LLM availability only — deterministic PantryAI recipe and substitution checks may still respond when Ollama is offline or a model is missing.

### `POST /api/v1/ai/chat` Request & Response

**Request body** (strict Zod schema `aiChatBodySchema`; `userId`, `model`, `systemPrompt`, and unknown keys rejected with `400 INVALID_AI_REQUEST`):

```json
{
  "message": "What can I substitute for butter for sautéing?",
  "conversationHistory": [
    { "role": "user", "content": "I am making pasta tonight." },
    { "role": "assistant", "content": "Happy to help with your pasta!" }
  ],
  "context": {
    "useKitchenContext": true,
    "includePantry": true,
    "includePreferences": true,
    "includeRecipes": true,
    "includeMealPlan": true,
    "expiringSoonDays": 7
  }
}
```

- `message`: required trimmed string (`1–1500` chars).
- `conversationHistory`: optional array of `{ role: "user" | "assistant", content: 1–2000 chars }`, max `12` entries and `8000` total chars (backend compacts further to max `8` messages / `3000` chars when kitchen context or substitution context is attached).
- `context`: optional strict object; defaults shown above (`expiringSoonDays`: integer `1–30`).

**Example `200 OK` response for the substitution request above** *(deterministic; Ollama is not invoked. General cooking and recipe-grounded chat responses instead return `message: "AI response generated successfully."`, `model: "qwen3:1.7b"`, `provider: "ollama"`, `generationMode: "llm"`, and omit `metadata.substitution`)*:

```json
{
  "success": true,
  "message": "Verified deterministic substitution response returned.",
  "data": {
    "reply": "Verified PantryAI substitutions for Unsalted Butter:\n\n- Olive Oil\n  Ratio (approximate — results may vary): For every 1 tbsp of Unsalted Butter, use 0.75 tbsp of Olive Oil. Adjust to taste for savory cooking.\n  Pantry availability: present (250 ml), exact sufficiency unknown.\n\n- Vegetable Oil\n  Ratio (approximate — results may vary): For every 1 tbsp of Unsalted Butter, use 0.75 tbsp of Vegetable Oil. Adjust to taste for savory cooking.\n  Pantry availability: not in pantry.\n\nCooking notes:\n- Olive Oil: Taste: Adds mild fruity and savory olive notes instead of butter's sweet dairy richness. Texture: Liquid oil texture. Adjustment: Suitable for sautéing.\n- Vegetable Oil: Taste: Neutral flavor. Adjustment: Suitable for sautéing.\n\nDeclared allergen metadata cannot guarantee the absence of cross-contamination. Always verify product labels, food freshness, and safe cooking temperatures.",
    "model": null,
    "provider": "pantryai",
    "metadata": {
      "finishReason": "deterministic_fallback",
      "durationMs": 12,
      "historyMessagesUsed": 0,
      "contextUsed": null,
      "safetyNotice": "Declared allergen metadata cannot guarantee the absence of cross-contamination. Always verify product labels, food freshness, and safe cooking temperatures.",
      "generationMode": "deterministic_fallback",
      "substitution": {
        "substitutionUsed": true,
        "substitutionSourceRecognized": true,
        "approvedCandidatesCount": 2,
        "excludedByAllergyCount": 0,
        "excludedByDietCount": 0,
        "excludedByPreferenceCount": 0,
        "substitutionAvailabilityIncluded": true
      }
    }
  }
}
```

### Substitution Integration in `POST /api/v1/ai/chat`

1. **Intent detection & ordering:** Conservative deterministic substitution detection (`substitutionFallback.js`) runs **before** generic recipe recommendation fallback so substitution requests always pass through deterministic safety filtering. General cooking questions (e.g., *"How do I boil potatoes?"*) remain unaffected.
2. **Catalog resolution:** Resolves the source ingredient strictly against `Ingredient` canonical names and aliases (reusing `buildCatalogIndex`). Unknown, ambiguous, or multi-ingredient requests produce a deterministic clarification without calling Ollama.
3. **Strict deterministic grounding:** Verified substitution replies are composed deterministically from curated, context-filtered catalog fields (`ratio.notes`, `tasteDifference`, `textureDifference`, `cookingAdjustment`) capped at **3** candidates. Free-form Qwen3 prose is never emitted into substitution responses, preventing unsupported cooking claims, invented ratios, or stock misstatements.
4. **Deterministic response behavior** (Ollama bypassed; `model: null`, `provider: "pantryai"`, `metadata.generationMode: "deterministic_fallback"`, `metadata.finishReason: "deterministic_fallback"`):
   - Verified substitution requests with eligible candidates (returns authoritative ratios, pantry availability, and context-filtered curated notes directly).
   - Multiple ingredients requested, ambiguous alias, or ingredient not recognized in catalog.
   - No curated substitution rule exists for the recognized ingredient.
   - Zero eligible candidates remain (allergy, unverified allergen metadata, diet, excluded-ingredient, or context exclusions).
5. **Context & safety flags:**
   - Declared allergies are **always** enforced, even when `includePreferences: false` or `useKitchenContext: false`.
   - `includePantry: false` skips `PantryItem` queries and omits stock quantities/availability from both prompt and response (`substitutionAvailabilityIncluded: false`).
   - `useKitchenContext: false` omits ordinary kitchen/pantry context while keeping mandatory allergy enforcement active for substitution requests.

### `metadata.substitution` Fields *(Counts Only — Present on Substitution Requests)*

| Field | Type | Meaning |
|---|---|---|
| `substitutionUsed` | boolean | `true` when the message entered the deterministic substitution flow. |
| `substitutionSourceRecognized` | boolean | `true` when the source ingredient resolved uniquely in the catalog. |
| `approvedCandidatesCount` | integer | Total backend-approved eligible candidates (up to 3 are rendered deterministically in chat replies). |
| `excludedByAllergyCount` | integer | Candidates excluded by declared user allergies (including normalized aliases). |
| `excludedByDietCount` | integer | Candidates excluded by saved dietary preferences. |
| `excludedByPreferenceCount` | integer | Candidates excluded by saved `excludedIngredients`. |
| `substitutionAvailabilityIncluded` | boolean | Whether user pantry availability was evaluated and included. |

### Safety & Limitations

- **Curated-only verification:** Only rules in `substitutions.seed.json` (**29 rules, 54 candidates**) are treated as verified by PantryAI. Unsupported ingredients return a deterministic notice rather than implying no real-world alternatives exist.
- **Ratio precision:** Curated ratios distinguish `exact`, `approximate`, `depends_on_recipe`, and `null` (no reliable fixed ratio). Cross-dimension equivalents are explicitly noted and never disguised as standard unit conversions.
- **Fail-closed allergen metadata:** Empty or missing `Ingredient.allergens` is never treated as proof of safety; candidates lacking explicit `allergenMetadataVerified: true` and valid live allergen arrays fail closed (`unverifiedAllergens`). Unverified `light coconut milk` entries were removed from the approved catalog.
- **Cross-contamination:** Declared allergen metadata cannot guarantee the absence of undeclared allergens or cross-contamination.
- **Deterministic substitution explanations:** Verified substitution replies in `POST /api/v1/ai/chat` do not invoke Qwen3; all ratios, pantry availability, and context-filtered qualitative cooking notes come exclusively from curated backend catalog data. Generic cooking chat and recipe-grounded Q&A continue to use Qwen3.

### AI Error Responses

| Status | Code | When |
|---|---|---|
| `400` | `INVALID_AI_REQUEST` | Invalid message, history, forbidden fields (`userId`, `model`, `systemPrompt`), or unknown `context` keys. |
| `401` | `AUTHENTICATION_REQUIRED` | Missing or invalid Bearer access token. |
| `413` | `AI_CONTEXT_TOO_LARGE` | Serialized kitchen context exceeds `MAX_CONTEXT_CHARS` (`5000`). |
| `429` | `RATE_LIMIT_EXCEEDED` | Exceeded 20 AI chat requests per 15 minutes for the authenticated user. |
| `502` | `AI_GENERATION_FAILED` | Unexpected or malformed response from Ollama (no stack/path details leaked). |
| `503` | `AI_DISABLED` | `AI_ENABLED=false` on the server. |
| `503` | `OLLAMA_UNAVAILABLE` | Ollama unreachable (non-substitution requests; substitution requests do not invoke Ollama). |
| `503` | `MODEL_NOT_FOUND` | Configured model missing in Ollama (non-substitution requests; substitution requests do not invoke Ollama). |
| `504` | `AI_TIMEOUT` | Ollama exceeded `AI_TIMEOUT_MS`. |

## 10. Favorites APIs *(Implemented)*

Base path: `/api/v1/favorites`

All four endpoints require a valid Bearer access token (`401` if missing/invalid) and scope every read/write strictly by `req.user.id`. Responses never expose `userId`, `createdBy`, or `__v`.

| Method | Endpoint | Description | Auth | Role | Success |
|---|---|---|---|---|---|
| GET | `/` | List authenticated user's saved recipes (paginated, batch-fetched recipes) | Yes | Owner | 200 |
| GET | `/:recipeId` | Check whether the authenticated user has favorited a recipe | Yes | Owner | 200 |
| POST | `/:recipeId` | Save a published recipe (`409 FAVORITE_ALREADY_EXISTS` if already saved) | Yes | Owner | 201 |
| DELETE | `/:recipeId` | Remove a favorite (works even if the recipe was unpublished/deleted) | Yes | Owner | 200 |

### Query Parameters & Behavior

- **`GET /api/v1/favorites`**
  - `page`: strict integer `1–1000`, default `1`.
  - `limit`: strict integer `1–50`, default `12`.
  - `sort`: `"newest"` (default, `{ createdAt: -1, _id: -1 }`) or `"oldest"` (`{ createdAt: 1, _id: 1 }`).
  - Batch-fetches matching published recipes in a single `$in` query (no N+1 queries).
  - **Stale recipe handling:** Preserves saved entries whose recipe was later unpublished or deleted, returning `isAvailable: false` and `recipe: null`, counted in `meta.unavailableCount`.
  - Response `200 OK`: `data: [{ id, recipeId, createdAt, isAvailable, recipe }]`, `meta: { page, limit, total, totalPages, unavailableCount }`.
- **`GET /api/v1/favorites/:recipeId`**
  - Returns `200 OK`: `data: { recipeId, isFavorited, favoriteId, createdAt }` (`favoriteId`/`createdAt` are `null` when not favorited).
- **`POST /api/v1/favorites/:recipeId`**
  - Requires recipe to exist with `isPublished: true` (`404 RECIPE_NOT_FOUND` otherwise).
  - Request body is completely ignored (ownership always derives from `req.user.id`).
  - Atomic unique compound index `(userId, recipeId)` handles concurrent duplicate submissions safely, returning `409 FAVORITE_ALREADY_EXISTS`.
  - Response `201 Created`: `data: { id, recipeId, createdAt }`.
- **`DELETE /api/v1/favorites/:recipeId`**
  - Deletes only `{ userId: req.user.id, recipeId }`; returns `404 FAVORITE_NOT_FOUND` if missing or owned by another user.
  - Response `200 OK`: `data: { recipeId }`.

### Error Responses

| Status | Code | When |
|---|---|---|
| `400` | `INVALID_RESOURCE_ID` | `:recipeId` is not a strict 24-hex MongoDB `ObjectId`. |
| `400` | `VALIDATION_ERROR` | Invalid or unknown query parameters on `GET /`. |
| `401` | `AUTHENTICATION_REQUIRED` / `AUTHENTICATION_FAILED` | Missing, invalid, or expired Bearer access token. |
| `404` | `RECIPE_NOT_FOUND` | Recipe does not exist or has `isPublished: false` on `POST`. |
| `404` | `FAVORITE_NOT_FOUND` | Favorite does not exist for the authenticated user on `DELETE`. |
| `409` | `FAVORITE_ALREADY_EXISTS` | Recipe is already saved by the authenticated user (including concurrent races). |

## 11. Review APIs *(Implemented)*

Base path: `/api/v1/reviews`

*(Route ordering: `/recipe/:recipeId/me` and `/recipe/:recipeId` are registered before `/:id`.)*

| Method | Endpoint | Description | Auth | Role | Success |
|---|---|---|---|---|---|
| GET | `/recipe/:recipeId` | List public reviews for a published recipe with dynamic rating summary | No | Public | 200 |
| GET | `/recipe/:recipeId/me` | Retrieve authenticated user's own review for a recipe (or `null`) | Yes | Owner | 200 |
| POST | `/recipe/:recipeId` | Submit a review (1 per user per recipe; `409 REVIEW_ALREADY_EXISTS` on duplicate) | Yes | Owner | 201 |
| PATCH | `/:id` | Partially update own review (`rating` and/or `comment`) | Yes | Owner | 200 |
| DELETE | `/:id` | Delete own review *(owner-only in MVP)* | Yes | Owner | 200 |

### Rate Limiting

- Write endpoints (`POST /recipe/:recipeId`, `PATCH /:id`, `DELETE /:id`) enforce a dedicated per-user `reviewWriteLimiter` running **after** `authenticate`: **`30` write requests per `15` minutes per `req.user.id`** (`429 RATE_LIMIT_EXCEEDED`, `draft-8` `RateLimit` headers).
- Read endpoints (`GET /recipe/:recipeId`, `GET /recipe/:recipeId/me`) are not subject to `reviewWriteLimiter` (general `/api/v1` IP limiter still applies).

### Query Parameters, Summary & Author Privacy (`GET /recipe/:recipeId`)

- Requires recipe to exist with `isPublished: true` (`404 RECIPE_NOT_FOUND` otherwise).
- Query params: `page` (`1–1000`, default `1`), `limit` (`1–50`, default `12`), `sort`:
  - `"newest"` (default): `{ createdAt: -1, _id: -1 }`
  - `"oldest"`: `{ createdAt: 1, _id: 1 }`
  - `"highest"`: `{ rating: -1, createdAt: -1, _id: -1 }`
  - `"lowest"`: `{ rating: 1, createdAt: -1, _id: -1 }`
- **Dynamic rating aggregation:** Computed on read via MongoDB `$match` → `$group` aggregation on `reviews` (no denormalized rating fields stored on `Recipe`).
  - `summary.averageRating`: `null` when `reviewCount === 0`; otherwise rounded to `2` decimal places (e.g., `4.33`).
  - `summary.reviewCount` (and `meta.total`): total reviews for the recipe across all pages.
- **Author privacy:** Active author display names are batch-fetched in a single `$in` query. Only `author: { name }` is exposed (fallback `"Deleted user"` when unavailable); `userId`, `email`, `role`, and `__v` are never returned.
- Response `200 OK`: `data: { summary: { averageRating, reviewCount }, reviews: [{ id, recipeId, rating, comment, author: { name }, createdAt, updatedAt }] }`, `meta: { page, limit, total, totalPages }`.

### Request Validation & Lifecycle Rules

- **`POST /recipe/:recipeId`** — strict body `{ rating, comment? }`:
  - `rating`: required integer `1–5` (non-numbers such as `"5"`, booleans, `null`, and fractions are rejected).
  - `comment`: optional nullable string, trimmed, max `1000` characters; empty/whitespace-only strings normalize to `null` (defaults to `null` when omitted).
  - Rejects unknown fields including `userId`, `recipeId`, `createdAt`, `updatedAt`.
  - Requires recipe to exist with `isPublished: true`.
  - Concurrent duplicate submissions hit the unique compound index `(userId, recipeId)` and return `409 REVIEW_ALREADY_EXISTS`.
- **`GET /recipe/:recipeId/me`** — returns `200 OK` with `data: { id, recipeId, rating, comment, createdAt, updatedAt }` or `data: null`; works even if the recipe was later unpublished.
- **`PATCH /:id`** — strict partial update allowing `rating` and/or `comment` independently (at least one required; empty object `{}` rejected with `400 VALIDATION_ERROR`). Scoped strictly to `{ _id: id, userId: req.user.id }` (`404 REVIEW_NOT_FOUND` if missing or another user's). Omitted fields are preserved; blank comments normalize to `null`. Works even if the recipe was later unpublished.
- **`DELETE /:id`** — owner-only, scoped to `{ _id: id, userId: req.user.id }` (`404 REVIEW_NOT_FOUND` if missing or another user's). Works even if the recipe was later unpublished. Returns `200 OK` with `data: { id, recipeId }`.

```json
{
  "rating": 5,
  "comment": "Easy to prepare and flavorful."
}
```

### Error Responses

| Status | Code | When |
|---|---|---|
| `400` | `INVALID_RESOURCE_ID` | `:recipeId` or `:id` is not a strict 24-hex MongoDB `ObjectId`. |
| `400` | `VALIDATION_ERROR` | Invalid query/body, empty `PATCH`, invalid rating/comment, or unknown fields / `userId` injection. |
| `401` | `AUTHENTICATION_REQUIRED` / `AUTHENTICATION_FAILED` | Missing, invalid, or expired Bearer access token on private endpoints. |
| `404` | `RECIPE_NOT_FOUND` | Recipe does not exist or has `isPublished: false` on public list or `POST`. |
| `404` | `REVIEW_NOT_FOUND` | Review does not exist or belongs to another user on `PATCH` / `DELETE`. |
| `409` | `REVIEW_ALREADY_EXISTS` | User already reviewed this recipe (including concurrent duplicate attempts). |
| `429` | `RATE_LIMIT_EXCEEDED` | Per-user review write limit (`30` / `15m`) or general `/api/v1` IP limit exceeded. |

## 12. Cooking History APIs *(Planned / Deferred — Not Implemented)*

Planned base path: `/api/v1/history` *(not registered in `backend/src/app.js`)*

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

**Document Status:** Synchronized with implemented PantryAI backend routes through commit `ab05d86` (Phase 8.4 intelligent ingredient substitutions). Planned/deferred endpoints are explicitly labeled in Sections 3, 5, 6, 9, 12, and 14.
