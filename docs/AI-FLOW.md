# AI Assistant — Flow & Boundaries

## Status

The AI Assistant is a **separate module** with two modes, chosen by the same switch the rest of the app uses (`EXPO_PUBLIC_API_URL`):

| Mode | When | What answers |
|---|---|---|
| **Real** | the app is connected to the backend | `POST /api/assistant/message` → AI service (PhoBERT + rules) → live catalog → final safety filter |
| **Mock** | no backend configured | canned keyword replies (`mockAiService`), and the screen says "Bản thử nghiệm: câu trả lời được mô phỏng" |

The mock is never presented as the real assistant: `aiService.kind` is `'mock'` or `'backend'` and the screen reads it.

## Architecture (real mode)

```
App /ai ── services/ai/http-ai.ts ──► Backend  POST /api/assistant/message  (JWT; conversationId only)
                                        │  backend/src/assistant/
                                        ├─► AI service  POST /ai/message   (ai-assistant/service/server.py, PhoBERT v0.4 + rules)
                                        │      returns constraints + an action, NEVER a bag, a price or an ingredient
                                        ├─► Catalog (MongoDB) search by the AI's search_query  (bag-search.ts)
                                        ├─► AI service  POST /filter       (the final safety filter, common/safety_filter.py)
                                        └─► catalog re-read: stock + pickup window  → recommendations (real data only)
```

