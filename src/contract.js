export const VERSION = '2026-07-28';
export const TASKS = 'io.modelcontextprotocol/tasks';
export const EVENTS = 'io.modelcontextprotocol/events';
export const EVENT_NAME = 'build.completed';

export class RpcError extends Error {
  constructor(code, message, data, status = 200) {
    super(message);
    this.code = code;
    this.data = data;
    this.status = status;
  }
}

export const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const object = (properties, required = Object.keys(properties)) =>
  ({ type: 'object', properties, required, additionalProperties: false });
const project = { type: 'string', pattern: '^[a-zA-Z0-9_-]{1,64}$' };
const buildId = { type: 'string', pattern: '^build-[a-zA-Z0-9-]{1,40}$' };
const outcome = { type: 'string', enum: ['success', 'failure'] };
const build = object({ buildId, project, outcome });

export const tools = [
  {
    name: 'get_build',
    description: 'Read a finished build. Try build-001. Generated builds expire after 15 minutes.',
    inputSchema: object({ buildId }),
    outputSchema: build,
    annotations: { readOnlyHint: true }
  },
  {
    name: 'validate_pipeline',
    description: 'Check whether the pipeline includes a test stage before its first deploy.',
    inputSchema: object({ stages: {
      type: 'array', minItems: 1, maxItems: 12,
      items: { type: 'string', enum: ['build', 'test', 'deploy'] }
    } }),
    outputSchema: object({ valid: { type: 'boolean' }, reason: { type: 'string' } }),
    annotations: { readOnlyHint: true }
  },
  {
    name: 'run_build',
    description: 'Simulate a build locally. No code is executed. Task and build IDs expire 15 minutes after start.',
    inputSchema: object({
      project, durationSeconds: { type: 'integer', minimum: 1, maximum: 120, default: 10 },
      outcome: { ...outcome, default: 'success' }
    }, ['project']),
    outputSchema: build,
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false }
  }
];

export const event = {
  name: EVENT_NAME, description: 'A build finished, including builds started by other clients.',
  inputSchema: object({ project }, []), payloadSchema: build, delivery: ['push', 'poll']
};

// Only the input schema keywords used above. This is not a generic JSON Schema validator.
export function inputIssue(schema, input) {
  if (!isObject(input)) return 'Expected an object';
  for (const key of schema.required) {
    if (!Object.hasOwn(input, key)) return 'Missing argument: ' + key;
  }
  for (const [key, value] of Object.entries(input)) {
    if (!Object.hasOwn(schema.properties, key)) return 'Unknown argument: ' + key;
    const rule = schema.properties[key];
    const invalid = 'Invalid argument: ' + key;
    if (rule.type === 'string' && (typeof value !== 'string' ||
        (rule.pattern && !new RegExp(rule.pattern).test(value)) ||
        (rule.enum && !rule.enum.includes(value)))) return invalid;
    if (rule.type === 'integer' && (!Number.isInteger(value) ||
        value < rule.minimum || value > rule.maximum)) return invalid;
    if (rule.type === 'array' && (!Array.isArray(value) || value.length < rule.minItems ||
        value.length > rule.maxItems || value.some(item => !rule.items.enum.includes(item)))) return invalid;
  }
}
