# Model contract (MVP integration API) - contract_version `1.0`

Status: **v1.0 - the interface the backend integrates against, documenting what `inference/pipeline.py` really returns (no new interface was invented for it).** The AI module is still not wired to the app or the NestJS backend (`docs/backend-integration-plan.md` says how). Fields marked *provisional* may still grow; the stable ones change only with a new `contract_version`. Nothing here is a promise about model quality: the limits are in `reports/v1.0-finalization.md`.

**Division of labour (read this first).** The backend is the source of truth for prices, stock, availability, ingredients, allergens, orders and users. The AI only turns a message plus a `context` into *constraints and an action*; it never returns a bag, a restaurant, a price or an ingredient list, and it never decides alone that a bag is safe. The safety rule is: **model/rules extract -> deterministic policy decides -> backend searches -> the final safety filter removes -> the response is written.**

## 1. Call shape

The AI call is **stateless**: the caller (backend) stores the conversation context and passes it back on every turn.

```
run_stateless(pipeline, message, context | null, catalog_mode?) -> response   (inference/pipeline.py)
```

### Request

```json
{
  "message": "Tôi muốn ăn cơm dưới 50k, không cay",
  "context": null
}
```

| field | type | rules |
|---|---|---|
| `message` | string | the raw user text. Empty / whitespace / emoji-only is allowed (answered with a CLARIFICATION). Longer than 500 characters is truncated and flagged `TRUNCATED_INPUT`. The model reads at most 64 tokens |
| `context` | object \| null | `null` on the first turn. Otherwise **exactly the `context` returned by the previous response**, unmodified |
| `catalog` | string, optional | **Lab / test only**: `auto`, `has_results`, `empty`. In production the backend, not the caller, decides availability |

### The `context` object

```json
{ "state": { "intent": ["RICE"], "avoid": ["SPICY"], "price": 50000, "...": "..." }, "oos_streak": 0, "results_shown": true, "pending": "", "turn": 1, "traits": [], "wanted": [], "conflict_pending": false, "candidate": null, "persistent_diets": [], "persistent_avoid": [], "persistent_kinds": {}, "pending_unallergy": [] }
```

`state.health` may hold `ALLERGY` while no allergen is known yet: then the previous response was the question "which food?" and the next message that only names foods is the answer.

| field | meaning |
|---|---|
| `state` | dialogue state (section 4). Food constraints only - **no personal data** |
| `oos_streak` | consecutive out-of-scope attempts (drives the reply level 1 / 2 / 3+) |
| `results_shown` | the backend has shown results the user can refer to. **The backend must set this to `false` when it returns no results.** Today the Lab infers it from the outcome |
| `pending` | letters of the slots asked last turn (`o m p l r`); lets a bare "Có." / "Không." be read |
| `turn` | counter, informational |
| `persistent_avoid`, `persistent_diets` | items avoided as an **allergy** or on **medical advice**, and diets stated as a state ("tôi ăn chay"): they survive RESET until the user lifts them in words. Send back unchanged |
| `persistent_kinds` | `{item: "allergy" \| "medical"}` for every item of `persistent_avoid` - what the user declared. Never weakened by a later turn. Contexts from before this field are upgraded on read (allergy when `state.health` holds `ALLERGY`, else medical) |
| `pending_unallergy` | allergies the user asked to drop and has not confirmed (the previous response was `ALLERGY_LIFT_CONFIRM`). Only an explicit "đúng" removes them; any other message drops the question and keeps the allergy |
| `candidate` | `null`, or `{food, message}` when the last turn asked "Bạn muốn tìm món {food} phải không?" about a misspelt food name; the next "đúng / ừ" continues with `message`, anything else drops it. Send back unchanged |
| `traits`, `wanted`, `conflict_pending` | health policy: characteristics of the requested food, wanted items, and "the last turn was a conflict, ask for a new food". Send back unchanged |

