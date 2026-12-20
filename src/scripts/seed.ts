import 'dotenv/config';

import { ObjectId, type Document } from 'mongodb';

import { connectToMongoDB, disconnectFromMongoDB, getDb } from '../config/db.js';
import { ensureIndexes } from '../config/indexes.js';
import { slugify } from '../lib/ids.js';
import { computeFinalPoisha, takaToPoisha } from '../lib/money.js';

const IMG = (id: string) => `https://images.unsplash.com/photo-${id}?auto=format&fit=crop&w=900&q=80`;

const CATEGORIES: { name: string; order: number }[] = [
  { name: 'Fresh Vegetables', order: 1 },
  { name: 'Fruits', order: 2 },
  { name: 'Dairy & Eggs', order: 3 },
  { name: 'Meat & Fish', order: 4 },
  { name: 'Bakery', order: 5 },
  { name: 'Pantry Staples', order: 6 },
  { name: 'Snacks & Beverages', order: 7 },
  { name: 'Frozen', order: 8 },
];

const STORES: {
  name: string;
  area: string;
  address: string;
  phone: string;
  deliveryFee: number;
  freeDeliveryOver: number;
  rating: number;
}[] = [
  {
    name: 'GreenBasket Fresh Point',
    area: 'Dhanmondi',
    address: 'House 12, Road 5, Dhanmondi, Dhaka 1205',
    phone: '+8801700000001',
    deliveryFee: 60,
    freeDeliveryOver: 1000,
    rating: 4.8,
  },
  {
    name: 'Daily Needs Store',
    area: 'Uttara',
    address: 'Sector 7, Uttara, Dhaka 1230',
    phone: '+8801700000002',
    deliveryFee: 50,
    freeDeliveryOver: 800,
    rating: 4.6,
  },
  {
    name: 'Dhaka Grocery Hub',
    area: 'Mirpur',
    address: 'Mirpur 10 Roundabout, Dhaka 1216',
    phone: '+8801700000003',
    deliveryFee: 80,
    freeDeliveryOver: 1500,
    rating: 4.7,
  },
];

// [name, categorySlug, storeIndex, unit, priceTaka, discountTaka|null, stock, imageId, tags]
const PRODUCTS: [string, string, number, string, number, number | null, number, string, string[]][] = [
  ['Premium Basmati Rice', 'pantry-staples', 0, '5 kg pack', 850, 765, 40, '1586201375761-83865001e31c', ['rice', 'staple']],
  ['Farm Fresh Eggs', 'dairy-eggs', 0, '12 pcs', 180, null, 60, '1582722872445-44dc5b2e3c8f', ['eggs', 'protein']],
  ['Full Cream Milk', 'dairy-eggs', 0, '1 litre', 95, null, 80, '1550583724-b2692b85b150', ['milk', 'dairy']],
  ['Country Bread Loaf', 'bakery', 0, 'pc', 70, null, 35, '1509440159596-0249088772ff', ['bread', 'bakery']],
  ['Fresh Tomatoes', 'fresh-vegetables', 0, '1 kg', 60, 45, 100, '1592924357228-91a4daadcfea', ['tomato', 'vegetable']],
  ['Green Chilies', 'fresh-vegetables', 0, '250 g pack', 30, null, 70, '1542838132-92c53300491e', ['chili', 'spice']],
  ['Ripe Bananas', 'fruits', 0, '1 dozen', 90, 75, 55, '1571771894821-ce9b6c11b08e', ['banana', 'fruit']],
  ['Alphonso Mangoes', 'fruits', 0, '1 kg', 420, null, 25, '1610832958506-aa56368176cf', ['mango', 'fruit']],
  ['Live Rohu Fish', 'meat-fish', 0, '1 kg', 380, 340, 18, '1607623814075-e51df1bdc82f', ['fish', 'rohu']],
  ['Desi Brown Eggs', 'dairy-eggs', 1, '12 pcs', 210, null, 30, '1582722872445-44dc5b2e3c8f', ['eggs', 'desi']],
  ['Greek Yogurt', 'dairy-eggs', 1, '500 g cup', 160, 130, 45, '1488477181946-6428a0291777', ['yogurt', 'dairy']],
  ['Whole Wheat Atta', 'pantry-staples', 1, '5 kg pack', 320, null, 50, '1586201375761-83865001e31c', ['atta', 'flour']],
  ['Red Lentils (Masoor Dal)', 'pantry-staples', 1, '1 kg', 165, null, 90, '1518843875459-f738682238a6', ['lentils', 'dal']],
  ['Mixed Seasonal Vegetables', 'fresh-vegetables', 1, '2 kg box', 220, 180, 40, '1590779033100-9f60a05a013d', ['vegetables', 'mixed']],
  ['Fresh Oranges', 'fruits', 1, '1 kg', 240, null, 60, '1610832958506-aa56368176cf', ['orange', 'fruit']],
  ['Chicken Breast', 'meat-fish', 1, '1 kg', 390, 350, 22, '1607623814075-e51df1bdc82f', ['chicken', 'meat']],
  ['Butter Cookies', 'snacks-beverages', 1, '400 g pack', 185, null, 65, '1499636136210-6f4ee915583e', ['cookies', 'snack']],
  ['Cold Brew Coffee', 'snacks-beverages', 1, '250 ml bottle', 220, null, 38, '1559056199-641a0ac8b55e', ['coffee', 'drink']],
  ['Padma Hilsha Fish', 'meat-fish', 2, '1 kg', 950, 850, 12, '1607623814075-e51df1bdc82f', ['hilsha', 'fish']],
  ['Premium Pure Ghee', 'pantry-staples', 2, '500 ml jar', 480, null, 28, '1587049352846-4a222e784d38', ['ghee']],
  ['Sona Masuri Rice', 'pantry-staples', 2, '5 kg pack', 620, null, 44, '1586201375761-83865001e31c', ['rice', 'staple']],
  ['Fresh Spinach Bunch', 'fresh-vegetables', 2, 'bunch', 40, null, 75, '1518843875459-f738682238a6', ['spinach', 'leafy']],
  ['Watermelon (Whole)', 'fruits', 2, 'pc', 180, 150, 20, '1610832958506-aa56368176cf', ['watermelon', 'fruit']],
  ['Cheddar Cheese', 'dairy-eggs', 2, '200 g pack', 260, null, 33, '1486297678162-eb2a19b0a32d', ['cheese', 'dairy']],
  ['Artisan Sourdough Loaf', 'bakery', 2, 'pc', 150, null, 16, '1509440159596-0249088772ff', ['sourdough', 'bread']],
  ['Orange Juice', 'snacks-beverages', 2, '1 litre', 140, 119, 58, '1600271886742-f049cd451bba', ['juice', 'drink']],
  ['Chilli Garlic Noodles', 'snacks-beverages', 2, '400 g pack', 130, null, 49, '1621996346565-e3dbc646d9a9', ['noodles', 'snack']],
];

