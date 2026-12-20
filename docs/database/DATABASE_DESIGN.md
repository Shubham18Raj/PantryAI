# PantryAI — Database Design

**Database:** MongoDB Community Server (ODM: **Mongoose**)
**Database Name:** `pantryai` (test DB: `pantryai_test`)
**Document Version:** 2.1
**Status:** Core Backend Schema Implemented; Frontend and Remaining Features In Progress
**Date:** 2026-12-19

---

## 1. Introduction

PantryAI uses MongoDB as its primary application database. Local development caps the WiredTiger cache (~1–2 GB) so MongoDB shares 16 GB system RAM comfortably with Node.js, Vite, and optional Ollama.

The database uses **ObjectId references** for independently managed entities and embeds small, tightly scoped structures (such as recipe ingredient subdocuments). Curated ingredient substitutions for MVP live in a versioned backend JSON configuration rather than a separate collection.

## 2. MVP Collections and Planned Extensions (10)

1. `users`
2. `ingredients`
3. `recipes`
4. `pantryitems`
5. `mealplans`
6. `favorites`
7. `reviews`
8. `cookinghistory`
9. `conversations` *(optional AI chat thread metadata)*
10. `chatmessages` *(optional AI chat messages)*

**Mongoose** is the approved ODM for MVP (providing schema validation, explicit subdocument `_id`s, and index declarations). Backend implementation is in progress; this document describes the implemented MVP schema and planned extensions.

## 3. Canonical Conventions & Enums

All constrained values use **lowercase** strings for consistency across MongoDB, Express, and React:

- `users.role`: `"user"` | `"admin"`
- `users.accountStatus`: `"active"` | `"deleting"`
- `pantryitems` computed expiry status (returned by `/expiring`): `"expired"` | `"expiring_soon"` | `"fresh"`
- `ingredients.category`: `"vegetable"` | `"fruit"` | `"grain"` | `"legume"` | `"dairy"` | `"protein"` | `"spice"` | `"oil"` | `"condiment"` | `"herb"` | `"other"`
- `ingredients.unitType`: `"mass"` | `"volume"` | `"count"`
- `ingredients.canonicalUnit`: `"g"` | `"ml"` | `"piece"`
- `recipes.category`: `"breakfast"` | `"lunch"` | `"dinner"` | `"snack"` | `"dessert"` | `"beverage"` | `"side"` | `"soup"` | `"salad"` *(optional, default `null`)*
- `recipes.difficulty`: `"easy"` | `"medium"` | `"hard"`
- `dietaryTags` / `preferences.diet`: `"vegetarian"` | `"vegan"` | `"eggetarian"` | `"non-vegetarian"` | `"gluten-free"` | `"dairy-free"` | `"nut-free"` *(extensible)*
- `mealplans.meals[].mealType`: `"breakfast"` | `"lunch"` | `"dinner"` | `"snack"`
- `mealplans.meals[].status`: `"planned"` | `"cooked"` | `"skipped"`
- `chatmessages.role`: `"user"` | `"assistant"`

All dates are stored as MongoDB `Date` values in UTC. `email`, `normalizedName`, `aliases`, `cuisine`, and `allergens` are stored lowercase and trimmed.

## 4. Collection Schemas

### 4.1 `users`

Stores registered user accounts, roles, account deletion state, preferences, and bounded rotating refresh token sessions.

```json
{
  "_id": "ObjectId",
  "name": "Sample User",
  "email": "user@example.com",
  "passwordHash": "argon2id_hash",
  "role": "user",
  "accountStatus": "active",
  "deletionStartedAt": null,
  "preferences": {
    "diet": ["vegetarian"],
    "cuisines": ["indian"],
    "allergies": ["peanuts"]
  },
  "refreshTokens": [
    {
      "tokenHash": "sha256_hash",
      "familyId": "uuid",
      "expiresAt": "Date",
      "createdAt": "Date",
      "revokedAt": null,
      "replacedByHash": null
    }
  ],
  "createdAt": "Date",
  "updatedAt": "Date"
}
```

