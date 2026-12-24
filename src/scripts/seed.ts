import 'dotenv/config';

import { ObjectId, type Document } from 'mongodb';

import { connectToMongoDB, disconnectFromMongoDB, getDb } from '../config/db.js';
import { ensureIndexes } from '../config/indexes.js';
import { slugify } from '../lib/ids.js';
import { computeFinalPoisha, takaToPoisha } from '../lib/money.js';

const IMG = (id: string) => `https://images.unsplash.com/photo-${id}?auto=format&fit=crop&w=900&q=80`;

import { LOCAL_IMAGES } from './local-images.js';

const CATEGORIES: { name: string; order: number }[] = [
  { name: 'Fresh Vegetables', order: 1 },
  { name: 'Fruits', order: 2 },
  { name: 'Fresh Fish', order: 3 },
  { name: 'Meat & Poultry', order: 4 },
  { name: 'Dairy & Eggs', order: 5 },
  { name: 'Pantry Staples', order: 6 },
  { name: 'Spices & Masala', order: 7 },
  { name: 'Bakery', order: 8 },
  { name: 'Snacks & Beverages', order: 9 },
  { name: 'Frozen', order: 10 },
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


// Curated sales/rating seeds for the home-page featured rail (new inserts only;
// existing documents keep their real, order/review-driven stats).
const CURATED_SALES: Record<string, [number, number, number]> = {
  'Premium Basmati Rice': [142, 4.8, 37],
  'Live Rohu Fish': [128, 4.7, 29],
  'Padma Hilsha Fish': [96, 4.9, 41],
  'Farm Fresh Eggs': [210, 4.6, 52],
  'Fresh Tomatoes': [176, 4.5, 44],
  'Alphonso Mangoes': [88, 4.8, 23],
  'Katla Fish': [74, 4.6, 18],
  'Large Ripe Bananas': [121, 4.4, 26],
  'Sweet Mango': [67, 4.9, 31],
  'Aromatic Rice': [83, 4.7, 19],
  'Soybean Oil': [154, 4.5, 33],
  'Chicken Breast': [119, 4.6, 27],
  'Sonali Chicken': [58, 4.7, 14],
  'Fresh Potato': [203, 4.3, 48],
  'Red Onion': [187, 4.4, 39],
  'Sweet Pumpkin': [45, 4.5, 11],
  'Sweet Yogurt': [39, 4.8, 16],
  'Frozen Paratha': [92, 4.4, 21],
  'Garam Masala': [64, 4.7, 15],
  'Old Dhaka Flaky Bread': [51, 4.9, 22],
};

// [name, categorySlug, storeIndex, unit, priceTaka, discountTaka|null, stock, imageId, tags]
const PRODUCTS: [string, string, number, string, number, number | null, number, string, string[]][] = [
  ['Premium Basmati Rice', 'pantry-staples', 0, '5 kg pack', 850, 765, 40, '1586201375761-83865001e31c', ['rice', 'staple']],
  ['Farm Fresh Eggs', 'dairy-eggs', 0, '12 pcs', 180, null, 60, '1525351484163-7529414344d8', ['eggs', 'protein']],
  ['Full Cream Milk', 'dairy-eggs', 0, '1 litre', 95, null, 80, '1550583724-b2692b85b150', ['milk', 'dairy']],
  ['Country Bread Loaf', 'bakery', 0, 'pc', 70, null, 35, '1509440159596-0249088772ff', ['bread', 'bakery']],
  ['Fresh Tomatoes', 'fresh-vegetables', 0, '1 kg', 60, 45, 100, '1592924357228-91a4daadcfea', ['tomato', 'vegetable']],
  ['Green Chilies', 'fresh-vegetables', 0, '250 g pack', 30, null, 70, '1542838132-92c53300491e', ['chili', 'spice']],
  ['Ripe Bananas', 'fruits', 0, '1 dozen', 90, 75, 55, '1571771894821-ce9b6c11b08e', ['banana', 'fruit']],
  ['Alphonso Mangoes', 'fruits', 0, '1 kg', 420, null, 25, '1610832958506-aa56368176cf', ['mango', 'fruit']],
  ['Live Rohu Fish', 'fresh-fish', 0, '1 kg', 380, 340, 18, '1607623814075-e51df1bdc82f', ['fish', 'rohu']],
  ['Brown Eggs', 'dairy-eggs', 1, '12 pcs', 210, null, 30, '1518569656558-1f25e69d93d7', ['eggs', 'desi']],
  ['Greek Yogurt', 'dairy-eggs', 1, '500 g cup', 160, 130, 45, '1488477181946-6428a0291777', ['yogurt', 'dairy']],
  ['Whole Wheat Atta', 'pantry-staples', 1, '5 kg pack', 320, null, 50, '1586201375761-83865001e31c', ['atta', 'flour']],
  ['Red Lentils (Masoor Dal)', 'pantry-staples', 1, '1 kg', 165, null, 90, '1518843875459-f738682238a6', ['lentils', 'dal']],
  ['Mixed Seasonal Vegetables', 'fresh-vegetables', 1, '2 kg box', 220, 180, 40, '1590779033100-9f60a05a013d', ['vegetables', 'mixed']],
  ['Fresh Oranges', 'fruits', 1, '1 kg', 240, null, 60, '1610832958506-aa56368176cf', ['orange', 'fruit']],
  ['Chicken Breast', 'meat-poultry', 1, '1 kg', 390, 350, 22, '1607623814075-e51df1bdc82f', ['chicken', 'meat']],
  ['Butter Cookies', 'snacks-beverages', 1, '400 g pack', 185, null, 65, '1499636136210-6f4ee915583e', ['cookies', 'snack']],
  ['Cold Brew Coffee', 'snacks-beverages', 1, '250 ml bottle', 220, null, 38, '1559056199-641a0ac8b55e', ['coffee', 'drink']],
  ['Padma Hilsha Fish', 'fresh-fish', 2, '1 kg', 950, 850, 12, '1607623814075-e51df1bdc82f', ['hilsha', 'ilish', 'hilsa', 'fish']],
  ['Premium Pure Ghee', 'pantry-staples', 2, '500 ml jar', 480, null, 28, '1587049352846-4a222e784d38', ['ghee']],
  ['Sona Masuri Rice', 'pantry-staples', 2, '5 kg pack', 620, null, 44, '1586201375761-83865001e31c', ['rice', 'staple']],
  ['Fresh Spinach Bunch', 'fresh-vegetables', 2, 'bunch', 40, null, 75, '1518843875459-f738682238a6', ['spinach', 'leafy']],
  ['Watermelon (Whole)', 'fruits', 2, 'pc', 180, 150, 20, '1610832958506-aa56368176cf', ['watermelon', 'fruit']],
  ['Cheddar Cheese', 'dairy-eggs', 2, '200 g pack', 260, null, 33, '1486297678162-eb2a19b0a32d', ['cheese', 'dairy']],
  ['Artisan Sourdough Loaf', 'bakery', 2, 'pc', 150, null, 16, '1509440159596-0249088772ff', ['sourdough', 'bread']],
  ['Orange Juice', 'snacks-beverages', 2, '1 litre', 140, 119, 58, '1600271886742-f049cd451bba', ['juice', 'drink']],
  ['Chilli Garlic Noodles', 'snacks-beverages', 2, '400 g pack', 130, null, 49, '1621996346565-e3dbc646d9a9', ['noodles', 'snack']],
  // --- Expanded bazar catalogue: DAM Dhaka price anchors, ~46 products per store ---
  ['Fresh Potato', 'fresh-vegetables', 2, '1 kg', 30, null, 5, '1542838132-92c53300491e', ['potato', 'potato']],
  ['Red Onion', 'fresh-vegetables', 0, '1 kg', 55, 47, 44, '1540420773420-3366772f4999', ['onion', 'onion']],
  ['Garlic', 'fresh-vegetables', 1, '500 g', 70, null, 39, '1512621776951-a57141f2eefd', ['garlic', 'garlic']],
  ['Ginger', 'fresh-vegetables', 2, '500 g', 75, null, 39, '1464226184884-fa280b87c399', ['ginger', 'ginger']],
  ['Long Brinjal', 'fresh-vegetables', 0, '1 kg', 95, null, 86, '1466637574441-749b8f19452f', ['brinjal', 'eggplant']],
  ['Round Brinjal', 'fresh-vegetables', 1, '1 kg', 90, null, 62, '1500937386664-56d1dfef3854', ['brinjal', 'eggplant']],
  ['Bottle Gourd', 'fresh-vegetables', 2, 'pc', 85, 72, 86, '1498837167922-ddd27525d352', ['gourd', 'gourd']],
  ['Ash Gourd', 'fresh-vegetables', 0, 'pc', 70, null, 44, '1447175008436-054170c2e979', ['pumpkin', 'gourd']],
  ['Pointed Gourd', 'fresh-vegetables', 1, '1 kg', 80, null, 8, '1518843875459-f738682238a6', ['gourd', 'gourd']],
  ['Okra', 'fresh-vegetables', 2, '500 g', 30, null, 78, '1590779033100-9f60a05a013d', ['okra', 'okra']],
  ['Ridge Gourd', 'fresh-vegetables', 0, '500 g', 35, null, 26, '1542838132-92c53300491e', ['gourd', 'gourd']],
  ['Sponge Gourd', 'fresh-vegetables', 1, '500 g', 28, 24, 74, '1540420773420-3366772f4999', ['gourd', 'gourd']],
  ['Bitter Gourd', 'fresh-vegetables', 2, '500 g', 55, null, 81, '1512621776951-a57141f2eefd', ['bitter gourd', 'bitter']],
  ['Cauliflower', 'fresh-vegetables', 0, 'pc', 60, 51, 15, '1464226184884-fa280b87c399', ['cauliflower', 'cauliflower']],
  ['Cabbage', 'fresh-vegetables', 1, 'pc', 55, 47, 46, '1466637574441-749b8f19452f', ['cabbage', 'cabbage']],
  ['Carrot', 'fresh-vegetables', 2, '1 kg', 95, 81, 27, '1500937386664-56d1dfef3854', ['carrot', 'carrot']],
  ['Cucumber', 'fresh-vegetables', 0, '1 kg', 60, null, 8, '1498837167922-ddd27525d352', ['cucumber', 'cucumber']],
  ['Lemon', 'fresh-vegetables', 1, '4 pcs', 35, null, 86, '1447175008436-054170c2e979', ['lemon', 'lemon']],
  ['Green Papaya', 'fresh-vegetables', 2, '1 kg', 35, null, 5, '1518843875459-f738682238a6', ['papaya', 'papaya']],
  ['Sweet Pumpkin', 'fresh-vegetables', 0, '1 kg', 52, null, 37, '1590779033100-9f60a05a013d', ['pumpkin', 'pumpkin']],
  ['Radish', 'fresh-vegetables', 1, '500 g', 28, null, 6, '1542838132-92c53300491e', ['radish', 'radish']],
  ['Flat Beans', 'fresh-vegetables', 2, '500 g', 40, null, 74, '1540420773420-3366772f4999', ['beans', 'bean']],
  ['Spinach', 'fresh-vegetables', 0, 'bunch', 30, 26, 67, '1512621776951-a57141f2eefd', ['spinach', 'greens']],
  ['Red Spinach', 'fresh-vegetables', 1, 'bunch', 30, null, 61, '1464226184884-fa280b87c399', ['red', 'greens']],
  ['Snake Gourd', 'fresh-vegetables', 2, '500 g', 42, null, 33, '1466637574441-749b8f19452f', ['gourd', 'gourd']],
  ['Cooking Bananas', 'fresh-vegetables', 0, '4 pcs', 45, null, 3, '1500937386664-56d1dfef3854', ['banana', 'banana']],
  ['Large Ripe Bananas', 'fruits', 1, '12 pcs', 180, null, 86, '1490474418585-ba9bad8fd0ea', ['banana', 'banana']],
  ['Sweet Small Bananas', 'fruits', 2, '12 pcs', 200, null, 3, '1571771894821-ce9b6c11b08e', ['banana', 'banana']],
  ['Sweet Mango', 'fruits', 0, '1 kg', 380, null, 61, '1610832958506-aa56368176cf', ['mango', 'mango']],
  ['Golden Mango', 'fruits', 1, '1 kg', 320, null, 69, '1560806887-1e4cd0b6cbd6', ['mango', 'mango']],
  ['Green Mango', 'fruits', 2, '1 kg', 220, 187, 82, '1568702846914-96b305d2aaeb', ['mango', 'sour']],
  ['Jackfruit', 'fruits', 0, 'pc', 350, null, 34, '1553279768-865429fa0078', ['jackfruit', 'jackfruit']],
  ['Malta Orange', 'fruits', 1, '1 kg', 280, null, 19, '1488459716781-31db52582fe9', ['malta', 'orange']],
  ['Fuji Apple', 'fruits', 2, '1 kg', 420, null, 33, '1490474418585-ba9bad8fd0ea', ['apple']],
  ['Green Grapes', 'fruits', 0, '1 kg', 520, null, 44, '1571771894821-ce9b6c11b08e', ['angur', 'grapes']],
  ['Black Grapes', 'fruits', 1, '1 kg', 560, null, 16, '1610832958506-aa56368176cf', ['angur', 'grapes']],
  ['Guava', 'fruits', 2, '1 kg', 190, null, 54, '1560806887-1e4cd0b6cbd6', ['guava', 'guava']],
  ['Ripe Papaya', 'fruits', 0, 'pc', 120, 102, 27, '1568702846914-96b305d2aaeb', ['papaya', 'papaya']],
  ['Katla Fish', 'fresh-fish', 2, '1 kg', 320, null, 50, '1607623814075-e51df1bdc82f', ['katla', 'fish']],
  ['Pangas Fish', 'fresh-fish', 0, '1 kg', 190, null, 47, '1510130387422-82bed34b37e9', ['pangas', 'fish']],
  ['Tilapia Fish', 'fresh-fish', 1, '1 kg', 215, null, 45, '1519708227418-c8fd9a32b7a2', ['tilapia', 'fish']],
  ['Silver Carp Fish', 'fresh-fish', 2, '1 kg', 220, null, 68, '1550989460-0adf9ea622e2', ['silver carp', 'fish']],
  ['Climbing Perch Fish', 'fresh-fish', 0, '1 kg', 235, null, 44, '1607623814075-e51df1bdc82f', ['koi', 'fish']],
  ['Stinging Catfish', 'fresh-fish', 1, '1 kg', 410, null, 86, '1510130387422-82bed34b37e9', ['shing', 'fish']],
  ['Butter Catfish', 'fresh-fish', 2, '1 kg', 520, null, 5, '1519708227418-c8fd9a32b7a2', ['pabda', 'fish']],
  ['Giant Tiger Prawn', 'fresh-fish', 0, '1 kg', 900, null, 0, '1550989460-0adf9ea622e2', ['tiger prawn', 'shrimp']],
  ['Giant Freshwater Prawn', 'fresh-fish', 1, '1 kg', 1150, null, 39, '1607623814075-e51df1bdc82f', ['prawn', 'prawn']],
  ['Small Prawns Mix', 'fresh-fish', 2, '1 kg', 450, 382, 76, '1510130387422-82bed34b37e9', ['prawn', 'shrimp']],
  ['Beef Premium Cut', 'meat-poultry', 0, '1 kg', 790, null, 78, '1504674900247-0877df9cc836', ['beef', 'beef']],
  ['Mutton Khashi', 'meat-poultry', 1, '1 kg', 1200, null, 62, '1551218808-94e220e084d2', ['mutton', 'mutton']],
  ['Broiler Chicken', 'meat-poultry', 2, '1 kg', 175, null, 6, '1602470520998-f4a52199a3d6', ['broiler', 'chicken']],
  ['Sonali Chicken', 'meat-poultry', 0, '1 kg', 290, 246, 20, '1553530666-ba11a7da3888', ['sonali', 'chicken']],
  ['Free-Range Chicken', 'meat-poultry', 1, '1 kg', 480, null, 72, '1504674900247-0877df9cc836', ['desi', 'chicken']],
  ['Duck Meat', 'meat-poultry', 2, '1 kg', 650, 552, 4, '1551218808-94e220e084d2', ['duck', 'duck']],
  ['Beef Mince Keema', 'meat-poultry', 0, '1 kg', 820, null, 21, '1602470520998-f4a52199a3d6', ['keema', 'beef']],
  ['Duck Eggs', 'dairy-eggs', 0, '12 pcs', 200, null, 7, '1550583724-b2692b85b150', ['duck eggs', 'hash dim']],
  ['Milk Powder', 'dairy-eggs', 1, '500 g', 420, null, 15, '1488477181946-6428a0291777', ['milk powder']],
  ['Sweet Yogurt', 'dairy-eggs', 2, '500 g pot', 180, null, 85, '1525351484163-7529414344d8', ['yogurt', 'yogurt']],
  ['Paneer', 'dairy-eggs', 0, '200 g', 320, null, 56, '1518569656558-1f25e69d93d7', ['paneer', 'cheese']],
  ['Butter', 'dairy-eggs', 1, '200 g', 240, null, 7, '1486297678162-eb2a19b0a32d', ['butter']],
  ['Condensed Milk', 'dairy-eggs', 2, '397 g tin', 150, null, 43, '1506976785307-8732e854ad03', ['condensed milk']],
  ['Aromatic Rice', 'pantry-staples', 1, '5 kg pack', 650, null, 53, '1586201375761-83865001e31c', ['rice', 'aromatic rice']],
  ['Fine Rice', 'pantry-staples', 2, '5 kg pack', 430, null, 82, '1587049352846-4a222e784d38', ['rice', 'fine rice']],
  ['Coarse Rice', 'pantry-staples', 0, '5 kg pack', 260, null, 64, '1474979266404-7eaacbcd87c5', ['rice', 'coarse']],
  ['Flattened Rice', 'pantry-staples', 1, '500 g', 50, 42, 46, '1495521821757-a1efb6729352', ['flattened rice', 'rice']],
  ['Puffed Rice', 'pantry-staples', 2, '400 g', 40, null, 23, '1414235077428-338989a2e8c0', ['puffed rice', 'rice']],
  ['Refined Flour', 'pantry-staples', 0, '2 kg', 140, null, 47, '1432139555190-58524dae6a55', ['flour', 'flour']],
  ['Mung Dal', 'pantry-staples', 1, '1 kg', 170, 144, 77, '1586201375761-83865001e31c', ['mung', 'dal']],
  ['Grass Pea Lentils', 'pantry-staples', 2, '1 kg', 90, null, 84, '1587049352846-4a222e784d38', ['khesari', 'dal', 'lentils']],
  ['Chickpeas Chola', 'pantry-staples', 0, '1 kg', 118, null, 79, '1474979266404-7eaacbcd87c5', ['chola', 'dal']],
  ['Soybean Oil', 'pantry-staples', 1, '5 litre', 950, null, 19, '1495521821757-a1efb6729352', ['oil', 'oil']],
  ['Mustard Oil', 'pantry-staples', 2, '1 litre', 240, null, 19, '1414235077428-338989a2e8c0', ['oil', 'mustard']],
  ['Sugar', 'pantry-staples', 0, '1 kg', 110, 94, 8, '1432139555190-58524dae6a55', ['chini', 'sugar']],
  ['Iodised Salt', 'pantry-staples', 1, '1 kg', 38, null, 6, '1586201375761-83865001e31c', ['salt', 'salt']],
  ['Gram Flour', 'pantry-staples', 2, '500 g', 85, null, 67, '1587049352846-4a222e784d38', ['gram flour', 'flour']],
  ['Semolina', 'pantry-staples', 0, '500 g', 70, null, 40, '1474979266404-7eaacbcd87c5', ['semolina', 'semolina']],
  ['Vermicelli', 'pantry-staples', 1, '400 g', 95, 81, 81, '1495521821757-a1efb6729352', ['vermicelli', 'vermicelli']],
  ['Turmeric Powder', 'spices-masala', 1, '200 g', 75, null, 57, '1596040033229-a9821ebd058d', ['turmeric', 'turmeric']],
  ['Dried Red Chili', 'spices-masala', 2, '200 g', 70, null, 17, '1532336414038-cf19250c5757', ['chili', 'chili']],
  ['Black Cumin', 'spices-masala', 0, '100 g', 25, null, 88, '1615485500834-bc10199bc727', ['black cumin']],
  ['Cumin Powder', 'spices-masala', 1, '100 g', 55, null, 3, '1588168333986-5078d3ae3976', ['cumin', 'cumin']],
  ['Coriander Powder', 'spices-masala', 2, '200 g', 60, null, 52, '1596040033229-a9821ebd058d', ['coriander', 'coriander']],
  ['Garam Masala', 'spices-masala', 0, '100 g', 85, null, 33, '1532336414038-cf19250c5757', ['garam masala']],
  ['Bay Leaves', 'spices-masala', 1, '25 g', 20, null, 31, '1615485500834-bc10199bc727', ['bay leaves']],
  ['Cardamom', 'spices-masala', 2, '50 g', 180, 153, 69, '1588168333986-5078d3ae3976', ['cardamom', 'cardamom']],
  ['Cinnamon', 'spices-masala', 0, '50 g', 95, 81, 68, '1596040033229-a9821ebd058d', ['cinnamon', 'cinnamon']],
  ['Black Pepper', 'spices-masala', 1, '100 g', 120, 102, 60, '1532336414038-cf19250c5757', ['black pepper', 'pepper']],
  ['Milk Bread', 'bakery', 2, '400 g loaf', 85, null, 34, '1509440159596-0249088772ff', ['bread', 'milk bread']],
  ['Chocolate Cake', 'bakery', 0, '500 g', 650, null, 72, '1555507036-ab1f4038808a', ['cake', 'chocolate']],
  ['Butter Croissant', 'bakery', 1, '4 pcs', 240, null, 36, '1578985545062-69928b1d9587', ['croissant']],
  ['Dry Fruit Cake', 'bakery', 2, '400 g', 380, null, 22, '1497034825429-c343d7c6a68f', ['fruit cake']],
  ['Old Dhaka Flaky Bread', 'bakery', 0, '4 pcs', 160, null, 8, '1509440159596-0249088772ff', ['bakarkhani', 'old dhaka']],
  ['Spiced Snack Mix', 'snacks-beverages', 0, '400 g pack', 120, 102, 42, '1499636136210-6f4ee915583e', ['chanachur', 'snack']],
  ['Glucose Biscuits', 'snacks-beverages', 1, '300 g pack', 60, 51, 46, '1559056199-641a0ac8b55e', ['biscuit']],
  ['Tea Bags', 'snacks-beverages', 2, '100 pcs box', 380, null, 46, '1600271886742-f049cd451bba', ['tea', 'cha']],
  ['Mango Juice', 'snacks-beverages', 0, '1 litre', 160, null, 49, '1621996346565-e3dbc646d9a9', ['juice', 'mango']],
  ['Cola Soft Drink', 'snacks-beverages', 1, '1.5 litre', 110, null, 63, '1563805042-7684c019e1cb', ['cola', 'drink']],
  ['Potato Chips', 'snacks-beverages', 2, '150 g pack', 70, 60, 7, '1499636136210-6f4ee915583e', ['chips']],
  ['Salted Peanuts', 'snacks-beverages', 0, '400 g pack', 180, null, 44, '1559056199-641a0ac8b55e', ['peanut', 'badam']],
  ['Instant Noodles Family Pack', 'snacks-beverages', 1, '6 pcs', 120, null, 63, '1600271886742-f049cd451bba', ['noodles']],
  ['Lemon Drink', 'snacks-beverages', 2, '250 ml bottle', 60, 51, 75, '1621996346565-e3dbc646d9a9', ['lemon', 'drink']],
  ['Chocolate Cream Biscuits', 'snacks-beverages', 0, '300 g pack', 90, 76, 77, '1563805042-7684c019e1cb', ['biscuit', 'chocolate']],
  ['Frozen Paratha', 'frozen', 1, '12 pcs', 180, null, 53, '1563805042-7684c019e1cb', ['paratha', 'frozen']],
  ['Frozen Peas', 'frozen', 2, '500 g pack', 140, null, 0, '1534483509719-3feaee7c30da', ['peas', 'frozen']],
  ['Frozen Mixed Vegetables', 'frozen', 0, '500 g pack', 130, null, 22, '1519708227418-c8fd9a32b7a2', ['vegetables', 'frozen']],
  ['Vanilla Ice Cream', 'frozen', 1, '700 ml tub', 320, null, 86, '1547592180-85f173990554', ['ice cream']],
  ['Mango Ice Cream', 'frozen', 2, '700 ml tub', 360, null, 20, '1563805042-7684c019e1cb', ['ice cream', 'mango']],
  ['Chicken Meatballs', 'frozen', 0, '500 g pack', 340, null, 33, '1534483509719-3feaee7c30da', ['meatball', 'chicken']],
  ['Fish Fingers', 'frozen', 1, '400 g pack', 380, null, 77, '1519708227418-c8fd9a32b7a2', ['fish finger']],
  ['Frozen Shrimp Cleaned', 'frozen', 2, '500 g pack', 620, null, 86, '1547592180-85f173990554', ['shrimp', 'frozen']],
  ['Kulfi Ice Cream', 'frozen', 0, '4 pcs', 200, null, 38, '1563805042-7684c019e1cb', ['kulfi', 'ice cream']],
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


  // One-time English renames: migrate existing docs (same _id, stats and
  // order/review references survive) from Banglish names to English names.
  const RENAMES: Record<string, string> = {
    'Deshi Potato': 'Fresh Potato',
    'Ginger Deshi': 'Ginger',
    'Bottle Gourd Lau': 'Bottle Gourd',
    'Ash Gourd Kumra': 'Ash Gourd',
    'Pointed Gourd Potol': 'Pointed Gourd',
    'Okra Dherosh': 'Okra',
    'Ridge Gourd Jhinga': 'Ridge Gourd',
    'Sponge Gourd Dhundul': 'Sponge Gourd',
    'Bitter Gourd Korola': 'Bitter Gourd',
    'Cauliflower Fulkopi': 'Cauliflower',
    'Cabbage Badhakopi': 'Cabbage',
    'Carrot Gajor': 'Carrot',
    'Cucumber Shosha': 'Cucumber',
    'Lemon Lebu': 'Lemon',
    'Green Papaya Kacha Pepe': 'Green Papaya',
    'Sweet Pumpkin Misti Kumra': 'Sweet Pumpkin',
    'Radish Mulak': 'Radish',
    'Flat Bean Shim': 'Flat Beans',
    'Palong Shak Spinach': 'Spinach',
    'Red Spinach Lal Shak': 'Red Spinach',
    'Snake Gourd Chichinga': 'Snake Gourd',
    'Green Banana Kacha Kola': 'Cooking Bananas',
    'Sagor Kola': 'Large Ripe Bananas',
    'Champa Kola': 'Sweet Small Bananas',
    'Green Mango Kacha Aam': 'Green Mango',
    'Jackfruit Kathal': 'Jackfruit',
    'Guava Peyara': 'Guava',
    'Ripe Papaya Pepe': 'Ripe Papaya',
    'Koi Fish': 'Climbing Perch Fish',
    'Shing Fish': 'Stinging Catfish',
    'Pabda Fish': 'Butter Catfish',
    'Bagda Shrimp': 'Giant Tiger Prawn',
    'Golda Prawn': 'Giant Freshwater Prawn',
    'Small Chingri Mix': 'Small Prawns Mix',
    'Mishti Doi': 'Sweet Yogurt',
    'Chinigura Rice': 'Aromatic Rice',
    'Miniket Rice': 'Fine Rice',
    'Flattened Rice Chira': 'Flattened Rice',
    'Puffed Rice Muri': 'Puffed Rice',
    'Maida Flour': 'Refined Flour',
    'Gram Flour Besan': 'Gram Flour',
    'Semolina Suji': 'Semolina',
    'Vermicelli Shemai': 'Vermicelli',
    'Turmeric Powder Holud': 'Turmeric Powder',
    'Dried Red Chili Shukna Morich': 'Dried Red Chili',
    'Black Cumin Kalojira': 'Black Cumin',
    'Cumin Jeera': 'Cumin Powder',
    'Coriander Powder Dhonia': 'Coriander Powder',
    'Bay Leaves Tejpata': 'Bay Leaves',
    'Cardamom Elach': 'Cardamom',
    'Cinnamon Dalchini': 'Cinnamon',
    'Black Pepper Golmorich': 'Black Pepper',
    'Bakarkhani': 'Old Dhaka Flaky Bread',
    'Chanachur': 'Spiced Snack Mix',
    'Desi Brown Eggs': 'Brown Eggs',
    'Desi Chicken': 'Free-Range Chicken',
    'Amrapali Mango': 'Sweet Mango',
    'Fazli Mango': 'Golden Mango',
    'Khesari Dal': 'Grass Pea Lentils',
  };
  for (const [oldName, newName] of Object.entries(RENAMES)) {
    const oldSlug = slugify(oldName);
    const existing = await db.collection('products').findOne({ slug: oldSlug });
    if (existing && String(existing.name) === oldName) {
      await db.collection('products').updateOne(
        { _id: existing._id },
        { $set: { name: newName, slug: slugify(newName), updatedAt: now } },
      );
    }
  }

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
      image: LOCAL_IMAGES[name] ?? IMG(imageId),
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
          ratingAvg: CURATED_SALES[name]?.[1] ?? 0,
          ratingCount: CURATED_SALES[name]?.[2] ?? 0,
          ratingSum: CURATED_SALES[name] ? Math.round(CURATED_SALES[name][1] * CURATED_SALES[name][2]) : 0,
          soldCount: CURATED_SALES[name]?.[0] ?? 0,
          createdAt: now,
        },
      },
      { upsert: true },
    );
    const curated = CURATED_SALES[name];
    if (curated) {
      await db.collection('products').updateOne(
        { slug },
        { $set: { soldCount: curated[0], ratingAvg: curated[1], ratingCount: curated[2], ratingSum: Math.round(curated[1] * curated[2]) } },
      );
    }
  }
  console.log(`Seeded ${PRODUCTS.length} products (stock reset to seed values on re-run).`);

  // Retire the old combined category now that fish/meat products migrated.
  const legacy = await db.collection('categories').findOne({ slug: 'meat-fish' });
  if (legacy) {
    const remaining = await db.collection('products').countDocuments({ category: 'meat-fish' });
    if (remaining === 0) {
      await db.collection('categories').deleteOne({ slug: 'meat-fish' });
      console.log('Retired legacy category: meat-fish.');
    }
  }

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
