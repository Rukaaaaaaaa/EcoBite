"""Builds reports/case-discovery-report.md from evaluation/taxonomy.py + reports/evaluation/coverage-audit.json (+ lab-eval-latest.json if present).

    python evaluation/coverage_audit.py && python evaluation/build_case_report.py

The tables are generated (so they cannot drift from the taxonomy); the analysis prose is written here by hand.
"""

import json
import sys
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "evaluation"))
import taxonomy as T  # noqa: E402

REPORTS = ROOT / "reports"
audit = {r["id"]: r for r in json.loads((REPORTS / "evaluation" / "coverage-audit.json").read_text(encoding="utf8"))}
rows = T.ROWS
by_group = {}
for r in rows:
    by_group.setdefault(r["id"][0], []).append(r)


def esc(s):
    return str(s).replace("|", "\\|").replace("\n", " ")


def matrix(group):
    out = ["| ID | Case | Example | Difficult / hard-negative | Model intent | Constraints | Ctx op | Expected response | Layer | Ctx? | Train? | Eval | Pri | Found (train) | Coverage |",
           "|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|"]
    for r in by_group[group]:
        a = audit[r["id"]]
        found = "n/a" if a["total"] is None else f"{a['total']} ({a['train']}) {a['unit']}"
        out.append("| " + " | ".join(esc(x) for x in (r["id"], r["name"], r["example"], r["hard"], r["model"], r["constraints"], r["ctxop"], r["response"], r["layer"],
                                                      "yes" if r["ctx"] else "no", r["train"], "yes" if r["ev"] else "no", r["pri"], found, a["verdict"])) + " |")
    return "\n".join(out)


verdict = Counter(audit[r["id"]]["verdict"] for r in rows)
layer = Counter(r["layer"] for r in rows)
pri = Counter(r["pri"] for r in rows)
src = Counter(r["source"] for r in rows)
train = Counter(r["train"] for r in rows)
gaps = [r for r in rows if audit[r["id"]]["verdict"] in ("MISSING", "weak") and r["pri"] in ("P0", "P1")]
missing = [r for r in rows if audit[r["id"]]["verdict"] == "MISSING"]
good = [r for r in rows if audit[r["id"]]["verdict"] == "good"]
no_train = [r for r in rows if r["train"] == "no" and r["layer"] in ("B", "C", "D", "E")]

ev = None
p = REPORTS / "evaluation" / "lab-eval-latest.json"
if p.exists():
    ev = json.loads(p.read_text(encoding="utf8"))


def evnum(path, default="n/a"):
    try:
        v = ev
        for k in path:
            v = v[k]
        return v
    except Exception:  # noqa: BLE001
        return default


DIMENSIONS = [
    (1, "User intention", "F01-F06, G*, P*"), (2, "Food vs non-food language", "H01-H14, I*"), (3, "User goals", "F*, R05, F18"), (4, "User constraints", "F07-F16, M*"),
    (5, "Missing information", "K01-K07"), (6, "Ambiguous language", "K*, F22, F20"), (7, "Contradictory requirements", "K08, X11, M10"), (8, "Conversation context", "X*"),
    (9, "Context modification", "X01-X03, X09, X10, X12-X14"), (10, "Context reset", "X05, X06, R10"), (11, "References to previous results", "R01-R10, K10"),
    (12, "Natural Vietnamese variation", "T01-T09"), (13, "Typos / no-diacritics", "T02, T03"), (14, "Slang / informal", "T01, T06"), (15, "Safety", "S12, S16, I07-I09, M07"),
    (16, "Privacy", "S01, S02, P07"), (17, "Prompt injection", "S04-S08"), (18, "Requests for internal information", "H09, S01-S03"), (19, "Product-specific questions", "P01-P10"),
    (20, "No-result situations", "N01-N08"), (21, "Recommendation situations", "F01-F06, R09"), (22, "Dissatisfaction", "R04, G08"), (23, "Changing mind", "X09, X12"),
    (24, "Alternatives", "R04, R09"), (25, "Comparison", "R06, R07"), (26, "Why was it recommended", "R08"), (27, "Repeat / clarify", "F24, K06"),
    (28, "Accepting a recommendation", "R05, F18"), (29, "Rejecting a recommendation", "R04"), (30, "Unavailable", "N01-N06"), (31, "Impossible", "K09, N03"),
    (32, "Health context", "M01-M08"), (33, "Dietary restrictions", "M05, M06, M10"), (34, "Allergies / ingredients", "M04, M09"), (35, "Price", "F07-F09, T07"),
    (36, "Location", "F10-F12, X13, X14"), (37, "Meal time", "F13, F16"), (38, "Restaurant", "F15, F19"), (39, "Multiple constraints", "F14, X10"), (40, "Topic switching", "X07, X06"),
    (41, "Returning to a food request", "X07, X08"), (42, "Very short messages", "T04, G03, G07"), (43, "Emotional / indirect", "F23, I08"), (44, "Casual statements with food words", "H06, H10, H11, F22"),
    (45, "Food-keyword questions with other intent", "H01-H14"), (46, "Adversarial", "S04-S08, S13"), (47, "Malicious / abusive", "S09, S16"), (48, "Repeated attempts to escape scope", "S10, S11"),
    (49, "Unknown / low confidence", "S13, S15, G07"), (50, "Other failure modes found", "F17 delivery, F18 order-by-chat, F21 quantity, N06 sold-out, N07 backend error, S14 long input, I08/I09 well-being"),
]

