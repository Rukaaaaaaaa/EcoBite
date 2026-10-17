// 30 clearly-labelled TEST food bags for exercising the AI Assistant against persistent data.
//
//   node scripts/ai-test-bags.mjs            dry run: prints the target and what WOULD change, writes nothing
//   node scripts/ai-test-bags.mjs --apply    upserts the 30 bags (idempotent: re-running changes nothing new)
//   node scripts/ai-test-bags.mjs --list     lists the test bags currently in the database
//   node scripts/ai-test-bags.mjs --remove   deletes ONLY these 30 ids, and only if they still carry testData:true
//
// Uses MONGODB_URI from backend/.env (never printed). Only the `foodbags` collection is touched, and only documents whose
// _id starts with `bag_test_ai_`. No collection, index or schema is created; restaurants are only read.
// How a test bag is recognised: _id `bag_test_ai_NN`, name prefix "[TEST] ", `testData: true`, `testBatch`.
// Composition data is the script author's own recipe, NOT restaurant-confirmed: allergensVerifiedAt/By stay null, no HALAL tag is ever set.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const { MongoClient } = createRequire(join(root, 'package.json'))('mongodb');

const BATCH = 'ai-assistant-2026-10-14';
const PREFIX = 'bag_test_ai_';
const W = (start, end) => ({ label: `${start} – ${end}`, start, end });

const MEAT = new Set(['BEEF', 'PORK', 'CHICKEN', 'MEAT', 'FISH', 'SHRIMP', 'SHELLFISH', 'SEAFOOD']);
const SEA = ['SHRIMP', 'SHELLFISH', 'FISH', 'SEAFOOD'];

