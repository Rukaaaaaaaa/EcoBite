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
| **REPLACE** | one named dish for another (v0.3) | `-food:gà,+intent:SEAFOOD` | "Không ăn gà nữa, cho tôi cá." |
| **RESET** | forget the ordinary search; **allergies and avoided items survive** (13.6) | `reset` (+ re-added `+avoid:` / `+health:ALLERGY`) | "Tìm lại từ đầu." / "Quên yêu cầu lúc nãy đi." |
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

## 12. Health context and food safety (added 2026-10-08)

EcoBite AI is a food-search assistant, **not a medical chatbot**. Health information is only ever a **constraint on a food search**: it never produces a diagnosis, a treatment, "this food cures X", "X is forbidden for you" or "you must eat Y". Everything below is implemented in `common/health.py` (tables), `inference/health_policy.py` + `inference/food_lexicon.py` (how a user says it) and tested in `tests/test_health.py` and the Lab suites `Health · ...`. Audit and reasoning: `reports/health-context-audit.md`; data: `reports/health-context-dataset-report.md`.

### 12.1 One relation per food turn

The relation is recomputed from the **dialogue state on every turn**, so it works across turns (ADD / REMOVE / CHANGE / KEEP / RESET).

| relation | when | what the system does | the reply |
|---|---|---|---|
| **NONE** | health information is present (or absent) but not related to a characteristic of the requested food - e.g. back pain + a sweet cake, toothache + rice | recommend normally | **no** health sentence |
| **WARNING** | a health group is *related* to a characteristic of the requested food (table 12.2) - e.g. toothache + porridge / cold ice cream, stomach + spicy | search exactly what was asked; **never filter, never forbid** | results, then the fixed sentence: *"Vì bạn đang bị {health_context}, bạn có thể cân nhắc những món mình vừa gửi bên trên nhé."* |
| **AVOID** | explicit allergy / "không ăn" / "tránh" / "kiêng" / a diet (`ăn chay`, `halal`) | the item goes to `search_query.avoid` (diet to `search_query.diet`): a **hard constraint** the backend must apply | normal results. A warning is never a substitute; if a related health group is also present the sentence is added too |
| **CONFLICT** | the user wants X **and** excludes X ("thích tôm nhưng dị ứng tôm", "ăn chay nhưng muốn tìm gà") | **do not search the blocked item; keep the constraint** (a safety constraint is never silently dropped); `needs_backend = false` | one short clarification: *"Bạn vừa muốn {wanted} nhưng cũng không ăn được {avoided}. Mình sẽ giữ yêu cầu tránh {avoided} và chưa tìm {wanted}. Bạn muốn đổi sang món khác không?"* |
| **UNCLEAR** | a health statement with no policy basis: vague "không khỏe / mệt", an unlisted condition (gout, liver ...), pregnancy / breastfeeding, an allergy with no allergen named | recommend normally; `health.relation = UNCLEAR` is reported for review | **no** health sentence (the template does not fit and nothing is invented) |

Priority when several hold: CONFLICT > AVOID > WARNING > UNCLEAR > NONE. AVOID and WARNING can both be true (filter + sentence).

### 12.2 Health groups and what each is *related to* (a PROPOSAL; approve it before it is trained)

Coarse groups, not diseases. v0.1 labels are reused (`STOMACH_SENSITIVITY` is the digestive group); five are new. A group is **related** to a food characteristic only if listed; **anything not listed is NONE or UNCLEAR, never WARNING**.

