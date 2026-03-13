// src/api/middleware.ts
import { Request, Response, NextFunction } from 'express';
import { pool } from '../db/index.js';
import type { ApiKeyRecord, Tier } from '../types/index.js';

// RapidAPI subscription → internal tier mapping
const RAPIDAPI_TIER_MAP: Record<string, Tier> = {
  BASIC: 'free',
  PRO: 'basic',
  ULTRA: 'pro',
  MEGA: 'business',
  CUSTOM: 'business',
};

export async function apiKeyAuth(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  // --- RapidAPI proxy secret kontrolü ---
  const rapidApiSecret = process.env.RAPIDAPI_PROXY_SECRET;
  const incomingSecret = req.headers['x-rapidapi-proxy-secret'] as string;

  if (rapidApiSecret && incomingSecret === rapidApiSecret) {
    // İstek RapidAPI'den geliyor — rate limit RapidAPI tarafından yönetilir
    const subscription = (req.headers['x-rapidapi-subscription'] as string || 'BASIC').toUpperCase();
    const tier: Tier = RAPIDAPI_TIER_MAP[subscription] || 'free';
    const rapidApiUser = req.headers['x-rapidapi-user'] as string || 'unknown';

    req.apiKey = {
      id: `rapidapi-${rapidApiUser}`,
      key: `rapidapi-${rapidApiUser}`,
      tier,
      requests_this_month: 0,
      monthly_limit: 999999, // RapidAPI kendi limitini yönetir
      reset_at: new Date().toISOString(),
      created_at: new Date().toISOString(),
    };
    return next();
  }

  // --- Doğrudan API key kontrolü (mevcut akış) ---
  const apiKey = req.headers['x-api-key'] as string;

  if (!apiKey) {
    res.status(401).json({ error: 'API key required. Pass X-Api-Key header.' });
    return;
  }

  try {
    // Tek atomic sorgu: reset + increment + limit kontrolü
    const { rows } = await pool.query<ApiKeyRecord>(
      `UPDATE api_keys
       SET
         requests_this_month = CASE
           WHEN NOW() > reset_at THEN 1
           ELSE requests_this_month + 1
         END,
         reset_at = CASE
           WHEN NOW() > reset_at THEN date_trunc('month', NOW()) + INTERVAL '1 month'
           ELSE reset_at
         END
       WHERE key = $1
         AND (
           -- Ay sıfırlandıysa her zaman izin ver (ilk istek)
           NOW() > reset_at
           -- Sıfırlanmadıysa limit kontrolü yap
           OR requests_this_month < monthly_limit
         )
       RETURNING *`,
      [apiKey]
    );

    if (!rows.length) {
      // Key bulunamadı mı yoksa limit mi aşıldı?
      const { rows: keyCheck } = await pool.query(
        `SELECT tier, monthly_limit, requests_this_month FROM api_keys WHERE key = $1`,
        [apiKey]
      );

      if (!keyCheck.length) {
        res.status(403).json({ error: 'Invalid API key.' });
        return;
      }

      res.status(429).json({
        error: 'Monthly limit reached.',
        limit: keyCheck[0].monthly_limit,
        tier: keyCheck[0].tier,
        upgrade: 'https://yourdomain.com/pricing',
      });
      return;
    }

    req.apiKey = rows[0];
    next();
  } catch (err) {
    console.error('Auth middleware error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
}
