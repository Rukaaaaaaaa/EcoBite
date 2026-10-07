"""Multi-head classifier on top of a pretrained encoder (needs torch + transformers)."""

import torch
from torch import nn
from transformers import AutoModel

from .labels import HEADS


class MultiHeadClassifier(nn.Module):
    """One shared encoder, one linear head per label group (see labels.HEADS)."""

    def __init__(self, base_model: str, encoder: nn.Module | None = None, dropout: float = 0.1):
        super().__init__()
        self.encoder = encoder if encoder is not None else AutoModel.from_pretrained(base_model)
        hidden = self.encoder.config.hidden_size
        self.norm = nn.LayerNorm(hidden)  # PhoBERT features are small in scale; normalising makes the heads learn fast
        self.dropout = nn.Dropout(dropout)
        self.heads = nn.ModuleDict({name: nn.Linear(hidden, len(labels)) for name, (labels, _) in HEADS.items()})

    def forward(self, input_ids, attention_mask) -> dict[str, torch.Tensor]:
        hidden = self.encoder(input_ids=input_ids, attention_mask=attention_mask).last_hidden_state
        mask = attention_mask.unsqueeze(-1).to(hidden.dtype)
        pooled = (hidden * mask).sum(1) / mask.sum(1).clamp(min=1)
        pooled = self.dropout(self.norm(pooled))
        return {name: head(pooled) for name, head in self.heads.items()}