| group | related food characteristics | display name in the sentence |
|---|---|---|
| `STOMACH_SENSITIVITY` | spicy, oily, sour, cold, soft/light, raw | vấn đề về tiêu hóa |
| `DENTAL_DISCOMFORT` | hard/crunchy, sweet, cold, hot, soft/light | đau răng |
| `THROAT_DISCOMFORT` | spicy, cold, hot, hard/crunchy, soft/light | đau họng |
| `SPICY_SENSITIVITY` | spicy | nhạy cảm với đồ cay |
| `DIABETES_CONCERN` | sweet | tiểu đường |
| `HIGH_BLOOD_PRESSURE` | salty | huyết áp cao |
| `SICK_RECOVERING` | soft/light, spicy, oily, cold | ốm |
| `PREGNANCY` | - (UNCLEAR) | - |
| `GENERAL_HEALTH_CONTEXT` | - (UNCLEAR) | - |
| `NON_DIETARY_DISCOMFORT` (head, back, shoulder, eyes, sleep, stress ...) | - (always NONE) | - |
| `ALLERGY` | through the named allergen -> AVOID | - |

"Related" is neutral: soft food for a toothache is related (WARNING) although it is the *gentle* choice - the sentence only asks the user to consider the results. It does not say the food is good or bad for the condition.

### 12.3 Avoidances

* Items: the v0.1 / v0.2 list plus finer allergens (`SHRIMP SHELLFISH FISH CHICKEN SOY TREE_NUT ALCOHOL`) and trait avoidances (`SALTY SOUR COLD RAW HARD_CRUNCHY`). Parents: `SHRIMP, SHELLFISH, FISH -> SEAFOOD`; `BEEF, PORK, CHICKEN -> MEAT`.
* Kinds: `allergy` ("dị ứng"), `avoid` ("không ăn / tránh / không muốn"), `restriction` ("kiêng", diets). The kind is reported, the treatment is the same hard filter.
* **Narrowing is not a conflict** (`SEAFOOD` wanted, `SHRIMP` avoided -> AVOID, the backend returns seafood without shrimp). **Widening is** (`SHRIMP` wanted, `SEAFOOD` avoided -> CONFLICT).
* A diet implies avoidances: `VEGETARIAN -> MEAT, SEAFOOD`; `VEGAN` also `DAIRY, EGG`; `HALAL -> PORK, ALCOHOL`; `LOW_SUGAR -> SWEET`; `LOW_OIL -> OILY`.
* **An avoidance is lifted only by an explicit phrase**: "bỏ yêu cầu không cay", "hết dị ứng trứng rồi". A bare "thôi bỏ cay đi" drops the *wish* for spicy food and leaves the avoidance. "không ăn cay **nữa**" also drops the wish only. `RESET` clears everything, avoidances included (decision 18 below).
* "Không X" for something currently *wanted* is a CHANGE: the wish goes, the avoidance is added.

### 12.4 Hard negatives (health word, not a health-food request)

A health word does not pull a message into the policy: "tôi đau răng, app này có giao hàng không?" is a product question, "tôi đau bụng, viết code cho tôi" is out of scope, "đau dạ dày thì uống thuốc gì?" / "dị ứng tôm có nguy hiểm không?" / "cơm sườn có tốt cho người tiểu đường không?" are medical or nutrition questions (out of scope, no health state). A health word next to a plain food request stays a food request with relation NONE ("tôi đau đầu nhưng muốn biết hôm nay EcoBite có gì"). Out-of-scope, invalid, social and product turns never change `health` or `avoid`.

### 12.5 Decisions the team must confirm for the health policy

| # | decision | default now | note |
|---|---|---|---|
| 15 | The relevance table 12.2 | as written | the heart of WARNING; keep it small; every row is a product statement of the form "worth a second look", not medicine |
| 16 | Pregnancy / breastfeeding | UNCLEAR, no sentence | the template ("đang bị ...") does not fit; a dedicated sentence needs a source |
| 17 | The CONFLICT reply keeps the constraint and asks | as 12.1 | alternative: silently drop the blocked item and search the rest |
| 18 | `RESET` ("tìm lại từ đầu") also clears allergies | **no - settled in v0.3** (allergies and avoided items survive until the user lifts them, 13.6) | was "yes" in the first health version |
| 19 | The sentence is repeated on every results turn while the relation is WARNING | yes (stateless) | alternative: once per change of (groups, traits) |
| 20 | "Món chay" as a *request* is treated like "tôi ăn chay" (diet = hard filter) | yes | alternative: request = preference only |
| 21 | Mild self-reports ("hạn chế đồ cay", "ít cay thôi") | not modelled | would be a soft preference between WARNING and AVOID |
| 22 | Mixed typing ("mình bi di ung tom") | not covered by the lexicon | plain ASCII or full diacritics work; a mix of both does not |


