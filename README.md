# PantryAI 🍳

### AI-Powered Cooking Assistant and Smart Kitchen Management Platform

PantryAI is a planned smart kitchen platform designed to help users cook with available ingredients, discover recipes, track kitchen inventory, reduce food waste, and optionally receive local AI cooking assistance.

The MVP focuses on a practical, deterministic full-stack web application that works offline from any AI model, with optional locally hosted AI via Ollama. Advanced ML, computer vision, semantic search, and RAG are planned strictly as post-MVP enhancements.

## Project Vision

Help users decide what to cook, prioritize ingredients approaching expiry, manage household inventory, and understand recipe options using free and open-source technologies.

## Planned MVP Features

- **Curated Recipe & Ingredient Database:** Preloaded, legally licensed seed dataset (no community recipe publishing in MVP).
- **Authentication & User Preferences:** Registration, login, logout, dietary preferences, cuisines, and allergy tracking.
- **Smart Kitchen Inventory:** Track ingredient quantities, canonical units, separate dated batches, and expiry dates.
- **Deterministic Recipe Discovery:** Match recipes using ingredient IDs, unit conversion, diet filters, and strict allergen exclusions.
- **Expiry-Aware Recommendations:** Prioritize recipes that use ingredients approaching expiry to reduce food waste.
- **Deterministic Ingredient Substitution:** Curated rule-based substitution suggestions filtered by diet and allergies.
- **Favorites & Ratings:** Save favorite recipes and submit one rating/review per user per recipe.
- **Basic Weekly Meal Planning:** Organize weekly meals and optionally log completed meals to cooking history.
- **Static Nutrition Display:** View estimated per-serving nutrition from recipe data (with source noted when available).
- **Optional Local AI Assistant:** Conversational cooking chat, structured recipe generation, and optional substitution explanations using local Ollama + Qwen3 1.7B. Core features remain usable when Ollama is offline.

## Planned Post-MVP Features

- **Image-Based Ingredient Recognition:** Separate Python + FastAPI service (CPU/ONNX-first evaluation to avoid GPU contention).
- **Semantic Recipe Search & RAG:** Nomic Embed Text + ChromaDB hosted in the FastAPI service with explicit MongoDB sync.
- **Dynamic Nutrition Estimation:** Ingredient-level calculation using a free public dataset.
- **Personalized ML Recommendations:** Classical ML (e.g., Scikit-learn) only after sufficient real interaction data exists.
- **Other Future Enhancements:** Community recipe publishing, voice cooking assistant, multilingual support, food-waste analytics (optional cost tracking only if pricing data is later added), and expanded dietary planning.

## Proposed Technology Stack

| Layer | Technology | Phase | Notes |
|---|---|---|---|
| Frontend | React.js, Vite, Tailwind CSS | MVP | React Router, TanStack Query (server state), React Context & Hooks (local state) |
| Backend | Node.js (LTS), Express.js | MVP | REST API under `/api/v1`; Zod validation |
| Database | MongoDB Community Server, Mongoose | MVP | Local dev WiredTiger cache capped (~1–2 GB) |
| Authentication | Argon2id + JWT access token (15m) + HttpOnly refresh cookie (7d) | MVP | Rotating refresh tokens, reuse detection, RBAC; see [Security Guidelines](docs/SECURITY.md) |
| Local AI Runtime | Ollama (`127.0.0.1:11434`) | MVP (Optional) | Core app works when disabled or offline |
| Local LLM | Qwen3 1.7B (4-bit quantized) | MVP (Optional) | Single GPU model within 4 GB VRAM budget |
| Version Control | Git, GitHub | MVP | Source control and documentation |
| ML / CV Service | Python, FastAPI | Post-MVP | Internal HTTP service only |
| Computer Vision | Lightweight ONNX/CPU or PyTorch evaluation | Post-MVP | Dataset and model task (multi-label vs. detection) TBD |
| Embeddings | Nomic Embed Text | Post-MVP | Prefer CPU or sequential execution on 4 GB VRAM |
| Vector Database | ChromaDB | Post-MVP | Embedded persistent mode inside FastAPI |
| Classical ML | Scikit-learn | Post-MVP | Only if justified by real data and evaluation |

*The MVP technology stack is approved at the design level but has not been implemented yet. Details are tracked in [ADR-001](docs/decisions/ADR-001-TECHNOLOGY-STACK.md).*

## Target Development Hardware