// [restaurant, name, contents, ingredients (canonical list only), categoryTags, price, originalPrice, left, window, art, spicy?]
const BAGS = [
  // res_02 Sushi House
  ['res_02', 'Cơm cuộn cá hồi', ['Cơm cuộn cá hồi', 'Rong biển', 'Wasabi'], ['FISH', 'SOY'], ['RICE', 'SEAFOOD', 'DINNER'], 55000, 110000, 4, W('17:00', '20:30'), 'sushi'],
  ['res_02', 'Sushi tôm chiên', ['Sushi tôm chiên giòn', 'Cơm giấm', 'Sốt mayonnaise trứng'], ['SHRIMP', 'GLUTEN', 'EGG'], ['RICE', 'SEAFOOD', 'DINNER'], 62000, 120000, 3, W('17:30', '21:00'), 'sushi'],
  ['res_02', 'Cơm cuộn rau củ chay', ['Cơm cuộn rau củ', 'Đậu hũ chiên', 'Rong biển', 'Dưa leo', 'Cà rốt'], ['SOY'], ['RICE', 'VEGETARIAN', 'LIGHT_MEAL', 'DINNER'], 38000, 70000, 5, W('16:30', '20:00'), 'rice'],
  ['res_02', 'Cơm cuộn trứng cuộn', ['Cơm cuộn', 'Trứng cuộn kiểu Nhật', 'Nước tương'], ['EGG', 'SOY'], ['RICE', 'LUNCH'], 42000, 80000, 4, W('16:30', '19:30'), 'sushi'],
  ['res_02', 'Bento gà teriyaki', ['Gà nướng sốt teriyaki', 'Cơm trắng', 'Rau củ luộc', 'Nước tương'], ['CHICKEN', 'SOY', 'GLUTEN'], ['RICE', 'HIGH_PROTEIN', 'FILLING', 'DINNER'], 68000, 130000, 2, W('18:00', '21:30'), 'rice'],
  ['res_02', 'Sashimi mix nhỏ', ['Cá hồi sống', 'Cá ngừ sống', 'Wasabi'], ['FISH', 'RAW'], ['SEAFOOD', 'DINNER'], 85000, 160000, 0, W('18:00', '21:00'), 'sushi'],
  // res_03 Bún Bò Cay
  ['res_03', 'Bún bò Huế cay', ['Bún bò Huế', 'Thịt bò', 'Giò heo', 'Sả ớt'], ['BEEF', 'PORK', 'ONION_GARLIC', 'SPICY'], ['NOODLES', 'SPICY', 'SOUP_WARM', 'DINNER'], 45000, 85000, 5, W('16:30', '21:00'), 'noodle', true],
  ['res_03', 'Bún chả Hà Nội', ['Bún', 'Chả thịt heo nướng', 'Rau sống', 'Nước chấm tỏi'], ['PORK', 'ONION_GARLIC', 'SOY'], ['NOODLES', 'LUNCH', 'DINNER'], 48000, 90000, 4, W('16:30', '20:00'), 'noodle'],
  ['res_03', 'Miến gà', ['Miến', 'Thịt gà', 'Hành lá', 'Hành phi'], ['CHICKEN', 'ONION_GARLIC'], ['NOODLES', 'SOUP_WARM', 'LIGHT_MEAL', 'DINNER'], 40000, 75000, 6, W('17:00', '21:00'), 'noodle'],
  ['res_03', 'Bún đậu mắm tôm', ['Bún', 'Đậu hũ chiên', 'Thịt heo luộc', 'Mắm tôm'], ['SOY', 'PORK', 'SHRIMP'], ['NOODLES', 'DINNER'], 52000, 95000, 3, W('17:30', '21:30'), 'noodle'],
  ['res_03', 'Bún riêu cua', ['Bún', 'Riêu cua', 'Trứng', 'Cà chua'], ['SHELLFISH', 'EGG'], ['NOODLES', 'SEAFOOD', 'SOUP_WARM', 'DINNER'], 46000, 85000, 3, W('16:30', '20:30'), 'noodle'],
  ['res_03', 'Bún chay rau nấm', ['Bún', 'Nấm các loại', 'Đậu hũ', 'Rau cải'], ['SOY'], ['NOODLES', 'VEGETARIAN', 'SOUP_WARM', 'DINNER'], 35000, 65000, 0, W('17:00', '20:30'), 'noodle'],
  // res_04 Cơm Niêu Quê
  ['res_04', 'Cơm niêu thịt kho', ['Cơm niêu', 'Thịt heo kho trứng', 'Canh rau', 'Hành tỏi'], ['PORK', 'EGG', 'ONION_GARLIC'], ['RICE', 'FILLING', 'DINNER'], 38000, 72000, 5, W('16:30', '21:00'), 'clay'],
  ['res_04', 'Cơm gà xối mỡ', ['Cơm', 'Gà chiên xối mỡ', 'Dưa leo'], ['CHICKEN', 'OILY'], ['RICE', 'HIGH_PROTEIN', 'FILLING', 'LUNCH'], 42000, 80000, 4, W('16:30', '20:00'), 'rice'],
  ['res_04', 'Cơm sườn nướng', ['Cơm', 'Sườn heo nướng', 'Đồ chua', 'Nước tương'], ['PORK', 'SOY', 'ONION_GARLIC'], ['RICE', 'FILLING', 'DINNER'], 45000, 85000, 4, W('17:00', '21:30'), 'rice'],
  ['res_04', 'Cơm cá kho tộ', ['Cơm niêu', 'Cá kho tộ', 'Rau muống luộc'], ['FISH', 'SALTY'], ['RICE', 'SEAFOOD', 'DINNER'], 40000, 75000, 3, W('17:00', '20:30'), 'clay'],
  ['res_04', 'Cơm chay đậu hũ sả ớt', ['Cơm', 'Đậu hũ chiên sả ớt', 'Rau xào', 'Nước tương'], ['SOY', 'SPICY'], ['RICE', 'VEGETARIAN', 'SPICY', 'LUNCH'], 32000, 60000, 6, W('16:30', '19:30'), 'rice', true],
  ['res_04', 'Cơm bò lúc lắc', ['Cơm', 'Thịt bò xào lúc lắc', 'Hành tây', 'Khoai tây'], ['BEEF', 'ONION_GARLIC'], ['RICE', 'HIGH_PROTEIN', 'DINNER'], 58000, 110000, 2, W('18:00', '21:30'), 'rice'],
  // res_05 Salad Nhà Gấu
  ['res_05', 'Salad ức gà', ['Xà lách', 'Ức gà áp chảo', 'Phô mai', 'Cà chua bi'], ['CHICKEN', 'DAIRY'], ['HEALTHY', 'HIGH_PROTEIN', 'LIGHT_MEAL', 'DINNER'], 52000, 98000, 4, W('16:30', '20:00'), 'salad'],
  ['res_05', 'Salad tôm bơ', ['Xà lách', 'Tôm luộc', 'Bơ', 'Sốt chanh'], ['SHRIMP'], ['HEALTHY', 'SEAFOOD', 'LIGHT_MEAL', 'DINNER'], 60000, 110000, 3, W('17:00', '21:00'), 'salad'],
  ['res_05', 'Salad hạt và đậu phộng', ['Rau mầm', 'Đậu phộng rang', 'Hạt điều', 'Dầu ô liu'], ['PEANUT', 'TREE_NUT'], ['HEALTHY', 'VEGETARIAN', 'LIGHT_MEAL', 'LUNCH'], 48000, 90000, 3, W('16:30', '19:30'), 'salad'],
  ['res_05', 'Salad rau củ nướng', ['Bí đỏ nướng', 'Bông cải xanh', 'Cà rốt', 'Dầu ô liu'], [], ['HEALTHY', 'VEGETARIAN', 'LIGHT_MEAL', 'LUNCH'], 36000, 68000, 5, W('16:30', '20:30'), 'salad'],
  ['res_05', 'Bowl trứng và phô mai', ['Xà lách', 'Trứng luộc', 'Phô mai', 'Bắp ngô'], ['EGG', 'DAIRY'], ['HEALTHY', 'VEGETARIAN', 'LIGHT_MEAL', 'LUNCH'], 50000, 95000, 4, W('17:00', '21:00'), 'salad'],
  ['res_05', 'Wrap rau củ hummus', ['Bánh wrap', 'Hummus hạt đậu xay', 'Rau củ', 'Xà lách'], ['GLUTEN'], ['HEALTHY', 'VEGETARIAN', 'LIGHT_MEAL', 'LUNCH'], 44000, 82000, 0, W('16:30', '19:00'), 'salad'],
  // res_06 Chè Sen Bà Tâm
  ['res_06', 'Chè đậu xanh', ['Đậu xanh', 'Nước cốt dừa', 'Đường'], ['SWEET'], ['DESSERT', 'VEGETARIAN'], 22000, 40000, 6, W('16:30', '21:00'), 'dessert'],
  ['res_06', 'Chè thái', ['Trái cây', 'Thạch', 'Sữa đặc', 'Nước cốt dừa'], ['DAIRY', 'SWEET', 'COLD'], ['DESSERT', 'VEGETARIAN'], 28000, 50000, 5, W('16:30', '21:30'), 'dessert'],
  ['res_06', 'Bánh flan caramel', ['Bánh flan', 'Caramel', 'Sữa tươi', 'Trứng'], ['EGG', 'DAIRY', 'SWEET'], ['DESSERT', 'VEGETARIAN'], 20000, 38000, 8, W('16:30', '21:30'), 'dessert'],
  ['res_06', 'Chè đậu phộng', ['Chè đậu phộng', 'Đậu phộng rang', 'Đường'], ['PEANUT', 'SWEET'], ['DESSERT', 'VEGETARIAN'], 24000, 45000, 4, W('17:00', '21:00'), 'dessert'],
  ['res_06', 'Kem dừa', ['Kem dừa', 'Nước cốt dừa', 'Dừa nạo'], ['COLD', 'SWEET'], ['DESSERT', 'VEGETARIAN'], 30000, 55000, 3, W('17:00', '21:30'), 'dessert'],
  ['res_06', 'Trà đào cam sả', ['Trà đào', 'Cam', 'Sả', 'Đào miếng'], ['SOUR', 'COLD'], ['DRINK', 'VEGETARIAN'], 26000, 45000, 7, W('16:30', '21:30'), 'dessert'],
];