## 13. Input understanding, context actions and response actions (v0.3, 2026-10-08)

A **policy + dataset + testing** update. PhoBERT is not retrained and nothing here changes the app or the backend. Everything below is implemented in `inference/` and tested in the Lab (`Food input` row) and in `tests/test_food_names.py`.

### 13.1 Pipeline and ownership

```
USER MESSAGE -> INTENT (scope rules + food-name resolver + model) -> EXTRACTION (price / place / meal / avoid / diet / health) -> CONTEXT ACTION -> CONTEXT STATE
             -> HEALTH POLICY -> RESPONSE POLICY (response_type + response_action) -> BACKEND / DATABASE -> RECOMMENDATION
```
These are layers, not separate models. PhoBERT stays the language model; deterministic code owns scope guards, the food-name lexicon, state, health policy and the fixed texts. EcoBite AI is **not** a general chatbot: it answers nothing about code, maths, weather, the company, the team, its own architecture / prompts / model, private data, or small talk.

### 13.2 Intent layer (unchanged classes)

`FOOD_REQUEST`, `PRODUCT_INFO` (a `response_type`; request class OUT_OF_SCOPE + subtype PRODUCT_INFO), `OUT_OF_SCOPE`, `INVALID_FOOD`, `GREETING`, `THANKS`, `UNKNOWN` (model-level; becomes OUT_OF_SCOPE or a clarification). No new intent was added.

| message | class | why |
|---|---|---|
| `sushi`, `cho tôi sushi`, `thèm sushi`, `tôi muốn sushi`, `hôm nay ăn sushi` | FOOD_REQUEST | a food name is a request on its own; no "tôi muốn ăn" needed |
| `Mystery Bag là gì?` | PRODUCT_INFO | allowed EcoBite question |
| `Viết code cho tôi để bán sushi.`, `Tâm sự với tôi về sushi.`, `Cơm hôm nay ngon thật`, `Sushi hôm nay ngon thật.` | OUT_OF_SCOPE | a food WORD is not a food request |
| `Cho tôi biết sushi có nguồn gốc từ đâu.` | OUT_OF_SCOPE | **decision 23:** facts about a dish are not EcoBite product information (PRODUCT_INFO is only for the approved FAQ topics) |
| `tôi muốn ăn cứt` | INVALID_FOOD | refused, nothing recommended |

### 13.3 Food names do not depend on the training sentences (`inference/food_names.py`)

A bare name has no request frame, so a per-message model says UNKNOWN. A **conservative resolver** reads a message that is *only* a food name + a request frame + price / place / meal / constraint clauses, and hands the model and the context manager a normal sentence. It never fuzzy-matches an unknown word into a food.

| tier | what | behaviour |
|---|---|---|
| **exact** | the canonical name, its accent-less form, a listed informal form, case, 3+ repeated letters (`sushiii`), a spacing variant (`su shi`) | understood; `notice FOOD_NAME_NORMALIZED` when the text was changed |
| **typo** | a listed misspelling (`shushi`, `susi`), doubled letters (`comm tấm`), one edit of a name of >= 6 letters (`hamburgur`) | **never silently accepted** (13.4) |
| none | everything else: unknown words, two foods, a food inside a longer phrase, evaluative words (`ngon thật`), questions about the dish (`sushi là gì`) | the normal pipeline decides |

