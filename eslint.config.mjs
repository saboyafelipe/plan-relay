// ESLint for the extension and the TypeScript in core/. The type-checked recommended
// typescript-eslint rules (which include no-floating-promises and no-misused-promises), with no
// style rule: style belongs to Prettier (.prettierrc.json).
//
// It also draws the import boundary of each layer (no-restricted-imports). The project references
// already refuse a core file that imports from hosts/ or from a package it does not declare; what
// they cannot refuse is a module that resolves anyway, which is the job of the blocks below:
// - core/ never imports vscode: it serves any host.
// - core/panel and core/i18n run in the browser: no Node module, and the panel does not reach for
//   the Node side of the reader.
// - core/reader keeps every Node API in src/node.ts (the @plan-relay/reader/node entry), so the rest
//   of the reader is the part the panel can import in the browser. The test fixture
//   (src/testing/, @plan-relay/reader/testing) reads from disk too.
// - hosts/claude-mod runs inside Claude Code's hooks module environment, with no DOM and no Node: no
//   editor API, nothing of hosts/vscode, no Node module, and of the panel only the DOM-free
//   @plan-relay/panel/model, never the barrel.
// - hosts/mcp-app is the MCP App server and screens that several hosts share: it never imports from
//   hosts/antigravity (a host builds on it, not the other way round), and its webview runs in the browser.
// The rule only sees static imports; architecture.test.ts covers `import('vscode')` and `require`.
import tseslint from 'typescript-eslint';
import { builtinModules } from 'node:module';

const CORE = ['core/reader/**/*.ts', 'core/panel/**/*.ts', 'core/i18n/**/*.ts'];
const BROWSER = ['core/panel/**/*.ts', 'core/i18n/**/*.ts'];
const ANTIGRAVITY_WEBVIEW = ['hosts/antigravity/src/webview/**/*.ts'];
const MCP_APP = ['hosts/mcp-app/src/**/*.ts'];
const MCP_APP_WEBVIEW = ['hosts/mcp-app/src/webview/**/*.ts'];
const READER_NODE = ['core/reader/src/node.ts', 'core/reader/src/testing/**/*.ts'];
// Tests run in Node under vitest and may read fixtures from disk. A *.suite.ts is a set of tests that
// several hosts' test files run (hosts/mcp-app/src/server/generic-server.suite.ts).
const TESTS = ['**/*.test.ts', '**/*.suite.ts'];

const noVscode = {
  name: 'vscode',
  message: 'core/ serves any host: the editor API belongs to hosts/.',
};
const noVscodePattern = {
  regex: '^vscode/',
  message: noVscode.message,
};
const nodeModules = `^(?:node:|(?:${builtinModules.filter((m) => !m.startsWith('_')).join('|')})(?:/|$))`;
const noNode = {
  regex: nodeModules,
  message: 'This package runs in the browser: no Node module.',
};
const noNodeInReader = {
  regex: nodeModules,
  message: 'The reader keeps its Node side in src/node.ts: the rest of it runs in the browser too.',
};
const noReaderNode = {
  regex: '^@plan-relay/reader/node$',
  message: 'The panel runs in the browser: take the reader without its Node side (@plan-relay/reader).',
};
const MOD = ['hosts/claude-mod/src/**/*.ts'];
// The pane's preview (hosts/claude-mod/preview/): a development tool outside the mod's bundle. Its code turns a tree into
// strings, with no Node and no editor, so a browser page can run it; its tests run in Node. Its local server
// (preview/src/server/) is the one part that runs on Node.
const PREVIEW = ['hosts/claude-mod/preview/src/**/*.ts'];
const PREVIEW_SERVER = ['hosts/claude-mod/preview/src/server/**/*.ts'];
const previewNoNode = {
  regex: nodeModules,
  message: 'The preview turns a tree into strings, for Node and the browser alike: no Node module.',
};
const modVscode = {
  name: 'vscode',
  message: 'The Claude Code mod is another host: the editor API belongs to hosts/vscode.',
};
const modNoVscodeHost = {
  // A subpath of the editor module (`vscode/…`) or a relative path into hosts/vscode; the bare `vscode` is modVscode.
  regex: '(?:^|/)vscode/',
  message: 'The Claude Code mod does not import from hosts/vscode: share code through core/.',
};
const modNoNode = {
  regex: nodeModules,
  message: "The Claude Code mod runs in the engine's hooks environment: no Node module.",
};
const modNoReaderNode = {
  regex: '^@plan-relay/reader/node$',
  message: 'The Claude Code mod has no Node: take the reader without its Node side (@plan-relay/reader).',
};
const modPanelBarrel = {
  name: '@plan-relay/panel',
  message: 'The panel barrel brings the HTML render and the DOM: take @plan-relay/panel/model.',
};
const noRelativeReaderNode = {
  regex: 'core/reader/src/node(?:\\.ts)?$',
  message: 'The panel runs in the browser: take the reader without its Node side (core/reader/src/index.ts).',
};
const mcpAppNoAntigravity = {
  // A relative path into hosts/antigravity, from anywhere in hosts/mcp-app.
  regex: '(?:^|/)antigravity(?:/|$)',
  message: 'hosts/mcp-app is shared by several hosts: it does not import from hosts/antigravity.',
};

