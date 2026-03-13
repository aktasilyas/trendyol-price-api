// src/api/routes.ts
import { Router, Request, Response } from 'express';
import { pool } from '../db/index.js';
import {
  scrapeProductPage,
  scrapeSearchPage,
  scrapeTrendingPage,
  scrapeBrandPage,
  scrapeReviewsPage,
  scrapeSimilarProducts,
} from '../scraper/trendyol.js';
import type { TrendyolProduct, TrendyolCategory, TrendyolReview } from '../types/index.js';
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

/** Yorumları DB'ye upsert eder */
async function upsertReviews(
  client: PoolClient,
  productId: string,
  reviews: TrendyolReview[]
): Promise<void> {
  for (const r of reviews) {
    await client.query(
      `INSERT INTO reviews (review_id, product_id, user_name, rating, comment, review_date, seller_name, likes, scraped_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,NOW())
       ON CONFLICT (review_id, product_id) DO UPDATE SET
         likes = EXCLUDED.likes,
         scraped_at = EXCLUDED.scraped_at`,
      [r.reviewId, productId, r.userName, r.rating, r.comment, r.date, r.sellerName || null, r.likes || 0]
    );
  }
}

/** Ürünleri transaction ile toplu kaydet */
async function saveProducts(products: TrendyolProduct[]): Promise<void> {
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
}

// ─────────────────────────────────────────
// Hardcoded Trendyol Kategorileri
// ─────────────────────────────────────────
const CATEGORIES: TrendyolCategory[] = [
  { categoryId: '1001', name: 'Kadın Giyim', slug: 'kadin', url: 'https://www.trendyol.com/kadin' },
  { categoryId: '1002', name: 'Erkek Giyim', slug: 'erkek', url: 'https://www.trendyol.com/erkek' },
  { categoryId: '1003', name: 'Çocuk', slug: 'cocuk', url: 'https://www.trendyol.com/cocuk' },
  { categoryId: '1004', name: 'Ev & Yaşam', slug: 'ev-yasam', url: 'https://www.trendyol.com/ev-yasam' },
  { categoryId: '1005', name: 'Süpermarket', slug: 'supermarket', url: 'https://www.trendyol.com/supermarket' },
  { categoryId: '1006', name: 'Kozmetik', slug: 'kozmetik', url: 'https://www.trendyol.com/kozmetik' },
  { categoryId: '1007', name: 'Ayakkabı', slug: 'ayakkabi', url: 'https://www.trendyol.com/ayakkabi' },
  { categoryId: '1008', name: 'Çanta', slug: 'canta', url: 'https://www.trendyol.com/canta' },
  { categoryId: '1009', name: 'Elektronik', slug: 'elektronik', url: 'https://www.trendyol.com/elektronik' },
  { categoryId: '1010', name: 'Spor & Outdoor', slug: 'spor-outdoor', url: 'https://www.trendyol.com/spor-outdoor' },
  { categoryId: '1011', name: 'Anne & Bebek', slug: 'anne-bebek', url: 'https://www.trendyol.com/anne-bebek' },
  { categoryId: '1012', name: 'İç Giyim', slug: 'ic-giyim', url: 'https://www.trendyol.com/ic-giyim' },
  { categoryId: '1013', name: 'Aksesuar', slug: 'aksesuar', url: 'https://www.trendyol.com/aksesuar' },
  { categoryId: '1014', name: 'Saat & Takı', slug: 'saat-taki', url: 'https://www.trendyol.com/saat-taki' },
];

// ─────────────────────────────────────────
// ENDPOINT'LER
// ─────────────────────────────────────────

/**
 * GET /categories
 * Trendyol ana kategorileri (hardcoded)
 */
router.get('/categories', async (_req: Request, res: Response) => {
  return res.json({
    count: CATEGORIES.length,
    data: CATEGORIES,
  });
});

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

    await saveProducts(products);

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
 * GET /products/trending?limit=20
 * En çok satan / popüler ürünler
 */
router.get('/products/trending', async (req: Request, res: Response) => {
  const parsedLimit = Math.max(1, Math.min(parseInt(req.query.limit as string) || 20, 100));

  try {
    // Cache kontrol: category='bestsellers' ve son 1 saat
    const { rows } = await pool.query(
      `SELECT * FROM products
       WHERE category = 'bestsellers' AND scraped_at > NOW() - INTERVAL '1 hour'
       ORDER BY scraped_at DESC
       LIMIT $1`,
      [parsedLimit]
    );

    if (rows.length > 0) {
      return res.json({
        source: 'cache',
        count: rows.length,
        data: rows,
      });
    }

    // Fresh scrape
    const products = await scrapeTrendingPage({
      proxyUrl: process.env.PROXY_URL,
    });

    await saveProducts(products);

    const limited = products.slice(0, parsedLimit);
    return res.json({
      source: 'fresh',
      count: limited.length,
      data: limited,
    });
  } catch (err) {
    console.error('Trending error:', err);
    return res.status(500).json({ error: 'Failed to fetch trending products' });
  }
});

/**
 * GET /brands/:brandName/products?limit=20
 * Marka bazlı ürün listesi
 */