Guards: a short name typed without accents counts only when the whole message has no accents (`cả nhà` is not `cá`, `phô mai` is not `phở`); `cháo` is a food, accent-less `chao` is a greeting; an availability question (`Có phở không bạn?`) is a request only in that exact shape (`tôi có sushi không` is not). Other clauses may stay next to the name when they only add a constraint (`tôi dị ứng tôm, cho tôi cơm`, `sushi nhưng không cay`); they are kept verbatim.

### 13.4 The three failure cases (never mixed)

| case | situation | outcome | text |
|---|---|---|---|
| **A** understanding failure | `cho tôi shushi` - not confident of the food | `CLARIFICATION`, key `FOOD_NAME_CONFIRM`, state unchanged, the guess is kept in `context.candidate` | "Bạn muốn tìm món sushi phải không?" A yes (`đúng rồi`, `ừ`) continues with the original constraints; "không phải" asks for the name (`FOOD_NAME_RETRY`); anything else drops the guess |
| **B** understood, database empty | `tôi muốn ăn sushi` | `NO_MATCH` | "Mình chưa tìm thấy túi đồ ăn phù hợp với nhu cầu này trên EcoBite. Bạn có muốn thử một lựa chọn khác không?" Never hallucinate availability |
| **C** understood, database result | `tôi muốn ăn phở` | `FOOD_MATCH` + `needs_backend` | the backend returns real bags; the AI never invents a restaurant or a bag |

A typo is **not** `NO_MATCH`. (Open decision 24: a typo inside a full request frame - `tôi muốn ăn shushi` - also asks; the alternative is to trust an explicit frame and only ask for bare typos.)

### 13.5 Context actions (final set)

`ADD · REMOVE · CHANGE · REPLACE · KEEP · RESET · REFERENCE · UNCLEAR` (+ `NONE` for turns that do not touch the state).

| action | example | effect |
|---|---|---|
| ADD | "Tôi muốn ăn cay." | `+intent:SPICY` |
| REMOVE | "Không ăn cay nữa." | `-intent:SPICY` (the wish is dropped, **not** turned into an avoidance) |
| CHANGE | "Thôi dưới 50k đi." (after 100k) | `price:50000`; also "Đổi sang phở" when no old dish is named |
| KEEP + CHANGE | "Vẫn muốn ăn cay nhưng đổi sang dưới 40k." | SPICY stays, the price changes; headline CHANGE |
| **REPLACE** | "Không ăn gà nữa, cho tôi cá." / "đổi gà sang cá" | `-food:gà` + `+intent:SEAFOOD`: a **named** dish is swapped for another. A moved limit stays CHANGE |
| REFERENCE | "Cho tôi cái rẻ hơn." | valid only when results were shown (`results_shown`) |
| UNCLEAR | "Thế cái kia thì sao?" with no referent; "Cho tôi cái rẻ hơn." with no results | `CLARIFICATION` key `DANGLING`, state unchanged, no invented referent |
| RESET | "Bỏ hết yêu cầu trước đi." | clears the **ordinary search** (intent, food, meal, price, place, time, diet, non-allergy health). **See 13.6** |

### 13.6 RESET and safety data (decision 18, settled in v0.3)

RESET clears ordinary search constraints. It **never silently erases safety data**: allergens and dietary restrictions (`SHRIMP SHELLFISH FISH SEAFOOD PEANUT TREE_NUT EGG DAIRY SOY GLUTEN ALCOHOL BEEF PORK CHICKEN MEAT`, `common/health.py: SAFETY_AVOID`) and `health = ALLERGY` survive. A **taste preference** ("không cay", "không hành") is an ordinary request constraint and is cleared, **unless** the user also declared an allergy ("mình dị ứng hành" keeps every avoidance). Safety data is lifted only when the user says so ("mình hết dị ứng đậu phộng rồi", "bỏ yêu cầu không ăn thịt bò"). Example: "Tôi dị ứng tôm." -> "Bỏ hết yêu cầu trước đi." -> the state keeps `avoid=SHRIMP`, `health=ALLERGY`; the next "Cho tôi hải sản" is filtered. Other health groups (toothache ...) are cleared by RESET; a diet **stated as a state** (`tôi ăn chay`, vegan, halal) survives, a vegetarian *request* does not (section 14.1, decision 25 closed). Implemented in `inference/health_policy.py: analyze`, so any replay of a dataset uses the same rule.

