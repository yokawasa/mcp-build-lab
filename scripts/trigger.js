import { rpc } from './client.js';

// A second client with no Tasks capability. Subscribers need no task ID.
const project = process.argv[2] ?? 'demo';
const result = await rpc('tools/call', {
  name: 'run_build', arguments: { project, durationSeconds: 2 }
});
console.log(result.content[0].text);
if (result.isError) process.exitCode = 1;