Notes:
- `email` is unique and normalized lowercase/trimmed.
- `passwordHash` uses **Argon2id**; `passwordHash` and `refreshTokens` are **never** returned in API responses or logs.
- **Session cap & pruning:** Maximum **5 active (unrevoked, unexpired) sessions** per user. Prune entries with `expiresAt <= now` on login/refresh; if adding a new active session exceeds 5, revoke/drop the oldest active session.
- **Rotation & reuse detection:** Successful `POST /api/v1/auth/refresh` marks the presented token entry `revokedAt: now` and `replacedByHash: newHash`, and inserts the rotated token with the same `familyId`. Retiring rotated hashes are retained only until `expiresAt` so replaying an already-rotated token is **detected as reuse** and immediately revokes all active sessions for that user.
- **Deletion locking:** Setting `accountStatus: "deleting"` and clearing `refreshTokens` immediately blocks login, refresh, and normal API access while dependent records are removed idempotently.

### 4.2 `ingredients`

Master ingredient catalog. Read-only for regular users; managed via seed script and `admin` role endpoints.

```json
{
  "_id": "ObjectId",
  "name": "Potato",
  "normalizedName": "potato",
  "category": "vegetable",
  "aliases": ["aloo"],
  "unitType": "mass",
  "canonicalUnit": "g",
  "defaultUnit": "piece",
  "unitConversions": {
    "g": 1,
    "kg": 1000,
    "piece": 150
  },
  "allergens": [],
  "createdAt": "Date",
  "updatedAt": "Date"
}
```

Notes:
- `unitConversions` maps accepted input units to `canonicalUnit` factors so the matching engine can compare `kg`, `g`, `piece`, or `cup`/`ml` consistently without hardcoding assumptions.
- `allergens` lists known allergens associated with the ingredient (e.g., `["peanuts"]`, `["dairy"]`, `["gluten"]`).

### 4.3 `recipes` *(Implemented)*

Curated, preloaded recipes for MVP (`backend/src/models/Recipe.js`, collection `recipes`). **No community recipe publishing or admin write endpoints in this milestone**; curated records are loaded via the idempotent CLI seed script (`npm run seed:recipes`).

```json
{
  "_id": "ObjectId",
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
  "ingredients": [
    {
      "ingredientId": null,
      "name": "flattened rice",
      "quantity": 1.5,
      "unit": "cup",
      "notes": "rinsed and drained",
      "required": true
    },
    {
      "ingredientId": null,
      "name": "salt",
      "quantity": null,
      "unit": null,
      "notes": "to taste",
      "required": true
    }
  ],
  "instructions": [
    "Rinse the flattened rice briefly in a colander until softened and set aside to drain for 5 minutes.",
    "Warm the oil in a wide skillet over medium heat and let the mustard seeds crackle."
  ],
  "nutrition": {
    "perServing": true,
    "calories": 265,
    "protein": 5,
    "carbohydrates": 42,
    "fat": 9,
    "source": "PantryAI estimate"
  },
  "imageUrl": null,
  "source": {
    "name": "PantryAI Curated",
    "url": null,
    "license": "original",
    "attribution": "Original recipe authored for PantryAI."
  },
  "createdBy": null,
  "isCurated": true,
  "isPublished": true,
  "createdAt": "Date",
  "updatedAt": "Date"
}
```

