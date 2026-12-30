// Vercel runs this file. Every page and request that is not a file in public/ comes here (see vercel.json).
let app;
export default async function handler(req, res) {
  if (!process.env.TURSO_DATABASE_URL) {
    // Without this, bookings would be lost whenever Vercel restarts the site.
    res.writeHead(503, { 'content-type': 'text/plain; charset=utf-8' }).end('Almost there: connect a Turso database to this Vercel project, then deploy again. The steps are in README.md.');
    return;
  }
  app ??= Promise.all([import('../server/app.js'), import('@vercel/functions')]).then(([a, v]) => { a.setBackground(v.waitUntil); return a; });
  await (await app).handle(req, res);
}