router.get('/brands/:brandName/products', async (req: Request, res: Response) => {
  const brandName = req.params.brandName as string;
  const parsedLimit = Math.max(1, Math.min(parseInt(req.query.limit as string) || 20, 100));

  try {
    // Cache kontrol: marka eşleşmesi ve son 1 saat
    const escaped = escapeLikePattern(brandName);
    const { rows } = await pool.query(
      `SELECT * FROM products
       WHERE brand ILIKE $1 ESCAPE '\\' AND scraped_at > NOW() - INTERVAL '1 hour'
       ORDER BY scraped_at DESC
       LIMIT $2`,
      [`%${escaped}%`, parsedLimit]
    );

    if (rows.length > 0) {
      return res.json({
        source: 'cache',
        brand: brandName,
        count: rows.length,
        data: rows,
      });
    }

    // Fresh scrape
    const products = await scrapeBrandPage(brandName, {
      proxyUrl: process.env.PROXY_URL,
    });

    await saveProducts(products);

    const limited = products.slice(0, parsedLimit);
    return res.json({
      source: 'fresh',
      brand: brandName,
      count: limited.length,
      data: limited,
    });
  } catch (err) {
    console.error('Brand products error:', err);
    return res.status(500).json({ error: 'Failed to fetch brand products' });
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
      upgrade: 'https://rapidapi.com/aktasilyas875/api/trendyol-price-stock-api/pricing',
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

/**
 * GET /products/:productId/reviews?page=1
 * Ürün yorumları — Pro tier ve üzeri
 */
router.get('/products/:productId/reviews', async (req: Request, res: Response) => {
  const productId = req.params.productId as string;
  const apiKey = req.apiKey!;

  // Free ve Basic tier yorumları göremez
  if (apiKey.tier === 'free' || apiKey.tier === 'basic') {
    return res.status(403).json({
      error: 'Product reviews require Pro tier or above.',
      upgrade: 'https://rapidapi.com/aktasilyas875/api/trendyol-price-stock-api/pricing',
    });
  }

  try {
    // Cache kontrol: son 1 saat
    const { rows: cached } = await pool.query(
      `SELECT * FROM reviews
       WHERE product_id = $1 AND scraped_at > NOW() - INTERVAL '1 hour'
       ORDER BY scraped_at DESC`,
      [productId]
    );

    if (cached.length > 0) {
      const avgRating = cached.reduce((sum, r) => sum + parseFloat(r.rating || '0'), 0) / cached.length;
      return res.json({
        productId,
        source: 'cache',
        averageRating: Math.round(avgRating * 10) / 10,
        totalReviews: cached.length,
        count: cached.length,
        reviews: cached.map((r) => ({
          reviewId: r.review_id,
          productId: r.product_id,
          userName: r.user_name,
          rating: parseFloat(r.rating),
          comment: r.comment,
          date: r.review_date,
          sellerName: r.seller_name || undefined,
          likes: r.likes,
        })),
      });
    }

    // Ürün URL'sini bul
    const { rows: existing } = await pool.query(
      `SELECT url FROM products WHERE product_id = $1`,
      [productId]
    );

    const url = existing[0]?.url || `https://www.trendyol.com/p-${productId}`;

    const reviews = await scrapeReviewsPage(url, {
      proxyUrl: process.env.PROXY_URL,
    });

    // DB'ye kaydet
    if (reviews.length > 0) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        await upsertReviews(client, productId, reviews);
        await client.query('COMMIT');
      } catch (dbErr) {
        await client.query('ROLLBACK');
        throw dbErr;
      } finally {
        client.release();
      }
    }

    const avgRating = reviews.length > 0
      ? reviews.reduce((sum, r) => sum + r.rating, 0) / reviews.length
      : 0;

    return res.json({
      productId,
      source: 'fresh',
      averageRating: Math.round(avgRating * 10) / 10,
      totalReviews: reviews.length,
      count: reviews.length,
      reviews,
    });
  } catch (err) {
    console.error('Reviews error:', err);
    return res.status(500).json({ error: 'Failed to fetch reviews' });
  }
});

/**
 * GET /products/:productId/similar
 * Benzer ürünler — Pro tier ve üzeri
 */
router.get('/products/:productId/similar', async (req: Request, res: Response) => {
  const { productId } = req.params;
  const apiKey = req.apiKey!;

  // Free ve Basic tier benzer ürünleri göremez
  if (apiKey.tier === 'free' || apiKey.tier === 'basic') {
    return res.status(403).json({
      error: 'Similar products require Pro tier or above.',
      upgrade: 'https://rapidapi.com/aktasilyas875/api/trendyol-price-stock-api/pricing',
    });
  }

  try {
    // Ürün URL'sini bul
    const { rows: existing } = await pool.query(
      `SELECT url FROM products WHERE product_id = $1`,
      [productId]
    );

    const url = existing[0]?.url || `https://www.trendyol.com/p-${productId}`;

    const products = await scrapeSimilarProducts(url, {
      proxyUrl: process.env.PROXY_URL,
    });

    // Benzer ürünleri DB'ye kaydet (ürün kataloğunu zenginleştirir)
    if (products.length > 0) {
      await saveProducts(products);
    }

    return res.json({
      productId,
      source: 'fresh',
      count: products.length,
      data: products,
    });
  } catch (err) {
    console.error('Similar products error:', err);
    return res.status(500).json({ error: 'Failed to fetch similar products' });
  }
});
