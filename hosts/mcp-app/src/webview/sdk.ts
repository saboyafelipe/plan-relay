// The MCP Apps SDK and zod as the screens use them, reexported so a host without its own copy can build its webview.
export { App, applyDocumentTheme, applyHostStyleVariables } from '@modelcontextprotocol/ext-apps';
export type { McpUiHostCapabilities, McpUiHostContext } from '@modelcontextprotocol/ext-apps';
export { z } from 'zod/v4';
