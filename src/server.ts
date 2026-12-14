import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
  ListResourcesRequestSchema,
  ReadResourceRequestSchema,
  ListPromptsRequestSchema,
  GetPromptRequestSchema,
} from '@modelcontextprotocol/sdk/types.js';
import type { McpResult, ServerConfig } from './types/index.js';
import { GameProcesses } from './defold/process.js';
import { ProjectSession } from './project-session.js';
import { logger } from './utils/logger.js';
import { configureLogger } from './utils/logger.js';
import {
  ListFilesSchema,
  ReadFileSchema,
  WriteFileSchema,
  CreateFileSchema,
  DeleteFileSchema,
  SearchSchema,
  ApplyPatchSchema,
  defoldListFiles,
  defoldReadFile,
  defoldWriteFile,
  defoldCreateFile,
  defoldDeleteFile,
  defoldSearch,
  defoldApplyPatch,
} from './tools/filesystem.js';
import { defoldGetProject, SetProjectSchema } from './tools/project.js';
import {
  AnalyzeLuaSchema,
  ValidateSchema,
  DependenciesSchema,
  defoldAnalyzeLua,
  defoldValidate,
  defoldDependencies,
  defoldProjectContext,
  defoldAnalyzeProject,
} from './tools/analysis.js';
import { BuildSchema, GetBuildErrorsSchema, defoldBuild, defoldGetBuildErrors } from './tools/build.js';
import {
  ReadCollectionSchema,
  CreateCollectionSchema,
  AddGameObjectSchema,
  RemoveGameObjectSchema,
  defoldReadCollection,
  defoldCreateCollection,
  defoldAddGameObjectToCollection,
  defoldRemoveGameObjectFromCollection,
} from './tools/collections.js';
import { CreateGuiSchema, CreateGuiNodeSchema, defoldCreateGui, defoldCreateGuiNode } from './tools/gui.js';
import { GetInputBindingsSchema, AddInputBindingSchema, defoldGetInputBindings, defoldAddInputBinding } from './tools/input.js';
import {
  RunSchema,
  ProcessSchema,
  ListProcessesSchema,
  defoldRun,
  defoldStop,
  defoldGetProcessOutput,
  defoldListProcesses,
} from './tools/run.js';
import { GitStatusSchema, defoldGitStatus } from './tools/git.js';
import { defoldPlay, playTools } from './tools/play.js';

function textResult(result: McpResult) {
  return { content: [{ type: 'text' as const, text: JSON.stringify(result) }], isError: !result.success };
}