async function main() {
  await connectToMongoDB();
  await ensureIndexes();
  const db = getDb();
  const now = new Date();

  for (const cat of CATEGORIES) {
    const slug = slugify(cat.name);
    await db.collection('categories').updateOne(
      { slug },
      {
        $set: { name: cat.name, slug, order: cat.order, updatedAt: now },
        $setOnInsert: { _id: new ObjectId(), createdAt: now },
      },
      { upsert: true },
    );
  }
  console.log(`Seeded ${CATEGORIES.length} categories.`);

  const storeIds: ObjectId[] = [];
  for (const store of STORES) {
    const slug = slugify(store.name);
    const existing = await db.collection('stores').findOne({ slug });
    const id = existing?._id ?? new ObjectId();
    await db.collection('stores').updateOne(
      { slug },
      {
        $set: {
          name: store.name,
          slug,
          description: `${store.name} — everyday groceries sourced fresh daily in ${store.area}, Dhaka.`,
          area: store.area,
          address: store.address,
          phone: store.phone,
          logo: null,
          banner: null,
          deliveryFeePoisha: takaToPoisha(store.deliveryFee),
          freeDeliveryOverPoisha: takaToPoisha(store.freeDeliveryOver),
          status: 'active',
          rating: store.rating,
          updatedAt: now,
        },
        $setOnInsert: { _id: id, managerId: null, createdAt: now },
      },
      { upsert: true },
    );
    storeIds.push(existing?._id ?? id);
  }
  console.log(`Seeded ${STORES.length} stores.`);

  for (const [name, category, storeIndex, unit, price, discount, stock, imageId, tags] of PRODUCTS) {
    const slug = slugify(name);
    const pricePoisha = takaToPoisha(price);
    const discountPoisha = discount != null ? takaToPoisha(discount) : null;
    const doc: Document = {
      name,
      slug,
      description: `${name} — quality checked at ${STORES[storeIndex].name}, sold per ${unit}.`,
      category,
      unit,
      pricePoisha,
      discountPricePoisha: discountPoisha,
      finalPricePoisha: computeFinalPoisha(pricePoisha, discountPoisha),
      stock,
      lowStockAt: 5,
      image: IMG(imageId),
      tags,
      storeId: storeIds[storeIndex],
      managerId: null,
      status: 'active',
      updatedAt: now,
    };
    await db.collection('products').updateOne(
      { slug },
      {
        $set: doc,
        $setOnInsert: {
          _id: new ObjectId(),
          ratingAvg: 0,
          ratingCount: 0,
          ratingSum: 0,
          soldCount: 0,
          createdAt: now,
        },
      },
      { upsert: true },
    );
  }
  console.log(`Seeded ${PRODUCTS.length} products (stock reset to seed values on re-run).`);

  const coupons: Document[] = [
    {
      code: 'WELCOME10',
      type: 'percent',
      value: 10,
      amountPoisha: null,
      capPoisha: takaToPoisha(200),
      minSpendPoisha: takaToPoisha(500),
      usageLimit: null,
      perUserLimit: 1,
      startsAt: null,
      endsAt: null,
      active: true,
    },
    {
      code: 'SAVE50',
      type: 'flat',
      value: null,
      amountPoisha: takaToPoisha(50),
      capPoisha: null,
      minSpendPoisha: takaToPoisha(500),
      usageLimit: null,
      perUserLimit: 1,
      startsAt: null,
      endsAt: null,
      active: true,
    },
  ];
  for (const coupon of coupons) {
    await db.collection('coupons').updateOne(
      { code: coupon.code },
      { $set: { ...coupon, updatedAt: now }, $setOnInsert: { _id: new ObjectId(), createdAt: now } },
      { upsert: true },
    );
  }
  console.log('Seeded demo coupons: WELCOME10 (10% off, cap BDT 200, min BDT 500), SAVE50 (flat BDT 50, min BDT 500).');
  console.log('\nNext: register users in the client, then promote/assign them, e.g.');
  console.log('  npm run user:set-role -- --email=admin@example.com --role=admin');
  console.log('  npm run user:set-role -- --email=manager@example.com --role=manager --store=greenbasket-fresh-point');

  await disconnectFromMongoDB();
}

main()
  .then(() => process.exit(0))
  .catch((error) => {
    console.error('Seed failed:', error);
    process.exit(1);
  });
