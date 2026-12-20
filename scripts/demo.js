import assert from 'node:assert/strict';
import { setTimeout as wait } from 'node:timers/promises';
import { rpc } from './client.js';

const get = buildId => rpc('tools/call', { name: 'get_build', arguments: { buildId } });
console.log('1. Fixture', (await get('build-001')).structuredContent);
const subscription = { name: 'build.completed', arguments: { project: 'demo' } };
const { cursor } = await rpc('events/poll', subscription);
let task = await rpc('tools/call', {
  name: 'run_build', arguments: { project: 'demo', durationSeconds: 2 }
}, { tasks: true });
assert.equal(task.resultType, 'task');
console.log('2. Task', task.taskId, task.status);
while (task.status === 'working') {
  await wait(task.pollIntervalMs);
  task = await rpc('tasks/get', { taskId: task.taskId }, { tasks: true });
  console.log('   Task', task.status);
}
assert.equal(task.status, 'completed');
const build = task.result.structuredContent;
const { events } = await rpc('events/poll', { ...subscription, cursor });
const match = events.find(e => e.data.buildId === build.buildId);
assert.deepEqual(match?.data, build);
assert.deepEqual((await get(build.buildId)).structuredContent, build);
console.log('3. Event', match.name, match.data);