Field constraints & notes (matching `backend/src/models/Recipe.js`):
- `slug`: required, unique, trimmed, lowercase, 2–140 chars, `^[a-z0-9]+(?:-[a-z0-9]+)*$` (used for duplicate prevention and idempotent seed upserts).
- `name`: required, trimmed, 2–120 chars; `description`: required, trimmed, 10–1000 chars.
- `category`: optional/nullable enum (`breakfast`, `lunch`, `dinner`, `snack`, `dessert`, `beverage`, `side`, `soup`, `salad`); `cuisine`: required, trimmed, lowercase, 2–50 chars; `difficulty`: required enum (`easy`, `medium`, `hard`).
- `prepTime`: optional/nullable integer `0`–`1440` minutes; `cookingTime`: required integer `0`–`1440` minutes; `servings`: required integer `1`–`50`.
- `dietaryTags`: reuses the exact `User.preferences.diet` enum (lowercase, trimmed, deduplicated, default `[]`).
- `allergens`: lowercase, trimmed, deduplicated strings (2–40 chars each, default `[]`).
- `ingredients`: 1–100 subdocuments (`_id: false`): `ingredientId` nullable (`ref: "Ingredient"`, default `null` to allow optional catalog linkage), required lowercase/trimmed `name` (1–100 chars), optional positive finite `quantity` (`null` default), optional non-empty lowercase/trimmed `unit` (max 30 chars, `null` default), optional `notes` (max 100 chars, `null` default), `required` (default `true`).
- `instructions`: ordered array of 1–50 trimmed strings (3–1000 chars each).
- `nutrition`: optional/nullable subdocument (`_id: false`) with `perServing` (default `true`), optional non-negative finite `calories`/`protein`/`carbohydrates`/`fat`, and optional `source` (max 120 chars, e.g., `"PantryAI estimate"`).
- `imageUrl` and `source.url`: optional/nullable strings (max 500 chars) validated strictly as `http:` or `https:` URLs with a non-empty hostname.
- `source`: optional/nullable subdocument (`_id: false`) with `name` (max 120), `url`, `license` (max 80), and `attribution` (max 300).
- `createdBy`: nullable `ObjectId` (`ref: "User"`, stripped by `toJSON` and omitted from public API projections). `isCurated` and `isPublished` default to `true`.
- **Dietary hierarchy for filtering:** `diet=vegetarian` matches recipes tagged `"vegetarian"` **or** `"vegan"`. `diet=vegan` matches `"vegan"` recipes **only** (vegetarian dairy/honey dishes are never returned for vegan queries). `"eggetarian"` and all other dietary tags match **exactly** — `"eggetarian"` never matches `"vegetarian"` or `"vegan"`.
- `Ingredient` linkage and ratings: `Ingredient` is implemented, while `ingredients[].ingredientId` remains nullable where applicable in the existing recipe data/model design. Review summaries (`averageRating` and `reviewCount`) are dynamically aggregated on read from the `reviews` collection rather than stored on `Recipe`.

### 4.4 `pantryitems` *(Implemented — supersedes legacy `inventories` draft)*

Stores each user's pantry inventory with one document per `(userId, ingredientId)` pair (`backend/src/models/PantryItem.js`, collection `pantryitems`, `timestamps: true`).

```json
{
  "_id": "ObjectId",
  "userId": "ObjectId",
  "ingredientId": "ObjectId",
  "quantity": 2,
  "unit": "kg",
  "expiryDate": "2027-01-10T00:00:00.000Z",
  "lowStockThreshold": 0.5,
  "notes": "Organic bag",
  "createdAt": "Date",
  "updatedAt": "Date"
}
```

Field constraints & rules (matching `backend/src/models/PantryItem.js`):
- `userId`: required `ObjectId` (`ref: "User"`), `immutable: true`.
- `ingredientId`: required `ObjectId` (`ref: "Ingredient"`), `immutable: true`.
- `quantity`: required finite number, strictly `> 0` and `<= 1,000,000`.
- `unit`: required lowercase trimmed string (`1–30` chars, normalized via `normalizeUnit`).
- `expiryDate`: optional nullable `Date`, normalized to UTC calendar midnight (`YYYY-MM-DDT00:00:00.000Z`) via `normalizeExpiryDate` (rejects impossible/rollover dates and unsupported types). Past dates are allowed so users can track expired stock.
- `lowStockThreshold`: optional nullable finite number `>= 0`, interpreted in the same unit as `quantity` (`null` disables low-stock alerts).
- `notes`: optional nullable trimmed string, max `200` chars.
- `toJSON` strips `__v`.
- **Expiry boundary:** Items remain usable through `23:59:59.999Z` of their `expiryDate` UTC day and are classified `"expired"` starting `00:00:00.000Z` the following UTC day.
- **Indexes:** Unique `(userId, ingredientId)` (`pantry_user_ingredient_unique`); partial `(userId, expiryDate)` where `expiryDate` has `$type: "date"` (`pantry_user_expiry_idx`); `(ingredientId)` (`pantry_ingredient_ref_idx`); `(userId, updatedAt: -1, _id: -1)` (`pantry_user_updated_idx`).

### 4.5 `mealplans` *(Implemented)*

Stores user-owned meal plans with bounded embedded meal slots (`backend/src/models/MealPlan.js`, collection `mealplans`, `timestamps: true`).

```json
{
  "_id": "ObjectId",
  "userId": "ObjectId",
  "name": "Weekly Plan",
  "startDate": "2026-12-01T00:00:00.000Z",
  "endDate": "2026-12-07T00:00:00.000Z",
  "meals": [
    {
      "_id": "ObjectId",
      "date": "2026-12-01T00:00:00.000Z",
      "mealType": "lunch",
      "recipeId": "ObjectId",
      "servings": 2,
      "status": "planned",
      "notes": null
    }
  ],
  "createdAt": "Date",
  "updatedAt": "Date"
}
```

