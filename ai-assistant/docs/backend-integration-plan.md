# Backend integration plan (AI Assistant v1.0 -> NestJS + MongoDB)

Status: **plan only - nothing of this is implemented in `backend/`.** It is based on what the repository contains on 2026-10-09 (`backend/src/database/schemas.ts`, `backend/src/domain/types/catalog.ts`, `backend/src/common/auth.ts`, `backend/src/catalog/*`, `backend/src/seed/seed-data.json`) and on `docs/model-contract.md` (contract `1.0`). Every "exists" below was read in the code; every "missing" is a gap found there. The AI module has no network service yet (see section 8, dependency 1), so an end-to-end integration cannot honestly be built or tested today.

## 1. What exists in the backend

| area | what the code has |
|---|---|
| stack | NestJS 12, Mongoose 9, ESM, vitest (unit + e2e on an in-memory MongoDB), Swagger, global `JwtAuthGuard` (`Authorization: Bearer`, payload `sub` = user id, `@CurrentUserId()`, `@Public()` for open routes) |
| catalog | `GET /api/food-bags`, `GET /api/food-bags/:id`, restaurants, areas (`Area.name` is the district text the AI calls `loc`), pickup slots. `FoodBag`: `id, restaurantId, name, summary, originalPrice, price, left, pickupWindow, contents[], allergens{peanut,seafood,gluten,dairy,egg,spicy: true\|false\|"maybe"}, lastCall` |
| users | shared `users` collection (another backend writes it): never add indexes, never rewrite foreign documents |
| orders | `orders` keyed by `userId` (string) - available for "order history" later |
| AI | **none**: no module, endpoint, collection or client |

## 2. Principles (non-negotiable)