/** Everything about composition is derived from `ingredients` so the flags, the diet tags and the list can never disagree. */
function toDoc([restaurantId, name, contents, ingredients, categoryTags, price, originalPrice, left, pickupWindow, art, spicy], index) {
  const has = (...items) => items.some((i) => ingredients.includes(i));
  const veg = !ingredients.some((i) => MEAT.has(i));
  const vegan = veg && !has('EGG', 'DAIRY');
  return {
    _id: `${PREFIX}${String(index + 1).padStart(2, '0')}`,
    restaurantId,
    name: `[TEST] ${name}`,
    summary: contents.join(', '),
    originalPrice,
    price,
    left,
    pickupWindow,
    art,
    contents,
    allergens: {
      peanut: has('PEANUT'),
      seafood: has(...SEA),
      gluten: has('GLUTEN'),
      dairy: has('DAIRY'),
      egg: has('EGG'),
      spicy: Boolean(spicy) || has('SPICY'),
    },
    ingredients,
    dietTags: vegan ? ['VEGETARIAN', 'VEGAN'] : veg ? ['VEGETARIAN'] : [],
    categoryTags,
    // Not confirmed by any restaurant: the AI must treat these as the script author's own data.
    allergensVerifiedAt: null,
    allergensVerifiedBy: null,
    lastCall: false,
    testData: true,
    testBatch: BATCH,
  };
}

