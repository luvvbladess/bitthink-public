"""Bound recovery by observed tool progress, independently of billing and cancellation."""
import hashlib
import json
import re
import time


class AgentProgress:
    def __init__(self, loops):
        self.checkpoint = loops - 1
        self.window = min(6, max(2, loops // 2))
        self.started = time.monotonic()
        self.seen = {}
        self.stalled = 0
        self.advanced = False
        self.recovered = False
        self.closing = False
        self.warned = False

    def observe(self, name, args, content):
        text = content.strip()
        if not text or re.match(r'(?i)❌|error\b|traceback|ошибка|none$|null$', text):
            return
        if text.startswith('{'):
            try:
                info = json.loads(text)
            except (ValueError, RecursionError):
                info = {}
            if (info.get('error') or info.get('same_as_tool_call') or info.get('ok') is False
                    or info.get('success') is False or info.get('passed') is False
                    or info.get('status') in ('error','failed','denied')
                    or info.get('exit_code') not in (0, '0', None)):
                return
        # Identical requests with changing timestamps should not buy more rounds.
        key = hashlib.sha256(json.dumps([name, args], sort_keys=True, default=str).encode()).digest()
        # A re-read after an edit or a second build can legitimately change.
        outputs = self.seen.setdefault(key, set())
        fingerprint = hashlib.sha256(text.encode()).digest()
        if len(outputs) < 3 and fingerprint not in outputs:
            outputs.add(fingerprint)
            self.advanced = True

    def next_step(self, index):
        if self.closing:
            return 'close'
        if index:
            self.stalled = 0 if self.advanced else self.stalled + 1
        self.advanced = False
        if self.stalled >= 4 or time.monotonic() - self.started >= 1800:
            self.closing = True
            return 'close'
        if self.stalled >= 2 and not self.warned:
            self.warned = True
            self.checkpoint = max(self.checkpoint, index + 2)
            return 'redirect'
        if index >= self.checkpoint:
            if self.seen and self.stalled < 2:
                self.checkpoint = index + self.window
                self.warned = False
                return 'extend'
            self.closing = True
            return 'close'
        return 'continue'