1. The authenticated user id comes **only** from the JWT. The request body never carries a `userId`; a stored context is looked up by `(userId, conversationId)`.
2. The client never sends or edits the `context`. The backend stores it and passes it to the AI; the client sends `conversationId` and the message. (A client-edited context would let a user switch off its own allergy filter or someone else's.)
3. The backend, not the AI and not the app, decides what is shown: candidates come from MongoDB, are re-checked for availability, pass the final safety filter, and only then become `recommendedBagIds`.
4. If anything in the chain fails, nothing is recommended (fail closed) and the stored context is not changed.
5. Health data is sensitive: no message text and no allergen names in application logs; the audit trail stores canonical items only.

## 3. Data to add (new collections, no change to `users`)

| collection | key | fields | notes |
|---|---|---|---|
| `assistant_conversations` | `_id` conversationId; index `(userId, updatedAt)`; TTL index on `expiresAt` (e.g. 30 days) | `userId`, `context` (the JSON of contract section 1), `lastShownBagIds[]`, `updatedAt`, `expiresAt` | stateless contract: this is the only place the context lives |
| `health_profiles` | `_id` = userId (string) | `allergies: [{item, declaredAt, source: "user_reported"}]`, `medical: [{item, declaredAt, source: "user_reported"}]`, `updatedAt` | **decision 1 below** (is the profile persisted across conversations?). Values are *user-reported*, never verified medical facts; the UI must say so |
| `health_profile_audit` | `_id`, index `(userId, at)` | `userId`, `type`, `item`, `at`, `conversationId`, `turn` | append-only; fed by `audit_events`; access limited to admin/compliance |
| `FoodBag` (existing) | - | proposal: optional `ingredients: string[] \| null`, `allergensVerifiedAt`, `allergensVerifiedBy` | without them the filter relies on the six flags + free text and treats everything else as unknown (contract 8.2). **decision 3** |

Conversation start: load `health_profiles[userId]`, put it into the new context as `persistent_avoid`, `persistent_kinds`, `state.avoid`, `state.health` (`ALLERGY` when an allergy exists), exactly the shape the AI returns. After every turn, apply `audit_events` to `health_profiles` and append them to `health_profile_audit`. A removal reaches the profile only through `ALLERGY_REMOVED` (the user confirmed "đúng").

## 4. The endpoint

`POST /api/assistant/message` (authenticated)

```json
{ "conversationId": "optional - omitted on the first message", "message": "Mình bị dị ứng, tìm túi đồ ăn dưới 60k ở Cầu Giấy." }
```
```json
{ "conversationId": "cnv_...", "responseAction": "ASK_CLARIFICATION", "text": "Bạn dị ứng với món ăn hoặc nguyên liệu nào vậy? ...",
  "recommendedBagIds": [], "warningText": null, "notices": [] }
```
Validation: `message` string, 1-500 chars after trim (class-validator, like the other DTOs); `conversationId` must belong to the JWT user, else 404 (not 403). Rate limit per user (decision 5). `text` is the AI's `response_text`, or for `FOOD_MATCH` a text the backend writes from its own data. The response never contains `trace`, `context`, `health` or other users' data.

Flow of one request:
1. Load the conversation context (or build a new one from the health profile).
2. `POST` the AI service with `{message, context}` (timeout 3 s) -> `run_stateless_safe`. On `response_type == "ERROR"` or a transport failure: answer `503`-class "assistant unavailable" (generic text), store nothing, search nothing.
3. If `product_query` is set: load that bag (by `focus` = a shown id, or by name in the user's area), answer from `contents` / `allergens` only (or "chưa có thông tin"); no search.
4. If `needs_backend` and `search_query`: build the Mongo query (section 5), take up to N (e.g. 30) candidates.
5. Run the **final safety filter** (section 6) on the candidates with the constraints of this turn's output. Keep the first K (e.g. 5), re-read them from the database to confirm `left > 0` and the pickup window (so an old cache cannot recommend a sold-out bag).
6. Persist: the new `context` (with `results_shown = (K > 0)`; `lastShownBagIds`), the profile changes from `audit_events`, the audit rows. One write per collection; if the profile write fails, return the generic error and do not show results (the user would otherwise believe an allergy is saved when it is not).
7. Respond. `NO_MATCH` is the backend's text when the filter left nothing; never relax `avoid` / `diet` to find something.

## 5. Mapping `search_query` to MongoDB

| `search_query` | query on `FoodBag` | gap |
|---|---|---|
| `price` / `minprice` | `price <= price` / `>= minprice` | none |
| `loc` (district text) | join `restaurants.areaId` with `areas.name == loc` | name matching must be accent-aware; `loc: null` = no filter |
| availability | `left > 0` and `pickupWindow` not over (`domain/pickup-window.ts`) | none |
| `meal`, `time` | pickup window overlap | rules for meal -> window are not defined |
| `intent` (RICE, NOODLES, VEGETARIAN ...), `food[]` | **text match on `name`, `summary`, `contents`** | the schema has **no category or intent tags on bags**: matching is by words, so quality is limited. **decision 4** |
| `diet`, `avoid` | not queried: removed by the final filter | - |
| `excl`, `focus`, `pprice`, `dist` | applied against `lastShownBagIds` / sorting | - |

## 6. The final safety filter - how it is invoked

`common/safety_filter.py` is the reference implementation: `hard_constraints(output)` and `apply(candidates, constraints)`. It reads the backend `FoodBag` shape as it is (flags, `contents`, `name`, `summary`). Two ways to run it:

* **A. A `POST /filter` endpoint of the AI service** (candidates + the turn's output in, kept/removed out). One implementation, no drift, but it needs the service up: if it is unreachable the backend shows nothing (fail closed).
* **B. A TypeScript port in `backend/src/assistant/safety-filter.ts`**, verified against golden vectors exported from the Python tests. Independent of the AI service, but the filter uses the Vietnamese food lexicon on the bag text, which must be ported or reduced to the flags only.

Recommendation for the MVP: **A**, with the golden-vector file generated now so that B stays possible. Either way the backend is the caller and the response contains only ids that came out of the filter.

## 7. Errors, timeouts, logging

| failure | behaviour |
|---|---|
| AI service down / > 3 s / `ERROR` response | generic "trợ lý đang bận" message, no search, context unchanged |
| database down during candidate query | the same; `results_shown=false`; never fall back to an unfiltered or cached list |
| filter service down (option A) | the same; fail closed |
| context not found / belongs to another user | new conversation from the health profile (or 404 for a foreign id) |
| profile write fails | generic error, no results |
| malformed AI output | `AI_MALFORMED` -> generic error |
| logging | log `userId` hash, `conversationId`, `turn`, `responseAction`, counts (candidates, removed), error codes, latency. **Never** the message, `context`, `health`, allergen or restriction names. Audit rows hold canonical items in their own protected collection |

## 8. Missing dependencies (why this is a plan, not code)

1. **No AI network service.** `ai-assistant/lab/backend/server.py` is a Lab tool, not a service. Needed: a small production wrapper (suggested FastAPI/uvicorn or the existing stdlib server hardened) that loads `ECOBITE_MODEL_DIR=models/ecobite-intent-v0.4` once, exposes `POST /ai/message` (calls `run_stateless_safe`) and, for option A, `POST /filter`, plus a health check. It needs Python + torch + the 518 MB model on the host. Not yet written.
2. **Allergen data quality.** The flags in the seed data are demo values (for example a rice bag with `peanut: true`). Production needs restaurant-verified allergen data and an owner for it. Without it the filter will, correctly, remove many bags.
3. **Composition coverage.** Meat / pork / soy / tree nuts / alcohol / fish / shellfish and diet tags are not in the schema (contract 8.5): vegetarian and halal users will get no result until they are.
4. **Intent/category tags for bags** (decision 4).
5. Product decisions below.

## 9. Decisions for you

1. Are allergies / medical restrictions saved in the account profile across conversations (`health_profiles`), or only per conversation? Recommendation: saved, with a visible "Hồ sơ sức khỏe" view in the app and an explicit confirmation to remove (already implemented in the AI).
2. Should removing a **medical** restriction need the same confirmation as an allergy (open decision 28)? Recommendation: yes.
3. Add `FoodBag.ingredients` / verification fields, or start with the six flags + free text? Recommendation: start with what exists, add the fields when restaurants can supply them.
4. How are intents (RICE, NOODLES ...) matched to bags without tags: word match on `name/summary/contents` (MVP) or add `categoryTags` to the seed/schema?
5. Rate limit and retention of `assistant_conversations` and the audit collection.

## 10. Exact next step

1. Answer decisions 1-4.
2. Write the AI HTTP service wrapper (dependency 1) with `POST /ai/message`, `POST /filter`, `GET /health`, and contract tests that replay `tests/test_v1_integration.py` over HTTP.
3. In `backend/`: add `src/assistant/` (module, controller, service, DTOs) and the two/three collections of section 3 in `schemas.ts`; e2e tests on the in-memory MongoDB that include the seed bags, an allergy conversation, a RESET, a removal confirmation, an AI-down case and a database-down case.
4. Only then connect the app (`src/services/ai`, which today is UI + mock responses by the project rules).