export function createServer(settings: ServerConfig): Server {
  configureLogger(settings.logLevel);

  const server = new Server(
    { name: 'defold-mcp', version: '0.1.0' },
    { capabilities: { tools: {}, resources: {}, prompts: {} } },
  );

  const games = new GameProcesses();
  server.onclose = () => games.close();

  // Request roots only after initialization and only when using auto-discovery.
  const session = new ProjectSession(settings, async () => {
    if (!server.getClientCapabilities()?.roots) return [];
    return (await server.listRoots({}, { timeout: 3000 })).roots;
  });

  server.setRequestHandler(ListToolsRequestSchema, () => {
    return {
      tools: [
        {
          name: 'defold_get_project',
          description: 'Get the active Defold project path, settings and files.',
          inputSchema: { type: 'object', properties: {}, required: [] },
        },
        ...(settings.projectRoot ? [] : [
          {
            name: 'defold_set_project',
            description: 'Select a Defold project for this session, or use path "auto" for MCP roots/cwd discovery.',
            inputSchema: zodToJsonSchema(SetProjectSchema),
          },
        ]),
        {
          name: 'defold_list_files',
          description: 'List files and directories in the project.',
          inputSchema: zodToJsonSchema(ListFilesSchema),
        },
        {
          name: 'defold_read_file',
          description: 'Read a text file from the project.',
          inputSchema: zodToJsonSchema(ReadFileSchema),
        },
        {
          name: 'defold_write_file',
          description: 'Write a file in the project. Optionally creates a backup.',
          inputSchema: zodToJsonSchema(WriteFileSchema),
        },
        {
          name: 'defold_create_file',
          description: 'Create a new file in the project.',
          inputSchema: zodToJsonSchema(CreateFileSchema),
        },
        {
          name: 'defold_delete_file',
          description: 'Delete a file or directory. Requires confirm: true.',
          inputSchema: zodToJsonSchema(DeleteFileSchema),
        },
        {
          name: 'defold_search',
          description: 'Search project text files for a query.',
          inputSchema: zodToJsonSchema(SearchSchema),
        },
        {
          name: 'defold_apply_patch',
          description: 'Apply a focused patch to a text file.',
          inputSchema: zodToJsonSchema(ApplyPatchSchema),
        },
        {
          name: 'defold_analyze_lua',
          description: 'Analyze a Lua/Defold script.',
          inputSchema: zodToJsonSchema(AnalyzeLuaSchema),
        },
        {
          name: 'defold_validate',
          description: 'Validate Lua syntax and resource references.',
          inputSchema: zodToJsonSchema(ValidateSchema),
        },
        {
          name: 'defold_dependencies',
          description: 'Get direct and reverse dependencies of a resource.',
          inputSchema: zodToJsonSchema(DependenciesSchema),
        },
        {
          name: 'defold_project_context',
          description: 'Get a compact AI-friendly summary of the project.',
          inputSchema: { type: 'object', properties: {}, required: [] },
        },
        {
          name: 'defold_analyze_project',
          description: 'Analyze project structure and report issues.',
          inputSchema: { type: 'object', properties: {}, required: [] },
        },
        {
          name: 'defold_build',
          description: 'Build with Bob. Omit platform for the host or specify a Bob target such as x86_64-linux or js-web.',
          inputSchema: zodToJsonSchema(BuildSchema),
        },
        {
          name: 'defold_get_build_errors',
          description: 'Parse build output into structured diagnostics.',
          inputSchema: zodToJsonSchema(GetBuildErrorsSchema),
        },
        {
          name: 'defold_read_collection',
          description: 'Read a collection structurally.',
          inputSchema: zodToJsonSchema(ReadCollectionSchema),
        },
        {
          name: 'defold_create_collection',
          description: 'Create a new collection file.',
          inputSchema: zodToJsonSchema(CreateCollectionSchema),
        },
        {
          name: 'defold_add_game_object_to_collection',
          description: 'Add a game object to a collection.',
          inputSchema: zodToJsonSchema(AddGameObjectSchema),
        },
        {
          name: 'defold_remove_game_object_from_collection',
          description: 'Remove a game object from a collection. Requires confirm: true.',
          inputSchema: zodToJsonSchema(RemoveGameObjectSchema),
        },
        {
          name: 'defold_create_gui',
          description: 'Create a new GUI file.',
          inputSchema: zodToJsonSchema(CreateGuiSchema),
        },
        {
          name: 'defold_create_gui_node',
          description: 'Add a node to a GUI file.',
          inputSchema: zodToJsonSchema(CreateGuiNodeSchema),
        },
        {
          name: 'defold_get_input_bindings',
          description: 'Read input bindings.',
          inputSchema: zodToJsonSchema(GetInputBindingsSchema),
        },
        {
          name: 'defold_add_input_binding',
          description: 'Add an input binding.',
          inputSchema: zodToJsonSchema(AddInputBindingSchema),
        },
        {
          name: 'defold_run',
          description: 'Build and start the game directly with dmengine. Returns processId, startup logs and diagnostics.',
          inputSchema: zodToJsonSchema(RunSchema),
        },
        {
          name: 'defold_screenshot',
          description: 'Capture the game window as a PNG image by defold_run processId (Linux X11/XWayland).',
          inputSchema: zodToJsonSchema(ProcessSchema),
        },
        ...playTools,
        {
          name: 'defold_stop',
          description: 'Stop a process started by defold_run.',
          inputSchema: zodToJsonSchema(ProcessSchema),
        },
        {
          name: 'defold_list_processes',
          description: 'List processes started by this MCP.',
          inputSchema: zodToJsonSchema(ListProcessesSchema),
        },
        {
          name: 'defold_get_process_output',
          description: 'Get live or recent game logs, exit status, and Lua/engine diagnostics by processId.',
          inputSchema: zodToJsonSchema(ProcessSchema),
        },
        {
          name: 'defold_git_status',
          description: 'Read-only Git status for the project.',
          inputSchema: zodToJsonSchema(GitStatusSchema),
        },
      ],
    };
  });

  server.setRequestHandler(CallToolRequestSchema, async (request, { signal }) => {
    const { name, arguments: args } = request.params;
    logger.info('Tool call', { name, args });

    let result: McpResult;
    try {
      // Session processes remain manageable after a project switch or project removal.
      switch (name) {
        case 'defold_set_project': {
          const { path } = SetProjectSchema.parse(args);
          return textResult({ success: true, data: { path: await session.select(path) } });
        }
        case 'defold_click':
        case 'defold_key':
        case 'defold_drag':
        case 'defold_play_sequence':
          return textResult(await defoldPlay(games, name, args, signal));
        case 'defold_stop':
          return textResult(defoldStop(games, ProcessSchema.parse(args)));
        case 'defold_list_processes':
          return textResult(defoldListProcesses(games));
        case 'defold_get_process_output':
          return textResult(defoldGetProcessOutput(games, ProcessSchema.parse(args)));
        case 'defold_screenshot': {
          const png = await games.screenshot(ProcessSchema.parse(args).processId);
          return { content: [{ type: 'image', mimeType: 'image/png', data: png.toString('base64') }] };
        }
      }
      const config = await session.current();
      switch (name) {
        case 'defold_get_project':
          result = await defoldGetProject(config);
          break;
        case 'defold_list_files':
          result = await defoldListFiles(config, ListFilesSchema.parse(args));
          break;
        case 'defold_read_file':
          result = await defoldReadFile(config, ReadFileSchema.parse(args));
          break;
        case 'defold_write_file':
          result = await defoldWriteFile(config, WriteFileSchema.parse(args));
          break;
        case 'defold_create_file':
          result = await defoldCreateFile(config, CreateFileSchema.parse(args));
          break;
        case 'defold_delete_file':
          result = await defoldDeleteFile(config, DeleteFileSchema.parse(args));
          break;
        case 'defold_search':
          result = await defoldSearch(config, SearchSchema.parse(args));
          break;
        case 'defold_apply_patch':
          result = await defoldApplyPatch(config, ApplyPatchSchema.parse(args));
          break;
        case 'defold_analyze_lua':
          result = await defoldAnalyzeLua(config, AnalyzeLuaSchema.parse(args));
          break;
        case 'defold_validate':
          result = await defoldValidate(config, ValidateSchema.parse(args));
          break;
        case 'defold_dependencies':
          result = await defoldDependencies(config, DependenciesSchema.parse(args));
          break;
        case 'defold_project_context':
          result = await defoldProjectContext(config);
          break;
        case 'defold_analyze_project':
          result = await defoldAnalyzeProject(config);
          break;
        case 'defold_build':
          result = await defoldBuild(config, BuildSchema.parse(args));
          break;
        case 'defold_get_build_errors':
          result = defoldGetBuildErrors(config, GetBuildErrorsSchema.parse(args));
          break;
        case 'defold_read_collection':
          result = await defoldReadCollection(config, ReadCollectionSchema.parse(args));
          break;
        case 'defold_create_collection':
          result = await defoldCreateCollection(config, CreateCollectionSchema.parse(args));
          break;
        case 'defold_add_game_object_to_collection':
          result = await defoldAddGameObjectToCollection(config, AddGameObjectSchema.parse(args));
          break;
        case 'defold_remove_game_object_from_collection':
          result = await defoldRemoveGameObjectFromCollection(config, RemoveGameObjectSchema.parse(args));
          break;
        case 'defold_create_gui':
          result = await defoldCreateGui(config, CreateGuiSchema.parse(args));
          break;
        case 'defold_create_gui_node':
          result = await defoldCreateGuiNode(config, CreateGuiNodeSchema.parse(args));
          break;
        case 'defold_get_input_bindings':
          result = await defoldGetInputBindings(config);
          break;
        case 'defold_add_input_binding':
          result = await defoldAddInputBinding(config, AddInputBindingSchema.parse(args));
          break;
        case 'defold_run':
          result = await defoldRun(games, config, RunSchema.parse(args ?? {}));
          break;
        case 'defold_git_status':
          result = await defoldGitStatus(config);
          break;
        default:
          return {
            content: [
              {
                type: 'text',
                text: JSON.stringify({
                  success: false,
                  error: { code: 'UNKNOWN_TOOL', message: `Unknown tool: ${name}` },
                }),
              },
            ],
            isError: true,
          };
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      logger.error('Tool error', { name, error: message });
      return {
        content: [
          {
            type: 'text',
            text: JSON.stringify({
              success: false,
              error: { code: 'TOOL_ERROR', message },
            }),
          },
        ],
        isError: true,
      };
    }

    return textResult(result);
  });

  server.setRequestHandler(ListResourcesRequestSchema, () => {
    return {
      resources: [
        { uri: 'defold://project', name: 'Defold Project', mimeType: 'application/json' },
        { uri: 'defold://project/tree', name: 'Project Tree', mimeType: 'application/json' },
      ],
    };
  });

  server.setRequestHandler(ReadResourceRequestSchema, async (request) => {
    const uri = request.params.uri;
    const config = await session.current();
    if (uri === 'defold://project') {
      const info = await defoldGetProject(config);
      return { contents: [{ uri, mimeType: 'application/json', text: JSON.stringify(info) }] };
    }
    if (uri === 'defold://project/tree') {
      const files = await defoldListFiles(config, { path: '.', recursive: true, includeHidden: false });
      return { contents: [{ uri, mimeType: 'application/json', text: JSON.stringify(files) }] };
    }
    return {
      contents: [
        { uri, mimeType: 'text/plain', text: JSON.stringify({ success: false, error: 'Unknown resource' }) },
      ],
    };
  });

  server.setRequestHandler(ListPromptsRequestSchema, () => {
    return {
      prompts: [
        { name: 'defold_debug_game', description: 'Guide for debugging a Defold game.' },
        { name: 'defold_create_feature', description: 'Guide for adding a new feature.' },
        { name: 'defold_review_project', description: 'Guide for reviewing a project.' },
      ],
    };
  });

  server.setRequestHandler(GetPromptRequestSchema, (request) => {
    const name = request.params.name;
    const text = getPromptText(name);
    return { messages: [{ role: 'user', content: { type: 'text', text } }] };
  });

  return server;
}

export async function startServer(config: ServerConfig): Promise<void> {
  const server = createServer(config);
  const transport = new StdioServerTransport();
  await server.connect(transport);
  const shutdown = () => { void server.close(); };
  process.stdin.once('end', shutdown);
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
  logger.info('Defold MCP server started', { projectRoot: config.projectRoot });
}

function zodToJsonSchema(schema: { _def?: { shape?: () => Record<string, unknown> } }): Record<string, unknown> {
  // Minimal conversion for ZodObject schemas.
  const shape = schema._def?.shape?.() ?? {};
  const properties: Record<string, unknown> = {};
  const required: string[] = [];
  for (const [key, value] of Object.entries(shape)) {
    type FieldDef = { typeName?: string; values?: string[]; innerType?: { _def: FieldDef } };
    const def = (value as { _def?: FieldDef })._def;
    const inner = def?.innerType?._def ?? def;
    const zodType = inner?.typeName;
    const description = (value as { description?: string }).description;
    if (zodType === 'ZodString') {
      properties[key] = { type: 'string', description };
    } else if (zodType === 'ZodBoolean') {
      properties[key] = { type: 'boolean', description };
    } else if (zodType === 'ZodNumber') {
      properties[key] = { type: 'number', description };
    } else if (zodType === 'ZodArray') {
      properties[key] = { type: 'array', description };
    } else if (zodType === 'ZodEnum') {
      const values = inner?.values ?? [];
      properties[key] = { type: 'string', enum: values, description };
    } else {
      properties[key] = { description };
    }
    const isOptional = (value as { isOptional?: () => boolean }).isOptional?.() ?? false;
    if (!isOptional) required.push(key);
  }
  return { type: 'object', properties, required };
}

function getPromptText(name: string): string {
  switch (name) {
    case 'defold_debug_game':
      return `Follow this loop until the game works:
1. defold_project_context — understand the project.
2. defold_build — build the project.
3. defold_get_build_errors — parse build output for errors/warnings.
4. defold_read_file — read the offending files.
5. defold_apply_patch — fix the issue with a small, focused change.
6. defold_validate — validate Lua syntax and resource references.
7. defold_run with build: false — start the successful host build and keep the processId.
8. defold_get_process_output — check Lua errors and stack traces. Inspect defold_screenshot if supported.
9. If testing interaction, use defold_play_sequence on the focused game, then compare screenshots and logs.
10. defold_stop — stop the game before rebuilding. Repeat from step 2 until it runs cleanly.`;
    case 'defold_create_feature':
      return 'Start with defold_project_context. Identify the relevant scripts, collections, and input bindings. Use defold_apply_patch for small Lua changes and defold_validate after edits.';
    case 'defold_review_project':
      return 'Use defold_analyze_project to get a high-level overview. Inspect duplicate IDs, missing resources, and message flows with defold_dependencies and defold_find_messages.';
    default:
      return 'Unknown prompt.';
  }
}
