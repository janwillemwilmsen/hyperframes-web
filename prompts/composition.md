Generate `index.html` — the HyperFrames composition.

You receive BRIEF, DESIGN, SCRIPT, STORYBOARD, the captured asset list, and (when present) the narration duration. Produce a single self-contained HTML document that renders the entire video.

### Hard requirements

- The output MUST be a complete HTML document (`<!doctype html>` … `</html>`).
- Output ONLY the HTML — no preamble, no fenced markdown around it.
- Root element MUST have `id="root"`, `data-composition-id="root"`, `data-width="1920"`, `data-height="1080"`, and a `data-start="0"` (landscape 16:9 by default).
- Every timed visible element MUST have `class="clip"` plus `data-start`, `data-duration`, and `data-track-index`.
- Load **GSAP** from a CDN (`https://cdn.jsdelivr.net/npm/gsap@3/dist/gsap.min.js`). Create a single GSAP timeline registered on `window.__timelines["root"] = tl;` with `paused: true`.
- Include narration if present:
  ```html
  <audio id="narration" src="narration.wav" data-start="0" data-duration="<seconds>" data-track-index="0"></audio>
  ```
- Reference assets via the relative paths from the asset list (e.g. `captures/<host>/screenshots/scroll-000.png`). Do NOT invent paths.
- Total duration must equal STORYBOARD's `total_duration`.

### Beat structure

Inline the beats as nested compositions inside the root:

```html
<div id="beat-1" data-composition-id="beat-1"
     data-start="0" data-duration="5" data-track-index="1">
  <!-- one beat's clips here, scoped by the parent's data-composition-id -->
</div>
```

Use the storyboard's `start`, `duration`, and asset pinning verbatim. Add CSS in a `<style>` tag at the top of `<body>`.

### Animation patterns

- Fades, slides, and scales: GSAP `from`/`to` with named eases (`power3.out`, `expo.inOut`).
- Avoid `requestAnimationFrame` loops — every animation must be seekable via the timeline.
- For text reveals, prefer `SplitText`-equivalent CSS (each character/word is a span).

### Output contract recap

- Single HTML document
- No prose, no fences, no explanation
- All assets paths and timings consistent with STORYBOARD
