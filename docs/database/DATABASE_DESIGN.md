# PantryAI — Database Design

**Database:** MongoDB Community Server (ODM: **Mongoose**)
**Database Name:** `pantryai` (test DB: `pantryai_test`)
**Document Version:** 2.1
**Status:** Finalized MVP Design (Pending Implementation)
**Date:** 2026-12-19

---

## 1. Introduction

PantryAI uses MongoDB as its primary application database. Local development caps the WiredTiger cache (~1–2 GB) so MongoDB shares 16 GB system RAM comfortably with Node.js, Vite, and optional Ollama.

The database uses **ObjectId references** for independently managed entities and embeds small, tightly scoped structures (such as recipe ingredients and user inventory batches). Curated ingredient substitutions for MVP live in a versioned backend JSON configuration rather than a separate collection.

## 2. Planned MVP Collections (10)

1. `users`
2. `ingredients`
3. `recipes`
4. `inventories`
5. `mealplans`
6. `favorites`
7. `reviews`
8. `cookinghistory`
9. `conversations` *(optional AI chat thread metadata)*
10. `chatmessages` *(optional AI chat messages)*

**Mongoose** is the approved ODM for MVP (providing schema validation, explicit subdocument `_id`s, and index declarations). Application code has not started yet.

## 3. Canonical Conventions & Enums

All constrained values use **lowercase** strings for consistency across MongoDB, Express, and React:

- `users.role`: `"user"` | `"admin"`
- `users.accountStatus`: `"active"` | `"deleting"`
- `inventories` computed expiry status (returned by `/expiring`): `"expired"` | `"expiring_soon"` | `"fresh"`
- `ingredients.category`: `"vegetable"` | `"fruit"` | `"grain"` | `"legume"` | `"dairy"` | `"protein"` | `"spice"` | `"oil"` | `"condiment"` | `"herb"` | `"other"`
- `ingredients.unitType`: `"mass"` | `"volume"` | `"count"`
- `ingredients.canonicalUnit`: `"g"` | `"ml"` | `"piece"`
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

### 4.3 `recipes`

Curated, preloaded recipes for MVP. **No community recipe publishing in MVP**; creation/editing is restricted to seed scripts and `admin` users.

```json
{
  "_id": "ObjectId",
  "name": "Vegetable Pulao",
  "description": "A simple aromatic vegetable rice dish.",
  "cuisine": "indian",
  "difficulty": "easy",
  "cookingTime": 30,
  "servings": 2,
  "dietaryTags": ["vegetarian", "gluten-free"],
  "allergens": [],
  "ingredients": [
    {
      "ingredientId": "ObjectId",
      "name": "Rice",
      "quantity": 200,
      "unit": "g",
      "required": true
    },
    {
      "ingredientId": "ObjectId",
      "name": "Carrot",
      "quantity": 1,
      "unit": "piece",
      "required": false
    }
  ],
  "instructions": [
    "Wash and soak the rice.",
    "Chop the vegetables.",
    "Cook the rice with vegetables and spices until tender."
  ],
  "nutrition": {
    "perServing": true,
    "calories": 350,
    "protein": 8,
    "carbohydrates": 60,
    "fat": 9,
    "source": "curated-estimate"
  },
  "createdBy": null,
  "isCurated": true,
  "isPublished": true,
  "createdAt": "Date",
  "updatedAt": "Date"
}
```

Notes:
- `ingredients[].name` is intentionally denormalized alongside `ingredientId` to avoid extra lookups on recipe reads; updating an ingredient's `name` or `allergens` via admin endpoints must propagate to (or recompute) affected `recipes`.
- `allergens` must be populated/verified from ingredient allergens during seeding and admin writes to enforce safe filtering.
- Diet hierarchy for filtering: `"vegan"` implies `"vegetarian"` and `"dairy-free"` (and satisfies `"eggetarian"`), while `"gluten-free"` and `"nut-free"` are always matched explicitly. Seeded recipes should still include accurate explicit `dietaryTags`.
- `nutrition` values are static dataset estimates labeled with `perServing` and `source` (`null` if unavailable). Dynamic ingredient-based nutrition calculation is post-MVP.
- `averageRating` and `reviewCount` are computed on read from `reviews` in MVP (cached fields deferred).
- `createdBy` is `null` for seeded curated recipes or an admin user's `ObjectId`.

### 4.4 `inventories`

Stores each user's kitchen inventory as separate dated batches inside a single user document.

```json
{
  "_id": "ObjectId",
  "userId": "ObjectId",
  "items": [
    {
      "_id": "ObjectId",
      "ingredientId": "ObjectId",
      "quantity": 2,
      "unit": "kg",
      "expiryDate": "Date",
      "addedAt": "Date"
    }
  ],
  "updatedAt": "Date"
}
```

