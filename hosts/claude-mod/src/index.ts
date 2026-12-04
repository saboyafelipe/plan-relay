// What the hooks module is built from: `registerFor(on, language)` hooks the pane with one language's table. Each plugin
// package's bundle fixes its own language (see esbuild.mjs), whose entry declares `export function register(on)` at the
// top level, as `claude plugin validate` requires.
import { stringsFor } from '@plan-relay/i18n';
import type { On } from './mod-api';
import { registerPane } from './register';

export function registerFor(on: On, language?: string): void {
  registerPane(on, stringsFor(language));
}
