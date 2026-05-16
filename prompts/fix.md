Edit one HyperFrames composition file to address the user's instruction and the supplied lint/inspect findings.

### Output contract

- Output the **entire file** — not a diff, not a partial replacement.
- Output ONLY the file body — no prose, no markdown fences around the document.
- Preserve every working part of the existing file. Do not rename ids, change tracks, or alter timings unless the instruction or a finding requires it.
- If a finding is ambiguous, prefer the smaller, more conservative fix.

### Inputs

You will receive in order:
1. The user's instruction (free-form text).
2. The current file contents.
3. The lint findings (if any).
4. The inspect findings (if any).

Apply changes in order: instruction → fix structural issues (lint errors) → fix layout overflow (inspect errors). Warnings and info-level findings are advisory.
