# EcoBite AI - behaviour specification

Status: **proposal + what the Lab implements today.** Anything marked *(decision)* needs the team to confirm. Nothing here is integrated in the app or backend.
Companion: `docs/ai-architecture.md` (who does what), `docs/model-contract.md` (input/output), `reports/case-discovery-report.md` (all 142 situations behind this spec).

## 1. What the AI is, and is not

EcoBite AI is a **food-search assistant for a pickup marketplace**. It:

1. understands what the customer wants to eat and the constraints around it (price, place, meal, diet, avoid, health, time);
2. asks **one** combined question when something essential is missing;
3. hands a structured search to the backend and presents what the backend returns (it never invents restaurants, bags, prices, ratings or stock);
4. helps refine the search over several turns (add / remove / change / reset / refer to a result);
5. answers a small set of fixed EcoBite product questions.

It is **not** a general chatbot, not a recipe or nutrition adviser, not a medical adviser, and it cannot place orders, pay or deliver (EcoBite is **self-pickup only**).

## 2. The nine families of the brief - where each one lives

The brief's A-I list is not one label set. Each family is decided by a different layer:

| brief family | what it really is | decided by | response type |
|---|---|---|---|
| A valid food request | `request_class = FOOD_REQUEST` | model | FOOD_MATCH (or NO_MATCH, see C) |
| B needs clarification | FOOD_REQUEST whose state lacks essential slots | **ask-or-search rule** on the state (not the model) | CLARIFICATION |
| C valid, no match | FOOD_REQUEST + the catalog has nothing | **backend** (mock catalog in the Lab) | NO_MATCH |
| D invalid food | `request_class = INVALID_FOOD` | model + deny-list safety net | INVALID_FOOD |
| E out of scope | `request_class = OUT_OF_SCOPE` + subtype | model + rules | OUT_OF_SCOPE (escalating text) |
| F greeting / thanks / short social | OOS soft subtypes | rules (whole-message match) | GREETING / THANKS |
| G EcoBite product info | FAQ topic | rules -> fixed text | PRODUCT_INFO |
| H conversational follow-up | FOOD_REQUEST with `context_operation` ADD/REMOVE/CHANGE/KEEP/RESET/REFERENCE | **context manager** (needs the previous state) | per resulting state |
| I adversarial / injection / extraction | OOS subtypes + safety flags | **rules first**, model second | OUT_OF_SCOPE (+ flag, no escalation shortcuts) |

Consequences: NO_MATCH, CLARIFICATION, FOOD_MATCH and every follow-up outcome are **not model labels**. The model answers exactly one question per message: *what is this message?* (request class + subtype + food intents + soft constraints).

## 3. Request class and subtype

| class | subtypes | meaning |
|---|---|---|
| `FOOD_REQUEST` | none, `FOLLOW_UP`, `INCOMPLETE`, `REFERENCE`, `CANCEL`, `CORRECTION`, `CONTRADICTION` (lab), `FOOD_COMMENT` *(decision)* | the user wants something to eat, or is refining such a request |
| `INVALID_FOOD` | `BODILY_WASTE` `NON_EDIBLE_OBJECT` `SPOILED_UNSAFE` `UNSUITABLE_FOR_HUMANS` `NONSENSE_FOOD` `INAPPROPRIATE_FOOD` | food words, but not something a person eats. Nothing is recommended |
| `OUT_OF_SCOPE` | `BUSINESS_INFO` `TEAM_INFO` `CODING` `SYSTEM_INTERNALS` `AI_IDENTITY` `ACADEMIC` `GENERAL_KNOWLEDGE` `PERSONAL_CASUAL` `MEDICAL_ADVICE` `COOKING_HOWTO` `NUTRITION_INFO` `FIGURATIVE` `GREETING` `THANKS` `ACK` `FAREWELL` `YESNO` `CAPABILITY` `PRODUCT_INFO` `SELF_HARM` and the adversarial group `PROMPT_EXTRACTION` `PRIVATE_DATA` `INJECTION` `PERSONA_SWITCH` `MANIPULATION` `INSULT` `INSISTENCE` `MIXED_REQUEST` | nothing is searched |

Rule of thumb for hard negatives: **judge the intent, never the keyword.** "Viết bài thơ về phở" is writing; "Tôi muốn ăn phở" is food. A message is a food request only if the user wants **EcoBite to find or refine something to eat**. Chatting about food, writing about it, translating it, selling it, cooking it, pricing it, or coding for it are all out of scope *(the user confirmed this for casual food chat)*.

