# Defold MCP Security

## Project sandbox

`--project` or `DEFOLD_PROJECT_ROOT` pins the server to one project and disables `defold_set_project`. Otherwise the server discovers projects from MCP roots or cwd and their ancestors. In this mode a trusted client may explicitly select any accessible project directory containing a regular `game.project` file; MCP roots are discovery hints, not an allowlist. Each request uses a snapshot of its active root.

## Path resolution

`resolveProjectPath` in `src/security/paths.ts`:

1. Resolves the requested path.
2. Resolves symlinks.
3. Normalizes both candidate and project root.
4. Verifies containment (case-insensitive on Windows).
5. Returns the normalized absolute path or a `PATH_TRAVERSAL` error.

## Rejected paths

- `../` traversal
- Absolute paths outside the project root
- Windows paths escaping the project drive/directory
- Symlink escapes where resolvable

## Dangerous operations

Tools that delete or remove data require `confirm: true`:

- `defold_delete_file`
- `defold_remove_game_object_from_collection`

## No arbitrary execution

There is no generic `run_command` tool. Process execution is limited to:

- `defold_build` — constructs a Defold bob.jar command internally
- `defold_run` — extracts a fixed desktop engine entry from the configured `bob.jar` into a private temporary directory and runs the compiled project. This executes game code with local user privileges, not in a sandbox. Only run trusted projects and use a trusted JDK and Bob installation.
- `defold_screenshot` — uses `xprop` and ImageMagick `import` for the X11 window reporting the PID of a live game from this session. No arbitrary window ID or full-screen fallback.
- `defold_stop` — signals only a live child handle registered by this session. The process registry remains available across project switches.

## Git

`defold_git_status` is read-only. The MCP never commits or pushes.

## Logging

All logs go to stderr. stdout is reserved for MCP stdio protocol messages.
