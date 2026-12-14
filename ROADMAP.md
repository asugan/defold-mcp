# Roadmap: automated playtesting

**Status: planned.** Defold MCP can already build and run a game, capture its window, and report Lua errors. The next step is to let an agent play a short, repeatable scenario and check what changed.

## Milestone 1 — Control the game window

Start with Linux X11/XWayland, using the same game-window lookup as `defold_screenshot`. Every tool requires the `processId` returned by `defold_run`.

- [ ] `defold_click` — click a point in the game window. Start with the left mouse button.
- [ ] `defold_key` — tap a named key or hold it for `durationMs`, then release it.
- [ ] `defold_drag` — press at the start point, move to the end point over `durationMs`, then release.

Use pixel coordinates relative to the game content, with `(0, 0)` at the top left of the screenshot. Reject out-of-bounds points. If the window moves or resizes, resolve its current geometry before sending input.

## Milestone 2 — Replay a scenario

- [ ] `defold_play_sequence` — execute an ordered list of `click`, `key`, `drag`, and `wait` steps against one game. Reuse the individual tools' validation and input handling.
- [ ] Validate the full sequence before starting. Limit step count and total duration. Report completed steps, elapsed time, and the failed step index and reason if interrupted.

Example proposed request for an 800 × 600 game window:

```json
{
  "processId": 12345,
  "steps": [
    { "type": "click", "x": 400, "y": 300 },
    { "type": "wait", "durationMs": 250 },
    { "type": "key", "key": "RIGHT", "durationMs": 500 },
    { "type": "drag", "from": { "x": 120, "y": 400 }, "to": { "x": 320, "y": 400 }, "durationMs": 350 }
  ]
}
```

## Input boundaries

- Only target a live game started by the current MCP session. Never accept arbitrary window IDs or fall back to desktop-wide input.
- Refuse input if the game cannot be targeted safely. Stop on focus loss, game exit, cancellation, or timeout. Release held keys and buttons on every exit path.
- Serialize actions for each game so concurrent requests cannot interleave a drag or key hold.

## Acceptance test

Use a small test scene with a Start button, a movable character, and a draggable object. Launch it with `defold_run`, capture the initial frame, replay the scenario, and capture the result. Check the final positions against the scene's Lua logs using `defold_get_process_output`, then stop the game. Repeat from a fresh launch and verify the same outcome.

Also verify that an unknown PID, a closed game, and a mid-drag focus change cannot send input to another application or leave a button held down.
