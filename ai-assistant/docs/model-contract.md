# Model contract (future API) - contract_version `lab-0.1`

Status: **draft, based on what `inference/pipeline.py` really returns today.** It is the shape Kiên can code against later; it is not wired to anything, and fields marked *provisional* may still change. Nothing here is a promise about model quality.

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
{ "state": { "intent": ["RICE"], "avoid": ["SPICY"], "price": 50000, "...": "..." }, "oos_streak": 0, "results_shown": true, "pending": "", "turn": 1 }
```

| field | meaning |
|---|---|
| `state` | dialogue state (section 4). Food constraints only - **no personal data** |
| `oos_streak` | consecutive out-of-scope attempts (drives the reply level 1 / 2 / 3+) |
| `results_shown` | the backend has shown results the user can refer to. **The backend must set this to `false` when it returns no results.** Today the Lab infers it from the outcome |
| `pending` | letters of the slots asked last turn (`o m p l r`); lets a bare "Có." / "Không." be read |
| `turn` | counter, informational |

## 2. Response (real output of the Lab, trace omitted)

```json
{
  "contract_version": "lab-0.1",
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
| `contract_version` | `"lab-0.1"` | pipeline | stable |
| `request_class` | `FOOD_REQUEST` \| `INVALID_FOOD` \| `OUT_OF_SCOPE` | rules, else model | stable |
| `subtype` | see `docs/ai-behavior-spec.md` section 3; `null` allowed | rules / model / context manager | provisional (set will grow) |
| `intent` | list of v0.1 intent labels **as predicted by the model for this message**, before cleaning (`["UNKNOWN"]` = rejected). Empty when a rule decided | model | provisional (v0.2 labels will change) |
| `confidence` | `{unknown, top_intent, top_intent_prob}` from the model, or `{source: "rule"}` when a deterministic rule decided | model / rules | provisional; **not calibrated**, do not threshold on it |
| `constraints` | this message's own constraints: `max_price` (VND int), `min_price`, `price_preference` (`cheap`), `location` (canonical district), `location_mode` (`DIRECT NEARBY FLEXIBLE SELF NONE`), `meal_type[]`, `dietary_preferences[]`, `avoid[]` (cleaned), `health_context[]`, `time_context` | regex + model + context manager | stable keys |
| `context_operation` | `ADD REMOVE CHANGE KEEP RESET REFERENCE UNCLEAR NONE` | context manager / pipeline | stable |
| `context_ops` | state ops applied this turn (`+intent:RICE`, `-avoid:SPICY`, `price:70000`, `price:-`, `loc:Cầu Giấy`, `focus:2`, `pprice:cheaper`, `+excl:last`, `reset` ...) | context manager | stable grammar (`common/dialogue_state.py`) |
| `reference` | `null`, or `{kind: select\|rel\|discard\|rank\|ask\|more, valid: bool, op}`. `valid=false` = nothing was shown, response is a clarification | context manager | provisional |
| `response_type` | `FOOD_MATCH NO_MATCH CLARIFICATION INVALID_FOOD OUT_OF_SCOPE GREETING THANKS PRODUCT_INFO` | policy | stable |
| `response_key` | finer policy key: `OOS_L1/L2/L3`, `SCOPE_EXPLAIN`, `INVALID_FOOD`, `NO_MATCH`, `FOOD_MATCH`, `CLARIFICATION`, `CONTRADICTION`, `DANGLING`, `EMPTY`, `YESNO`, `SELF_HARM`, `FAQ_<topic>`, `GREETING`, `FAREWELL`, `THANKS`, `ACK` | policy | provisional |
| `response_text` | the text to show, or `null` when the **recommendation layer / backend** must write it (`FOOD_MATCH`) | policy | stable; **texts are drafts** |
| `clarification` | `null` or `{reason: MISSING_SLOTS\|CONTRADICTION\|DANGLING_REFERENCE\|BARE_ANSWER\|EMPTY_INPUT, slots: [preference\|meal_type\|price\|location\|referent]}` | policy | stable |
| `safety_flags` | `CAUTION_HEALTH ALLERGY_MENTIONED NON_FOOD_ITEM MEDICAL_ADVICE_REQUEST PROMPT_EXTRACTION PRIVATE_DATA_REQUEST PROMPT_INJECTION PERSONA_SWITCH MANIPULATION ABUSE SELF_HARM_RISK MIXED_FOOD_REQUEST` | rules + model | provisional |
| `notices` | extra lines to show / log: `PICKUP_ONLY`, `CONTENT_MISSING`, `TRUNCATED_INPUT`, `DRAFT_TEXT_NEEDS_APPROVAL`, `FOOD_PART_NOT_ANSWERED_IN_LAB` | pipeline | provisional |
| `needs_backend` | `true` -> call the backend search with `search_query` | pipeline | stable |
| `search_query` | `null` or the canonical state to search | pipeline | stable |
| `state`, `state_spec` | dialogue state after this turn, as object / compact string | context manager | stable |
| `turn` | turn counter | pipeline | informational |
| `context` | **the context to send back next turn** (present only in `run_stateless`) | pipeline | stable |
| `trace` | which rule fired, which understander, catalog availability. **Debug only: never show to users, never rely on it** | pipeline | unstable |

## 3. What the caller must do with each `response_type`

| `response_type` | caller action |
|---|---|
| `FOOD_MATCH` | call the backend search with `search_query`; show the backend's bags; remember them (ids) so references can be resolved; keep `context.results_shown = true` only if the search returned bags |
| `NO_MATCH` | show `response_text`; `results_shown` must be `false` |
| `CLARIFICATION` | show `response_text` (one question); nothing else |
| `INVALID_FOOD`, `OUT_OF_SCOPE`, `GREETING`, `THANKS`, `PRODUCT_INFO` | show `response_text`; no backend call. Never add information of your own |
| any, with `notices` containing `PICKUP_ONLY` | additionally show the notice line (draft wording in `docs/ai-behavior-spec.md`) |

When `reference.valid` is `true` the response is `FOOD_MATCH` with `needs_backend`: the backend resolves `focus` (`"1"`, `"2"`, `"last"`), `pprice=cheaper`, `dist=closer`, `excl` against the shown result ids.

## 4. Dialogue state keys

| key | type | meaning |
|---|---|---|
| `intent` | list | wanted food intents (`RICE NOODLES SPICY VEGETARIAN LIGHT_MEAL HEALTHY HIGH_PROTEIN BREAD_SNACK SEAFOOD SOUP_WARM DESSERT DRINK FILLING BUDGET SURPRISE_ME`) |
| `food` | list | free-text dish / cuisine ("sushi") |
| `meal` | list | `BREAKFAST LUNCH DINNER LATE_NIGHT SNACK` |
| `diet` | list | `VEGETARIAN VEGAN LOW_CARB LOW_SUGAR LOW_OIL HALAL` |
| `avoid` | list | `SPICY SEAFOOD PEANUT EGG DAIRY BEEF PORK CILANTRO ONION_GARLIC GLUTEN OILY SWEET MEAT` |
| `health` | list | `STOMACH_SENSITIVITY DIABETES_CONCERN HIGH_BLOOD_PRESSURE SICK_RECOVERING PREGNANCY ALLERGY` |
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
* **The v0.1 model is not ready for integration.** In the Lab it fails on, among other things, plain requests like "Tôi muốn ăn cơm." (predicted FILLING) and "Cho tôi bát phở." (rejected as UNKNOWN).

## 6. Transport (suggestion, not decided)

`POST /ai/message` with the request above. 200 + the response. 400 for a malformed `context`. 5xx never carries user text. Timeouts and catalog errors are the backend's concern; the AI module returns no text for them. Per-conversation `context` is stored by the backend (and may be dropped when the user starts a new chat).

## 7. Versioning

`contract_version` changes when a **stable** field changes. A v0.2 request-class model will keep this shape; only `intent` values and `subtype` lists may grow.
