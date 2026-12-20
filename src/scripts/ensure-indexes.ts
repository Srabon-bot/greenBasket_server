import 'dotenv/config';

import { connectToMongoDB, disconnectFromMongoDB } from '../config/db.js';
import { ensureIndexes } from '../config/indexes.js';

async function main() {
  await connectToMongoDB();
  await ensureIndexes();
  await disconnectFromMongoDB();
}

main()
  .then(() => process.exit(0))
  .catch((error) => {
    console.error('Failed to ensure indexes:', error);
    process.exit(1);
  });