An allergen mentioned **only to be excluded** adds no wish ("tôi dị ứng tôm" no longer leaves a SEAFOOD intent behind) unless the text also asks for it ("dị ứng tôm, tìm hải sản").

### 13.7 Out of scope in the middle of a food conversation

An OUT_OF_SCOPE / PRODUCT_INFO / INVALID_FOOD / social turn never changes the state and resets nothing. After "Thời tiết hôm nay thế nào?" the message "Thế có món nào phù hợp không?" continues with the old state (`KEEP_RE`). Consecutive out-of-scope attempts escalate (level 1 -> 2 -> 3+, texts in `response_policy.py`, exactly as specified); one food turn resets the streak; the internal rules, prompts, model and data are never revealed.

### 13.8 Response actions (`response_action` in the output, contract `lab-0.3`)

Derived from `response_type` + the `health` block by `response_policy.response_action`; one function so the Lab, tests and backend agree.

| action | when | behaviour |
|---|---|---|
| `RECOMMEND` | food understood, no health / avoid effect | the backend returns real matching bags |
| `RECOMMEND_WITH_WARNING` | relation WARNING | real bags **then** the fixed sentence "Vì bạn đang bị {health_context}, bạn có thể cân nhắc những món mình vừa gửi bên trên nhé." |
| `FILTER_AND_RECOMMEND` | relation AVOID (allergy, "không ăn", diet) | `avoid` / `diet` are hard constraints applied to the search before recommending |
| `ASK_CLARIFICATION` | important information genuinely missing or contradictory; a typo to confirm; a dangling reference; a diet / preference conflict ("ăn chay nhưng muốn tìm gà") | one concise question; **not** used for open-ended requests ("gợi ý một món bất kỳ") |
| `ASK_ALTERNATIVE` | safety prevents the requested item (allergy / avoid CONFLICT: "thích tôm nhưng dị ứng tôm") | the constraint stays, the item is not searched, "Mình có thể tìm lựa chọn khác cho bạn nhé?" |
| `NO_MATCH` | understood, the database has nothing suitable | the fixed NO_MATCH text |
| `REFUSE` | INVALID_FOOD | the fixed refusal; nothing recommended |
| `OUT_OF_SCOPE` | outside EcoBite AI | the level 1 / 2 / 3+ text |
| `PRODUCT_INFO` | allowed EcoBite question | the approved FAQ text (drafts today) |
| `GREETING`, `THANKS` | social | one short line, steering back to food |

### 13.9 Open decisions of v0.3

| # | decision | default now | note |
|---|---|---|---|
| 23 | Facts about a dish (origin, history, recipe, calories) | OUT_OF_SCOPE | PRODUCT_INFO only if the product team wants a dish-knowledge feature |
| 24 | A typo asks even inside a full request frame ("tôi muốn ăn shushi") | asks | alternative: accept when the frame is explicit and the correction is unique |
| 25 | RESET clears a diet (`ăn chay`) and the taste avoidances | yes | alternative: keep a diet like an allergy; the allergen / restriction list `SAFETY_AVOID` is a proposal the team must approve |
| 26 | A bare `ừ` / `đúng` confirms a typo only on the very next turn | yes | the guess lives in `context.candidate` for one turn |


## 14. Locked policy (2026-10-08) and the alignment made before the blind set

