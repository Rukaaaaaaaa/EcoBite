# inference

`predict.py` turns a Vietnamese message into the structured result. It does NOT pick a Mystery Bag.

```
python inference/predict.py "Tôi muốn ăn cay nhưng bị đau dạ dày"
```
Needs a trained model in `models/ecobite-intent-v0/` (see `models/README.md`).
`build_output()` holds the post-processing rules and works without torch (unit-tested).
