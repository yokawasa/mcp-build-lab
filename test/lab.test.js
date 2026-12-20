import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { setTimeout as wait } from 'node:timers/promises';
import { createLabServer } from '../src/server.js';
import { BuildEvents } from '../src/events.js';
import { post, rpc } from '../scripts/client.js';

const subscription = { name: 'build.completed' };
const run = (args = {}) => ({
  name: 'run_build', arguments: { project: 'demo', durationSeconds: 1, ...args }
});

async function setup(t) {
  const server = createLabServer().listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => {
    server.close();
    server.closeAllConnections();
  });
  const target = 'http://127.0.0.1:' + server.address().port + '/mcp';
  return {
    target,
    request: (method, params, opts) => post(method, params, { target, ...opts }),
    call: (method, params, opts) => rpc(method, params, { target, tasks: true, ...opts })
  };
}

for (const method of ['server/discover', 'tools/list']) {
  test(method + ' includes the required MCP 2026-07-28 cache hints', async t => {
    const { call } = await setup(t);
    const result = await call(method, {}, { tasks: false });
    assert.equal(result.resultType, 'complete');
    assert.equal(result.ttlMs, 0);
    assert.equal(result.cacheScope, 'private');
  });
}

test('discovery and tool schemas match the article', async t => {
  const { call } = await setup(t);
  const server = await call('server/discover');
  assert.ok(server.capabilities.tools);
  assert.deepEqual(server.supportedVersions, ['2026-07-28']);
  assert.equal(server._meta['io.modelcontextprotocol/serverInfo'].name, 'mcp-build-lab');
  assert.deepEqual(Object.keys(server.capabilities.extensions).sort(),
    ['io.modelcontextprotocol/events', 'io.modelcontextprotocol/tasks']);
  const { tools } = await call('tools/list');
  assert.deepEqual(tools.map(tool => [tool.name, tool.inputSchema.required]), [
    ['get_build', ['buildId']], ['validate_pipeline', ['stages']], ['run_build', ['project']]
  ]);
  const { events } = await call('events/list');
  assert.deepEqual(events[0].delivery, ['push', 'poll']);
  assert.equal(events[0].name, subscription.name);
});

test('fixture is deterministic and unknown build is a tool error', async t => {
  const { call } = await setup(t);
  const get = buildId => call('tools/call', { name: 'get_build', arguments: { buildId } });
  assert.deepEqual((await get('build-001')).structuredContent,
    { buildId: 'build-001', project: 'demo', outcome: 'success' });
  const missing = await get('build-missing');
  assert.equal(missing.isError, true);
  assert.match(missing.content[0].text, /Build not found/);
});

test('pipeline rejection is a successful validation result', async t => {
  const { call } = await setup(t);
  const validate = stages => call('tools/call', { name: 'validate_pipeline', arguments: { stages } });
  const bad = await validate(['build', 'deploy', 'test']);
  assert.equal(bad.isError, false);
  assert.deepEqual(bad.structuredContent, { valid: false, reason: 'TEST_REQUIRED_BEFORE_DEPLOY' });
  assert.equal((await validate(['build', 'test', 'deploy'])).structuredContent.valid, true);
  assert.equal((await validate(['unknown'])).isError, true);
});

test('reject invalid arguments before scheduling and separate protocol errors', async t => {
  const { call, request } = await setup(t);
  for (const args of [{ durationSeconds: 0 }, { durationSeconds: 121 }, { project: '' },
    { outcome: 'unknown' }, { extra: true }, { durationSeconds: '3' }]) {
    assert.equal((await call('tools/call', run(args))).isError, true);
  }
  const unknown = await request('tools/call', { name: 'missing' });
  assert.equal((await unknown.json()).error.code, -32602);
  await assert.rejects(call('tasks/get', { taskId: 'absent' }), /-32602/);
  await assert.rejects(call('events/poll', { name: 'missing' }), /-32023/);
  await assert.rejects(call('events/poll', { ...subscription, maxEvents: 0 }), /-32602/);
});

