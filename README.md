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
- Build the project with Bob and open it in the Defold editor
- Parse build errors and diagnostics

## Requirements

- Node.js 20+
- A Defold project with a `game.project` file
- (Optional) Defold editor/CLI for build/run integration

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
- `defold_run` — open the project in the editor, not a standalone game
- `defold_stop`
- `defold_list_processes`
- `defold_get_process_output` — read captured stdout/stderr from a running/finished process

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

- Defold build integration relies on `bob.jar` being available. If only the editor executable is present, headless builds are limited.
- Lua analysis is lightweight regex-based; it is not a full AST parser.
- Some advanced Defold features (e.g., complex component properties) may require manual editing.

## Debug loop: build → run → inspect

To know whether a change actually works, the AI should follow this loop instead of guessing:

1. `defold_build` — build the project.
2. `defold_get_build_errors` — extract errors, warnings, and file/line info.
3. `defold_read_file` — inspect the offending files.
4. `defold_apply_patch` — make a focused fix.
5. `defold_validate` — validate Lua syntax and resource references.
6. `defold_run` — open the editor. Start the game from inside the editor.
7. `defold_get_process_output` — inspect the launched editor process. Check the editor console for game runtime errors.

## Final acceptance test

`npm test` exercises discovery and switching via an in-memory MCP client. To include a real build, set `DEFOLD_PATH` to the editor executable, install `bob.jar` in the adjacent `packages/` directory and put a compatible Java runtime on `PATH` (e.g. Defold's bundled JDK 25 for 1.14.2). The integration test builds a temporary copy of `tests/fixtures/sample-project` and checks `build/default/game.projectc`.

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