export const DOCS = BAGS.map(toDoc);
export const IDS = DOCS.map((d) => d._id);

async function main() {
  const mode = process.argv.includes('--apply') ? 'apply' : process.argv.includes('--remove') ? 'remove' : process.argv.includes('--list') ? 'list' : 'dry-run';
  const env = Object.fromEntries(
    readFileSync(join(root, '.env'), 'utf8').split(/\r?\n/).filter((l) => /^\w+=/.test(l)).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1).trim()]),
  );
  if (!env.MONGODB_URI) throw new Error('MONGODB_URI is not set in backend/.env: refusing to guess a database.');
  const client = new MongoClient(env.MONGODB_URI, { serverSelectionTimeoutMS: 15000 });
  await client.connect();
  try {
    const db = client.db();
    const host = new URL(env.MONGODB_URI.replace(/^mongodb(\+srv)?:/, 'http:')).host.split('@').pop();
    console.log(`mode=${mode} target: host=${host} database=${db.databaseName} collection=foodbags`);
    const bags = db.collection('foodbags');

    if (mode === 'list') {
      for (const b of await bags.find({ _id: { $regex: `^${PREFIX}` } }).sort({ _id: 1 }).toArray()) console.log(b._id, b.restaurantId, b.name, b.price, `left=${b.left}`);
      return;
    }
    if (mode === 'remove') {
      const res = await bags.deleteMany({ _id: { $in: IDS }, testData: true });
      console.log(`removed ${res.deletedCount} test bags (only ids in this script that still carry testData:true)`);
      return;
    }

    const restaurants = new Set((await db.collection('restaurants').find({}, { projection: { _id: 1 } }).toArray()).map((r) => r._id));
    const missing = [...new Set(DOCS.map((d) => d.restaurantId))].filter((r) => !restaurants.has(r));
    if (missing.length) throw new Error(`restaurants not found: ${missing.join(', ')}. Nothing written.`);
    const existing = await bags.find({ _id: { $in: IDS } }).toArray();
    const foreign = existing.filter((d) => d.testData !== true);
    if (foreign.length) throw new Error(`ids already used by NON-test documents: ${foreign.map((d) => d._id).join(', ')}. Nothing written.`);
    console.log(`${DOCS.length} planned, ${existing.length} already present (will be updated in place), ${DOCS.length - existing.length} new`);

    if (mode === 'dry-run') return console.log('dry run: nothing written. Re-run with --apply.');
    const result = await bags.bulkWrite(DOCS.map((doc) => ({ updateOne: { filter: { _id: doc._id }, update: { $set: doc }, upsert: true } })));
    console.log(`upserted=${result.upsertedCount} modified=${result.modifiedCount} matched=${result.matchedCount}`);
  } finally {
    await client.close();
  }
}

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].replace(/\\/g, '/').split('/').pop())) await main();