test('HTTP metadata, size, origin and protocol checks', async t => {
  const { request, target } = await setup(t);
  const wrong = await request('ping', {}, { version: '2025-11-25' });
  assert.equal(wrong.status, 400);
  assert.equal((await wrong.json()).error.code, -32022);
  const mismatch = await request('tools/list', {}, { headers: { 'mcp-method': 'ping' } });
  assert.equal((await mismatch.json()).error.code, -32020);
  assert.equal((await request('ping', {}, { headers: { origin: 'https://example.com' } })).status, 403);
  assert.equal((await request('missing')).status, 404);
  assert.equal((await fetch(target)).status, 405);
  assert.equal((await request('ping', { data: 'x'.repeat(65536) })).status, 413);
  const bad = await fetch(target, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{' });
  assert.equal((await bad.json()).error.code, -32700);
});

test('follow a task across requests and join the event to its build', async t => {
  const { call } = await setup(t);
  const { cursor } = await call('events/poll', subscription);
  const task = await call('tools/call', run());
  assert.equal(task.resultType, 'task');
  assert.equal(task.status, 'working');
  const params = { taskId: task.taskId };
  assert.equal((await call('tasks/get', params)).status, 'working');
  await wait(1100);
  const done = await call('tasks/get', params);
  assert.equal(done.resultType, 'complete');
  assert.equal(done.status, 'completed');
  const build = done.result.structuredContent;
  assert.equal(build.outcome, 'success');
  assert.notEqual(build.buildId, task.taskId);
  const read = await call('tools/call', { name: 'get_build', arguments: { buildId: build.buildId } });
  assert.deepEqual(read.structuredContent, build);
  const page = await call('events/poll', { ...subscription, cursor });
  assert.deepEqual(page.events.map(e => e.data), [build]);
  assert.deepEqual((await call('events/poll', { ...subscription, cursor: page.cursor })).events, []);
  assert.deepEqual((await call('events/poll', subscription)).events, []);
  await call('tasks/cancel', params);
  assert.equal((await call('tasks/get', params)).status, 'completed');
});

test('cancel before completion prevents later publication', async t => {
  const { call } = await setup(t);
  const { cursor } = await call('events/poll', subscription);
  const { taskId } = await call('tools/call', run());
  assert.deepEqual(await call('tasks/cancel', { taskId }), { resultType: 'complete' });
  await wait(1100);
  assert.equal((await call('tasks/get', { taskId })).status, 'cancelled');
  assert.deepEqual((await call('events/poll', { ...subscription, cursor })).events, []);
});

test('simulated build failure completes the task with a tool error', async t => {
  const { call } = await setup(t);
  const { taskId } = await call('tools/call', run({ outcome: 'failure' }));
  await wait(1100);
  const done = await call('tasks/get', { taskId });
  assert.equal(done.status, 'completed');
  assert.equal(done.result.isError, true);
  assert.equal(done.result.structuredContent.outcome, 'failure');
});

async function* frames(response) {
  let buffer = '';
  for await (const text of response.body.pipeThrough(new TextDecoderStream())) {
    buffer += text;
    while (buffer.includes('\n\n')) {
      const end = buffer.indexOf('\n\n');
      yield JSON.parse(buffer.slice(6, end));
      buffer = buffer.slice(end + 2);
    }
  }
}

test('push receives another client’s synchronous build and resumes with the same event ID', async t => {
  const { call, request } = await setup(t);
  const params = { ...subscription, arguments: { project: 'demo' } };
  const open = async cursor => {
    const res = await request('events/stream', { ...params, cursor }, { id: 22, signal: AbortSignal.timeout(5000) });
    assert.match(res.headers.get('content-type'), /text\/event-stream/);
    return frames(res);
  };
  const stream = await open(null);
  const active = (await stream.next()).value;
  assert.equal(active.method, 'notifications/events/active');
  assert.equal(active.params._meta['io.modelcontextprotocol/subscriptionId'], 22);
  const result = await call('tools/call', run(), { tasks: false });
  assert.equal(result.resultType, 'complete');
  assert.equal(result.taskId, undefined);
  const event = (await stream.next()).value;
  assert.equal(event.method, 'notifications/events/event');
  assert.deepEqual(event.params.data, result.structuredContent);
  await stream.return();
  const resumed = await open(active.params.cursor);
  await resumed.next();
  assert.equal((await resumed.next()).value.params.eventId, event.params.eventId);
  await resumed.return();
});

test('poll filters, paginates, and marks replay gaps', () => {
  const events = new BuildEvents();
  const params = { ...subscription, arguments: { project: 'demo' }, maxEvents: 1 };
  const { cursor } = events.poll(params);
  for (const project of ['other', 'demo', 'demo']) events.publish({ project });
  const first = events.poll({ ...params, cursor });
  assert.equal(first.hasMore, true);
  assert.equal(first.events[0].data.project, 'demo');
  const second = events.poll({ ...params, cursor: first.cursor });
  assert.equal(second.hasMore, false);
  assert.notEqual(first.events[0].eventId, second.events[0].eventId);
  for (let i = 0; i < 101; i++) events.publish({ project: 'other' });
  const gap = events.poll({ ...params, cursor });
  assert.equal(gap.truncated, true);
  assert.deepEqual(gap.events, []);
  assert.equal(new BuildEvents().poll({ ...params, cursor }).truncated, true);
});

test('a push heartbeat advances over a non-matching build', async t => {
  const { request, call } = await setup(t);
  const filter = { ...subscription, arguments: { project: 'other' }, heartbeatMs: 1500 };
  const response = await request('events/stream', filter, { signal: AbortSignal.timeout(5000) });
  const stream = frames(response);
  const active = (await stream.next()).value;
  await call('tools/call', run(), { tasks: false });
  const heartbeat = (await stream.next()).value;
  assert.equal(heartbeat.method, 'notifications/events/heartbeat');
  assert.notEqual(heartbeat.params.cursor, active.params.cursor);
  await stream.return();
});

test('disconnected synchronous client leaves no finished build event', async t => {
  const { call, request } = await setup(t);
  const { cursor } = await call('events/poll', subscription);
  const abort = new AbortController();
  const pending = request('tools/call', run(), { signal: abort.signal });
  await wait(100);
  abort.abort();
  await assert.rejects(pending, { name: 'AbortError' });
  await wait(1000);
  assert.deepEqual((await call('events/poll', { ...subscription, cursor })).events, []);
});

test('maxAgeMs only flags missed events in the subscribed project', t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 0, 1) });
  const events = new BuildEvents();
  const demo = { ...subscription, arguments: { project: 'demo' }, maxAgeMs: 1000 };
  const { cursor } = events.poll(demo);
  events.publish({ project: 'other' });
  t.mock.timers.tick(1001);

  const skipped = events.poll({ ...demo, cursor });
  assert.equal(skipped.truncated, false);
  assert.notEqual(skipped.cursor, cursor);
  assert.deepEqual(skipped.events, []);

  events.publish({ project: 'demo' });
  events.publish({ project: 'other' });
  t.mock.timers.tick(1001);
  events.publish({ project: 'demo', buildId: 'build-fresh' });
  const page = events.poll({ ...demo, cursor: skipped.cursor });
  assert.equal(page.truncated, true);
  assert.deepEqual(page.events.map(e => e.data.buildId), ['build-fresh']);
  assert.equal(events.poll({ ...demo, cursor: page.cursor }).truncated, false);
});

test('push resume ignores expired builds from other projects', async t => {
  const { call, request } = await setup(t);
  const filter = { ...subscription, arguments: { project: 'demo' } };
  const { cursor } = await call('events/poll', filter);
  await call('tools/call', run({ project: 'other' }), { tasks: false });
  await wait(10); // Move beyond the timestamp of the build, even at millisecond precision.
  const stream = frames(await request('events/stream', { ...filter, cursor, maxAgeMs: 0 },
    { signal: AbortSignal.timeout(5000) }));
  try {
    const active = (await stream.next()).value;
    assert.equal(active.method, 'notifications/events/active');
    assert.equal(active.params.truncated, false);
    assert.notEqual(active.params.cursor, cursor);
  } finally {
    await stream.return();
  }
});