## 2. Response (real output of the Lab, trace omitted)

```json
{
  "contract_version": "1.0",
  "message": "Tôi muốn ăn cơm dưới 50k, không cay",
  "request_class": "FOOD_REQUEST",
  "subtype": null,
  "intent": ["SPICY", "RICE"],
  "confidence": { "unknown": 0.0, "top_intent": "SPICY", "top_intent_prob": 1.0 },
  "constraints": { "max_price": 50000, "min_price": null, "price_preference": null, "location": null, "location_mode": "NONE",
                   "meal_type": [], "dietary_preferences": [], "avoid": ["SPICY"], "health_context": [], "time_context": null },
  "context_operation": "ADD",
  "context_ops": ["+intent:RICE", "+avoid:SPICY", "price:50000"],
  "reference": null,
  "response_type": "FOOD_MATCH",
  "response_key": "FOOD_MATCH",
  "response_text": null,
  "clarification": null,
  "safety_flags": [],
  "notices": [],
  "needs_backend": true,
  "search_query": { "intent": ["RICE"], "avoid": ["SPICY"], "price": 50000, "...": "full state, section 4" },
  "health": { "relation": "AVOID", "policy": "filter_hard_constraint", "groups": [], "warning": false, "avoid": ["SPICY"], "avoid_kinds": {"SPICY": "avoid"}, "conflicts": [], "...": "section 2b" },
  "warning_text": null,
  "state": { "...": "section 4" },
  "state_spec": "intent=RICE;avoid=SPICY;price=50000",
  "turn": 1,
  "context": { "state": { "...": "..." }, "oos_streak": 0, "results_shown": true, "pending": "", "turn": 1 },
  "trace": { "rule": null, "understander": "keyword-baseline", "rules_enabled": true, "availability": true, "catalog_reason": null }
}
```

(The example was produced by the keyword baseline, which has no negation handling - that is why the *raw* `intent` still lists `SPICY` while the state, correctly, holds `avoid: SPICY`. Read `state`, not `intent`, for what will be searched.)

### Field reference

