// Smoke test against an already running lab. Native Postman scripts are in postman/.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { url } from './client.js';

function run(...args) {
  const stdout = execFileSync('postman', ['mcp', ...args, '--url', url, '--json'],
    { encoding: 'utf8', timeout: 30000, stdio: ['ignore', 'pipe', 'inherit'] });
  return JSON.parse(stdout);
}

const seed = run('tools', 'call', 'get_build', '--arg', 'buildId=build-001');
assert.equal(seed.structuredContent.outcome, 'success');
const task = run('tools', 'call', 'run_build', '--arg', 'project=demo', '--arg', 'durationSeconds=3', '--no-wait');
assert.equal(task.resultType, 'task');
assert.equal(run('tasks', 'get', task.taskId).taskId, task.taskId);
const done = run('tasks', 'watch', task.taskId);
assert.equal(done.task.status, 'completed');
assert.equal(done.structuredContent.project, 'demo');
assert.ok(run('events', 'list').events.some(e => e.name === 'build.completed'));
console.log('Postman CLI passed: get_build, run_build, tasks get/watch, events list');
