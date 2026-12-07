import { fileURLToPath } from 'node:url';
import { configDefaults, defineConfig } from 'vitest/config';

/** The drawing test runs on its own (vitest.drawing.config.mts, npm run test:drawing), not in this suite. */
export const DRAWING_TEST = 'hosts/claude-mod/preview/src/drawing.test.ts';

export default defineConfig({
  resolve: {
    // The `vscode` module only exists inside the editor: the host's unit tests load a fake of the slice it uses.
    alias: { vscode: fileURLToPath(new URL('hosts/vscode/src/testing/vscode.ts', import.meta.url)) },
  },
  test: {
    // One run for every workspace: the extension, the Claude Code mod and the core packages. The tests use the globals
    // (describe, it, expect) or import vitest, which the root node_modules provides.
    include: [
      'hosts/vscode/src/**/*.test.ts',
      'hosts/claude-mod/src/**/*.test.ts',
      'hosts/claude-mod/preview/src/**/*.test.ts',
      'core/reader/src/**/*.test.ts',
      'core/panel/src/**/*.test.ts',
      'core/i18n/src/**/*.test.ts',
    ],
    exclude: [...configDefaults.exclude, DRAWING_TEST],
    globals: true,
    environment: 'node',
    // The files reuse one module graph per worker. The only module state the suites share is the Claude Code pane's
    // (the confirmation shown, the focus to hand back, the notice), which the setup file clears before each test.
    isolate: false,
    setupFiles: ['hosts/claude-mod/src/testing/setup.ts'],
    coverage: {
      provider: 'v8',
      include: [
        'hosts/vscode/src/**/*.ts',
        'hosts/claude-mod/src/**/*.ts',
        'hosts/claude-mod/preview/src/**/*.ts',
        'core/reader/src/**/*.ts',
        'core/panel/src/**/*.ts',
        'core/i18n/src/**/*.ts',
      ],
      exclude: ['**/*.test.ts', '**/integration/**', 'hosts/vscode/src/testing/**', 'hosts/claude-mod/src/testing/**'],
      reporter: ['text-summary', 'text'],
      // Floors per package, equal to what was measured (rounded down). Raise them when coverage grows; never lower one
      // to make a change pass.
      thresholds: {
        'core/i18n/src/**': { lines: 100, branches: 100, functions: 100 },
        'hosts/claude-mod/src/**': { lines: 100, branches: 100, functions: 100 },
        'hosts/claude-mod/preview/src/**': { lines: 100, branches: 99, functions: 100 },
        'core/reader/src/**': { lines: 99, branches: 91, functions: 100 },
        'core/panel/src/**': { lines: 99, branches: 94, functions: 99 },
        'hosts/vscode/src/**': { lines: 92, branches: 87, functions: 86 },
      },
    },
  },
});
