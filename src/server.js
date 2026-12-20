import { createServer } from 'node:http';
import { BuildLab } from './builds.js';
import { VERSION, TASKS, EVENTS, RpcError, isObject, event, tools } from './contract.js';

const supportedVersions = [VERSION];
const capabilities = { tools: {}, extensions: { [TASKS]: {}, [EVENTS]: {} } };
// MCP 2026-07-28 requires cache hints even when the lab wants immediate refresh.
const cacheHints = { ttlMs: 0, cacheScope: 'private' };
const info = { name: 'mcp-build-lab', version: '0.1.0' };
const named = new Set(['tools/call', 'events/stream', 'events/poll', 'events/subscribe', 'events/unsubscribe']);

function checkHeaders(headers, method, params) {
  const version = headers['mcp-protocol-version'];
  if (!version || version !== params._meta?.['io.modelcontextprotocol/protocolVersion'] ||
      headers['mcp-method'] !== method ||
      (named.has(method) && (!params.name || headers['mcp-name'] !== params.name))) {
    throw new RpcError(-32020, 'HeaderMismatch', undefined, 400);
  }
  if (version !== VERSION) {
    throw new RpcError(-32022, 'Unsupported protocol version', { supported: supportedVersions, requested: version }, 400);
  }
}

async function readRequest(req) {
  const parts = [];
  let bytes = 0;
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    bytes += chunk.length;
    if (bytes > 65536) {
      req.resume();
      throw new RpcError(-32600, 'Request too large', undefined, 413);
    }
    parts.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(parts).toString('utf8'));
  } catch {
    throw new RpcError(-32700, 'Parse error', undefined, 400);
  }
}

function dispatch(lab, method, params, id, res) {
  switch (method) {
    case 'ping': return {};
    case 'server/discover':
      return { supportedVersions, capabilities, ...cacheHints, _meta: { 'io.modelcontextprotocol/serverInfo': info } };
    case 'tools/list': return { tools, ...cacheHints };
    case 'tools/call': {
      const extensions = params._meta?.['io.modelcontextprotocol/clientCapabilities']?.extensions;
      return lab.call(params.name, params.arguments === undefined ? {} : params.arguments,
        isObject(extensions?.[TASKS]), res);
    }
    case 'tasks/get':
    case 'tasks/cancel':
    case 'tasks/update': return lab.task(method, params.taskId);
    case 'events/list': return { events: [event] };
    case 'events/poll': return lab.events.poll(params);
    case 'events/stream': return lab.events.stream(params, id, res);
    case 'events/subscribe':
    case 'events/unsubscribe':
      throw new RpcError(-32026, 'Webhook delivery unavailable', { feature: 'deliveryMode', value: 'webhook' });
    default: throw new RpcError(-32601, 'Method not found', undefined, 404);
  }
}

export function createLabServer() {
  const lab = new BuildLab();
  const server = createServer(async (req, res) => {
    const { host, origin } = req.headers;
    const port = req.socket.localPort;
    const hosts = ['127.0.0.1:' + port, 'localhost:' + port];
    if (!hosts.includes(host) || (origin !== undefined && !hosts.some(h => origin === 'http://' + h))) {
      return res.writeHead(403).end();
    }
    if (req.url !== '/mcp') return res.writeHead(404).end();
    if (req.method !== 'POST') return res.writeHead(405, { Allow: 'POST' }).end();
    if (req.headers['content-type']?.split(';')[0].trim().toLowerCase() !== 'application/json') {
      return res.writeHead(415).end();
    }
    let id;
    const reply = (status, payload) => {
      res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify({ jsonrpc: '2.0', id, ...payload }));
    };
    try {
      const msg = await readRequest(req);
      if (!isObject(msg) || msg.jsonrpc !== '2.0' || typeof msg.method !== 'string' ||
          !isObject(msg.params) || (msg.id !== undefined && typeof msg.id !== 'string' && !Number.isSafeInteger(msg.id))) {
        throw new RpcError(-32600, 'Invalid request', undefined, 400);
      }
      id = msg.id;
      checkHeaders(req.headers, msg.method, msg.params);
      if (id === undefined) {
        if (!msg.method.startsWith('notifications/')) {
          throw new RpcError(-32600, 'Request id required', undefined, 400);
        }
        return res.writeHead(202).end();
      }
      const result = await dispatch(lab, msg.method, msg.params, id, res);
      if (!res.headersSent && !res.destroyed) reply(200, { result: { resultType: 'complete', ...result } });
    } catch (err) {
      if (res.destroyed || res.headersSent) return;
      const { code, message, data, status } = err instanceof RpcError
        ? err : new RpcError(-32603, 'Internal error', undefined, 500);
      reply(status, { error: { code, message, data } });
    }
  });
  server.on('close', () => lab.close());
  return server;
}
