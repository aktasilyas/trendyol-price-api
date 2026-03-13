// src/db/index.ts
import { Pool } from 'pg';
import dotenv from 'dotenv';

dotenv.config();

export const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  max: 20,                   // Eşzamanlı bağlantı limiti
  idleTimeoutMillis: 30000,  // Boşta kalan bağlantı timeout
  connectionTimeoutMillis: 5000,
});

export async function initDb(): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query(`
      CREATE TABLE IF NOT EXISTS products (
        product_id    TEXT PRIMARY KEY,
        url           TEXT NOT NULL,
        name          TEXT NOT NULL,
        brand         TEXT,
        category      TEXT,
        current_price DECIMAL(10,2) NOT NULL,
        original_price DECIMAL(10,2),
        discount_rate INT,
        currency      TEXT DEFAULT 'TRY',
        in_stock      BOOLEAN DEFAULT true,
        rating        NUMERIC(3,1),
        review_count  INT DEFAULT 0,
        images        JSONB DEFAULT '[]',
        scraped_at    TIMESTAMPTZ DEFAULT NOW(),
        created_at    TIMESTAMPTZ DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS price_history (
        id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        product_id     TEXT NOT NULL REFERENCES products(product_id),
        price          NUMERIC(10,2) NOT NULL,
        original_price NUMERIC(10,2),
        in_stock       BOOLEAN DEFAULT true,
        recorded_at    TIMESTAMPTZ DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS api_keys (
        id                   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        key                  TEXT UNIQUE NOT NULL,
        tier                 TEXT NOT NULL DEFAULT 'free',
        requests_this_month  INT DEFAULT 0,
        monthly_limit        INT DEFAULT 100,
        reset_at             TIMESTAMPTZ DEFAULT (date_trunc('month', NOW()) + INTERVAL '1 month'),
        created_at           TIMESTAMPTZ DEFAULT NOW()
      );

      CREATE INDEX IF NOT EXISTS idx_price_history_product_id
        ON price_history(product_id, recorded_at DESC);

      CREATE INDEX IF NOT EXISTS idx_products_brand
        ON products(brand);

      CREATE TABLE IF NOT EXISTS reviews (
        review_id    TEXT NOT NULL,
        product_id   TEXT NOT NULL,
        user_name    TEXT,
        rating       NUMERIC(2,1),
        comment      TEXT,
        review_date  TEXT,
        seller_name  TEXT,
        likes        INT DEFAULT 0,
        scraped_at   TIMESTAMPTZ DEFAULT NOW(),
        PRIMARY KEY (review_id, product_id)
      );

      CREATE INDEX IF NOT EXISTS idx_reviews_product_id
        ON reviews(product_id, scraped_at DESC);
    `);
    console.log('Database initialized');
  } finally {
    client.release();
  }
}