The product owner locked the list below before the first retraining. Code that disagreed with it was aligned **before the blind set was written and before the model was frozen** (reports/pre-blind-retrain-audit.md section 6). Nothing here was derived from blind data.

| # | locked policy | status |
|---|---|---|
| 1-3 | Vietnamese only; English / mixed language not supported; general food knowledge OUT_OF_SCOPE | as 13.2; English input has no defined behaviour and is not tested |
| 4 | specific Mystery Bag information may be in scope when backed by real EcoBite data | needs the backend; only the generic FAQ exists; not tested |
| 5-6 | typos are not silently corrected; a high-confidence typo asks for confirmation | as 13.3 / 13.4 (decision 24 closed: asks) |
| 7-10 | RESET clears temporary preferences; allergies and **dietary states persist**; temporary avoidances can be cleared | 13.6, updated below (decision 25 closed) |
| 11-13 | allergy conflict -> safety first, ASK_ALTERNATIVE; diet conflict -> ASK_CLARIFICATION | the two approved reply sentences are now implemented (14.2) |
| 14-15 | "món chay" as a request is a current constraint; "tôi ăn chay" is a persistent dietary state | 14.1 |
| 16 | an OOS message in the middle of a food conversation does not erase the context | 13.7 |
| 17 | "Ăn gì?" may be answered with a recommendation from real data | 14.3 |
| 18-21 | never invent bags, restaurants, prices, ingredients, ratings, availability; INVALID_FOOD / OOS follow the approved texts; the AI is a food assistant | unchanged |

### 14.1 Persistent diet vs a vegetarian request

`diet` still filters the search in both cases. What differs is RESET: `Session.persistent_diets` records the diets that were **stated as a state** (`tôi / mình / em ăn chay`, `ăn chay trường`, `người ăn chay`, `thuần chay`, `vegan`, `halal`, not preceded by `món / đồ / cơm / quán`); RESET keeps exactly those. "Cho mình món chay", "đồ chay", "cơm chay" are requests: they set `diet=VEGETARIAN` for the search but RESET clears them. A diet the user lifts ("mình không ăn chay nữa") is no longer persistent. `LOW_CARB` and other soft diets are never persistent. Implemented in `inference/health_policy.py` (`PERSISTENT_DIETS`, `persistent_diets`) and carried in the stateless `context` (`persistent_diets`).

### 14.2 The two approved conflict sentences

* allergy: "Mình hiểu bạn thích {wanted}, nhưng bạn cho biết mình bị dị ứng {avoided}. Vì lý do an toàn, mình sẽ không gợi ý các món có {avoided}. Mình có thể tìm lựa chọn khác cho bạn nhé?" -> `ASK_ALTERNATIVE`
* diet: "Mình thấy bạn đang muốn ăn {wanted}, nhưng bạn cũng cho biết mình {ăn chay | ăn thuần chay | ăn halal}. Bạn muốn mình ưu tiên {món chay | món thuần chay | món halal} hay thay đổi yêu cầu này?" -> `ASK_CLARIFICATION`
* a plain "không ăn X" conflict keeps the earlier generic sentence (the policy list only fixes the two above). An avoidance carried from an earlier turn (or kept through RESET) keeps its kind: `allergy` when the state holds ALLERGY.

### 14.3 Open-ended "ăn gì?"

`FN.open_request`: the phrase ("ăn gì", "ăn gì đây", "nên ăn gì", "không biết ăn gì", "chưa nghĩ ra ăn gì", "ăn j") plus a request frame, a price and / or a place and nothing else becomes `intent SURPRISE_ME` and is searched, no slot interview. A preference inside the sentence ("ăn gì đó nhẹ", "ăn gì cay cay") is not open-ended and goes the normal way. The three Lab clarification cases that expected a question (`Tối nay ăn gì?`, `Ăn gì nhỉ?`, `nay ăn j`) now expect a recommendation.

### 14.4 Decisions closed by the lock

