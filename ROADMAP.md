# Roadmap: automated playtesting

**Status: implemented and tested on Linux X11.** Both milestones use the same session-scoped input queue and window checks. XWayland requires a compositor that permits game-relative pointer motion and exposes local X-Resource client PIDs. See [README.md](README.md#automated-playtesting) for dependencies and limits.

## Milestone 1 — Control the game window

On Linux X11/XWayland, use the same game-window lookup as `defold_screenshot`. Every tool requires the `processId` returned by `defold_run`.

- [x] `defold_click` — click a point in the game window. Start with the left mouse button.
- [x] `defold_key` — tap a named key or hold it for `durationMs`, then release it.
- [x] `defold_drag` — press at the start point, move to the end point over `durationMs`, then release.

Use pixel coordinates relative to the game content, with `(0, 0)` at the top left of the screenshot. Reject out-of-bounds points. If the window moves or resizes, resolve its current geometry before sending input.

## Milestone 2 — Replay a scenario

- [x] `defold_play_sequence` — execute an ordered list of `click`, `key`, `drag`, and `wait` steps against one game. Reuse the individual tools' validation and input handling.
- [x] Validate the full sequence before starting. Limit step count and total duration. Report completed steps, elapsed time, and the failed step index and reason if interrupted.

Example `defold_play_sequence` request for an 800 × 600 game window:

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

`DEFOLD_PLAY_TEST=1 npm test -- tests/integration/play.test.ts` launches `tests/fixtures/play-project` twice through `defold_run`. The test scales the scenario above to the actual screenshot dimensions, checks initial and final pixels against the Lua log (`player=240 block=320,200` in scene units), then stops the game. Lua uses bottom-left coordinates, so `y=200` corresponds to screenshot `y=400` at 800 × 600.

The tests cover unknown and closed PIDs, invalid later steps, concurrent requests, cancellation during a key hold, and focus loss during a drag. A second X11 client checks that it receives no button or key events and no physical button remains down.
