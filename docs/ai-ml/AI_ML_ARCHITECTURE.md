# PantryAI — AI and Machine Learning Architecture

**Document Version:** 2.1
**Status:** Finalized MVP Design (Pending Implementation)
**Date:** 2026-12-19

---

## 1. Overview

PantryAI separates **deterministic core logic** (MVP, zero AI requirement) from **optional local AI** (MVP enhancement via Ollama + Qwen3 1.7B) and **post-MVP ML/CV/RAG** (Phase 8).

Core cooking features—recipe discovery, unit-aware matching, expiry prioritization, allergen exclusion, substitutions, inventory, and meal planning—must always work when AI is disabled or offline.

## 2. Design Principles

- Use deterministic algorithms for matching, unit conversion, allergen checks, and baseline substitutions.
- Never allow an LLM to override allergen filters or fabricate recipe coverage percentages.
- Avoid simultaneous GPU-heavy workloads on the 4 GB VRAM hardware budget.
- Keep local AI optional with explicit timeouts and graceful degradation.
- Validate all LLM outputs against strict schemas and display food-safety/allergen disclaimers.
- Keep ML/CV/RAG out of MVP until the core product and real datasets are ready.

## 3. MVP Core: Deterministic Recommendation & Substitution Engines

### 3.1 Recipe Matching & Expiry-Aware Ranking (MVP — No AI)

Runs entirely inside Node.js/Express against MongoDB:

1. Resolve and deduplicate inputs from the union of `ingredientIds[]`, free-text `ingredients[]` fallback (`normalizedName`/`aliases`), and authenticated user's non-expired inventory (`useInventory: true`).
2. When `useInventory: true`, sum non-expired batch quantities per `ingredientId` using `unitConversions` → `canonicalUnit` (`g`, `ml`, or `piece`).
3. Apply hard filters: `isPublished: true`, requested `diet[]` (`"vegan"` satisfies `"vegetarian"`, `"dairy-free"`, and `"eggetarian"`), `maxCookingTime`, `difficulty`, and **strict exclusion of any recipe containing user/requested `allergens[]`** (partial `preferences` payloads preserve saved user allergies).
4. Calculate required ingredient coverage (returning `0` if `totalRequiredIngredients === 0`):
   `Coverage (%) = (Matched Required Ingredients / Total Required Ingredients) × 100`
5. Verify quantities only when known from `useInventory: true` (against recipe default `servings`); flag non-convertible or insufficient amounts transparently (`insufficientQuantityIngredients`).
6. Boost ranking score for recipes that consume inventory batches expiring within `EXPIRING_SOON_DAYS` (default `7`; usable through `23:59:59.999Z` of expiry date) using FEFO priority.
7. Return ranked results with `{ ingredientId, name }` objects explaining matched, missing, insufficient, and expiring ingredients.

### 3.2 Deterministic Ingredient Substitution (MVP — No AI)

- Uses a versioned, curated JSON substitution mapping inside the backend.
- Filters candidate substitutes against user `diet[]` and `allergens[]`.
- Works even when Ollama is completely offline; optional AI explanation (`useAi: true`) is appended only when requested and Ollama is reachable.

## 4. MVP Optional: Local Language Model (Ollama + Qwen3 1.7B)

### Technology

- **Runtime:** Ollama bound strictly to `http://127.0.0.1:11434`.
- **Model:** `qwen3:1.7b` (4-bit quantized, ~1.4 GB weights on disk). **Only GPU model loaded in MVP.**

### Responsibilities

1. Conversational cooking assistance (`POST /api/v1/ai/chat`).
2. Structured draft recipe generation (`POST /api/v1/ai/generate-recipe`, tagged `aiGenerated: true`, never auto-saved to curated `recipes`).
3. Optional natural-language explanation on top of deterministic substitutions (`POST /api/v1/ai/substitute` with `useAi: true`).

### Qwen3 1.7B Practical Integration Rules