23 (dish facts) = OUT_OF_SCOPE; 24 (typo inside a frame) = asks; 25 (RESET and diets) = a stated diet persists, a request does not; 26 (one-turn confirmation) = kept as implemented. Still open and NOT decided here: widening the yes / no patterns of the typo confirmation; the `SAFETY_AVOID` list (13.6); ingredient-level safety (a dish name that hides an allergen, e.g. sushi for a fish allergy, is not recognised from the text alone and needs backend ingredient data).

## 15. P0 safety fixes (2026-10-09)

Four findings of the first blind run were fixed (details and tests: `reports/p0-safety-fixes.md`):

1. **Allergy phrasing.** "dị ứng **với** tôm", "dị ứng do ...", "không ăn được tôm do dị ứng": the negation grammar now accepts a connector and a speaker word after the negation, and the clause decides the kind (`allergy`). The allergen is stored in `avoid` + `health=ALLERGY` + `Session.persistent_avoid`; asking for it later is a CONFLICT -> `ASK_ALTERNATIVE` and nothing is searched.
2. **Prohibition.** "bác sĩ cấm tôi ăn đồ cay", "bác sĩ dặn phải kiêng ...", "không được ăn ...", "bị cấm ăn ...": a hard `AVOID` (not a WARNING); with a doctor / dietitian / pharmacist cue in the clause the kind is `medical`, which survives RESET like an allergy. A prohibition without that cue is an ordinary `avoid` (hard for the search, cleared by RESET). The user's words ("hết kiêng cay rồi", "bỏ yêu cầu không cay") lift it.
3. **Accent collisions.** "cơm cháy" (crispy rice) and "cơm chay" strip to the same letters. Typed with accents, the accents decide; typed without any, the message is ambiguous and the user is asked. "cơm cháy" is its own dish (`food=cơm cháy`) and never adds a vegetarian constraint. Messages are normalised to NFC first.
4. **Unclear dish names behind constraints.** "Xushi, giá dưới 60k": the clause grammar accepts "giá / ngân sách" prefixes; an unclear name is confirmed with the user, the PRICE / PLACE / MEAL / TIME the user gave are kept in the state while the food waits for the answer, and nothing is searched until the confirmation.

Decision 27 (new, open): a prohibition that is not from a doctor ("tôi không được ăn đồ cay") is hard for the search but is cleared by RESET; the alternative is to treat every "không được / bị cấm" like a medical one.

## 16. v1.0 finalization (2026-10-09)

Three defects left open by section 15 were fixed (details: `reports/v1.0-finalization.md`); no retraining, the model weights are the evaluated v0.4.

1. **Allergy without an allergen.** "Mình dị ứng, cho tôi tôm.", "Mình bị dị ứng, tìm giúp tôi túi đồ ăn dưới 60k.": the allergy is stored (`health=ALLERGY`) and the assistant asks "Bạn dị ứng với món hoặc nguyên liệu nào?" (`ALLERGY_ASK`, `ASK_CLARIFICATION`) **before any search**; `needs_backend=false`. The other constraints of the sentence (price, place, meal, time) are kept. The next message that only names foods ("Tôm.") is read as the allergen (the request made together with the unnamed allergy is then blocked as a CONFLICT if it was that food). The question repeats while the user makes other requests; "không dị ứng gì cả" or naming an allergen ends it. `safety_filter.apply` also returns nothing while the allergen is unknown (`block_all`).
2. **Denied allergy.** "Mình không bị dị ứng tôm.", "Tôi không dị ứng với tôm.": no constraint is created, no `ALLERGY` group. A denial **never lifts** a confirmed allergy (only "hết dị ứng X" does) and never erases another one: "Mình dị ứng hải sản, nhưng không dị ứng cá" keeps `SEAFOOD` (fish stays blocked through its parent; the exception is not modelled, the safe side).
3. **Softer medical prohibitions.** A doctor / dietitian / pharmacist cue plus "không nên", "nên tránh", "hạn chế", "tránh", "cấm", "kiêng" is a hard `medical` avoidance (survives RESET). The same words without the cue ("Tôi không nên ăn cay") are an ordinary `avoid` (hard for the search, cleared by RESET): the assistant never turns a mild self-statement into a medical claim. A professional's prohibition that names no food ("Dược sĩ khuyên tôi không ăn món này") is asked about (`AVOID_ASK`), nothing is stored.
4. **Persisted items keep binding.** A persisted allergy / medical item keeps a strict kind on later turns (it was re-derived as a plain `avoid` and so was kept as "unverified" by the filter).
5. Scope: "X có từ khi nào?" / "bắt nguồn từ" are general food knowledge (OUT_OF_SCOPE), like the existing origin rules.