Field constraints & notes (matching `backend/src/models/MealPlan.js`):
- `userId`: required `ObjectId` (`ref: "User"`), `immutable: true`.
- `name`: required trimmed string, `1–100` characters.
- `startDate` / `endDate`: required `Date` values normalized to UTC calendar midnight via `normalizeExpiryDate` (rejects impossible/rollover dates such as `2026-02-31` and `2026-02-31T00:00:00.000Z` and non-date types).
- **Duration constraint:** `endDate >= startDate`, minimum `1` and maximum `31` **inclusive UTC calendar dates**.
- **`meals[]` embedded subdocuments (`_id: true`, default `[]`, maximum `100` entries):**
  - `date`: required UTC-midnight `Date` within `[startDate, endDate]`.
  - `mealType`: lowercase enum `"breakfast" | "lunch" | "dinner" | "snack"`.
  - `recipeId`: required `ObjectId` (`ref: "Recipe"`).
  - `servings`: required integer `1–50`.
  - `status`: lowercase enum `"planned" | "cooked" | "skipped"`, default `"planned"`.
  - `notes`: optional nullable trimmed string, max `200` characters, default `null`.
- **Duplicate slot rule:** Multiple *different* recipes are allowed in the same `(date, mealType)` slot, while duplicate `(date, mealType, recipeId)` combinations within the same plan are rejected (enforced both in document validation and atomically inside MongoDB `findOneAndUpdate` filters).
- Marking a meal `"cooked"` does **not** automatically deduct pantry stock in MVP.
- Updating `startDate`/`endDate` rejects ranges that would orphan existing scheduled meals (`409 MEAL_PLAN_DATE_CONFLICT`).
- `toJSON` strips `__v`.

### 4.6 `favorites` *(Implemented)*

Stores immutable user-saved recipe bookmarks (`backend/src/models/Favorite.js`, collection `favorites`, `timestamps: { createdAt: true, updatedAt: false }`).

```json
{
  "_id": "ObjectId",
  "userId": "ObjectId",
  "recipeId": "ObjectId",
  "createdAt": "Date"
}
```

Field constraints & notes (matching `backend/src/models/Favorite.js`):
- `userId`: required `ObjectId` (`ref: "User"`), `immutable: true`.
- `recipeId`: required `ObjectId` (`ref: "Recipe"`), `immutable: true`.
- `createdAt` timestamp only (no `updatedAt`).
- `toJSON` strips `__v`.
- **Indexes:**
  - Unique `(userId, recipeId)` (`favorite_user_recipe_unique`)
  - `(userId, createdAt: -1, _id: -1)` (`favorite_user_created_idx`)
  - `(recipeId)` (`favorite_recipe_ref_idx`)

### 4.7 `reviews` *(Implemented)*

Stores user recipe ratings and optional comments (`backend/src/models/Review.js`, collection `reviews`, `timestamps: true`).

```json
{
  "_id": "ObjectId",
  "userId": "ObjectId",
  "recipeId": "ObjectId",
  "rating": 5,
  "comment": "Easy to prepare and flavorful.",
  "createdAt": "Date",
  "updatedAt": "Date"
}
```

Field constraints & notes (matching `backend/src/models/Review.js`):
- `userId`: required `ObjectId` (`ref: "User"`), `immutable: true`.
- `recipeId`: required `ObjectId` (`ref: "Recipe"`), `immutable: true`.
- `rating`: required `Number`, strict integer `1–5`. A custom `normalizeRatingInput` setter rejects non-number inputs (such as `"5"`, booleans, `null`, and objects) by returning `NaN` so Mongoose does not silently coerce them.
- `comment`: optional nullable `String` (`default: null`), trimmed via `normalizeComment`; empty and whitespace-only strings (plus `null`/`undefined`) normalize to `null`, maximum `1000` characters.
- `timestamps: true` (`createdAt` and `updatedAt`).
- `toJSON` strips `__v`.
- **Dynamic rating aggregation:** No `averageRating` or `reviewCount` fields are stored on `Recipe`; summary statistics are computed dynamically on read via MongoDB aggregation on `reviews`.
- **Indexes:**
  - Unique `(userId, recipeId)` (`review_user_recipe_unique`)
  - `(recipeId, createdAt: -1, _id: -1)` (`review_recipe_created_idx`)
  - `(recipeId, rating: -1, createdAt: -1, _id: -1)` (`review_recipe_rating_idx`)
  - `(userId, createdAt: -1, _id: -1)` (`review_user_created_idx`)

