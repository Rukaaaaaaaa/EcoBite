# EcoBite AI - architecture

Status: design + the Lab implementation (`inference/pipeline.py`). **Not integrated** into the Expo app or the NestJS backend; `CLAUDE.md` keeps AI a separate module with mock services until the team decides otherwise.

## 1. Pipeline

```
USER MESSAGE
   |
   v
[0] input guard ........ empty / emoji-only / > 500 chars            inference/pipeline.py
   |
   v
[1] SCOPE & SAFETY RULES  privacy, extraction, injection, persona,    inference/scope_rules.py      (deterministic)
   |                       self-harm, medical, invalid food, social,
   |                       product FAQ, task-verb hard negatives
   |  no verdict
   v
[1b] FOOD-NAME RESOLVER  bare / framed name, typo -> confirm            inference/food_names.py       (deterministic, conservative; v0.3)
   |  no verdict
   v
[2] AI UNDERSTANDING ... model: request class (FOOD / OOS), food       inference/predict.py          (PhoBERT v0.1 today)
   |                     intents, meal, diet, avoid, health, time      inference/baseline.py         (keyword floor, Lab only)
   |                     + regex: max_price, location                  common/constraints.py
   v
[3] CONTEXT STATE MANAGER  message + previous state -> ops             inference/context_manager.py  (rules, Lab prototype)
   |                        negation, remove, change, reset, reference
   v
[3b] HEALTH POLICY ...... groups, avoid/diet, wanted vs avoided,       inference/health_policy.py    (rules; tables in common/health.py)
   |                        relation NONE/WARNING/AVOID/CONFLICT/UNCLEAR   inference/food_lexicon.py
   v
[4] ASK-OR-SEARCH ...... missing slots? -> one CLARIFICATION           common/dialogue_state.next_action
   |
   v
[5] BACKEND / DATABASE . does the catalog have bags for this query?    inference/mock_catalog.py     (MOCK; real: Kiên's search)
   |
   v
[6] RESPONSE POLICY .... outcome + fixed text + escalation             inference/response_policy.py
   |
   v
STRUCTURED RESPONSE  (docs/model-contract.md)  ->  UI renders it
```

Steps 1, 3, 4, 6 never call the model. Step 2 never sees history. Step 5 is the only place that knows what is for sale.

## 2. The five components

| component | owns | does NOT own | today |
|---|---|---|---|
| **MODEL** | request class + subtype, food intents, soft constraints (meal, diet, avoid, health, time), confidence | state, history, catalog, response text, escalation, anything on a deny-list | PhoBERT v0.1 (19 intents) - weak on follow-ups, invalid food, social, product; **not retrained** |
| **CONTEXT STATE** | what has been asked so far; what was shown; pending question; out-of-scope streak; a typo awaiting yes / no (`candidate`) | meaning of words (that is the model/lexicon), search | `Session` + `context_manager` + `dialogue_state` |
| **RESPONSE POLICY** | which outcome, which fixed text, escalation levels, the one-question rule, notices | classifying the message | `response_policy.py` + texts in `pipeline.py` |
| **DATABASE / BACKEND** | what exists: restaurants, bags, prices, stock, hours, order status, FAQ content, reasons for a match | understanding Vietnamese | **mock** (`mock_catalog.py`) |
| **UI** | rendering, input, session id, showing results, the orb | any rule | the Lab (`lab/`); the app orb is a placeholder in the app and untouched |

## 3. Why not one giant classifier

* A catalog fact (NO_MATCH) is not in the text.
* A reference ("quán thứ hai") is valid only if results exist: a session fact.
* A deny-list guard must work even when a model is wrong, retrained or swapped.
* A per-message encoder given "Ở Cầu Giấy." says UNKNOWN (measured in the Lab); the state manager turns it into ADD location.
* Escalation ("level 3") is counting, not language.

## 4. Session (the only state)

```
Session
  state          dialogue state  (lists: intent food meal diet avoid health excl; scalars: price minprice pprice loc loctext time focus dist nearby locflex)
  policy         { oos_streak }                 consecutive out-of-scope attempts
  results_shown  bool                           true after FOOD_MATCH; false after NO_MATCH, RESET, clarification
  pending        slots asked last turn          used to read a bare "Có." / "Không."
  candidate      {food, message} | null         a food name read through a typo, waiting for the user's yes / no (one turn)
  turn           counter
```

The backend (Kiên) keeps one `Session` per conversation (memory or Redis; no PII required: the state holds food constraints only). A new conversation = a new `Session`. The model container itself is stateless.

## 5. What the backend must provide later (contract, not code)

1. **Search**: given `search_query` (the canonical state) return bags or "none". `FOOD_MATCH` vs `NO_MATCH` is decided from this answer. Distinguish "not stocked" from "sold out" if the product wants different wording.
2. **Result handle**: the ids of the bags shown, so `focus:2` / `excl:last` / `pprice:cheaper` can be resolved by the backend (the AI references entities **by id only**, per `CLAUDE.md`).
3. **FAQ content** with an owner and approved wording.
4. **Match reasons** if "why this?" is to be answered truthfully.
5. **Auth/order data stays outside the AI module.** "Đơn của tôi đâu?" is answered by pointing to the Orders tab, never by reading orders.

## 6. Layer ownership of the 142 situations

See `reports/case-discovery-report.md` section 1: model 55 · constraint extraction 6 · context 27 · policy 23 · backend 15 · safety 16.

## 7. Swapping or retraining the model

Anything that implements `predict(text) -> dict` shaped like `predict.build_output` can be plugged into `Pipeline(understander)`. A v0.2 request-class model would replace step 2 only; steps 1, 3-6 and every test stay. Compare old and new with `evaluation/run_eval.py` (it already prints keyword baseline, PhoBERT alone and the full system side by side). The blind set (`tests/blind/`) is for the v0.2 model's first run and has not been read by any Lab code.

## 8. Failure modes by design

| failure | behaviour |
|---|---|
| model not installed / not trained | Lab falls back to the keyword baseline and **shows a banner**; evaluation prints `model not available` and skips the PhoBERT configurations (never fakes numbers) |
| rule false positive (e.g. "giấy" in "Cầu Giấy") | covered by collision tests in `tests/test_pipeline.py`; every new rule needs a collision test |
| unknown low-confidence message | OUT_OF_SCOPE level 1 (never a guessed recommendation) |
| contradiction / dangling reference | CLARIFICATION, state unchanged |
| catalog down | transport error from the backend; the AI module adds no text for it |

## 8b. Response actions and RESET (v0.3)

`response_action` (RECOMMEND ... THANKS, `docs/ai-behavior-spec.md` 13.8) is derived from `response_type` + the health block in `response_policy.response_action`; it adds no new state. `RESET` clears the ordinary search and keeps `avoid` + `health=ALLERGY` (13.6): the one place where a state operation deliberately does not forget.

## 9. Not decided here

Language support beyond Vietnamese, voice input, persistence of conversations, analytics, and the visual design of the AI screens (`/ai`, `/ai/history`) are out of scope for this phase.
