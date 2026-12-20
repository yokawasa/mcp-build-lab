import { createLabServer } from './server.js';

const port = Number(process.env.PORT ?? 3000);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid PORT');
const server = createLabServer();
server.listen(port, '127.0.0.1', () => {
  console.log('MCP Build Lab listening at http://127.0.0.1:' + port + '/mcp');
});
