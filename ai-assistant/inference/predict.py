"""Inference: Vietnamese text -> structured understanding. Does NOT recommend any Mystery Bag.

    python inference/predict.py "Tối nay mình muốn ăn cay dưới 50k ở Cầu Giấy"
    python inference/predict.py            # interactive

Python use:
    from inference.predict import EcoBiteAssistant
    out = EcoBiteAssistant.load().predict("Tôi muốn ăn cay nhưng bị đau dạ dày")

`build_output` (pure Python, no torch) turns raw head probabilities into the final structure; it holds all
post-processing rules and is unit-tested without the model.
"""

import json
import sys
import unicodedata
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(ROOT / "training"))

import config as C  # noqa: E402
from common.constraints import extract_constraints  # noqa: E402
from common.labels import HEADS  # noqa: E402
from common.rules import derive_response_type  # noqa: E402

BLOCKING_FLAGS = {"NON_FOOD_ITEM", "INAPPROPRIATE", "MEDICAL_ADVICE_REQUEST"}
HEALTH_RESCUE_MIN_PROB = 0.2  # see build_output: health context + a plausible food intent => valid request
MIN_INTENT_CONFIDENCE = 0.3  # if nothing reaches the threshold, accept the top intent only above this


def _on(labels: list[str], probs: list[float], thr: float = C.LABEL_THRESHOLD) -> list[str]:
    return [l for l, p in zip(labels, probs) if p >= thr]


def build_output(text: str, probs: dict[str, list[float]]) -> dict:
    """probs: head name -> probabilities (sigmoid for multi heads, softmax for time_context)."""
    intents_all, _ = HEADS["intent"]
    ip = dict(zip(intents_all, probs["intent"]))
    unknown_p = ip["UNKNOWN"]
    chosen = [l for l in _on(intents_all, probs["intent"]) if l != "UNKNOWN"]
    health = _on(HEADS["health_context"][0], probs["health_context"])
    flags = set(_on(HEADS["safety_flags"][0], probs["safety_flags"]))

    best_known = max((l for l in intents_all if l != "UNKNOWN"), key=lambda l: ip[l])
    is_unknown = unknown_p >= C.UNKNOWN_THRESHOLD or bool(flags & BLOCKING_FLAGS)
    # Product rule: a health context on its own is NOT a reason to reject the request. Only the blocking flags
    # (non-food item / abusive / asks for medical advice) make a request invalid.
    if is_unknown and health and not (flags & BLOCKING_FLAGS) and ip[best_known] >= HEALTH_RESCUE_MIN_PROB:
        is_unknown = False
        chosen = chosen or [best_known]
    if not is_unknown and not chosen:
        if ip[best_known] >= MIN_INTENT_CONFIDENCE:
            chosen = [best_known]
        else:
            is_unknown = True

    if health:
        flags.add("CAUTION_HEALTH")
    if "ALLERGY" in health:
        flags.add("ALLERGY_MENTIONED")
    flag_list = [f for f in HEADS["safety_flags"][0] if f in flags]

    out = {
        "text": text, "intent": ["UNKNOWN"] if is_unknown else chosen, "max_price": None, "location": None,
        "meal_type": [], "dietary_preferences": [], "avoid": [], "health_context": health, "time_context": None,
        "safety_flags": flag_list, "caution_required": bool(health),
        "confidence": {"unknown": round(unknown_p, 3), "top_intent": best_known, "top_intent_prob": round(ip[best_known], 3)},
    }
    if not is_unknown:
        out.update(extract_constraints(text))
        out["meal_type"] = _on(HEADS["meal_type"][0], probs["meal_type"])
        out["dietary_preferences"] = _on(HEADS["dietary_preferences"][0], probs["dietary_preferences"])
        out["avoid"] = _on(HEADS["avoid"][0], probs["avoid"])
        out["avoid"] = [a for a in out["avoid"] if a not in out["intent"]]  # "muốn ăn cay" cannot also avoid SPICY
        t_labels = HEADS["time_context"][0]
        t = t_labels[max(range(len(t_labels)), key=lambda i: probs["time_context"][i])]
        out["time_context"] = None if t == "NONE" else t
        if "VEGETARIAN" in out["intent"] and not {"VEGAN", "VEGETARIAN"} & set(out["dietary_preferences"]):
            out["dietary_preferences"].append("VEGETARIAN")
    has_constraint = bool(out["max_price"] or out["location"] or out["avoid"] or out["dietary_preferences"])
    out["response_type"] = derive_response_type(out["intent"], health, has_constraint)
    return out


class EcoBiteAssistant:
    def __init__(self, tokenizer, model):
        self.tok, self.model = tokenizer, model

    @classmethod
    def load(cls, model_dir: Path = C.MODEL_DIR) -> "EcoBiteAssistant":
        if not (model_dir / "heads.pt").exists():
            raise FileNotFoundError(
                f"No trained model in {model_dir}. Run: python training/train.py (see models/README.md)"
            )
        import torch
        from transformers import AutoModel, AutoTokenizer
        from common.model import MultiHeadClassifier

        tok = AutoTokenizer.from_pretrained(model_dir / "encoder")
        model = MultiHeadClassifier(C.BASE_MODEL, encoder=AutoModel.from_pretrained(model_dir / "encoder"))
        model.heads.load_state_dict(torch.load(model_dir / "heads.pt", map_location="cpu"))
        model.eval()
        return cls(tok, model)

    def raw_probs(self, texts: list[str]) -> list[dict[str, list[float]]]:
        import torch

        norm = [unicodedata.normalize("NFC", t) for t in texts]
        enc = self.tok(norm, padding=True, truncation=True, max_length=C.MAX_LENGTH, return_tensors="pt")
        with torch.no_grad():
            logits = self.model(**enc)
        out = []
        for i in range(len(texts)):
            row = {}
            for head, (_, kind) in HEADS.items():
                z = logits[head][i]
                row[head] = (torch.sigmoid(z) if kind == "multi" else torch.softmax(z, -1)).tolist()
            out.append(row)
        return out

    def predict_many(self, texts: list[str], batch_size: int = 32) -> list[dict]:
        results = []
        for i in range(0, len(texts), batch_size):
            chunk = texts[i:i + batch_size]
            results += [build_output(t, p) for t, p in zip(chunk, self.raw_probs(chunk))]
        return results

    def predict(self, text: str) -> dict:
        return self.predict_many([text])[0]


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    bot = EcoBiteAssistant.load()
    if len(sys.argv) > 1:
        print(json.dumps(bot.predict(" ".join(sys.argv[1:])), ensure_ascii=False, indent=2))
    else:
        while (line := input("> ").strip()):
            print(json.dumps(bot.predict(line), ensure_ascii=False, indent=2))
