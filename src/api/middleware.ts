// src/api/middleware.ts
import { Request, Response, NextFunction } from 'express';
import { pool } from '../db/index.js';
import { TIER_LIMITS } from '../types/index.js';

export async function apiKeyAuth(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  const apiKey = req.headers['x-api-key'] as string;

  if (!apiKey) {
    res.status(401).json({ error: 'API key required. Pass X-Api-Key header.' });
    return;
  }

  try {
    const { rows } = await pool.query(
      `SELECT * FROM api_keys WHERE key = $1`,
      [apiKey]
    );

    if (!rows.length) {
      res.status(403).json({ error: 'Invalid API key.' });
      return;
    }

    const keyRecord = rows[0];

    // Aylık sıfırlama kontrolü
    if (new Date() > new Date(keyRecord.reset_at)) {
      await pool.query(
        `UPDATE api_keys
         SET requests_this_month = 0,
             reset_at = date_trunc('month', NOW()) + INTERVAL '1 month'
         WHERE key = $1`,
        [apiKey]
      );
      keyRecord.requests_this_month = 0;
    }

    // Limit kontrolü
    if (keyRecord.requests_this_month >= keyRecord.monthly_limit) {
      res.status(429).json({
        error: 'Monthly limit reached.',
        limit: keyRecord.monthly_limit,
        tier: keyRecord.tier,
        upgrade: 'https://yourdomain.com/pricing',
      });
      return;
    }

    // Kullanım sayacını artır
    await pool.query(
      `UPDATE api_keys SET requests_this_month = requests_this_month + 1 WHERE key = $1`,
      [apiKey]
    );

    // Request'e bilgi ekle (sonraki handler'lar için)
    (req as any).apiKey = keyRecord;
    next();
  } catch (err) {
    console.error('Auth middleware error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
}
