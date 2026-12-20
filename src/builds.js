import { randomUUID } from 'node:crypto';
import { RpcError, tools, inputIssue } from './contract.js';
import { BuildEvents } from './events.js';

const TTL_MS = 900_000;
const now = () => new Date().toISOString();
const seed = { buildId: 'build-001', project: 'demo', outcome: 'success' };
const result = (data, isError = false) => ({
  resultType: 'complete', isError, structuredContent: data,
  content: [{ type: 'text', text: JSON.stringify(data) }]
});
const error = text => ({ resultType: 'complete', isError: true, content: [{ type: 'text', text }] });

export class BuildLab {
  events = new BuildEvents();
  #tasks = new Map();
  #builds = new Map([[seed.buildId, seed]]);

  call(name, args, acceptsTask, response) {
    const tool = tools.find(t => t.name === name);
    if (!tool) throw new RpcError(-32602, 'Unknown tool');
    const issue = inputIssue(tool.inputSchema, args);
    if (issue) return error(issue);

    if (name === 'get_build') {
      const build = this.#builds.get(args.buildId);
      return build ? result(build) : error('Build not found: ' + args.buildId);
    }
    if (name === 'validate_pipeline') {
      const test = args.stages.indexOf('test');
      const deploy = args.stages.indexOf('deploy');
      const valid = test >= 0 && (deploy === -1 || test < deploy);
      return result({ valid, reason: valid ? 'OK' : 'TEST_REQUIRED_BEFORE_DEPLOY' });
    }
    return this.#run(args, acceptsTask, response);
  }

  #run({ project, durationSeconds = 10, outcome = 'success' }, acceptsTask, response) {
    if (this.#tasks.size >= 500) throw new RpcError(-32025, 'Local build limit reached', { max: 500 });
    const data = { buildId: 'build-' + randomUUID(), project, outcome };
    const taskId = randomUUID();
    const createdAt = now();
    const task = {
      taskId, status: 'working', createdAt, lastUpdatedAt: createdAt,
      ttlMs: TTL_MS, pollIntervalMs: 1000
    };
    const job = { task };
    this.#tasks.set(taskId, job);
    job.expire = setTimeout(() => {
      this.#tasks.delete(taskId);
      this.#builds.delete(data.buildId);
    }, TTL_MS).unref();

    // Only a declared Tasks client gets a handle. Other callers await the same work.
    const finish = () => {
      const output = result(data, outcome === 'failure');
      Object.assign(task, { status: 'completed', lastUpdatedAt: now(), result: output });
      this.#builds.set(data.buildId, data);
      this.events.publish(data);
      return output;
    };
    if (acceptsTask) {
      job.timer = setTimeout(finish, durationSeconds * 1000).unref();
      return { resultType: 'task', ...task };
    }
    return new Promise(resolve => {
      job.timer = setTimeout(() => resolve(finish()), durationSeconds * 1000);
      response.once('close', () => {
        if (task.status === 'working') {
          this.#discard(taskId, job);
          resolve();
        }
      });
    });
  }

  task(method, taskId) {
    const job = this.#tasks.get(taskId);
    if (!job) throw new RpcError(-32602, 'Unknown or expired taskId');
    const { task } = job;
    if (method === 'tasks/get') return { ...task };
    if (method === 'tasks/update') throw new RpcError(-32602, 'This build does not request input');
    if (task.status === 'working') {
      clearTimeout(job.timer);
      Object.assign(task, { status: 'cancelled', lastUpdatedAt: now() });
    }
    return {};
  }

  #discard(id, job) {
    clearTimeout(job.timer);
    clearTimeout(job.expire);
    this.#tasks.delete(id);
  }

  close() {
    for (const [id, job] of this.#tasks) this.#discard(id, job);
  }
}
