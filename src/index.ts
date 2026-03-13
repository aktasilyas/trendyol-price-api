// src/index.ts
import express from 'express';
import rateLimit from 'express-rate-limit';
import dotenv from 'dotenv';
import { initDb } from './db/index.js';
import { router } from './api/routes.js';
import { apiKeyAuth } from './api/middleware.js';

dotenv.config();

const app = express();
app.set('trust proxy', 1);
const PORT = process.env.PORT || 3000;

app.use(express.json());

// Global rate limit — DDoS koruması
app.use(rateLimit({
  windowMs: 60 * 1000, // 1 dakika
  max: 60,             // IP başına 60 istek/dk
  message: { error: 'Too many requests, slow down.' },
}));

// Health check — auth gerektirmez
app.get('/v1/health', (_req, res) => {
  res.json({ status: 'ok', timestamp: new Date().toISOString() });
});

// Tüm /v1 route'ları API key gerektiriyor
app.use('/v1', apiKeyAuth, router);

// Ana sayfa
app.get('/', (_req, res) => {
  res.json({
    name: 'Trendyol Price & Stock API',
    version: '1.0.0',
    docs: 'https://yourdomain.com/docs',
    endpoints: {
      search: 'GET /v1/products/search?q=iphone',
      product: 'GET /v1/products/:productId',
      history: 'GET /v1/products/:productId/history?days=30',
      reviews: 'GET /v1/products/:productId/reviews',
      similar: 'GET /v1/products/:productId/similar',
      trending: 'GET /v1/products/trending',
      categories: 'GET /v1/categories',
      brandProducts: 'GET /v1/brands/:brandName/products',
      health: 'GET /v1/health',
    },
  });
});

async function main() {
  await initDb();
  app.listen(PORT, () => {
    console.log(`🚀 API running on http://localhost:${PORT}`);
  });
}

main().catch(console.error);
