# Trendyol Price & Stock API

Trendyol ürünlerinin fiyat, stok ve geçmiş verilerini sunan REST API.

## Kurulum

```bash
npm install
cp .env.example .env
# .env dosyasını düzenle
```

## Geliştirme

```bash
# PostgreSQL ve Redis başlat (Docker ile)
docker run -d --name postgres -e POSTGRES_PASSWORD=pass -e POSTGRES_DB=trendyol_api -p 5432:5432 postgres:16
docker run -d --name redis -p 6379:6379 redis:7

# .env güncelle
DATABASE_URL=postgresql://postgres:pass@localhost:5432/trendyol_api
REDIS_URL=redis://localhost:6379

# Sunucuyu başlat
npm run dev
```

## API Key Oluşturma

```bash
tsx scripts/create-api-key.ts free
tsx scripts/create-api-key.ts basic
tsx scripts/create-api-key.ts pro
tsx scripts/create-api-key.ts business
```

## Endpoint'ler

### Ürün Arama
```
GET /v1/products/search?q=iphone&limit=20
X-Api-Key: ty_free_xxx
```

### Ürün Detayı
```
GET /v1/products/123456789
X-Api-Key: ty_pro_xxx
```

### Fiyat Geçmişi (Pro+)
```
GET /v1/products/123456789/history?days=30
X-Api-Key: ty_pro_xxx
```

## Fiyatlandırma Katmanları

| Katman   | Fiyat  | Limit/Ay | Fiyat Geçmişi |
|----------|--------|----------|---------------|
| Free     | $0     | 100      | ❌            |
| Basic    | $19/ay | 1.000    | ❌            |
| Pro      | $49/ay | 10.000   | ✅ 7 gün      |
| Business | $99/ay | 50.000   | ✅ 30 gün     |

## Deploy (Hetzner VPS)

```bash
# Sunucuda
npm run build
NODE_ENV=production node dist/index.js
```

PM2 ile kalıcı çalıştırma:
```bash
npm install -g pm2
pm2 start dist/index.js --name trendyol-api
pm2 save
pm2 startup
```
