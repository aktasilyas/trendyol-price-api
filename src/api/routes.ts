// src/api/routes.ts
import { Router, Request, Response } from 'express';
import { pool } from '../db/index.js';
import { scrapeProductPage, scrapeSearchPage } from '../scraper/trendyol.js';
import type { TrendyolProduct } from '../types/index.js';
import type { PoolClient } from 'pg';

export const router = Router();

/** LIKE/ILIKE pattern karakterlerini escape eder */
function escapeLikePattern(input: string): string {
  return input.replace(/[%_\\]/g, '\\$&');
}

/** Ürünü DB'ye upsert eder ve fiyat geçmişine ekler (transaction içinde) */
async function upsertProductWithHistory(
  client: PoolClient,
  p: TrendyolProduct
): Promise<void> {
  await client.query(
    `INSERT INTO products
       (product_id, url, name, brand, category, current_price, original_price,
        discount_rate, in_stock, rating, review_count, images, scraped_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
     ON CONFLICT (product_id) DO UPDATE SET
       current_price = EXCLUDED.current_price,
       original_price = EXCLUDED.original_price,
       discount_rate = EXCLUDED.discount_rate,
       in_stock = EXCLUDED.in_stock,
       rating = EXCLUDED.rating,
       review_count = EXCLUDED.review_count,
       images = EXCLUDED.images,
       scraped_at = EXCLUDED.scraped_at`,
    [p.productId, p.url, p.name, p.brand, p.category,
     p.currentPrice, p.originalPrice, p.discountRate,
     p.inStock, p.rating, p.reviewCount, JSON.stringify(p.images), p.scrapedAt]
  );

  await client.query(
    `INSERT INTO price_history (product_id, price, original_price, in_stock)
     VALUES ($1, $2, $3, $4)`,
    [p.productId, p.currentPrice, p.originalPrice, p.inStock]
  );
}

/**
 * GET /products/search?q=iphone&limit=20
 * Trendyol'da ürün arar, sonuçları cache'den veya fresh scrape ile döner
 */
router.get('/products/search', async (req: Request, res: Response) => {
  const { q, limit = '20' } = req.query;

  if (!q || typeof q !== 'string') {
    return res.status(400).json({ error: 'q parameter is required' });
  }

  const parsedLimit = Math.max(1, Math.min(parseInt(limit as string) || 20, 100));

  try {
    // Önce DB cache'e bak (son 1 saat) — LIKE pattern escape
    const escaped = escapeLikePattern(q);
    const { rows } = await pool.query(
      `SELECT * FROM products
       WHERE name ILIKE $1 ESCAPE '\\' AND scraped_at > NOW() - INTERVAL '1 hour'
       ORDER BY scraped_at DESC
       LIMIT $2`,
      [`%${escaped}%`, parsedLimit]
    );

    if (rows.length > 0) {
      return res.json({
        source: 'cache',
        count: rows.length,
        data: rows,
      });
    }

    // Cache yok → fresh scrape
    const searchUrl = `https://www.trendyol.com/sr?q=${encodeURIComponent(q)}`;
    const products = await scrapeSearchPage(searchUrl, {
      proxyUrl: process.env.PROXY_URL,
    });

    // Transaction ile batch kaydet
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      for (const p of products) {
        await upsertProductWithHistory(client, p);
      }
      await client.query('COMMIT');
    } catch (dbErr) {
      await client.query('ROLLBACK');
      throw dbErr;
    } finally {
      client.release();
    }

    return res.json({
      source: 'fresh',
      count: products.length,
      data: products,
    });
  } catch (err) {
    console.error('Search error:', err);
    return res.status(500).json({ error: 'Search failed' });
  }
});

/**
 * GET /products/:productId?fresh=true
 * Belirli bir ürünün güncel fiyat ve stok bilgisi
 */
router.get('/products/:productId', async (req: Request, res: Response) => {
  const { productId } = req.params;
  const fresh = req.query.fresh === 'true';

  try {
    if (!fresh) {
      // Cache'den dön (1 saat)
      const { rows } = await pool.query(
        `SELECT * FROM products
         WHERE product_id = $1 AND scraped_at > NOW() - INTERVAL '1 hour'`,
        [productId]
      );
      if (rows.length) {
        return res.json({ source: 'cache', data: rows[0] });
      }
    }

    // DB'de URL var mı?
    const { rows: existing } = await pool.query(
      `SELECT url FROM products WHERE product_id = $1`,
      [productId]
    );

    const url = existing[0]?.url
      || `https://www.trendyol.com/p-${productId}`;

    const product = await scrapeProductPage(url, {
      proxyUrl: process.env.PROXY_URL,
    });

    if (!product) {
      return res.status(404).json({ error: 'Product not found' });
    }

    // Transaction ile kaydet
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await upsertProductWithHistory(client, product);
      await client.query('COMMIT');
    } catch (dbErr) {
      await client.query('ROLLBACK');
      throw dbErr;
    } finally {
      client.release();
    }

    return res.json({ source: 'fresh', data: product });
  } catch (err) {
    console.error('Product fetch error:', err);
    return res.status(500).json({ error: 'Failed to fetch product' });
  }
});

/**
 * GET /products/:productId/history?days=30
 * Fiyat geçmişi — Pro tier ve üzeri
 */
router.get('/products/:productId/history', async (req: Request, res: Response) => {
  const { productId } = req.params;
  const apiKey = req.apiKey!;

  // Free ve Basic tier fiyat geçmişi göremez
  if (apiKey.tier === 'free' || apiKey.tier === 'basic') {
    return res.status(403).json({
      error: 'Price history requires Pro tier or above.',
      upgrade: 'https://yourdomain.com/pricing',
    });
  }

  try {
    const parsed = parseInt(req.query.days as string);
    const safeDays = Math.max(1, Math.min(isNaN(parsed) ? 7 : parsed, 365));

    const { rows } = await pool.query(
      `SELECT price, original_price, in_stock, recorded_at
       FROM price_history
       WHERE product_id = $1 AND recorded_at > NOW() - make_interval(days => $2)
       ORDER BY recorded_at ASC`,
      [productId, safeDays]
    );

    return res.json({
      productId,
      days: safeDays,
      count: rows.length,
      history: rows,
    });
  } catch (err) {
    console.error('Price history error:', err);
    return res.status(500).json({ error: 'Failed to fetch price history' });
  }
});
