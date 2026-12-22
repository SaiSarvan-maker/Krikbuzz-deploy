import Fastify from 'fastify';

const app = Fastify({ logger: true });
app.get('/api/health', async () => ({ status: 'ok' }));

const host = process.env.HOST ?? '0.0.0.0';
const port = Number(process.env.PORT ?? 3001);
await app.listen({ host, port });
