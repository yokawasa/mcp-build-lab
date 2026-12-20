// A small wire-level client so the examples also work without Postman.
import { randomUUID } from 'node:crypto';

export const url = 'http://127.0.0.1:' + Number(process.env.PORT ?? 3000) + '/mcp';

export function post(method, params = {}, options = {}) {
  const { target = url, tasks = false, version = '2026-07-28', id = randomUUID() } = options;
  const _meta = {
    'io.modelcontextprotocol/protocolVersion': version,
    'io.modelcontextprotocol/clientInfo': { name: 'lab-client', version: '0.1.0' },
    'io.modelcontextprotocol/clientCapabilities': tasks ? { extensions: { 'io.modelcontextprotocol/tasks': {} } } : {}
  };
  const headers = {
    'content-type': 'application/json', accept: 'application/json, text/event-stream',
    'mcp-protocol-version': version, 'mcp-method': method, ...options.headers
  };
  if (params.name) headers['mcp-name'] = params.name;
  return fetch(target, {
    method: 'POST', headers, signal: options.signal ?? AbortSignal.timeout(130000),
    body: JSON.stringify({ jsonrpc: '2.0', method, id, params: { _meta, ...params } })
  });
}

export async function rpc(method, params, options) {
  const response = await post(method, params, options);
  const { result, error } = await response.json();
  if (error) throw new Error(error.code + ' ' + error.message);
  return result;
}