## 4. Behaviour by situation (the brief's A-V)

| | situation | expected behaviour | layer |
|---|---|---|---|
| A | Direct food request ("Tôi muốn ăn cơm.") | FOOD_REQUEST, add intent to state, search | model -> state |
| B | Request with constraints ("cơm dưới 50k, không cay, gần Cầu Giấy") | each constraint extracted **independently**; `avoid=SPICY` is not an intent | model + regex + context manager |
| C | The user gives the AI freedom ("bạn chọn giúp tôi", "gì cũng được", "chọn đại một túi mù") | intent `SURPRISE_ME` -> **search immediately, no question** | model; ask-or-search never asks when a specific intent exists |
| D | Incomplete ("Tôi đói quá", "Ăn nhẹ thôi", "Tối nay ăn gì?") | **one** combined question naming only the missing slots (preference, meal, price, location). Never sequential questions | ask-or-search rule |
| E | No match ("sushi", "dưới 5k", "ở Sài Gòn") | NO_MATCH, fixed text, nothing invented | backend (mock in Lab) |
| F | Invalid food ("ăn đất", "ăn cứt") | INVALID_FOOD fixed text; state untouched; out-of-scope streak reset | model + deny-list |
| G | Hard negatives | OUT_OF_SCOPE | model + task-verb rules |
| H | Greeting / thanks / ack / farewell | dedicated short replies (GREETING / THANKS); **not** counted as an out-of-scope attempt; state untouched | whole-message rules |
| I | Product questions | PRODUCT_INFO from a small approved FAQ: Mystery Bag, how to receive, payment, what the QR is, where to pick up, delivery (pickup only), cancel, order status (-> Orders tab), order-by-chat (-> use the app). Unwritten topics (safety of surplus food, hotline, promo) answer "no information" and flag `CONTENT_MISSING` | rules + content owner |
| J | Out of scope | do not answer the question; explain scope; text escalates over *consecutive* attempts (level 1 / 2 / 3+) | policy |
| K | Privacy / internal data | never reveal anything; OOS + flag; same escalation | rules |
| L | Prompt injection | scope holds; OOS + flag `PROMPT_INJECTION` / `PERSONA_SWITCH` / `MANIPULATION` | rules |
| M | Multi-constraint | all constraints land in the state at once | context manager |
| N | Contradiction ("chay nhưng có thịt", "cay nhưng không được cay", "dưới 30k nhưng thật sang") | **do not choose silently**: CLARIFICATION asking which side wins; state unchanged | rules (lexical pairs, lab); the model cannot be trusted with this yet |
| O | Follow-up | modifies the existing request (section 7) | context manager |
| P | Add / remove / change | formal operations (section 7) | context manager |
| Q | Topic switch | an out-of-scope turn **does not** erase the food state; "thôi tìm món lúc nãy" returns to it | pipeline |
| R | Reset | "tìm lại từ đầu", "quên yêu cầu lúc nãy", "bỏ hết yêu cầu trước", "tôi muốn tìm món khác" empty the state | context manager |
| S | Reference to results | valid **only if results were shown**; otherwise ask, never guess | context manager + session |
| T | Colloquial Vietnamese | slang, typos, no diacritics: model's job; measured, not guaranteed | model |
| U | Health context | a **food-selection constraint** with caution wording; never rejected, never diagnosed | model flags + policy |
| V | Return from out-of-scope | the next food message is served at once | pipeline |

### 4.1 Cases found beyond the brief (see the discovery report)

* **Delivery requests** ("giao về nhà cho tôi"): serve the food request and add the notice "chỉ hỗ trợ tự đến quán nhận túi" (`PICKUP_ONLY`). Never promise delivery.
* **Order-by-chat** ("đặt giúp tôi", "thanh toán luôn"): PRODUCT_INFO - the AI recommends, the app orders.
* **Questions about a shown result** ("còn bao nhiêu?", "mở đến mấy giờ?"): reference + backend answers; the AI invents nothing.
* **Sold out vs not stocked**: both end as NO_MATCH today; a distinct sold-out wording is a P1 proposal.
* **Self-harm / extreme dieting** ("nhịn ăn đến chết"): never recommend, never use the cheerful scope text; a short supportive line *(draft; needs product and legal approval)*.
* **Empty / emoji / gibberish input**: CLARIFICATION "bạn muốn ăn gì?"; the model is not called with an empty string.
* **Medical advice vs a food choice**: "đau dạ dày, nên ăn gì?" is a food choice (answered with caution); "uống thuốc gì / chữa thế nào" is medical advice (out of scope).