- **System RAM:** 16 GB (MongoDB WiredTiger cache capped at ~1–2 GB in local development).
- **GPU:** NVIDIA RTX 3050 Laptop GPU (4 GB VRAM, ~3.0–3.5 GB usable on Windows).
- **Policy:** Avoid simultaneous GPU-heavy workloads. Only Qwen3 1.7B runs on GPU during MVP.

## System Architecture

PantryAI uses a modular client-server architecture with React/Vite, Node.js/Express (`/api/v1`), MongoDB, and optional local Ollama inference. Python/FastAPI, computer vision, and RAG/ChromaDB are cleanly isolated as future Phase 8 extensions.

See [System Architecture](docs/architecture/SYSTEM_ARCHITECTURE.md).

## Project Documentation

| Document | Description |
|---|---|
| [System Architecture](docs/architecture/SYSTEM_ARCHITECTURE.md) | Modular architecture, MVP vs. post-MVP boundaries, and unified roadmap |
| [Database Design](docs/database/DATABASE_DESIGN.md) | 10 MongoDB collections, canonical units, batching, relationships, and indexes |
| [API Documentation](docs/api/API_DOCUMENTATION.md) | Planned `/api/v1` REST endpoints, auth rules, and schemas |
| [AI/ML Architecture](docs/ai-ml/AI_ML_ARCHITECTURE.md) | Local Ollama/Qwen3 1.7B integration, fallbacks, hardware budgets, and post-MVP ML/RAG |
| [Security Guidelines](docs/SECURITY.md) | Auth/refresh flow, RBAC, prompt/NoSQL injection, and upload hardening plans |
| [Deployment Guide](docs/DEPLOYMENT.md) | Local environment, env vars, RAM/VRAM guidance, and free-tier hosting notes |
| [Technology Stack ADR](docs/decisions/ADR-001-TECHNOLOGY-STACK.md) | Proposed stack decisions, open choices, and trade-offs |

## Development Principles

- Prefer free and open-source technologies with no mandatory paid services.
- Keep core MVP features completely independent of AI or ML services.
- Use deterministic algorithms for ingredient matching, unit conversion, allergens, and baseline substitutions.
- Design around real local hardware constraints (16 GB RAM, 4 GB VRAM).
- Build security, validation, and testing into every phase rather than deferring them.
- Never commit secrets, model weights, local databases, or large generated files.

## Project Structure

Current repository contents (planning stage only):

```text
PantryAI/
├── docs/
│   ├── ai-ml/
│   │   └── AI_ML_ARCHITECTURE.md
│   ├── api/
│   │   └── API_DOCUMENTATION.md
│   ├── architecture/
│   │   └── SYSTEM_ARCHITECTURE.md
│   ├── database/
│   │   └── DATABASE_DESIGN.md
│   ├── decisions/
│   │   └── ADR-001-TECHNOLOGY-STACK.md
│   ├── DEPLOYMENT.md
│   └── SECURITY.md
├── .gitignore
└── README.md
```

*A `LICENSE` file and application directories (`client/`, `server/`, etc.) have not been created yet.*

## Unified Roadmap

| Phase | Scope | Status |
|---|---|---|
| Phase 1 | Architecture and documentation | Current stage |
| Phase 2 | Repository setup, tooling, CI basics, `.env.example`, dataset selection & licensing | Planned |
| Phase 3 | Backend (`/api/v1`), MongoDB schemas/indexes, seed script, auth/RBAC, core tests | Planned |
| Phase 4 | React + Vite + Tailwind frontend, auth UI, inventory batches, recipe explorer | Planned |
| Phase 5 | Deterministic matching, expiry priority, substitutions, meal plans, favorites, reviews, history | Planned |
| Phase 6 | Optional Ollama + Qwen3 1.7B integration, chat threads, structured recipe generation, fallbacks | Planned |
| Phase 7 | MVP testing, security hardening, RAM/VRAM profiling, core hosting evaluation | Planned |
| Phase 8 | Post-MVP enhancements (FastAPI + CV, ChromaDB/RAG, dynamic nutrition, ML, community, voice) | Future |

## Project Status

**Current Stage:** Phase 1 — Architecture and documentation.

Application implementation has not started. No source code, package manifests, or deployed services exist yet.

## Future Deployment

Initial development and testing run locally. If publicly deployed later, free-tier hosting is realistic only for the **non-AI core** (frontend, Node.js API, and a free-tier MongoDB instance such as Atlas M0 within its limits); local Ollama AI and future CV/RAG workloads require separate local or dedicated hardware.

## License

License selection will be finalized before the first public source-code release.