### 4.8 `cookinghistory`

```json
{
  "_id": "ObjectId",
  "userId": "ObjectId",
  "recipeId": "ObjectId",
  "mealPlanId": null,
  "cookedAt": "Date",
  "servings": 2,
  "notes": "Reduced the oil slightly.",
  "createdAt": "Date"
}
```

Exposed via `/api/v1/history` endpoints so users can track cooked meals and provide real future data for post-MVP personalization.

### 4.9 `conversations` *(Optional AI Feature)*

Metadata for persisted AI cooking-assistant threads (only populated when Ollama is used).

```json
{
  "_id": "ObjectId",
  "userId": "ObjectId",
  "title": "Potato and onion dinner ideas",
  "model": "qwen3:1.7b",
  "createdAt": "Date",
  "updatedAt": "Date"
}
```

### 4.10 `chatmessages` *(Optional AI Feature)*

Individual messages belonging to a conversation.

```json
{
  "_id": "ObjectId",
  "userId": "ObjectId",
  "conversationId": "ObjectId",
  "role": "user",
  "content": "What can I cook using potatoes and onions?",
  "createdAt": "Date"
}
```

Deleting a conversation deletes all associated `chatmessages`.

## 5. Collection Relationships

| Relationship | Type |
|---|---|
| User to Pantry Items | One-to-many (one document per ingredient) |
| User to Meal Plans | One-to-many (one per week) |
| User to Favorites | One-to-many |
| User to Reviews | One-to-many (one per recipe) |
| User to Cooking History | One-to-many |
| User to Conversations | One-to-many |
| Conversation to Chat Messages | One-to-many |
| Recipe to Ingredients | Many-to-many (via `ingredients[].ingredientId`) |
| Ingredient to Pantry Items | One-to-many |
| Recipe to Reviews | One-to-many |
| Recipe to Favorites | One-to-many |
| Recipe to Cooking History | One-to-many |
| Recipe to Meal Plans | One-to-many |

## 6. Relationship Diagram

```mermaid
erDiagram
    USERS ||--o{ PANTRYITEMS : owns
    USERS ||--o{ MEALPLANS : creates
    USERS ||--o{ FAVORITES : saves
    USERS ||--o{ REVIEWS : writes
    USERS ||--o{ COOKINGHISTORY : records
    USERS ||--o{ CONVERSATIONS : starts
    CONVERSATIONS ||--o{ CHATMESSAGES : contains
    USERS ||--o{ CHATMESSAGES : owns

    RECIPES ||--o{ REVIEWS : receives
    RECIPES ||--o{ FAVORITES : saved_in
    RECIPES ||--o{ COOKINGHISTORY : appears_in
    RECIPES ||--o{ MEALPLANS : planned_in

    RECIPES }o--o{ INGREDIENTS : contains
    INGREDIENTS ||--o{ PANTRYITEMS : referenced_by
```

## 7. Indexing Strategy

| Collection | Indexes |
|---|---|
| `users` | Unique `email`; index `accountStatus` (sparse/cleanup lookup) |
| `ingredients` | Unique `normalizedName`; text index `(name, aliases)`; index `category`; multikey `aliases` |
| `recipes` | Unique `slug` (`recipe_slug_unique`); text `(name, description)` with weights `{ name: 5, description: 1 }` (`recipe_text_search_idx`); `(isPublished, createdAt: -1, _id: -1)` (`recipe_published_created_idx`); `(isPublished, cuisine, difficulty, cookingTime)` (`recipe_filter_idx`); `(isPublished, category)` (`recipe_category_idx`); multikey `dietaryTags` (`recipe_dietary_tags_idx`); multikey `allergens` (`recipe_allergens_idx`). *(No dedicated index on `ingredients.ingredientId`; ingredient matching currently uses application-level resolution.)* |
| `pantryitems` | Unique `(userId, ingredientId)` (`pantry_user_ingredient_unique`); partial `(userId, expiryDate)` where `$type: "date"` (`pantry_user_expiry_idx`); `(ingredientId)` (`pantry_ingredient_ref_idx`); `(userId, updatedAt: -1, _id: -1)` (`pantry_user_updated_idx`) |
| `mealplans` | `(userId, startDate: -1, _id: -1)` (`mealplan_user_start_idx`); `(userId, endDate: 1)` (`mealplan_user_end_idx`) |
| `favorites` | Unique `(userId, recipeId)` (`favorite_user_recipe_unique`); `(userId, createdAt: -1, _id: -1)` (`favorite_user_created_idx`); `(recipeId)` (`favorite_recipe_ref_idx`) |
| `reviews` | Unique `(userId, recipeId)` (`review_user_recipe_unique`); `(recipeId, createdAt: -1, _id: -1)` (`review_recipe_created_idx`); `(recipeId, rating: -1, createdAt: -1, _id: -1)` (`review_recipe_rating_idx`); `(userId, createdAt: -1, _id: -1)` (`review_user_created_idx`) |
| `cookinghistory` | `(userId, cookedAt)` |
| `conversations` | `(userId, updatedAt)` |
| `chatmessages` | `(userId, conversationId, createdAt)` |