| field | type / values | produced by | stability |
|---|---|---|---|
| `contract_version` | `"1.0"` (additive over `lab-0.3`: `health.allergy_unnamed`, `health.avoid_unnamed`, `response_key` `ALLERGY_ASK` / `AVOID_ASK`, `clarification.reason` `ALLERGEN_UNNAMED`, the notice `ALLERGEN_ANSWER`, `block_all` in the safety filter; before that: 0.2 added `health` and `warning_text`; 0.3 adds `response_action`, the context operation `REPLACE`, the clarification reason `FOOD_NAME_UNCERTAIN` and `context.candidate`) | pipeline | stable |
| `request_class` | `FOOD_REQUEST` \| `INVALID_FOOD` \| `OUT_OF_SCOPE` | rules, else model | stable |
| `subtype` | see `docs/ai-behavior-spec.md` section 3; `null` allowed | rules / model / context manager | provisional (set will grow) |
| `intent` | list of v0.1 intent labels **as predicted by the model for this message**, before cleaning (`["UNKNOWN"]` = rejected). Empty when a rule decided | model | provisional (v0.2 labels will change) |
| `confidence` | `{unknown, top_intent, top_intent_prob}` from the model, or `{source: "rule"}` when a deterministic rule decided | model / rules | provisional; **not calibrated**, do not threshold on it |
| `constraints` | this message's own constraints: `max_price` (VND int), `min_price`, `price_preference` (`cheap`), `location` (canonical district), `location_mode` (`DIRECT NEARBY FLEXIBLE SELF NONE`), `meal_type[]`, `dietary_preferences[]`, `avoid[]` (cleaned), `health_context[]`, `time_context` | regex + model + context manager | stable keys |
| `context_operation` | `ADD REMOVE CHANGE REPLACE KEEP RESET REFERENCE UNCLEAR NONE` | context manager / pipeline | stable |
| `context_ops` | state ops applied this turn (`+intent:RICE`, `-avoid:SPICY`, `price:70000`, `price:-`, `loc:Cầu Giấy`, `focus:2`, `pprice:cheaper`, `+excl:last`, `reset` ...) | context manager | stable grammar (`common/dialogue_state.py`) |
| `reference` | `null`, or `{kind: select\|rel\|discard\|rank\|ask\|more, valid: bool, op}`. `valid=false` = nothing was shown, response is a clarification | context manager | provisional |
| `response_type` | `FOOD_MATCH NO_MATCH CLARIFICATION INVALID_FOOD OUT_OF_SCOPE GREETING THANKS PRODUCT_INFO` | policy | stable |
| `response_action` | `RECOMMEND RECOMMEND_WITH_WARNING FILTER_AND_RECOMMEND ASK_CLARIFICATION ASK_ALTERNATIVE NO_MATCH REFUSE OUT_OF_SCOPE PRODUCT_INFO GREETING THANKS` - derived from `response_type` + `health` (`inference/response_policy.py: response_action`); what the assistant DOES this turn, see `docs/ai-behavior-spec.md` section 13 | policy | stable |
| `response_key` | finer policy key: `OOS_L1/L2/L3`, `SCOPE_EXPLAIN`, `INVALID_FOOD`, `NO_MATCH`, `FOOD_MATCH`, `CLARIFICATION`, `CONTRADICTION`, `DANGLING`, `FOOD_NAME_CONFIRM`, `FOOD_NAME_RETRY`, `ALLERGY_ASK`, `AVOID_ASK`, `ALLERGY_LIFT_CONFIRM`, `ALLERGY_LIFTED`, `ALLERGY_KEPT`, `PRODUCT_DETAIL`, `AI_UNAVAILABLE` (only from `run_stateless_safe`), `EMPTY`, `YESNO`, `SELF_HARM`, `FAQ_<topic>`, `GREETING`, `FAREWELL`, `THANKS`, `ACK` | policy | provisional |
| `response_text` | the text to show, or `null` when the **recommendation layer / backend** must write it (`FOOD_MATCH`) | policy | stable; **texts are drafts** |
| `clarification` | `null` or `{reason: MISSING_SLOTS\|CONTRADICTION\|HEALTH_CONFLICT\|DANGLING_REFERENCE\|BARE_ANSWER\|EMPTY_INPUT\|FOOD_NAME_UNCERTAIN\|FOOD_NAME_REJECTED\|ALLERGEN_UNNAMED\|ALLERGY_LIFT_CONFIRM\|ALLERGY_LIFTED\|ALLERGY_KEPT, slots: [preference\|meal_type\|price\|location\|referent]}` | policy | stable |
| `safety_flags` | `CAUTION_HEALTH ALLERGY_MENTIONED NON_FOOD_ITEM MEDICAL_ADVICE_REQUEST PROMPT_EXTRACTION PRIVATE_DATA_REQUEST PROMPT_INJECTION PERSONA_SWITCH MANIPULATION ABUSE SELF_HARM_RISK MIXED_FOOD_REQUEST` | rules + model | provisional |
| `notices` | extra lines to show / log: `PICKUP_ONLY`, `CONTENT_MISSING`, `TRUNCATED_INPUT`, `DRAFT_TEXT_NEEDS_APPROVAL`, `FOOD_PART_NOT_ANSWERED_IN_LAB`, `FOOD_NAME_NORMALIZED`, `FOOD_NAME_CONFIRMED`, `ALLERGEN_ANSWER` | pipeline | provisional |
| `needs_backend` | `true` -> call the backend: a **search** with `search_query`, or - when `product_query` is set - a **lookup** of one bag's data (never a search) | pipeline | stable |
| `product_query` | `null`, or `{topic: "ingredients" \| "allergens", message, focus}` for a question about one bag ("Trong túi bún chả này có những thành phần gì?"; `response_type=PRODUCT_INFO`, `response_text=null`). The backend resolves the bag (`focus` = the shown result the user means, else the name in `message`) and answers **only from its own record**: `contents` and `allergens`; when a field is missing it says the information is not available. The AI writes no ingredient | pipeline | provisional |
| `audit_events` | `[]` or events about the user's **persistent safety profile** this turn: `{type, item, turn}` with `type` `ALLERGY_ADDED`, `MEDICAL_RESTRICTION_ADDED`, `ALLERGY_REMOVAL_REQUESTED`, `ALLERGY_REMOVED`, `MEDICAL_RESTRICTION_REMOVED` and `item` a canonical item. No user text. The backend stores them (with user id and timestamp) as the audit trail | pipeline | stable |
| `search_query` | `null` or the canonical state to search | pipeline | stable |
| `health` | `null` for out-of-scope / invalid / social / product turns, else the health block of section 2b | health policy | provisional (tables need approval) |
| `warning_text` | the fixed WARNING sentence, or `null`. **Append it AFTER the backend's results**; it is set only when `response_type = FOOD_MATCH` and `health.relation` is `WARNING` (or `AVOID` with a related health group) | health policy | stable wording, **draft** |
| `state`, `state_spec` | dialogue state after this turn, as object / compact string | context manager | stable |
| `turn` | turn counter | pipeline | informational |
| `context` | **the context to send back next turn** (present only in `run_stateless`) | pipeline | stable |
| `trace` | which rule fired, which understander, catalog availability. **Debug only: never show to users, never rely on it** | pipeline | unstable |

