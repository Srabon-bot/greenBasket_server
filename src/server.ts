import 'dotenv/config';

import app, { port } from './app.js';
import { connectToMongoDB, disconnectFromMongoDB } from './config/db.js';
import { ensureIndexes } from './config/indexes.js';
import { validateAuthConfig, warmJwksConfig } from './middleware/verifyToken.js';

async function startServer() {
  if (process.env.VERCEL) return;

  validateAuthConfig();
  warmJwksConfig();
  await connectToMongoDB();
  await ensureIndexes().catch((error) => {
    console.error('Index setup failed (continuing):', error instanceof Error ? error.message : error);
  });

  const server = app.listen(port, () => {
    console.log(`GreenBasket server running on http://localhost:${port}`);
  });

  const shutdown = async () => {
    console.log('\nShutting down server gracefully...');
    server.close(async () => {
      await disconnectFromMongoDB();
      console.log('MongoDB connection closed.');
      process.exit(0);
    });
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

if (!process.env.VERCEL) {
  startServer().catch((error: unknown) => {
    console.error('Failed to start GreenBasket server:', error instanceof Error ? error.message : error);
    process.exit(1);
  });
}

export default app;
