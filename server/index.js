import http from 'node:http';
import { existsSync } from 'node:fs';

if (process.env.LR7_NO_ENV_FILE !== '1' && existsSync('.env')) process.loadEnvFile('.env');
const { handle } = await import('./app.js');
const { unit } = await import('./store.js');
const { startWorker, publicUrl } = await import('./notify.js');
const auth = await import('./auth.js');

const server = http.createServer(handle);
const PORT = Number(process.env.PORT || 3000);
server.on('error', (e) => { console.error(e.code === 'EADDRINUSE' ? `Port ${PORT} is already in use. Set another PORT in .env.` : e); process.exit(1); });
server.listen(PORT, process.env.HOST || '127.0.0.1', async () => {
  await startWorker();
  console.log(`Website:   http://localhost:${PORT}\nDashboard: http://localhost:${PORT}/admin`);
  if (await unit(auth.setupCode)) console.log('First sign-in: the setup code is in the data folder, in setup-code.txt');
});
// Finish what is in progress before stopping.
for (const s of ['SIGTERM', 'SIGINT']) process.once(s, () => { server.close(() => process.exit(0)); server.closeIdleConnections(); setTimeout(() => process.exit(0), 5000).unref(); });
if (process.env.HOST && process.env.HOST !== '127.0.0.1' && !publicUrl().startsWith('https:')) console.warn('PUBLIC_URL is not an https address. Set it before customers use this, or message links and sign-in will not be safe.');
