Generate `STORYBOARD.md` — beat-by-beat creative direction.

You receive the brief, DESIGN.md, and SCRIPT.md. Break the runtime into 4–8 beats. Each beat is a self-contained shot with its own composition.

### Required structure — follow exactly

```
# Storyboard

- total_duration: 25s
- total_beats: 6

## Beat 1: <Title>
- start: 0s
- duration: 5s
- transition_out: <one-line description, or "cut">

### Copy
On-screen text for this beat (often a fragment of the script). Single short paragraph or bullets.

### Visual
2–4 sentences describing the still frame. What dominates the canvas, what is in the background, lighting, density.

### Motion
2–4 sentences on the animation. Be specific: which element enters how, with what easing, when it exits.

### Pinned assets
- captures/<host>/<path> — purpose
- captures/<host>/<path> — purpose

## Beat 2: <Title>
…
```

### Constraints
- The sum of beat durations must equal `total_duration`.
- Use only assets that actually exist in the captures (you will be given the asset list).
- Each beat reuses the design tokens from DESIGN.md — do not introduce new colors or typography.
- Transitions name a technique briefly: *cut*, *crossfade*, *wipe right*, *zoom-through*. The composition step expands these.
- Output ONLY the markdown — no preamble.
