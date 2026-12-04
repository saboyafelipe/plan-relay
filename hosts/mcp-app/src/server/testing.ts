// The MCP SDK pieces the hosts' tests use, reexported so a host without its own copy of the SDK can drive a server in memory.
export { Client } from '@modelcontextprotocol/sdk/client/index.js';
export { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
export { ResourceListChangedNotificationSchema } from '@modelcontextprotocol/sdk/types.js';
