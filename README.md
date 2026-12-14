# Defold MCP

A production-quality [Model Context Protocol (MCP)](https://modelcontextprotocol.io/) server that gives AI coding agents comprehensive control over a local Defold game-development project.

## What it does

Defold MCP exposes Defold projects through structured MCP tools so an AI agent can:

- Inspect project structure, settings, and resources
- Read, write, and patch Lua scripts and Defold text resources
- Search across the project
- Analyze Lua scripts and resource dependencies
- Modify collections, game objects, GUI files, and input bindings
- Validate Lua syntax and resource references
- Build with Bob, run the game directly in dmengine, inspect Lua errors and capture the game window
- Click, press keys, drag and replay short scenarios in a focused Linux game window
- Parse build errors and diagnostics

## Requirements

- Node.js 20+
- A Defold project with a `game.project` file
- (Optional) Defold with matching `packages/bob.jar`, plus `java` and `jar` on `PATH` for build/run
- (Optional) Linux X11/XWayland, `xprop` and ImageMagick `import` for screenshots
- (Optional) For game input: Node 20.3+, local X11/XWayland with X-Resource 1.2, `xprop`, and `python3` with `python-xlib` (Debian/Ubuntu: `python3-xlib`). Keep `scripts/x11_play.py` alongside the `dist/` directory in the installation.

## Installation

```bash
npm install
npm run build
```

## Running the MCP

```bash
node /path/to/defold-mcp/dist/index.js
```

Without a fixed project, the server looks for the nearest `game.project` in each local MCP workspace root and its parents. If none match, it tries the server's working directory and its parents. It never scans subdirectories. Discovery runs on each project request, so workspace changes are picked up automatically.

If no project or several different projects match, the server stays available but won't guess where to read or write. Call `defold_set_project` with `{"path":"/path/to/game"}` (or the `game.project` file) to select a project for this session. Use `{"path":"auto"}` to resume discovery. Check the active path with `defold_get_project`.

To **pin** a single project and disable switching, use `--project <path>` (highest priority) or set the environment variable:

```bash
set DEFOLD_PROJECT_ROOT=C:\Path\To\Your\Defold\Game
set DEFOLD_MCP_LOG_LEVEL=info
node dist/index.js
```

## CLI options

```
defold-mcp [options]

Options:
  --project <path>      Pin a single Defold project (optional)
  --defold-path <path>  Path to the Defold installation/CLI
  --log-level <level>   debug | info | warn | error (default: info)
  --help, -h            Show help
  --version, -v         Show version
```

## MCP client configuration

### Claude Code / generic stdio

```json
{
  "mcpServers": {
    "defold": {
      "command": "node",
      "args": [
        "C:\\Path\\To\\defold-mcp\\dist\\index.js"
      ]
    }
  }
}
```

### Cursor

Add a new MCP server in Cursor settings pointing to:

- Command: `node`
- Args: `C:\Path\To\defold-mcp\dist\index.js`

### VS Code

Use an MCP extension and configure a stdio server with the command above.

## Security model

- In auto mode, a trusted client can select any accessible directory containing a regular `game.project` file, including outside MCP roots. For single-project access use `--project` or `DEFOLD_PROJECT_ROOT`.
- All paths are resolved and validated against the project root.
- Path traversal, absolute paths outside the project, and symlink escapes are rejected.
- Destructive operations (`delete_file`, `remove_game_object`, etc.) require `confirm: true`.
- No arbitrary shell commands are exposed.
- Only processes started by `defold_run` can be stopped via `defold_stop`.

## Available tools

### Session

- `defold_set_project` — switch projects without restarting (not available in pinned mode)

### Read-only

- `defold_get_project` — project info and Defold detection
- `defold_list_files` — list project files and directories
- `defold_read_file` — read a text file
- `defold_search` — search project text files
- `defold_analyze_lua` — analyze a Lua script
- `defold_read_collection` — read a collection structurally
- `defold_dependencies` — direct/reverse dependencies of a resource
- `defold_project_context` — compact AI-friendly project summary
- `defold_analyze_project` — project-wide analysis and issues
- `defold_get_input_bindings` — read input bindings
- `defold_get_build_errors` — parse build output
- `defold_git_status` — read-only Git status

### Write

- `defold_write_file`
- `defold_create_file`
- `defold_apply_patch`
- `defold_create_collection`
- `defold_add_game_object_to_collection`
- `defold_create_gui`
- `defold_create_gui_node`
- `defold_add_input_binding`

### Dangerous (require `confirm: true`)

- `defold_delete_file`
- `defold_remove_game_object_from_collection`

### Build / run

- `defold_build` — defaults to Bob's host platform; pass a target such as `x86_64-linux` or `js-web` for cross-builds
- `defold_run` — build for the host and launch dmengine directly; `build: false` reuses an existing host build
- `defold_screenshot` — return the game's X11 window as an MCP PNG image
- `defold_stop`
- `defold_list_processes`
- `defold_get_process_output` — inspect stdout/stderr, Lua diagnostics and exit status, even after stopping

### Automated playtesting

Use the `processId` from `defold_run` in this session. Wait for the window to finish opening and check `defold_screenshot` first. Coordinates are integer pixels in the game content, `(0, 0)` at the top left, not Lua world coordinates. Recheck after resizing.

- `defold_click` — left-click at `x`, `y`.
- `defold_key` — tap `key` (60 ms by default) or hold for `durationMs`. Names: `A`–`Z`, `0`–`9`, `F1`–`F12`, `LEFT`, `RIGHT`, `UP`, `DOWN`, `SPACE`, `ENTER`, `ESCAPE`, `TAB`, `BACKSPACE`, `DELETE`, `HOME`, `END`, `PAGE_UP`, `PAGE_DOWN`.
- `defold_drag` — hold the left button from `from: {x, y}` to `to: {x, y}` over `durationMs`.
- `defold_play_sequence` — run 1–64 `click`, `key`, `drag` or `wait` steps in order. [Example request](ROADMAP.md#milestone-2--replay-a-scenario).

Durations are 1–10,000 ms, at most 30,000 ms total requested input (clicks count as 60 ms). Allow extra time for window lookup and a short gap after releases. Very short presses may fall between frames. The request timeout is 40 seconds including queue time. Results include `completedSteps` and `elapsedMs`; interrupted sequences also report `failedStepIndex` (zero-based) and `reason`. The server checks the entire sequence before starting and serializes requests per game.

**Mouse actions move the real pointer.** Keep the game focused, fully on-screen and unobstructed. The helper checks the X server's owner PID, focus and current geometry, moves the pointer relative to the game only, and sends key/button events directly to its window. It never activates a window or falls back to global key/button input. Focus loss, cancellation, game exit or timeout stops playback. XWayland compositors can disallow pointer movement or PID verification; input fails closed in that case.

## Development

```bash
npm run dev      # watch build
npm test         # run unit + integration tests
npm run lint     # ESLint
npm run format   # Prettier
```

## Tests

The test suite includes:

- Path security and traversal tests
- Project detection and `game.project` parsing
- Collection parsing
- Lua editing and patch tests
- File creation and deletion confirmation tests
- Build command and error parsing tests
- Dependency analysis tests
- Optional integration tests that skip if Defold is not installed

## Windows notes

- Paths with spaces and backslashes are supported.
- Use Node's cross-platform APIs internally; no bash required.
- Configure `--defold-path` or `DEFOLD_PATH` if Defold is not on PATH.

## Known limitations

- Running uses the stock desktop engine in `bob.jar`, not a custom engine with native extensions. It requires a desktop display. Only launch trusted projects; game scripts execute locally.
- Lua analysis is lightweight regex-based; it is not a full AST parser.
- Some advanced Defold features (e.g., complex component properties) may require manual editing.

## Debug loop: build → run → inspect

To know whether a change actually works, the AI should follow this loop instead of guessing:

1. `defold_build` — build the project.
2. `defold_get_build_errors` — extract errors, warnings, and file/line info.
3. `defold_read_file` — inspect the offending files.
4. `defold_apply_patch` — make a focused fix.
5. `defold_validate` — validate Lua syntax and resource references.
6. `defold_run` — build and start the game. Pass `{"build":false}` only when reusing a current host build. Note `data.processId`.
7. `defold_get_process_output` — use that `processId` to check diagnostics and stack traces. A running engine can still have Lua errors.
8. `defold_screenshot` — pass the same `processId` to inspect the rendered game on Linux.
9. `defold_stop` — stop that process before rebuilding.

## Final acceptance test

`npm test` exercises discovery and switching via an in-memory MCP client. To include a real build, set `DEFOLD_PATH` to the editor executable, install `bob.jar` in the adjacent `packages/` directory and put a compatible Java runtime on `PATH` (e.g. Defold's bundled JDK 25 for 1.14.2). The integration test builds a temporary copy of `tests/fixtures/sample-project` and checks `build/default/game.projectc`.

On a Linux desktop with the screenshot dependencies, `DEFOLD_RUNTIME_TEST=1 npm test` also opens a real game window, verifies a delayed Lua error, captures a PNG, and checks process shutdown and retained output.

For the [playtest scene](tests/fixtures/play-project), also install ImageMagick `convert` and run `DEFOLD_PLAY_TEST=1 npm test -- tests/integration/play.test.ts` with the same Defold setup. This **moves the pointer and changes focus**. Leave the desktop idle. To run both window tests together use `DEFOLD_RUNTIME_TEST=1 DEFOLD_PLAY_TEST=1 npm test -- --no-file-parallelism` so the games do not compete for focus.

## Recommended next features

- Full game object/component modification tools
- Sprite/atlas/tilesource creation helpers
- Deeper message flow analysis (`defold_find_messages`)
- Project indexing and caching for large projects
- HTTP/SSE transport support

## Author

- GitHub: [zrnge/defold-mcp](https://github.com/zrnge/defold-mcp)
- Website: [zrnge.github.io](https://zrnge.github.io)

## License

MIT