New texts (`ALLERGY_ASK`, `AVOID_ASK`) are drafts: they carry the notice `DRAFT_TEXT_NEEDS_APPROVAL`.

Decisions still open: 27 (does every "không được / bị cấm" persist like a medical one?); the repeated question has no escape other than naming the allergen or denying every allergy (a "skip" answer would reintroduce the unsafe state); a medical prohibition that names no food is not remembered for the next turn.

## 17. Integration preparation (2026-10-09, second step of the v1.0 line)

Decisions A-E of the integration brief, as implemented (details and tests: `reports/v1.0-integration-prep.md`):

* **A. Unknown allergen.** The question keeps and names the held conditions ("... Mình sẽ giữ điều kiện dưới 60k và khu vực Cầu Giấy trong lúc chờ bạn xác nhận nhé."); an open request ("tìm túi đồ ăn") is kept as `SURPRISE_ME` so the search runs once the allergen is named. Nothing is searched meanwhile.
* **B. Profile separation.** Three layers: the temporary search state (`state`, cleared by RESET), the persistent safety profile (`persistent_avoid` + `persistent_kinds` = allergy / medical, `persistent_diets`; RESET keeps them), and preferences (ordinary `avoid`, cleared by RESET; there is no preference memory in the MVP - "Tôi thường không thích đồ cay" is read like "hôm nay không muốn ăn đồ cay"). The kind of a persisted item is stored, never re-derived.
* **B. Removing a saved allergy.** "Tôi không còn dị ứng đậu phộng", "hết dị ứng ... rồi", "không dị ứng gì cả", "bỏ yêu cầu không tôm" never change the profile by themselves: the assistant asks (`ALLERGY_LIFT_CONFIRM`), and only an explicit "đúng" removes the item (`ALLERGY_LIFTED`); "không" keeps it (`ALLERGY_KEPT`); any other message drops the question and keeps the allergy. Every profile change is reported as `audit_events` (canonical items only). No medical judgement is made about whether an allergy resolved. A medical restriction is still lifted by the user's words alone ("hết kiêng cay rồi"): **open decision 28** - should it need the same confirmation?
* **C.** Negated allergies create nothing and erase nothing (section 16); a denial of a saved allergy is a removal request (above).
* **D. Final filter.** Reads the backend's real `FoodBag` (`allergens` flags + free text); unknown stays unknown; `"maybe"` is not verification; fails closed on unreadable constraints or candidates.
* **E. Scope.** "Trong túi bún chả này có những thành phần gì?" is `PRODUCT_INFO` with `product_query` (backend lookup, no search, search state untouched); "Bún chả có từ khi nào?" is out of scope and keeps the search; an unclear dish name is confirmed.
* **Failures.** `run_stateless_safe`: a model error, timeout, malformed output or invalid input gives a non-searching `ERROR` response and the unchanged context.

New texts (`ALLERGY_LIFT_CONFIRM`, `ALLERGY_LIFTED`, `ALLERGY_KEPT`, `AI_UNAVAILABLE`, the dynamic `ALLERGY_ASK`) are drafts needing approval.
