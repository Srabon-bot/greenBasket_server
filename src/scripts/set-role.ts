import 'dotenv/config';

import { ObjectId } from 'mongodb';

import { connectToMongoDB, disconnectFromMongoDB, getDb } from '../config/db.js';

function arg(name: string): string | undefined {
  const hit = process.argv.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : undefined;
}

async function main() {
  const email = arg('email')?.trim().toLowerCase();
  const role = arg('role');
  const storeSlug = arg('store');
  const status = arg('status');

  if (!email || !role || !['customer', 'manager', 'admin'].includes(role)) {
    console.error('Usage: npm run user:set-role -- --email=user@example.com --role=admin|manager|customer [--store=store-slug] [--status=active|suspended]');
    process.exit(1);
  }

  await connectToMongoDB();
  const db = getDb();
  const user = await db.collection('user').findOne({ email });
  if (!user) {
    console.error(`No user with email ${email}. Register the account in the client first, then re-run.`);
    await disconnectFromMongoDB();
    process.exit(1);
  }

  const fields: Record<string, unknown> = { role, updatedAt: new Date() };
  if (status === 'active' || status === 'suspended') fields.status = status;

  if (storeSlug) {
    const store = await db.collection('stores').findOne({ slug: storeSlug });
    if (!store) {
      console.error(`No store with slug ${storeSlug}.`);
      await disconnectFromMongoDB();
      process.exit(1);
    }
    await db.collection('stores').updateMany(
      { managerId: user._id },
      { $set: { managerId: null, updatedAt: new Date() } },
    );
    await db.collection('stores').updateOne(
      { _id: store._id },
      { $set: { managerId: user._id, updatedAt: new Date() } },
    );
    fields.storeId = store._id;
    fields.role = 'manager';
  } else if (role !== 'manager') {
    await db.collection('stores').updateMany(
      { managerId: user._id },
      { $set: { managerId: null, updatedAt: new Date() } },
    );
    fields.storeId = null;
  }

  await db.collection('user').updateOne({ _id: user._id as ObjectId }, { $set: fields });
  console.log(`Updated ${email}: role=${String(fields.role)} storeId=${fields.storeId ? String(fields.storeId) : 'none'}`);
  await disconnectFromMongoDB();
}

main()
  .then(() => process.exit(0))
  .catch((error) => {
    console.error('set-role failed:', error);
    process.exit(1);
  });
