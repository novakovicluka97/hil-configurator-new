// Loads list and academic prices from supabase/seed/prices.json into hilcfg_prices.
// Run: node scripts/seed.mjs            (only fills products that have no row yet)
//      node scripts/seed.mjs --force    (overwrites every row with the file's prices)
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from './env.mjs';
import { db } from '../app/api/_lib.js';

const force = process.argv.includes('--force');
const file = JSON.parse(fs.readFileSync(path.join(ROOT, 'supabase/seed/prices.json'), 'utf8'));
const have = new Set(force ? [] : (await db('hilcfg_prices?select=product_id')).map(r => r.product_id));
const ids = new Set([...Object.keys(file.prices), ...Object.keys(file.academic?.items ?? {})]);
const when = new Date(`${file.date}T12:00:00Z`).toISOString();
const rows = [...ids].filter(id => !have.has(id)).map(id => ({
  product_id: id,
  list: file.prices[id] ?? {},
  academic: file.academic?.items?.[id]?.price ?? null,
  updated_at: when,
  updated_by: 'seed: price list file',
}));
if (rows.length) await db('hilcfg_prices?on_conflict=product_id', { method: 'POST', prefer: 'resolution=merge-duplicates', body: rows });
console.log(`Seeded ${rows.length} price rows (${have.size} already there).`);
