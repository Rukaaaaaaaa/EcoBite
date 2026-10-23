"""Lower-memory inference for the exported v0.4 classifier; same post-processing rules."""
import unicodedata
from pathlib import Path

import numpy as np
import onnxruntime as ort
from transformers import AutoTokenizer

from common.labels import HEADS
from predict import build_output


class OnnxUnderstander:
    def __init__(self, model_dir: Path, model_filename: str = 'model.onnx', optimize: bool = False):
        self.tokenizer = AutoTokenizer.from_pretrained(model_dir / 'tokenizer', local_files_only=True)
        options = ort.SessionOptions()
        options.intra_op_num_threads = 1
        options.inter_op_num_threads = 1
        options.enable_cpu_mem_arena = False
        options.enable_mem_pattern = False
        # Consume/release expanded weights near their operators. Default ordering
        # expands independent Cast nodes early, spiking beyond a 512 MiB instance.
        options.execution_order = ort.ExecutionOrder.PRIORITY_BASED
        # Constant folding would expand compressed weights back to FP32 in memory.
        options.graph_optimization_level = (ort.GraphOptimizationLevel.ORT_ENABLE_EXTENDED
            if optimize else ort.GraphOptimizationLevel.ORT_DISABLE_ALL)
        options.add_session_config_entry('session.disable_prepacking', '1')
        self.session = ort.InferenceSession(str(model_dir / model_filename), options,
                                           providers=['CPUExecutionProvider'])
        self.names = [o.name for o in self.session.get_outputs()]
        if self.names != list(HEADS):
            raise ValueError('Exported classifier heads do not match this version of the inference rules')

    def raw_probs(self, texts: list[str]) -> list[dict]:
        result = []
        for text in texts:
            encoded = self.tokenizer(unicodedata.normalize('NFC', text), padding='max_length',
                                     truncation=True, max_length=64, return_tensors='np')
            values = self.session.run(None, {n: np.asarray(encoded[n], dtype=np.int64)
                                            for n in ('input_ids', 'attention_mask')})
            row = {}
            for name, logits in zip(self.names, values):
                z = logits[0].astype(np.float64)
                if HEADS[name][1] == 'multi':
                    exp = np.exp(-np.abs(z))
                    probs = np.where(z >= 0, 1 / (1 + exp), exp / (1 + exp))
                else:
                    exp = np.exp(z - z.max())
                    probs = exp / exp.sum()
                row[name] = probs.tolist()
            result.append(row)
        return result

    def predict(self, text: str) -> dict:
        return build_output(text, self.raw_probs([text])[0])
