# ADR-001: Technology Stack Selection

**Document Version:** 2.1
**Status:** Accepted for MVP (Pending Implementation)
**Date:** 2026-12-19

## Context

PantryAI is a student-built, AI-powered cooking assistant and smart kitchen management platform.

Key constraints and goals:
- Free and open-source technologies with **no mandatory paid APIs or services**.
- Core application must work reliably without generative AI or ML services.
- Practical complexity for an incremental student project.
- Local development hardware: **16 GB system RAM**, **NVIDIA RTX 3050 Laptop GPU (4 GB VRAM)**, Windows.
- Avoid running simultaneous GPU-heavy workloads.
- Curated, preloaded recipe database in MVP (no community recipe publishing).

## Decision

### Core MVP Stack

| Layer | Technology | Reason |
|---|---|---|
| Frontend | React.js + Vite + Tailwind CSS | Fast dev server, component UI, utility styling |
| Frontend Routing & State | React Router + TanStack Query + React Context & Hooks | Client routing, cached API/server state, lightweight local UI/auth state |
| Backend | Node.js (LTS) + Express.js | Single JavaScript runtime across frontend and backend; REST API under `/api/v1` |
| Request / Output Validation | Zod | Strict schema validation for API inputs and structured AI outputs |
| Database & ODM | MongoDB Community Server + Mongoose | Document storage with schema validation, explicit subdocument `_id`s, and indexes |
| Password Hashing | Argon2id | Memory-hard modern password hashing standard |
| Authentication | Access JWT (`15m`, memory) + Rotating Refresh Cookie (`7d`, `HttpOnly`, `SameSite=Lax`, `Path=/api/v1/auth`) | Stateless access verification with server-side rotation, reuse detection, and cookie-based logout (max 5 active sessions) |
| Local AI Runtime (Optional) | Ollama (`127.0.0.1:11434`) | Local inference without paid API keys; optional for MVP |
| Initial LLM (Optional) | Qwen3 1.7B (4-bit quantized) | Fits comfortably within 4 GB VRAM when run alone with modest `num_ctx` |
| Version Control | Git + GitHub | Source control, issues, documentation, and CI later |

### Items Still Pending Finalization (Phase 2)

- **Runtime version pins:** Exact Node.js LTS (e.g., 20/22 LTS) and MongoDB 7/8 Community Server patch versions.
- **Seed dataset source & license:** Openly licensed recipe/ingredient dataset or manually curated records (must be selected and license-checked before seeding).
- **Project license:** To be finalized before the first public source-code release.
- **Argon2id cost parameters:** Tune memory/time/parallelism to remain responsive inside 16 GB RAM.
- **Expiry ranking weights:** Tune exact bonus weights and confirm `EXPIRING_SOON_DAYS` (`7` days default).

### Explicitly Excluded from Core MVP (Deferred to Post-MVP / Phase 8)

| Technology | Target Phase | Reason Deferred |
|---|---|---|
| Python + FastAPI | Phase 8a | Doubles backend setup/maintenance; not required until CV or RAG is built |
| Computer Vision (ONNX/CPU or PyTorch + OpenCV) | Phase 8a | Unselected dataset/task (multi-label vs. detection); concurrent PyTorch CUDA would OOM 4 GB VRAM alongside Ollama |
| Nomic Embed Text + ChromaDB (RAG) | Phase 8b | Overkill for a small curated MVP catalog; adds dual-DB sync complexity and VRAM contention |
| Scikit-learn | Phase 8d | No justified MVP task; matching is deterministic until real user interaction data exists |
| Cost / expenditure prediction | Future / Unscheduled | Outside MVP scope; no pricing data source planned |

## Alternatives Considered

- **Fully Python backend (FastAPI-only):** Rejected for MVP because the project is planned around a JavaScript full-stack architecture (React + Node.js/Express).
- **Paid hosted LLM APIs:** Rejected as a required dependency to avoid recurring costs; kept out of MVP architecture.
- **Relational database (PostgreSQL):** Viable alternative for unit conversions, joins, and inventory integrity; MongoDB remains selected for document-oriented recipe/inventory design and learning goals, mitigated through careful schema validation, explicit ObjectId references, and indexes.
- **Running Ollama LLM + Embeddings + PyTorch CUDA together:** Rejected due to 4 GB VRAM hard ceiling (~3.0–3.5 GB usable on Windows).
- **MongoDB multi-document transactions:** Avoided for MVP so standalone MongoDB Community Server works without replica-set setup; account deletion uses a `"deleting"` marker and ordered, idempotent cleanup.
- **Purely stateless JWT without revocation:** Rejected because it conflicts with server-side logout and compromised-token revocation; `15m` access JWT + hashed rotating `7d` refresh token with reuse detection resolves this without adding Redis.

## Consequences

### Advantages
- Minimal MVP footprint: frontend + Express API + MongoDB + optional Ollama.
- Zero mandatory paid services; core recipe discovery works offline.
- Single GPU workload at a time fits the RTX 3050 4 GB VRAM budget.
- Clean migration path to add FastAPI, CV, and RAG in Phase 8 without rewriting the core app.

### Trade-offs
- MongoDB requires careful application-level integrity checks (referential cleanup, canonical units, allergen verification, WiredTiger cache cap in local dev).
- Qwen3 1.7B has limited reasoning accuracy compared to large models; requires strict structured output validation, thinking-mode control, and safety disclaimers.
- Public free-tier hosting cannot run Ollama or future CV/RAG workloads 24/7; cloud demos cover the deterministic core only.
- Post-MVP introduction of FastAPI and ChromaDB will reintroduce multi-service orchestration and sync responsibilities.

## Review Conditions

This ADR reflects approved MVP stack decisions and remains open to revision if profiling reveals issues. Remaining Phase 2 items (dataset source/license, runtime pins, Argon2id tuning, project license, and expiry ranking weights) must be confirmed before seeding and release.
