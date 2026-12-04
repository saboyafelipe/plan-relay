// The stdio entry of the plan-relay MCP server that a Claude Code plugin declares in its .mcp.json. No host extension:
// only the two read-only screens, and only for a client that announces MCP Apps. esbuild.mjs bundles this file, with the
// screens' HTML beside it, into dist/.
import { createMcpAppServer, StdioServerTransport } from './index.ts';

const { server } = createMcpAppServer({ profile: 'screens' });
await server.connect(new StdioServerTransport());