- **Thinking mode control:** Qwen3 models default to emitting `<think>...</think>` reasoning blocks, which sharply raise latency and break naive JSON parsing. Configure the backend flag `OLLAMA_THINK=false` (forwarded per request as `think: false`; requires Ollama 0.9+ or equivalent) and defensively strip any `<think>...</think>` tags before parsing or returning output.
- **Structured outputs:** Pass a JSON schema via Ollama's structured output parameter for `/generate-recipe` (and optional structured explanations), then validate the parsed JSON with **Zod**.
- **Context & output limits:** Backend env var `OLLAMA_NUM_CTX` (`2048` default, `4096` max) is forwarded per request in `options.num_ctx` (not an Ollama server env var—Ollama's server uses `OLLAMA_CONTEXT_LENGTH`). Cap generated tokens (`num_predict`), enforce `OLLAMA_TIMEOUT_MS` (`45000` ms) for generation, and use short `OLLAMA_HEALTH_TIMEOUT_MS` (`1500` ms) for `/api/v1/health`.
- **Safety & hallucination limits:** A 1.7B parameter model can misstate quantities, cooking temperatures, times, or allergens. Always attach a user-facing disclaimer, keep system instructions isolated from untrusted user input, and never treat AI nutrition estimates as verified facts.
- **Access rule:** The React frontend must **never** call Ollama directly.

## 5. Hardware & Resource Budget (16 GB RAM, RTX 3050 4 GB VRAM)

| Component | Expected Memory / VRAM | Policy |
|---|---|---|
| Windows OS, desktop compositor, browser, IDE | ~0.5–1.0 GB VRAM / ~4–6 GB RAM | Baseline overhead |
| MongoDB Community Server | ~1–2 GB RAM (0 VRAM) | **Cap WiredTiger cache** (default ~7.5 GB is too high on 16 GB RAM) |
| Node.js Express + React/Vite dev server | ~0.5–1.5 GB RAM (0 VRAM) | Lightweight MVP footprint |
| Ollama + `qwen3:1.7b` (4-bit, `num_ctx: 2048`) | ~2.0–2.5 GB VRAM | **Only active GPU workload in MVP** |
| *Post-MVP:* `nomic-embed-text` | ~0.3 GB weights (~0.6–0.8 GB runtime) | Do **not** keep loaded alongside Qwen3 in 4 GB VRAM; prefer CPU or sequential loading |
| *Post-MVP:* CV model | PyTorch CUDA context + weights easily causes OOM alongside Ollama | Evaluate lightweight **CPU / ONNX Runtime** inference first |

Rule: **Never run simultaneous GPU-heavy workloads.** Model files, datasets, and vector stores remain outside Git.

## 6. Failure Handling & Graceful Fallbacks

| Condition | Behavior |
|---|---|
| `OLLAMA_ENABLED=false` or Ollama offline | Core app works fully; `/api/v1/health` uses `1500` ms timeout (skipped if disabled) and reports `ollama: "down"` or `"disabled"`; `/chat` and `/generate-recipe` return `503` (`AI_SERVICE_UNAVAILABLE`) |
| Ollama times out | Abort after `OLLAMA_TIMEOUT_MS`, return controlled `503` |
| Invalid or unparseable AI output | Reject via Zod validation, return **`502`** (`AI_INVALID_OUTPUT`)—never send unvalidated JSON to UI |
| `/substitute` called with `useAi: true` while Ollama offline | Still returns `200` with deterministic substitution map and `aiUnavailable: true` |
| Unknown / unconvertible ingredient unit | Flag in response instead of assuming full match |
| *Post-MVP:* FastAPI/CV unavailable | Allow manual ingredient entry |
| *Post-MVP:* ChromaDB unavailable | Fall back to MongoDB keyword/text search |

## 7. Security & Privacy (AI Layer)

- Bind Ollama strictly to `127.0.0.1`.
- Treat both user input/retrieved content (**prompt injection**) and model output (**XSS / bad data**) as untrusted.
- Separate fixed system prompts from delimited user content; cap message length and conversation context turns.
- Send only necessary cooking context to Ollama (never emails, password hashes, tokens, or unrelated private fields).
- Never execute model-generated code, shell commands, or raw HTML.

## 8. Post-MVP Architecture (Phase 8 — Not Part of MVP)

Each post-MVP capability is independent and requires evaluation before adoption:

### 8a. Python + FastAPI Service & Ingredient Image Recognition
- Runs as a separate internal HTTP service bound to `127.0.0.1:8000`, protected by `ML_SERVICE_INTERNAL_KEY`.
- Before choosing a model, define the exact CV task: single-ingredient crop classification vs. multi-ingredient object detection vs. multi-label classification. (Note: cooked-dish datasets like Food-101 do not solve raw pantry-ingredient recognition.)
- Prefer lightweight **CPU / ONNX Runtime** inference to keep 4 GB VRAM free for Ollama and avoid multi-GB CUDA wheel overhead on Windows.
- User photos streamed in memory, validated (magic bytes, size, pixel dimensions, EXIF stripped), and never persisted unnecessarily. User always confirms/corrects predicted ingredients before adding inventory batches.

### 8b. Semantic Search & RAG (Nomic Embed Text + ChromaDB)
- **Ownership:** Hosted inside the Python FastAPI service using ChromaDB **embedded persistent mode** (`CHROMA_PERSIST_DIR`), not directly inside Node.js.
- **VRAM safety:** Run `nomic-embed-text` on CPU or sequentially with explicit unloading/loading control to avoid VRAM thrashing with Qwen3 1.7B.
- **MongoDB sync:** Requires an explicit sync strategy (idempotent upsert/delete triggered on recipe writes or scheduled re-index job) so deleted/unpublished recipes never appear in RAG context.

### 8c. Dynamic Nutrition Estimation
- Estimate nutrition from ingredient quantities using a free public dataset (e.g., USDA FoodData Central) rather than relying solely on static recipe estimates.

### 8d. Personalized ML Recommendations (Scikit-learn or Similar)
- Deferred until sufficient real interaction data (`cookinghistory`, `reviews`, `favorites`) exists to train and outperform the deterministic baseline.
- Cost/expenditure prediction is **not planned** unless a valid pricing dataset is later introduced.

## 9. Evaluation Metrics (When Applicable)

| Feature | Phase | Metrics |
|---|---|---|
| Deterministic matching & allergen safety | MVP (Phase 5) | Unit/integration test pass rate, 0 allergen leaks on test fixtures, coverage accuracy |
| Local AI structured outputs | MVP (Phase 6) | JSON schema pass rate, p95 latency, timeout/fallback rate, manual spot-check quality |
| Ingredient image recognition | Post-MVP (8a) | Precision, recall, F1-score per ingredient class, CPU latency |
| Semantic search / RAG | Post-MVP (8b) | Precision@K, Recall@K, retrieval faithfulness |
| Personalized ML | Post-MVP (8d) | Offline Precision@K / Recall@K vs. deterministic baseline |

## 10. Unified Project Roadmap

Follows the single roadmap defined in [System Architecture §13](../architecture/SYSTEM_ARCHITECTURE.md#13-unified-project-roadmap):

- **Phases 1–5:** Documentation, setup/dataset licensing, backend/DB/auth, frontend/inventory, deterministic engine/meal planning/history.
- **Phase 6:** Optional Ollama + `qwen3:1.7b` integration, chat threads, structured recipe generation, fallback tests.
- **Phase 7:** MVP testing, security hardening, RAM/VRAM profiling, core non-AI deployment evaluation.
- **Phase 8:** Post-MVP ML/CV/RAG/nutrition/personalization extensions.

---

**Document Status:** Revised MVP AI/ML proposal. No AI or ML services are implemented yet.