*Search note:* MongoDB `$text` indexes match whole stemmed words only (not partial prefixes). For autocomplete/prefix search on ingredients or recipe titles, use escaped anchored prefix queries (`^escaped`) rather than raw user regexes.

## 8. Data Validation & Deletion Rules

### Validation
- Required fields, types, and lowercase enums enforced at both API schema layer and database schema layer.
- Positive `quantity`, `cookingTime`, and `servings` values.
- Valid `ObjectId` references to existing `ingredients`, `recipes`, and `users`.
- `expiryDate` must be a valid ISO date or `null`.
- `rating` integer between `1` and `5`.
- Units validated against `ingredients.unitConversions`.

### Deletion & Integrity Rules
- **Curated recipes:** Prefer soft-unpublishing (`isPublished: false`) over hard delete so `favorites`, `reviews`, `mealplans`, and `cookinghistory` references stay valid. If an admin hard-deletes a recipe, remove dependent `favorites`/`reviews` and handle missing recipe refs gracefully in history/meal plans.
- **Ingredient deletion:** Ingredient endpoints are currently read-only (no delete API is implemented). If an admin delete workflow is introduced later, block deletion when an ingredient is referenced by active `recipes` **or** any user's `pantryitems` document via `ingredientId` (unless explicitly migrated/handled). Updating an ingredient's `name` or `allergens` should propagate to affected recipes.
- **User account deletion (no MongoDB transactions required):** Uses ordered, idempotent cleanup suitable for standalone MongoDB Community Server (`backend/src/services/accountCleanupService.js`):
  1. Under the per-user session lock, mark `users.accountStatus = "deleting"` and set `deletionStartedAt` (blocks logins, refreshes, and normal API access immediately).
  2. Delete currently implemented dependent collections idempotently by `userId` in order: **`sessions` → `pantryitems` → `mealplans` → `favorites` → `reviews`**. *(Shared `recipes` and `ingredients` catalogs are never deleted.)*
  3. Delete the `users` document **last**.
  4. **Retry/recovery:** If any step fails, the user remains locked in `accountStatus: "deleting"`; the non-blocking startup recovery sweep or `npm run cleanup:deleting-accounts` CLI script re-runs steps 2–3 safely until complete. *(Future collections such as `cookinghistory`, `conversations`, and `chatmessages` will be registered here only after their schemas exist.)*
- **Conversation deletion:** Cascade-delete all `chatmessages` with that `conversationId` owned by the user.

## 9. Security Considerations

1. Store password hashes (**Argon2id**) and SHA-256 hashes of refresh tokens only.
2. Exclude `passwordHash` and `refreshTokens` from all API projections.
3. Scope every user-owned read/write query by authenticated `userId`.
4. Restrict `ingredients` and curated `recipes` writes to `admin` role or CLI seed script.
5. Never commit local database files, dumps, or credentials to GitHub.

## 10. Post-MVP Considerations

- Cached `averageRating` / `reviewCount` on `recipes` if catalog scale demands it.
- Ingredient-level nutrition fields for dynamic nutrition estimation (Phase 8c).
- Metadata/sync tracking fields (e.g., `embeddingUpdatedAt`) if ChromaDB semantic search is added (Phase 8b).
- Recipe versioning or community-authored recipe fields if community publishing is ever adopted (Phase 8e).
- User-editable substitution collection if curated JSON outgrows static management.

---

**Document Status:** Revised MVP database design proposal. No database or collections have been created yet.
