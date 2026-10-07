# dataset/raw

- `source/*.txt` — the hand-written Dataset V0, the ONLY file you edit to change the data.
  One example per line: `text || INTENT[,INTENT] || key=value;key=value`
  (keys: `price loc meal diet avoid health time safety resp`; lines starting with `#` are comments).
- No external / downloaded dataset is used. Every sentence was written for EcoBite.

After editing run `python dataset/build_dataset.py` then `python training/validate_dataset.py`.