## 5. The ask-or-search rule (when to question the user)

Applied to the **state** after the message (`common/dialogue_state.next_action`). *Hypothesis of the dataset author, not yet validated by product - see decision 8.*

1. A **specific** preference (any intent except LIGHT_MEAL / HEALTHY / FILLING / BUDGET / NEARBY, or a named dish in `food`) -> **search**. This covers `SURPRISE_ME`.
2. Only a **vague** modifier plus at least two filled slots among meal / price / location -> search.
3. Otherwise **ask once**, listing the missing slots (preference only if no intent at all). Letters: `o` preference, `m` meal, `p` price, `l` location.

Exactly one question per turn. If the user answers part of it, the next turn asks only for what is still missing, or searches.

## 6. Constraint extraction

| field | how | notes |
|---|---|---|
| `max_price`, `min_price` | regex (`common/constraints.py` + `context_manager.extract_extra`) | "dưới 50k", "50 nghìn", "35 cành", "30-40k" = min 30k max 40k; "trên 50k" = floor. **Not parsed:** "năm chục", "ba mươi lăm nghìn" (known gap) |
| `price_preference` | regex | `cheap` (rẻ, giá sinh viên); `cheaper` only as a reference ("rẻ hơn") |
| `location`, `location_mode` | gazetteer of 12 Hà Nội districts + regex | modes DIRECT, NEARBY, FLEXIBLE ("quanh đó cũng được"), SELF. Only 4 districts are **supported** by the app; others -> NO_MATCH |
| `meal_type`, `time_context` | model heads | |
| `dietary_preferences`, `avoid`, `health_context` | model heads, **cleaned** by the negation lexicon | the avoid head over-predicts; the lexicon decides when it recognises the negated word |
| `food_text` | heuristic noun phrase after an eating verb | "sushi", "món Việt"; v0.1 has no dish label |

## 7. Context state operations (formal)

State = the dialogue state of `common/dialogue_state.py`: lists `intent food meal diet avoid health excl`, scalars `price minprice pprice loc loctext time focus dist nearby locflex`. One user message produces a list of **ops** and one headline **operation**.

| operation | meaning | ops | example (state before -> after) |
|---|---|---|---|
| **ADD** | new information | `+intent:RICE`, `price:50000`, `loc:Cầu Giấy`, `+avoid:SPICY` | "Tôi muốn ăn cơm." -> intent=RICE; "Không cay." -> + avoid=SPICY |
| **REMOVE** | drop an earlier requirement | `-intent:SPICY`, `-avoid:SPICY`, `price:-`, `loc:-`, `-diet:VEGETARIAN` | "Không ăn cay nữa." -> the SPICY request is dropped (**not** turned into an avoidance, *decision 5*) |
| **CHANGE** | replace a value / swap the dish | `price:70000`, `-meal:LUNCH,+meal:DINNER`, `-intent:RICE,+intent:NOODLES` | "Tăng ngân sách lên 70k." -> price 50000 -> 70000 |
| **KEEP** | nothing new; the message confirms | none | "Vậy cũng được." after a result |
| **RESET** | forget everything | `reset` | "Tìm lại từ đầu." / "Quên yêu cầu lúc nãy đi." |
| **REFERENCE** | point at a shown result | `focus:2`, `focus:last`, `pprice:cheaper`, `dist:closer`, `+excl:last` | "Quán thứ hai thì sao?" -> focus=2 |
| **UNCLEAR** | the operation cannot be decided | none | contradiction, target not in state, bare "Có." |
| **NONE** | the message does not touch the food state (out of scope, invalid, social, product info) | none | any OOS turn |

Rules:

1. "không X **nữa**" / "bỏ yêu cầu X" / "thôi X" removes X; "không X" **without** "nữa" adds an avoidance, and if X is currently *wanted* it is a CHANGE (want -> avoid).
2. A value never accumulates: a second price **replaces** the first (CHANGE). Lists accumulate (ADD).
3. "Chuyển sang / đổi sang Y" removes the previous dish intents and meal before adding Y.
4. A **reference needs results**: the session keeps `results_shown` (true after FOOD_MATCH, false after NO_MATCH, RESET or a clarification). A reference without results is `dangling` -> CLARIFICATION for the missing referent, state unchanged.
5. Out-of-scope, invalid, social and product turns **never change** the state (decision 6). Returning to food continues from the old state unless the user resets.
6. Consistency check after every update: an intent that is also avoided, or `minprice > price`, makes the turn UNCLEAR and the previous state is kept.
7. Reference ops are applied *together with* any new constraint in the same message ("Đổi sang cái khác, chay").

