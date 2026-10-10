"""Fine-tune the Vietnamese encoder on Dataset V0.

    python training/train.py                 # full run (validates the dataset first)
    python training/train.py --epochs 1      # quick smoke run

Pipeline: dataset/processed/{train,validation,test}.jsonl -> tokenise -> fine-tune with early stopping on the
validation split -> save to models/ecobite-intent-v0/. The test split is NOT touched here; use evaluate.py.
"""

import argparse
import copy
import json
import os
import random
import subprocess
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(ROOT / "training"))

import config as C  # noqa: E402
from common.labels import HEADS  # noqa: E402


DATA_DIR = C.PROCESSED_DIR


def read_jsonl(name: str) -> list[dict]:
    return [json.loads(l) for l in (DATA_DIR / f"{name}.jsonl").read_text(encoding="utf8").splitlines() if l.strip()]


def targets(rec: dict) -> dict[str, list]:
    """Gold label vectors per head."""
    fields = {
        "intent": rec["intent"], "meal_type": rec["meal_type"], "dietary_preferences": rec["dietary_preferences"],
        "avoid": rec["avoid"], "health_context": rec["health_context"], "safety_flags": rec["safety_flags"],
    }
    out = {}
    for head, (labels, kind) in HEADS.items():
        if head == "time_context":
            out[head] = labels.index(rec["time_context"] or "NONE")
        else:
            out[head] = [1.0 if l in fields[head] else 0.0 for l in labels]
    return out


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--epochs", type=int, default=C.EPOCHS)
    ap.add_argument("--data-dir", type=Path, default=C.PROCESSED_DIR, help="folder with train.jsonl and validation.jsonl (default: dataset/processed = v0.1)")
    ap.add_argument("--model-dir", type=Path, default=C.MODEL_DIR, help="where the model is saved (default: models/ecobite-intent-v0; never overwritten unless you pass it)")
    ap.add_argument("--patience", type=int, default=C.PATIENCE)
    ap.add_argument("--seed", type=int, default=C.SEED)
    ap.add_argument("--threads", type=int, default=0, help="torch CPU threads (0 = library default)")
    ap.add_argument("--version", default="v0", help="label stored in meta.json")
    ap.add_argument("--skip-validation", action="store_true")
    args = ap.parse_args()
    global DATA_DIR
    DATA_DIR = args.data_dir
    custom = args.data_dir != C.PROCESSED_DIR
    if custom and args.model_dir == C.MODEL_DIR and not os.environ.get("ECOBITE_MODEL_DIR"):
        print("Refusing to overwrite the default model with custom data: pass --model-dir.")
        return 2

    try:
        import torch
        from torch import nn
        from transformers import AutoTokenizer, get_linear_schedule_with_warmup
        from common.model import MultiHeadClassifier
    except ImportError as e:
        print(f"Training environment is not ready: {e}\nInstall with: pip install -r requirements.txt")
        return 2

    if not args.skip_validation and not custom:      # validate_dataset.py checks the v0.1 files; custom data has its own validators
        if subprocess.call([sys.executable, str(ROOT / "training" / "validate_dataset.py")], stdout=subprocess.DEVNULL):
            print("Dataset validation failed - fix the dataset first (see reports/dataset_validation.md).")
            return 1

    random.seed(args.seed)
    torch.manual_seed(args.seed)
    if args.threads:
        torch.set_num_threads(args.threads)
    train, val = read_jsonl("train"), read_jsonl("validation")
    print(f"train {len(train)} | validation {len(val)} | base model {C.BASE_MODEL}")
    try:
        tok = AutoTokenizer.from_pretrained(C.BASE_MODEL)
        model = MultiHeadClassifier(C.BASE_MODEL)
    except Exception as e:  # network / disk problems
        print(f"Training environment is not ready: could not load {C.BASE_MODEL}: {e}")
        return 2

    cache = {r["id"]: targets(r) for r in train + val}

    def batches(rows, shuffle):
        idx = list(range(len(rows)))
        if shuffle:
            random.shuffle(idx)
        for i in range(0, len(idx), C.BATCH_SIZE):
            chunk = [rows[j] for j in idx[i:i + C.BATCH_SIZE]]
            enc = tok([r["text"] for r in chunk], padding=True, truncation=True, max_length=C.MAX_LENGTH, return_tensors="pt")
            tg = {h: [cache[r["id"]][h] for r in chunk] for h in HEADS}
            tg = {h: torch.tensor(v, dtype=torch.long if HEADS[h][1] == "single" else torch.float) for h, v in tg.items()}
            yield enc, tg

    # positive-class weights for the multi-label heads (rare labels would otherwise be ignored)
    pos_weight = {}
    for h, (labels, kind) in HEADS.items():
        if kind == "multi":
            pos = torch.tensor([sum(cache[r["id"]][h][k] for r in train) for k in range(len(labels))]) + 1
            pos_weight[h] = ((len(train) - pos).clamp(min=1) / pos).sqrt().clamp(1, 8)
    head_w = {h: 2.0 if h == "intent" else 1.0 for h in HEADS}

    def loss_fn(logits, tg):
        total = 0.0
        for h, (labels, kind) in HEADS.items():
            if kind == "multi":
                total = total + head_w[h] * nn.functional.binary_cross_entropy_with_logits(logits[h], tg[h], pos_weight=pos_weight[h])
            else:
                total = total + head_w[h] * nn.functional.cross_entropy(logits[h], tg[h])
        return total

    enc_params = [p for n, p in model.named_parameters() if n.startswith("encoder.")]
    head_params = [p for n, p in model.named_parameters() if not n.startswith("encoder.")]
    opt = torch.optim.AdamW(
        [{"params": enc_params, "lr": C.LEARNING_RATE}, {"params": head_params, "lr": C.HEAD_LEARNING_RATE}],
        weight_decay=C.WEIGHT_DECAY,
    )
    steps = args.epochs * ((len(train) + C.BATCH_SIZE - 1) // C.BATCH_SIZE)
    sched = get_linear_schedule_with_warmup(opt, int(C.WARMUP_RATIO * steps), steps)

    def validation_score() -> tuple[float, float]:
        """Mean of intent micro-F1 and UNKNOWN F1 on the validation split."""
        model.eval()
        tp = fp = fn = 0
        utp = ufp = ufn = 0
        ui = HEADS["intent"][0].index("UNKNOWN")
        with torch.no_grad():
            for enc, tg in batches(val, False):
                pred = torch.sigmoid(model(**enc)["intent"]) >= C.LABEL_THRESHOLD
                gold = tg["intent"] > 0.5
                tp += int((pred & gold).sum()); fp += int((pred & ~gold).sum()); fn += int((~pred & gold).sum())
                utp += int((pred[:, ui] & gold[:, ui]).sum()); ufp += int((pred[:, ui] & ~gold[:, ui]).sum()); ufn += int((~pred[:, ui] & gold[:, ui]).sum())
        f1 = lambda a, b, c: 2 * a / max(2 * a + b + c, 1)
        return (f1(tp, fp, fn) + f1(utp, ufp, ufn)) / 2, f1(tp, fp, fn)

    best, best_state, bad = -1.0, None, 0
    history = []
    t0 = time.time()
    for epoch in range(1, args.epochs + 1):
        model.train()
        running = 0.0
        for enc, tg in batches(train, True):
            opt.zero_grad()
            loss = loss_fn(model(**enc), tg)
            loss.backward()
            nn.utils.clip_grad_norm_(model.parameters(), 1.0)
            opt.step(); sched.step()
            running += loss.item()
        score, micro = validation_score()
        print(f"epoch {epoch:>2}/{args.epochs}  train_loss {running:.3f}  val_score {score:.4f} (intent micro-F1 {micro:.4f})  [{time.time() - t0:.0f}s]")
        history.append({"epoch": epoch, "train_loss": round(running, 4), "val_score": round(score, 4), "val_intent_micro_f1": round(micro, 4), "seconds": round(time.time() - t0)})
        if score > best:
            best, best_state, bad = score, copy.deepcopy(model.state_dict()), 0
        else:
            bad += 1
            if bad >= args.patience:
                print(f"early stop (no improvement for {args.patience} epochs)")
                break

    model.load_state_dict(best_state)
    md = args.model_dir
    md.mkdir(parents=True, exist_ok=True)
    model.encoder.save_pretrained(md / "encoder")
    tok.save_pretrained(md / "encoder")
    torch.save(model.heads.state_dict(), md / "heads.pt")
    import transformers
    meta = {
        "base_model": C.BASE_MODEL, "best_validation_score": round(best, 4), "epochs_requested": args.epochs,
        "train_size": len(train), "validation_size": len(val), "max_length": C.MAX_LENGTH, "seed": args.seed,
        "version": args.version, "dataset": str(args.data_dir.relative_to(ROOT)) if args.data_dir.is_relative_to(ROOT) else str(args.data_dir),
        "hyperparameters": {"batch_size": C.BATCH_SIZE, "learning_rate": C.LEARNING_RATE, "head_learning_rate": C.HEAD_LEARNING_RATE, "weight_decay": C.WEIGHT_DECAY, "warmup_ratio": C.WARMUP_RATIO, "patience": args.patience,
                            "label_threshold": C.LABEL_THRESHOLD, "unknown_threshold": C.UNKNOWN_THRESHOLD},
        "epochs_run": len(history), "best_epoch": max(history, key=lambda h: h["val_score"])["epoch"], "training_seconds": round(time.time() - t0), "history": history,
        "torch": torch.__version__, "transformers": transformers.__version__, "cpu_threads": torch.get_num_threads(),
        "heads": {h: labels for h, (labels, _) in HEADS.items()},
    }
    (md / "meta.json").write_text(json.dumps(meta, ensure_ascii=False, indent=1), encoding="utf8")
    print(f"saved model to {md}\nbest validation score {best:.4f} after {len(history)} epochs, {time.time() - t0:.0f}s. Now run: python training/evaluate.py")
    return 0


if __name__ == "__main__":
    sys.exit(main())
