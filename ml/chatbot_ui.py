"""Minimal tkinter UI to try and evaluate the EcoBite chatbot model.

Run:  python ml/chatbot_ui.py
    * Type a message -> bot reply, plus the model's intent / confidence / slots.
    * "Chạy bộ test" -> metrics on the held-out dataset + hand-written cases.
The model itself lives in ml/chatbot_model.py.
"""

import tkinter as tk
from tkinter import scrolledtext

from chatbot_model import ChatbotModel, evaluate, format_report, load_or_train

model: ChatbotModel = load_or_train()

root = tk.Tk()
root.title("EcoBite chatbot – kiểm thử model")
root.geometry("640x560")

log = scrolledtext.ScrolledText(root, wrap="word", state="disabled", font=("Segoe UI", 11))
log.pack(fill="both", expand=True, padx=8, pady=8)
log.tag_config("user", foreground="#1a56db")
log.tag_config("bot", foreground="#111111")
log.tag_config("debug", foreground="#888888", font=("Consolas", 9))
log.tag_config("off", foreground="#c0392b")


def write(text: str, tag: str) -> None:
    log.config(state="normal")
    log.insert("end", text + "\n", tag)
    log.config(state="disabled")
    log.see("end")


def send(_event=None) -> None:
    text = entry.get().strip()
    if not text:
        return
    entry.delete(0, "end")
    r = model.reply(text)
    write(f"Bạn: {text}", "user")
    write(f"Bot: {r['reply']}", "off" if r["intent"] == "off_topic" else "bot")
    slots = {k: [f"{v} {p}" for v, p in vs] for k, vs in r["slots"].items()}
    write(f"   intent={r['intent']} ({r['confidence']})  slots={slots}\n", "debug")


def run_tests() -> None:
    write("Đang chạy bộ test...", "debug")
    root.update_idletasks()
    write(format_report(evaluate(model)) + "\n", "debug")


bar = tk.Frame(root)
bar.pack(fill="x", padx=8, pady=(0, 8))
entry = tk.Entry(bar, font=("Segoe UI", 11))
entry.pack(side="left", fill="x", expand=True)
entry.bind("<Return>", send)
entry.focus()
tk.Button(bar, text="Gửi", command=send).pack(side="left", padx=4)
tk.Button(bar, text="Chạy bộ test", command=run_tests).pack(side="left")

write("Thử: 'gợi ý món chay giá rẻ', 'mystery bag là gì', 'thời tiết hôm nay thế nào'.\n", "debug")
root.mainloop()
