// Pass an initialized official MCP SDK Client connected through OAuth.
const ALLOWED = new Set(['search_contracts','market_snapshot','market_history','dom_snapshot']);
export function marketDataConnector(client) {
  if (!client || typeof client.listTools !== 'function' || typeof client.callTool !== 'function')
    throw new TypeError('An authenticated MCP client is required');
  return {
    async discover() {
      const result = [];
      const seen = new Set();
      let cursor;
      do {
        const page = await client.listTools(cursor ? {cursor} : {}, {timeout:20000});
        for (const tool of page.tools) if (ALLOWED.has(tool.name)) result.push(tool);
        cursor = page.nextCursor;
        if (cursor && seen.has(cursor)) throw new Error('Repeated MCP cursor');
        if (cursor) seen.add(cursor);
      } while (cursor);
      return result;
    },
    async read(name, args = {}) {
      if (!ALLOWED.has(name)) throw new Error('Only market-data tools are permitted');
      const result = await client.callTool({name, arguments:args}, undefined, {timeout:20000});
      if (result.isError) throw new Error('Market data request failed');
      return {provider:'NinjaTrader MCP', tool:name, receivedAt:Date.now(), result};
    }
  };
}