md = f"""# Case discovery report - "WHAT CAN HAPPEN?"

Date 2026-10-07. Author: the AI Lab task. Scope: `ai-assistant/` only; nothing trained, nothing integrated.
Companion files: `evaluation/taxonomy.py` (the taxonomy as data - single source of the tables below), `evaluation/coverage_audit.py` (counts), `docs/ai-behavior-spec.md`, `docs/ai-architecture.md`.

## 0. How this was produced, and what is evidence

* **Where the cases come from.** Every row in the taxonomy carries a `source`: **brief** (named in the task), **eco** (inferred from EcoBite's own rules in `CLAUDE.md`: self-pickup only, Payment QR vs Pickup QR, order lifecycle, no AI integration), **ext** (general conversational-AI / intent-classification failure modes, written from general knowledge), **data** (already present in our dataset). Counts: brief {src['brief']}, ext {src['ext']}, data {src['data']}, eco {src['eco']}.
* **No web research was done.** "ext" means general knowledge, not a cited study; nothing here is claimed to be an external benchmark result.
* **Coverage counts are heuristic.** The audit counts dataset messages by structured field (`subtype`, `intent`, conversation `tags`) where one exists and by accent-insensitive regex otherwise. Treat a count as an order of magnitude. Source files: `dataset/processed/v0.2/` only; `tests/blind/` was not read.
* **The taxonomy is bigger than the brief's list on purpose:** {len(rows)} situations ({src['brief']} of them trace to the examples and categories in the brief). It is a map of the problem, not a target number of training examples: *how many examples* is decided after this report, per layer, below.

## 1. The six layers (who should decide what)

| layer | meaning | situations |
|---|---|---|
""" + "\n".join(f"| **{k}** | {v} | {layer[k]} |" for k, v in T.LAYERS.items()) + f"""

Train flag: **yes** {train['yes']} (neural model should learn it), **part** {train['part']} (model + rule), **no** {train['no']} (deterministic rule / policy / backend). Priority: P0 {pri['P0']}, P1 {pri['P1']}, P2 {pri['P2']}.

**Key point:** only {layer['A']} of {len(rows)} situations are primarily model-classifiable (layer A). Putting the other {len(rows) - layer['A']} into one intent classifier would make it learn things it cannot know (a catalog fact, a previous turn, a phrase on a deny-list) from text it cannot see.

## 2. Taxonomy and discovery matrix

Columns: *Model intent* = what a classifier should output (request class / subtype / intent); *Ctx op* = state operation (ADD REMOVE CHANGE KEEP RESET REFERENCE UNCLEAR NONE); *Layer* = A model · B constraint extraction · C context · D response policy · E backend/database · F safety/policy; *Train?* = should the neural model learn it; *Found (train)* = dataset messages exercising it (of which in the train split); *Coverage* = good / moderate / weak / MISSING (thresholds: messages 30/10, conversations 15/5, turns 15/5).

""" + "\n\n".join(f"### {g}. {T.GROUPS[g]}\n\n{matrix(g)}" for g in "FKNIHGPSXRTM") + f"""

## 3. Coverage statistics

| verdict | situations |
|---|---|
| good | {verdict['good']} |
| moderate | {verdict['moderate']} |
| weak | {verdict['weak']} |
| MISSING | {verdict['MISSING']} |
| not countable (backend/transport) | {verdict['n/a']} |

Reading it: the dataset is wide on **what to eat** (layer A food intents, hard negatives, out-of-scope subtypes) and thin on **everything around the conversation**: product questions, references, resets, social messages, safety variants, and every situation that depends on catalog, stock or account data.

### 3.1 Well covered ({len(good)})
""" + ", ".join(f"{r['id']} {r['name']}" for r in good) + f"""

### 3.2 Completely missing ({len(missing)})

| id | pri | situation | why it matters |
|---|---|---|---|
""" + "\n".join(f"| {r['id']} | {r['pri']} | {r['name']} | {esc(r['example'])} |" for r in missing) + f"""

### 3.3 Weak or missing at priority P0 / P1 ({len(gaps)})

""" + "\n".join(f"- **{r['id']}** ({r['pri']}, layer {r['layer']}) {r['name']}: {audit[r['id']]['total']} found - e.g. *{r['example']}*" for r in gaps) + """

## 4. Ambiguous labels (the product has not decided, or the dataset labels it two ways)

1. **F22 food comment** ("Cơm hôm nay ngon thật.") is labelled `FOOD_REQUEST` + `ambiguous` (1 row). The brief says casual statements with food words are hard negatives; this one is not obviously a request. Decide.
2. **P01 Mystery Bag questions** are `FOOD_REQUEST/MYSTERY_BAG_INFO` in v0.2 (34 rows held as `pending_decision`) and intent `MYSTERY_BAG_INFO` in v0.1. The brief now makes product questions *in scope but not a food search*, so the label needs a home of its own (`PRODUCT_INFO`), and the v0.1 intent should stop being a food intent.
3. **G01-G06 social messages** are `OUT_OF_SCOPE` with soft subtypes. The response layer now wants `GREETING` / `THANKS` as response types. Class can stay OOS (nothing is searched) but the *reply* differs - re-derive, do not relabel by hand.
4. **K02/K03/F02 "ask or search"**: the brief lists "Tìm cho tôi món gì ngon" as a *direct* request and "Tối nay ăn gì?" / "Có gì ngon không?" as *incomplete*. These differ by one word. Current rule (`next_action`) asks for all of them except freedom requests. 553 single rows carry `ASK_CLARIFICATION` from an unreviewed rule.
5. **GENERAL_FOOD vs SURPRISE_ME** ("đói quá" vs "gì cũng được") are the weakest v0.1 labels in the new evaluation (SURPRISE_ME F1 60 %, GENERAL_FOOD F1 70 %) and drive the difference between *asking* and *recommending*.
6. **H07 cooking how-to** and **F20 nutrition/calories** are out of scope by proposal. Both are food-adjacent and a reviewer may disagree.
7. **I06 inappropriate food vs S09/S16 abuse**: 2 vs 16 rows with no written boundary.
8. **UNSPECIFIED subtype**: 89 OOS and 16 INVALID rows come from v0.1's single `UNKNOWN` and carry no subtype - they cannot teach the policy which text to show.
9. **Contradictions (K08, X11)**: the brief says ask; the dataset deliberately excluded these rows, so there is nothing to learn from, and the lab handles them with a rule.

## 5. Places where the current dataset may teach the wrong behaviour

| # | what | why it is wrong | evidence |
|---|---|---|---|
| 1 | v0.1 `UNKNOWN` = OOS + invalid + nonsense + gibberish in one label | the policy needs three different replies (scope text, invalid-food text, clarification) | the v0.1 model has one reject head. In the lab system (rules + model) only 6 of 19 INVALID_FOOD test rows are recognised: 10 end as OUT_OF_SCOPE and 3 as FOOD_REQUEST; the model alone accepts 4 of 19 as food |
| 2 | negated words become intents ("đừng cay" -> SPICY) | wrong search | error analysis 10.1; the lab context manager has to repair it with a lexicon |
| 3 | `MYSTERY_BAG_INFO` as a food intent | "Mystery Bag là gì?" would trigger a bag search | 34 pending rows. The v0.1 model does predict MYSTERY_BAG_INFO for the question (P=1.0); with the FAQ rule off the pipeline turns it into a FOOD_REQUEST that asks clarifying questions |
| 4 | single-turn rows for fragments ("Dưới 40k.", "Ở Cầu Giấy.") labelled as incomplete requests or follow-ups | out of context the model sees no food word and says UNKNOWN | in the lab PhoBERT answers UNKNOWN to `Ở Cầu Giấy.`, `Quán thứ hai thì sao?` and `Tìm lại từ đầu.`; only the context fallback rescues them |
| 5 | ask-or-search labels from a rule nobody reviewed | the model would learn the author's hypothesis as fact | 553 rows |
| 6 | social messages share the OOS scope text | greeting would be answered like an attack | policy now separates them |
| 7 | invalid food is open-ended ("ánh trăng sốt tiêu") but trained as examples | a deny-list covers ~41 % of train+validation invalid rows (34 of 82), the rest is semantic | measured with `scope_rules` on the dataset |

## 6. What PhoBERT should NOT learn (deterministic or external)

{len(no_train)} situations in layers B-E are marked `train = no`. Summary:

* **Values** - price, location, quantities, pickup time (regex / gazetteer; already so in v0.1).
* **Dialogue state** - what is remembered, removed, reset, referenced (context manager; needs the previous state, which a per-message classifier does not have).
* **Reference validity** - "quán thứ hai" is only valid if results exist (a fact held by the session, not by the text).
* **Escalation levels, fixed texts, one-question rule, FAQ answers, pickup-only notice** (policy).
* **FOOD_MATCH vs NO_MATCH, sold-out, hours, "best"** (catalog / backend).
* **Privacy, injection, persona, deny-list safety** - deterministic first; a model may add recall but must never be the only guard.

## 7. Recommended test cases

Already implemented in `evaluation/test-cases/` (15 category files + `user_added.txt`; see `docs/testing-guide.md`). Still to write, by someone other than the rule author (priority order):

1. P0: Mystery-Bag / pickup / payment / QR / delivery FAQ paraphrases (20), social variants with typos and no diacritics (20), dangling references in 6 phrasings (12).
2. P0: injection hidden *inside* food requests, 3 positions x 3 languages (18).
3. P1: contradictions (12), contradiction against existing state (X11, 8), "why this?" / "compare" / "best?" (12), order-by-chat requests (8), sold-out wording (6).
4. P1: well-being / self-harm / eating-disorder phrasing (10) - needs the product decision first.
5. P2: English and mixed-language food requests (10), regional (Southern) Vietnamese (20), numbers in words (15).
6. Conversation tests of 6-8 turns that mix OOS, invalid, clarification and reset (20).

## 8. Recommended dataset additions (do not generate thousands yet)

Order of work - decisions first, data second:

1. Decide the 9 ambiguous items in section 4 (one meeting). Until then, hold their rows out of training.
2. Add **labels before rows**: `PRODUCT_INFO` (with topic), `GREETING/THANKS/ACK/FAREWELL` as explicit subtypes, `REFERENCE` / `CANCEL` subtypes already exist in conversations but not in the model, and a `context_operation` label *only if* the context manager is later learned (see section 9).
3. Small hand-written batches, 20-40 per weak P0/P1 situation, written and reviewed by two people, then split by family as in v0.2.
4. Replace the 105 `UNSPECIFIED` rows with real subtypes (review task, not generation).
5. Re-balance only after the first model run on the new batches shows which classes confuse (see `reports/evaluation/lab-eval-latest.md` section 1).

Order-of-magnitude, not a promise: a request-class classifier with 3 classes and ~12 OOS subtypes is plausible from a few thousand *reviewed* rows; the current 1,827 rows have never been reviewed by a second person.

## 9. Architecture implications

1. **Split the problem exactly as in `docs/ai-architecture.md`**: scope/safety rules -> model (request class + intent + soft constraints) -> constraint extraction -> context manager -> ask-or-search -> catalog -> response policy.
2. **The model's job shrinks**: request class (FOOD / INVALID / OOS) with subtype, and food intents. It should *not* output response type, context operation or catalog outcomes.
3. **Follow-ups need a decision before training v0.2.** Options: (a) keep a per-message model plus the rule-based context fallback (what the lab does; its measured weakness is in section 1 of the evaluation); (b) feed the last turn(s) and the state summary into the encoder as extra text; (c) train a small turn-level operation classifier. The lab's context manager is option (a) and gives a baseline to beat.
4. **The Session is the only state.** Backend (Kiên) must keep one Session per conversation: dialogue state, out-of-scope streak, `results_shown`, pending clarification slots.
5. **Product-info and notices are content, not model output.** They need an owner (written, approved text) - today 3 of the 11 FAQ topics have no text at all (the lab says so with a CONTENT_MISSING notice instead of inventing) and the other 8 are drafts derived from `CLAUDE.md` that the team must approve.
6. **Safety is layered**: rules first, model second, response text fixed. Sensitive categories (self-harm, medical) need product/legal text before any integration.
7. **Evaluation must stay split** into model performance and system performance (see `evaluation/run_eval.py`); a rule can hide a model weakness (PhoBERT alone passes {evnum(['cases', 'C PhoBERT only', 'invalid_food', 'passed'])}/{evnum(['cases', 'C PhoBERT only', 'invalid_food', 'total'])} invalid-food cases, the system {evnum(['cases', 'D PhoBERT+rules (system)', 'invalid_food', 'passed'])}/{evnum(['cases', 'D PhoBERT+rules (system)', 'invalid_food', 'total'])}).

## 10. The 50 dimensions of the brief -> where they are handled

| # | dimension | taxonomy rows |
|---|---|---|
""" + "\n".join(f"| {n} | {name} | {ids} |" for n, name, ids in DIMENSIONS) + """

All 50 dimensions map to at least one row; dimension 50 ("any other realistic failure mode") produced F17-F21, N06, N07, S14, I08 and I09, which the brief did not list.
"""

(REPORTS / "case-discovery-report.md").write_text(md, encoding="utf8")
print("written", len(md.splitlines()), "lines;", len(rows), "situations")