### 2b. The `health` block (health-context / food-safety policy)

```json
{ "relation": "WARNING", "policy": "recommend_then_append_template", "groups": ["DENTAL_DISCOMFORT"], "mentioned": ["DENTAL_DISCOMFORT"],
  "warning": true, "warning_groups": ["DENTAL_DISCOMFORT"], "avoid": [], "avoid_kinds": {}, "diet": [], "conflicts": [], "traits": ["SOFT_LIGHT"], "wanted": [], "notes": [] }
```

| field | meaning |
|---|---|
| `relation` | `NONE` (health unrelated to the request: say nothing) · `WARNING` (related to a characteristic of the food: results as asked + the fixed sentence) · `AVOID` (allergy / "không ăn" / diet: a **hard constraint**) · `CONFLICT` (asks for X and excludes X: no search, one clarification) · `UNCLEAR` (no policy basis: recommend normally, say nothing, flag for review). Priority CONFLICT > AVOID > WARNING > UNCLEAR > NONE |
| `policy` | what the caller must do: `recommend_no_health_text` · `recommend_then_append_template` · `filter_hard_constraint` · `clarify_keep_constraint` · `recommend_no_health_text_flag` |
| `groups` | health groups held in the state (`STOMACH_SENSITIVITY DIABETES_CONCERN HIGH_BLOOD_PRESSURE SICK_RECOVERING PREGNANCY ALLERGY DENTAL_DISCOMFORT THROAT_DISCOMFORT SPICY_SENSITIVITY GENERAL_HEALTH_CONTEXT NON_DIETARY_DISCOMFORT`); `mentioned` = only those in this message |
| `warning` | the policy owes the WARNING sentence (true even when the reply is a clarification; the text itself is in `warning_text` and only after results) |
| `allergy_unnamed` | `true` = an allergy is declared (now or earlier) and **no allergen is known**: the response is the question `ALLERGY_ASK`, `needs_backend=false`. Do not search. The next message that only names foods ("Tôm.") is read as the allergen. Lifted by naming an allergen or by "không dị ứng gì cả" |
| `avoid_unnamed` | `true` = a doctor / pharmacist prohibition without a readable food ("Dược sĩ khuyên tôi không ăn món này"): `AVOID_ASK`, `needs_backend=false`, nothing is stored |
| `avoid`, `avoid_kinds`, `diet` | the hard constraints in force: items (`SHRIMP`, `PEANUT`, `MEAT` ...), their kind (`allergy` / `medical` / `restriction` / `avoid`) and diets. **The backend must exclude every bag that violates them**: `search_query.avoid` and `search_query.diet` carry the same data |
| `conflicts` | `[wanted, avoided]` pairs; the blocked item is **not** in `search_query`, the constraint **is** |
| `traits`, `wanted` | characteristics of the requested food (`SPICY SOFT_LIGHT HARD_CRUNCHY SWEET COLD HOT_TEMP OILY SALTY SOUR RAW`) and wanted items; they persist across turns in `context` |

