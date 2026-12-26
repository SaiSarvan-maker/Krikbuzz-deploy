import { buildApp } from './app.js';

const { app } = await buildApp();
const host = process.env.HOST ?? '0.0.0.0';
const port = Number(process.env.PORT ?? 3001);
await app.listen({ host, port });
console.log(`Krikbuzz scorebook listening on http://${host}:${port}`);