- The app never talks to the AI service and never sees or edits the AI's `context` (it holds the user's allergies). The backend stores it per `(userId, conversationId)` **in memory** (6 h TTL): no database collection was created (the proposed `assistant_conversations` still needs the database owner's approval, `docs/ai-assistant-database.txt`). A backend restart therefore forgets conversations; the app then tells the user and starts a new one, it never silently resends into a new conversation.
- **Fail closed.** If the AI service, the safety filter or the catalog fails, nothing is recommended and the stored context is left unchanged. The app shows "Trợ lý đang gặp sự cố" with a retry.
- **Only ids the safety filter kept can be shown**; the ranking can reorder but never admit. A bag whose allergen data says `true`, `"maybe"`, or nothing is never shown as safe for an allergy. Cards say "thông tin quán cung cấp"; they never claim a bag is allergy-safe in general.
- Nothing is invented: names, prices, stock and pickup windows come from the catalog document. Product questions ("trong túi này có gì?") are answered from `contents` / `allergens` only, else "chưa có thông tin".

## Endpoints

| Endpoint | Auth | Purpose |
|---|---|---|
| `POST /api/assistant/message` `{conversationId?, message}` | JWT | one chat turn → `{conversationId, action, text, recommendations[], warningText, notices[]}`. `message` 1–500 chars. Errors: `404 conversation_not_found`, `409 assistant_busy`, `429 rate_limited` (20/min/user), `502 assistant_unavailable` |
| `DELETE /api/assistant/conversations/:id` | JWT | "new conversation": forgets the context (and the allergies in it). Idempotent, owner only |
| AI service `GET /health`, `POST /ai/message`, `POST /filter` | `X-AI-Key` (when `AI_SERVICE_KEY` is set) | backend → AI only; bind to 127.0.0.1 |

## Module layout (app)

| Layer      | Path                          | Contents |
|------------|-------------------------------|----------|
| Routes     | `src/app/ai/`                 | `/ai` (chat), `/ai/history` (11.5, conversation history: open, new, delete) |
| Components | `src/components/ai/`          | `ChatBubble`, `ChatComposer`, `AiRecommendationCard`, `SuggestionList`, `ChatErrorNotice`, orb |
| Feature    | `src/features/ai/`            | `useAiChat` (state, retry, new conversation, double-send guard), `chat-store` (open conversation + history, kept per account by the account sync; each conversation also carries the real assistant's `assistantConversationId`), `delete-conversations` (deleting from the history also asks the backend to forget that conversation) |
| Service    | `src/services/ai/`            | `AiService` interface, `http-ai.ts` (real), `mock-ai.ts` (mock), `errors.ts` (`AiServiceError` kinds) |
| Mock data  | `src/data/ai/`                | mock replies, and the greeting/starter prompts of the real mode (user messages only, no answers) |
| Types      | `src/types/ai/`               | `AiMessage`, `AiRecommendation`, … |

## Loose coupling rules

- The AI module **must not import** from core ordering features (`features/cart`, `payment`, `order-history`, …) or from `types/order`, `types/cart`, etc. (`npm run verify` checks this).
- Recommendations reference bags **by id only**; the UI opens the existing `/food-bag/[id]` screen.
- Core ordering code never depends on the AI module; removing `ai/` must not break checkout, payment, or pickup.
- AI must never place orders, take payment, or mutate orders on its own.

## Run it locally (three processes)

Pick a secret once (16+ random characters, e.g. from a password manager) and use the SAME value in steps 1 and 2. Never commit it and never put it in a URL.

```bat
:: 1. AI service  (PowerShell: set variables with  $env:NAME='value'  instead of `set`)
cd ai-assistant
set AI_SERVICE_KEY=<the secret>
run_service.bat --check          :: validates everything, starts nothing: expect "Configuration OK: model ecobite-intent-v0.4 (version v0.4)"
run_service.bat                  :: 127.0.0.1:8770 (the launcher defaults ECOBITE_MODEL_DIR to models\ecobite-intent-v0.4 and the expected version to v0.4)

:: 2. Backend: copy backend\.env.example to backend\.env and set AI_SERVICE_URL=http://127.0.0.1:8770 and AI_SERVICE_KEY=<the secret>
cd backend
npm run start:dev                :: read the first log lines: they say which model the AI service loaded (see "Confirm the model")

:: 3. App: EXPO_PUBLIC_API_URL must point at the backend (root .env.example). Open the AI orb on Home.
```

### Environment variables

| Variable | Where | Required | Meaning |
|---|---|---|---|
| `ECOBITE_MODEL_DIR` | AI service | **yes** (or `--no-model`) | Model directory, e.g. `models/ecobite-intent-v0.4` (relative = to `ai-assistant/`). **No default**: the Lab default is the old v0 |
| `ECOBITE_EXPECTED_MODEL_VERSION` | AI service | recommended | `v0.4`: the service stops if `meta.json` says anything else (the old v0 has no version, it reports `unknown`) |
| `ECOBITE_VERIFY_MODEL_HASH` | AI service | optional | `1`: compare the model files with `reports/model-<version>-freeze.json` |
| `AI_SERVICE_KEY` | AI service **and** backend | **yes** off loopback and in production | Shared secret, `X-AI-Key` header. Same value on both sides |
| `AI_SERVICE_HOST` / `AI_SERVICE_PORT` | AI service | no | Default `127.0.0.1` / `8770`. A non-loopback host (including `0.0.0.0`) is refused without a key |
| `AI_TIMEOUT_S` | AI service | no | Per-message limit, default 5, allowed 0.5 to 60 |
| `AI_SERVICE_URL` | backend | to enable the assistant | e.g. `http://127.0.0.1:8770`. Empty = assistant OFF (502 on chat, a startup warning) |
| `AI_SERVICE_TIMEOUT_MS` | backend | no | Default 6000, allowed 500 to 30000 |
| `EXPO_PUBLIC_API_URL` | app | to use the backend | Unset = the labelled MOCK assistant. Set = the REAL assistant |

### What stops the start, what only warns

| Where | Stops the start (clear message, exit code 2 / startup error) | Warns |
|---|---|---|
| AI service | no `ECOBITE_MODEL_DIR`; directory missing or incomplete (`encoder/`, `heads.pt`, `meta.json`); version differs from `ECOBITE_EXPECTED_MODEL_VERSION`; hash differs (when verifying); non-loopback host without a key; bad port or timeout; model fails to load; port in use | no key on loopback; short key; no expected version; unversioned (old v0) model; `--no-model` while a model dir is set |
| Backend | `AI_SERVICE_URL` invalid / not http(s) / has credentials; non-loopback URL without a key; no key in production; bad timeout | assistant not configured; no key on loopback in development; short key; plain http to another machine; AI service unreachable at startup; AI service runs the baseline or an unversioned model; the key is rejected (HTTP 401) |

The AI service being unreachable when the backend starts is only a warning: it may be started later, and chat answers 502 until it is up.

### Confirm the model

1. `run_service.bat --check` prints the model directory and version it resolved.
2. The running service answers `GET http://127.0.0.1:8770/health` with `understander` (`phobert` or `keyword-baseline`), `model_dir`, `model_version` (`v0.4`, or `unknown` for the old v0) and `auth`.
3. The backend logs the same line at startup: `AI service reachable at 127.0.0.1:8770: understander=phobert model=ecobite-intent-v0.4 version=v0.4 auth=on`. A line saying "unversioned model" or "keyword baseline" means it is NOT v0.4.

### Mock mode

Leave `EXPO_PUBLIC_API_URL` unset (see root `.env.example`) and the app runs entirely on its mocks, including the labelled mock assistant; nothing else is needed. The committed shared `.env` sets it, so a fresh checkout starts in REAL mode and shows "Trợ lý đang gặp sự cố" until steps 1 and 2 are done. (How to override the shared value in your Expo version was not verified here.)

## Known limits (honest list)

- Vegetarian / halal requests return nothing while bags carry no `ingredients` / `dietTags` (the safety filter treats unknown composition as unsafe for diets).
- The seed's allergen flags are demo values; real use needs restaurant-verified data.
- "Gần tôi" has no position data (no GPS by project rule); the AI treats it as a cheap-food request and the area comes from what the user says.
- The server-side context is in memory with a 6 h TTL (see above). The app's history (11.5) is per account and outlives it: opening an old conversation whose context expired shows "cuộc trò chuyện đã hết hạn", the id is kept, nothing is silently resent into a new conversation, and the customer starts a new one and restates their constraints (allergies included). Restored history keeps the message text only; recommendation cards are not restored (their stock and prices would be stale).
- Allergies are remembered only inside one conversation (no health profile collection yet).