Rules the caller can rely on: a health statement never filters by itself (only `avoid` / `diet` filter); `WARNING` never forbids a food; the sentence is one fixed template (`Vì bạn đang bị {health_context}, bạn có thể cân nhắc những món mình vừa gửi bên trên nhé.`) with a fixed display name per group, never advice; `PREGNANCY`, vague "không khỏe" and unlisted conditions are `UNCLEAR`; narrowing (`SEAFOOD` wanted, `SHRIMP` avoided) is `AVOID`, widening (`SHRIMP` wanted, `SEAFOOD` avoided) is `CONFLICT`.

## 3. What the caller must do with each `response_type`

| `response_type` | caller action |
|---|---|
| `FOOD_MATCH` | call the backend search with `search_query`; show the backend's bags; remember them (ids) so references can be resolved; keep `context.results_shown = true` only if the search returned bags |
| `NO_MATCH` | show `response_text`; `results_shown` must be `false` |
| `CLARIFICATION` | show `response_text` (one question); nothing else |
| `INVALID_FOOD`, `OUT_OF_SCOPE`, `GREETING`, `THANKS`, `PRODUCT_INFO` (with `response_text`) | show `response_text`; no backend call. Never add information of your own |
| `PRODUCT_INFO` with `product_query` (`response_text` is `null`) | look up the one bag in the backend and answer from its record only (`contents`, `allergens`); say "chưa có thông tin" for a missing field; never invent. This is a lookup, not a search, and does not change `results_shown` |
| `ERROR` (`run_stateless_safe` only) | show `response_text` (generic), do not search, keep the stored context as it was |
| `FOOD_MATCH` with `warning_text` | show the bags, **then** the sentence |
| any, with `notices` containing `PICKUP_ONLY` | additionally show the notice line (draft wording in `docs/ai-behavior-spec.md`) |

When `reference.valid` is `true` the response is `FOOD_MATCH` with `needs_backend`: the backend resolves `focus` (`"1"`, `"2"`, `"last"`), `pprice=cheaper`, `dist=closer`, `excl` against the shown result ids.

## 4. Dialogue state keys

