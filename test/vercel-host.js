// Stands in for Vercel in tests: runs api/index.js the way Vercel does, one process per "server".
import http from 'node:http';
const { default: handler } = await import('../api/index.js');
http.createServer(handler).listen(Number(process.env.PORT), '127.0.0.1');