export default tseslint.config(
  { ignores: ['**/node_modules/**', '**/dist/**', '**/out/**'] },
  {
    files: ['hosts/vscode/src/**/*.ts', ...MOD, ...PREVIEW, ...MCP_APP, 'hosts/antigravity/src/**/*.ts', ...CORE],
    extends: [tseslint.configs.recommendedTypeChecked],
    languageOptions: {
      // Typed rules read each file's types through the TypeScript language service, which finds the
      // nearest tsconfig.json (and its references to the test projects) by itself.
      parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname },
    },
    rules: {
      // Like tsc's noUnusedLocals: a name starting with _ is discarded on purpose
      // (const { key: _ignored, ...rest } = x).
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_', ignoreRestSiblings: false }],
    },
  },
  {
    // Exception: require-await is off in tests. Their fakes implement the async interfaces of the
    // code under test (a file system, a prompt) with in-memory answers, so `async` with no `await`
    // is how they match the signature; a plain function would have to wrap each result in a promise.
    // The mod's test fakes (hosts/claude-mod/src/testing/) are the same kind of code, kept apart to be shared.
    files: [...TESTS, 'hosts/claude-mod/src/testing/**/*.ts'],
    rules: { '@typescript-eslint/require-await': 'off' },
  },
  {
    files: CORE,
    ignores: BROWSER,
    rules: {
      'no-restricted-imports': ['error', { paths: [noVscode], patterns: [noVscodePattern] }],
    },
  },
  {
    files: ['hosts/antigravity/src/**/*.ts'],
    ignores: ANTIGRAVITY_WEBVIEW,
    rules: {
      'no-restricted-imports': ['error', { paths: [noVscode], patterns: [noVscodePattern] }],
    },
  },
  {
    files: ['core/reader/**/*.ts'],
    ignores: [...READER_NODE, ...TESTS],
    rules: {
      'no-restricted-imports': ['error', { paths: [noVscode], patterns: [noVscodePattern, noNodeInReader] }],
    },
  },
  {
    files: BROWSER,
    ignores: TESTS,
    rules: {
      'no-restricted-imports': ['error', { paths: [noVscode], patterns: [noVscodePattern, noNode, noReaderNode] }],
    },
  },
  {
    files: ANTIGRAVITY_WEBVIEW,
    ignores: TESTS,
    rules: {
      'no-restricted-imports': ['error', { paths: [noVscode], patterns: [noVscodePattern, noNode, noReaderNode, noRelativeReaderNode] }],
    },
  },
  {
    files: ['core/panel/**/*.test.ts', 'core/i18n/**/*.test.ts', 'hosts/antigravity/src/webview/**/*.test.ts'],
    rules: {
      'no-restricted-imports': ['error', { paths: [noVscode], patterns: [noVscodePattern] }],
    },
  },
  {
    files: MCP_APP,
    ignores: MCP_APP_WEBVIEW,
    rules: {
      'no-restricted-imports': ['error', { paths: [noVscode], patterns: [noVscodePattern, mcpAppNoAntigravity] }],
    },
  },
  {
    files: MCP_APP_WEBVIEW,
    ignores: TESTS,
    rules: {
      'no-restricted-imports': [
        'error',
        { paths: [noVscode], patterns: [noVscodePattern, noNode, noReaderNode, noRelativeReaderNode, mcpAppNoAntigravity] },
      ],
    },
  },
  {
    files: ['hosts/mcp-app/src/webview/**/*.test.ts'],
    rules: {
      'no-restricted-imports': ['error', { paths: [noVscode], patterns: [noVscodePattern, mcpAppNoAntigravity] }],
    },
  },
  {
    files: MOD,
    ignores: TESTS,
    rules: {
      'no-restricted-imports': ['error', { paths: [modVscode, modPanelBarrel], patterns: [modNoVscodeHost, modNoNode, modNoReaderNode] }],
    },
  },
  {
    // The mod's tests run in Node under vitest: Node is allowed, the editor and the panel barrel are not.
    files: ['hosts/claude-mod/src/**/*.test.ts'],
    rules: {
      'no-restricted-imports': ['error', { paths: [modVscode, modPanelBarrel], patterns: [modNoVscodeHost] }],
    },
  },
  {
    files: PREVIEW,
    ignores: [...TESTS, ...PREVIEW_SERVER],
    rules: {
      'no-restricted-imports': [
        'error',
        { paths: [modVscode, modPanelBarrel], patterns: [modNoVscodeHost, previewNoNode, modNoReaderNode] },
      ],
    },
  },
  {
    // The preview's local server reads the disk and listens on the loopback: Node is allowed there, and only there.
    files: PREVIEW_SERVER,
    ignores: TESTS,
    rules: {
      'no-restricted-imports': ['error', { paths: [modVscode, modPanelBarrel], patterns: [modNoVscodeHost] }],
    },
  },
);
