// scripts/create-api-key.ts
// Kullanım: tsx scripts/create-api-key.ts pro
import { pool } from '../src/db/index.js';
import { randomBytes } from 'crypto';
import { TIER_LIMITS, type Tier } from '../src/types/index.js';

async function createApiKey(tier: Tier = 'free') {
  const key = `ty_${tier}_${randomBytes(16).toString('hex')}`;
  const limit = TIER_LIMITS[tier];

  const { rows } = await pool.query(
    `INSERT INTO api_keys (key, tier, monthly_limit)
     VALUES ($1, $2, $3)
     RETURNING *`,
    [key, tier, limit]
  );

  console.log('✅ API key created:');
  console.log(`  Key:   ${rows[0].key}`);
  console.log(`  Tier:  ${rows[0].tier}`);
  console.log(`  Limit: ${rows[0].monthly_limit} req/month`);

  await pool.end();
}

const tier = (process.argv[2] as Tier) || 'free';
createApiKey(tier).catch(console.error);