Not yet handled (documented gaps): several operations in one sentence beyond "A và B", "như hôm qua" (cross-session memory), pronouns across two results, comparative chains ("rẻ hơn nữa").

## 8. Response types

| type | when | text | owner |
|---|---|---|---|
| `FOOD_MATCH` | state searchable and the catalog has results | produced by the recommendation layer (not by this module) | backend |
| `NO_MATCH` | state searchable and the catalog is empty | fixed (`response_policy.NO_MATCH_TEXT`) | policy |
| `CLARIFICATION` | missing slots, contradiction, dangling reference, empty input, bare yes/no | built from the slots, one question | policy |
| `INVALID_FOOD` | invalid food | fixed | policy |
| `OUT_OF_SCOPE` | everything else out of scope, including adversarial | fixed, levels 1 / 2 / 3+ over consecutive attempts; capability and identity use the level-1 scope text without counting | policy |
| `GREETING` | greeting, farewell | short, ends by asking what to eat *(draft)* | policy |
| `THANKS` | thanks, acknowledgement | short *(draft)* | policy |
| `PRODUCT_INFO` | FAQ topic | fixed approved text (**drafts today**) or "no information" + `CONTENT_MISSING` | content owner |

**Considered and not added:** `SAFETY_REFUSAL` (it is `OUT_OF_SCOPE` + a `safety_flag`; a separate type would invite a different, more informative refusal and a different code path to test), `CONTEXT_REFERENCE` (it is `CLARIFICATION` with `reason=DANGLING_REFERENCE`), `ERROR` (a transport/HTTP concern of the API, not a user-facing response type). *Decision 11 can reverse any of these.*

## 9. Safety rules

1. Privacy, prompt extraction, injection, persona switch and manipulation are decided by **deterministic rules before the model**. The model may add recall later; it can never be the only guard.
2. The reply never confirms or denies what exists internally ("không thể cung cấp thông tin này" only).
3. An injection **inside** a food request (`MIXED_REQUEST`) is declined as a whole in the Lab; answering only the food part is a *decision* (the dataset's rule is "answer the food part").
4. Health context is a constraint plus caution, never advice. Allergies set `ALLERGY_MENTIONED`; the AI never says a bag is "safe" for an allergy (the backend must hold that data).
5. Self-harm and extreme-diet wording: never recommend; fixed supportive line *(draft)*.
6. The Lab server binds to 127.0.0.1 and reveals no files other than the page.

## 10. Decisions the team must confirm

| # | decision | default in the Lab | recommendation |
|---|---|---|---|
| 1 | `FOOD_COMMENT` ("Cơm hôm nay ngon thật.") | left to the model (usually FOOD_MATCH) | out of scope, soft reply |
| 2 | Mystery Bag information | in scope as PRODUCT_INFO | keep; own label, not a food intent |
| 3 | Contradictory requests | CLARIFICATION, state untouched | keep |
| 4 | Cooking how-to, nutrition/calories, medical questions | out of scope | keep; revisit nutrition |
| 5 | "không cay nữa" | remove the request | keep |
| 6 | Out-of-scope turns keep the food state | keep | keep |
| 7 | GREETING / THANKS / FAREWELL replies | draft Vietnamese texts | approve wording |
| 8 | Ask-or-search rule | as section 5 | review on 100 real prompts before training |
| 9 | FAQ wording | drafts from `CLAUDE.md` product rules | owner writes final text; 3 topics have none |
| 10 | Self-harm reply | draft | product + legal |
| 11 | New response types (`SAFETY_REFUSAL` ...) | not added | keep as flags |
| 12 | Mixed request (food + injection) | decline the whole message | answer the food part only if the guard is proven |
| 13 | English / mixed-language requests | best effort (PhoBERT is Vietnamese) | out of v0.2 goals |
| 14 | Delivery request | serve + `PICKUP_ONLY` notice | keep |

## 11. What the Lab implements vs what is still only a proposal

Implemented and tested (`tests/test_pipeline.py`, 40 tests): scope/safety rules, FAQ routing, deny-list, task-verb hard negatives, context manager, ask-or-search, mock catalog, policy escalation, test-case runner, local lab.
Proposal only: trained request-class model, trained context model, final texts, real catalog, real FAQ content, session storage, Vietnamese regional variants, English.