Batch & Expiry Rules:
- Every user has at most one `inventories` document (`userId` unique).
- Each array element carries an explicit `_id` so `PUT`/`DELETE /api/v1/inventory/items/:id` targets the exact batch.
- `quantity` must be strictly greater than `0`. `unit` must exist in the referenced ingredient's `unitConversions` (or equal `canonicalUnit`).
- `expiryDate` is optional (`null` allowed for shelf-stable items like salt/oil). When provided, normalize to UTC calendar date (`YYYY-MM-DDT00:00:00.000Z`).
- **Expiry boundary:** A batch is **usable through the end of its expiry calendar day (`23:59:59.999Z`)** and classified `"expired"` starting `00:00:00.000Z` the following UTC day. Batches expiring within `EXPIRING_SOON_DAYS` (default `7`) are classified `"expiring_soon"`; later or `null` dates are `"fresh"`.
- Adding the same `ingredientId` with a different expiry date creates a **separate batch** rather than overwriting existing items.
- During recipe matching, non-expired batches sharing an `ingredientId` are summed in `canonicalUnit`, and the earliest `expiryDate` determines expiry-priority ranking (FEFO: first-expired, first-out). Expired batches are excluded from matching and surfaced in `/expiring`.

### 4.5 `mealplans`

Stores weekly meal plans per user.

```json
{
  "_id": "ObjectId",
  "userId": "ObjectId",
  "weekStartDate": "Date",
  "meals": [
    {
      "_id": "ObjectId",
      "date": "Date",
      "mealType": "lunch",
      "recipeId": "ObjectId",
      "servings": 2,
      "status": "planned"
    }
  ],
  "createdAt": "Date",
  "updatedAt": "Date"
}
```

Notes:
- `weekStartDate` is **normalized server-side to Monday `00:00:00.000Z`** before querying or saving, ensuring the unique compound index `(userId, weekStartDate)` prevents duplicate plans for the same week regardless of client timezone or weekday input.
- Marking a meal `"cooked"` does **not** silently deduct inventory in MVP; the UI may prompt the user to log a `cookinghistory` entry and adjust inventory manually.

### 4.6 `favorites`

```json
{
  "_id": "ObjectId",
  "userId": "ObjectId",
  "recipeId": "ObjectId",
  "createdAt": "Date"
}
```

Unique compound index on `(userId, recipeId)`.

### 4.7 `reviews`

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

Notes:
- `rating` is an integer between `1` and `5`.
- Unique compound index on `(userId, recipeId)` enforces one review per user per recipe; updates replace the user's existing review.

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
| User to Inventory | One-to-one |
| User to Meal Plans | One-to-many (one per week) |
| User to Favorites | One-to-many |
| User to Reviews | One-to-many (one per recipe) |
| User to Cooking History | One-to-many |
| User to Conversations | One-to-many |
| Conversation to Chat Messages | One-to-many |
| Recipe to Ingredients | Many-to-many (via `ingredients[].ingredientId`) |
| Recipe to Reviews | One-to-many |
| Recipe to Favorites | One-to-many |
| Recipe to Cooking History | One-to-many |
| Recipe to Meal Plans | One-to-many |

## 6. Relationship Diagram

```mermaid
erDiagram
    USERS ||--o| INVENTORIES : owns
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
    INVENTORIES }o--o{ INGREDIENTS : stores_batches
```

## 7. Indexing Strategy

| Collection | Indexes |
|---|---|
| `users` | Unique `email`; index `accountStatus` (sparse/cleanup lookup) |
| `ingredients` | Unique `normalizedName`; text index `(name, aliases)`; index `category`; multikey `aliases` |
| `recipes` | Text index `(name, description)`; multikey `ingredients.ingredientId`; multikey `dietaryTags`; multikey `allergens`; indexes on `cuisine`, `difficulty`, `cookingTime`, `isPublished` |
| `inventories` | Unique `userId` |
| `mealplans` | Unique `(userId, weekStartDate)` |
| `favorites` | Unique `(userId, recipeId)` |
| `reviews` | Unique `(userId, recipeId)`; index `(recipeId, createdAt)` |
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
- **Ingredient deletion:** Block `DELETE /api/v1/ingredients/:id` if referenced by active `recipes` **or** any user's `inventories.items[]` (unless explicitly migrated/handled). Updating an ingredient's `name` or `allergens` propagates to affected recipes.
- **User account deletion (no MongoDB transactions required):** Uses ordered, idempotent cleanup suitable for standalone MongoDB Community Server:
  1. Mark `users.accountStatus = "deleting"`, set `deletionStartedAt`, and clear `refreshTokens: []` (blocks logins, refreshes, and normal API access immediately).
  2. Delete dependent collections idempotently by `userId` in order: `chatmessages` → `conversations` → `cookinghistory` → `reviews` → `favorites` → `mealplans` → `inventories`.
  3. Delete the `users` document **last**.
  4. **Retry/recovery:** If any step fails, the user remains locked in `accountStatus: "deleting"`; an admin CLI cleanup script or retry sweep re-runs steps 2–3 safely until complete.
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