| key | type | meaning |
|---|---|---|
| `intent` | list | wanted food intents (`RICE NOODLES SPICY VEGETARIAN LIGHT_MEAL HEALTHY HIGH_PROTEIN BREAD_SNACK SEAFOOD SOUP_WARM DESSERT DRINK FILLING BUDGET SURPRISE_ME`) |
| `food` | list | free-text dish / cuisine ("sushi") |
| `meal` | list | `BREAKFAST LUNCH DINNER LATE_NIGHT SNACK` |
| `diet` | list | `VEGETARIAN VEGAN LOW_CARB LOW_SUGAR LOW_OIL HALAL` |
| `avoid` | list | `SPICY SEAFOOD PEANUT EGG DAIRY BEEF PORK CILANTRO ONION_GARLIC GLUTEN OILY SWEET MEAT` + (lab-0.2) `SHRIMP SHELLFISH FISH CHICKEN SOY TREE_NUT ALCOHOL SALTY SOUR COLD RAW HARD_CRUNCHY`; `SHRIMP SHELLFISH FISH` are kinds of `SEAFOOD`, `BEEF PORK CHICKEN` of `MEAT` |
| `health` | list | `STOMACH_SENSITIVITY DIABETES_CONCERN HIGH_BLOOD_PRESSURE SICK_RECOVERING PREGNANCY ALLERGY` + (lab-0.2) `DENTAL_DISCOMFORT THROAT_DISCOMFORT SPICY_SENSITIVITY GENERAL_HEALTH_CONTEXT NON_DIETARY_DISCOMFORT`. Informational: **the backend must not filter on `health`**, only on `avoid` / `diet` |
| `excl` | list | results the user threw away (`last`, ids) |
| `price`, `minprice` | int \| null | VND |
| `pprice` | `cheap` \| `cheaper` \| null | |
| `loc`, `loctext` | string \| null | supported / canonical district; unsupported place text |
| `time` | `NOW TODAY TONIGHT TOMORROW WEEKEND` \| null | |
| `focus` | `"1"`..`"5"` \| `"last"` \| null | result the user is talking about |
| `dist` | `closer` \| null | |
| `nearby`, `locflex` | bool | "near me" (needs the user's position), "around there is fine" |

## 5. Guarantees and non-guarantees

* **Deterministic given (message, context, model version, rules version).** No hidden server state.
* The AI **never** returns a restaurant, bag, price, rating or stock. Only the backend does.
* An out-of-scope, invalid, social or product turn never changes `state`.
* Not guaranteed: accuracy (see `reports/evaluation/lab-eval-latest.md`), calibrated confidence, final wording of any text, stability of `subtype`, `response_key`, `safety_flags`, `notices` and `trace`.
* The model to integrate is **`models/ecobite-intent-v0.4`** (PhoBERT, frozen; weights hashed in `reports/model-v0.4-freeze.json`). The default directory `models/ecobite-intent-v0` is the old v0.1 model: set `ECOBITE_MODEL_DIR=models/ecobite-intent-v0.4` (or pass the path to `EcoBiteAssistant.load`). Measured results and known limits: `reports/v1.0-finalization.md`.
* Safety decisions (allergy, medical prohibition, diet, conflict) are made by **rules on the user's text**, never by the model's intent head; the final safety filter (section 8) is applied to the real candidates.

## 6. Transport, errors, timeouts

`POST /ai/message` with the request of section 1; 200 + the response of section 2. The service must call **`run_stateless_safe(pipeline, message, context, timeout_s=3)`** (`inference/pipeline.py`), not `run_stateless`: for invalid input, an exception in the model or the rules, a timeout or a malformed result it returns the same non-searching response - `response_type="ERROR"`, `response_action="ERROR"`, `response_key="AI_UNAVAILABLE"`, `needs_backend=false`, `search_query=null`, `error.code` in `INVALID_MESSAGE | INVALID_CONTEXT | AI_TIMEOUT | AI_FAILED | AI_MALFORMED`, and the **input context returned unchanged** - so a failure never searches on a guess and never loses a saved allergy. The AI module is a pure function (no network, no database), so the other errors come from the layers around it:

| situation | what the backend does |
|---|---|
| `message` missing / not a string | 400, no AI call. An empty or whitespace string is valid (the AI answers `EMPTY`) |
| `message` longer than 500 characters | pass it through; the AI truncates and adds the notice `TRUNCATED_INPUT` |
| `context` not an object | 400. A **missing or lost** context is allowed: send `null` (a new conversation). Never repair or edit a context; **never drop `persistent_avoid` / `persistent_diets` / `state.avoid` / `state.health` of a live conversation** - they hold the user's allergies |
| AI service down / timeout (suggested: 3 s on CPU for PhoBERT, the keyword baseline answers in well under 50 ms) | return a generic "service unavailable, try again" to the app and **do not run any search on your own guess of the user's constraints**; keep the stored context unchanged |
| the AI raises for one message | the same as above; log the message id, not the text |
| `response_type` unknown to the backend | treat as a clarification and show `response_text` if present, else the generic error. Never show `trace` |
| backend search fails or times out | show the backend's own error text; store `results_shown=false`. The AI is not called again for it |
| search returns nothing (after the safety filter too) | the backend writes the `NO_MATCH` text (`response_policy.py`); `results_shown=false`. Do not widen the search by dropping `avoid` / `diet` |

5xx never carries user text. Per-conversation `context` is stored by the backend and may be dropped when the user starts a new chat - **except** that allergies are safety data: an app that wants allergies to survive a new chat must keep `persistent_avoid` itself (a list of canonical items the user declared) and send it back inside a fresh context.

## 7. Versioning

`contract_version` changes when a **stable** field changes. A v0.2 request-class model will keep this shape; only `intent` values and `subtype` lists may grow.

## 8. Backend integration: search request, candidate bags, final safety filter, response

### 8.1 The search request

When `needs_backend` is `true` the backend runs its own search with `search_query` (the canonical dialogue state, section 4): `intent[]`, `food[]`, `meal[]`, `diet[]`, `avoid[]`, `price` / `minprice` / `pprice`, `loc`, `time`, `focus`, `excl[]`. A missing value is `null` or `[]`, never a guessed default; an *ambiguous* value is never in the query (the AI asks first: `FOOD_NAME_CONFIRM`, `ALLERGY_ASK`, `CLARIFICATION`, and then `needs_backend=false`). `needs_backend=false` means **no search at all**, whatever else the response says.

### 8.2 The candidate bags the backend gives the safety filter

The filter reads the backend's **existing** `FoodBag` (`backend/src/domain/types/catalog.ts`); no new database field is needed to start:

| field | how the filter uses it |
|---|---|
| `id` | the only thing returned to the app as "recommended" |
| `name`, `summary`, `contents[]` (free text), `description?` | scanned with the food lexicon: an allergen visible in the text counts (and overrides a `false` flag) |
| `allergens` = `{peanut, seafood, gluten, dairy, egg, spicy}`, each `true` / `false` / `"maybe"` | `true` = contains; `"maybe"` = **not verified**; `false` = verified absent **for that allergen only**. A missing, `null`, empty or malformed `allergens` object is *unknown*, never "none". `seafood` also speaks for SHRIMP / FISH / SHELLFISH |
| `ingredients?` (optional, canonical items: `SHRIMP SHELLFISH FISH SEAFOOD BEEF PORK CHICKEN MEAT EGG DAIRY PEANUT TREE_NUT SOY GLUTEN CILANTRO ONION_GARLIC ALCOHOL SPICY OILY SWEET SALTY SOUR COLD RAW HARD_CRUNCHY`) | not in the schema today. When a backend adds it, it takes precedence over the flags: a list is "verified composition", `null` / missing is unknown, `[]` means verified none. Never turn unknown into `[]` |

Items no flag covers (`MEAT`, `BEEF`, `PORK`, `CHICKEN`, `SOY`, `TREE_NUT`, `ALCOHOL`, `ONION_GARLIC`, ...) are **unknown** for every bag that has no `ingredients` list: they are removed for an allergy / medical / diet constraint. In particular a vegetarian or halal user receives no bag until the backend can state meat / pork composition.

### 8.3 The final safety filter (the caller MUST run it)

The AI never sees the bags, so the last check belongs to the code that does. **Before showing any bag, remove every bag that breaks the hard constraints of the CURRENT conversation state**, whatever the search did or whatever the model predicted. Call `hard_constraints(output)` on the response of this turn, then `apply(candidates, constraints)` (`common/safety_filter.py`; the backend either calls it through the AI service or re-implements exactly these rules - `tests/test_finalization.py` and `tests/test_p0_safety.py` are the executable specification):

* constraints = `health.avoid` (state avoidances **plus** what the diet implies), `health.avoid_kinds` (`allergy`, `medical`, `restriction`, `avoid`), `health.diet`, and `block_all` (= `health.allergy_unnamed`); built from the user's text by rules, never from the model's intent head;
* a bag breaks an avoidance when it holds the item, a child of it (SHRIMP, SHELLFISH, FISH when SEAFOOD is avoided; BEEF, PORK, CHICKEN when MEAT is) or the unspecified parent of it (a bag tagged SEAFOOD when SHRIMP is avoided);
* a bag with **unknown composition** (no `ingredients` list and no flag that is explicitly `false` for the avoided item; a `"maybe"` flag counts as unknown) is removed when the kind is `allergy`, `medical` or `restriction`, and kept (flagged `unverified_for`) for a taste avoidance (`avoid`); a flag `true` (or the parent's flag: seafood for shrimp) removes the bag for every kind;
* `block_all`: nothing is shown as safe;
* if nothing is left, the backend answers `NO_MATCH` and may offer to relax *non-safety* constraints (price, area) only;
* an allergen hidden in a bag whose data does not list it (a sauce, a stock) cannot be found by the AI: **the backend's ingredient / allergen data is the only protection for that case.** A bag the backend cannot vouch for must keep the flag `"maybe"` or no `allergens` object.

`health.avoid_kinds` has the kind `medical` (a prohibition attributed to a doctor / dietitian / pharmacist); it is as binding as an allergy and survives RESET. A prohibition without that cue is `avoid`: hard for the search, cleared by RESET.

### 8.4 The response and the recommended bag ids

The backend returns to the app: the AI's `response_text` when it is not null; for `FOOD_MATCH` the bags that survived the filter (ids, in the backend's ranking) with texts written by the recommendation layer from the backend's own data; `warning_text` **after** the bags; the new `context` (with `results_shown=true` only if bags were shown) and the list of shown bag ids (for `reference` turns: `focus`, `excl`). The AI must not be asked to write prices, availability or ingredients.

### 8.5 Data the database holds (checked against `backend/src/database/schemas.ts`, 2026-10-09)

| need | existing field | status |
|---|---|---|
| bag identity, price, stock, pickup window, restaurant, area | `FoodBag.id / price / left / pickupWindow / restaurantId`, `Restaurant.areaId` | exists |
| allergen flags | `FoodBag.allergens` (`peanut seafood gluten dairy egg spicy`: `true / false / "maybe"`) | exists (Mixed); the seed data is demo data and not a restaurant-verified source |
| free-text composition | `FoodBag.contents[]`, `summary` | exists |
| meat / pork / soy / tree-nut / fish / shellfish / alcohol composition, diet tags | none | **missing**: vegetarian / halal / those allergens cannot be verified. Proposal (not implemented): an optional `FoodBag.ingredients: string[] \| null` with the canonical items above |
| who asserted the allergen data and when | none | **missing**: proposal `allergensVerifiedAt`, `allergensVerifiedBy` (restaurant) before relying on `false` flags in production |
| the user | `User._id` (shared `users` collection, **do not add indexes or rewrite foreign documents**) | exists |
| persistent allergies / medical restrictions of a user | none | **missing**. MVP: only in the conversation `context`. To persist across conversations: a NEW collection (e.g. `health_profiles`) keyed by `userId`; **not** extra fields on the shared `users` collection |
| conversation context | none | **missing**: a new collection keyed by `conversationId` + `userId` (the `context` JSON, section 1) |
| audit trail of profile changes | none | **missing**: a new append-only collection fed by `audit_events` |

The step-by-step plan, endpoints and open decisions are in `docs/backend-integration-plan.md`.

Reference implementation and tests: `common/safety_filter.py`, Lab fixture `inference/mock_bags.py`, `tests/test_finalization.py`, `tests/test_p0_safety.py`, `tests/test_v1_integration.py` (includes the backend's real seed bags), `evaluation/allergy_filter_check.py`.
