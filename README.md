# Trendyol Price & Stock API

Trendyol (Türkiye'nin en büyük e-ticaret platformu) üzerinden gerçek zamanlı ürün fiyatı, stok durumu ve fiyat geçmişi verilerini sunan REST API.

## Proje Ne Yapar?

- **Ürün Arama**: Trendyol'da anahtar kelimeyle ürün arar, sonuçları fiyat/stok/indirim bilgileriyle döner
- **Ürün Detayı**: Belirli bir ürünün güncel fiyat, orijinal fiyat, indirim oranı, stok durumu, marka, kategori, puan ve görsellerini getirir
- **Fiyat Geçmişi**: Bir ürünün zaman içindeki fiyat değişimlerini takip eder (Pro+)
- **Ürün Yorumları**: Kullanıcı yorumlarını, puanları ve satıcı bilgilerini getirir (Pro+)
- **Benzer Ürünler**: Bir ürüne benzer/önerilen ürünleri listeler (Pro+)
- **Popüler Ürünler**: Trendyol'daki en çok satan ürünleri getirir
- **Kategoriler**: Trendyol ana kategori listesini döner
- **Marka Ürünleri**: Belirli bir markanın ürünlerini listeler
- **Otomatik Caching**: Sonuçları 1 saat cache'ler, `fresh=true` parametresiyle anlık veri çekilebilir

## Teknoloji Stack'i

| Teknoloji | Kullanım Amacı |
|---|---|
| **Node.js 20** | Runtime ortamı |
| **TypeScript** | Type-safe geliştirme |
| **Express.js** | HTTP sunucu ve routing |
| **Playwright + Stealth Plugin** | Trendyol web scraping (headless Chromium) |
| **PostgreSQL (Neon)** | Veritabanı — ürünler, fiyat geçmişi, API key'ler |
| **Fly.io** | Production hosting (Docker container) |
| **RapidAPI** | API marketplace — satış ve dağıtım kanalı |
| **Docker** | Container'ized deployment |
| **GitHub Actions** | CI/CD — otomatik deploy |

## Mimari

```
┌─────────────────┐     ┌──────────────────┐     ┌─────────────────┐
│   RapidAPI Hub   │────▶│   Fly.io (fra)   │────▶│  Neon PostgreSQL│
│  (API Gateway)   │     │   Express API    │     │   (EU Region)   │
└─────────────────┘     │   + Playwright   │     └─────────────────┘
                        │   + Chromium     │
┌─────────────────┐     │                  │     ┌─────────────────┐
│  Direct API Key  │────▶│                  │────▶│   Trendyol.com  │
│   (X-Api-Key)    │     └──────────────────┘     │   (Scraping)    │
└─────────────────┘                               └─────────────────┘
```

**İki auth yöntemi:**
1. **RapidAPI Proxy**: `X-RapidAPI-Proxy-Secret` header ile (RapidAPI kullanıcıları)
2. **Direct API Key**: `X-Api-Key` header ile (doğrudan kullanıcılar)

## Proje Yapısı

```
trendyol-price-api/
├── src/
│   ├── index.ts              # Express app başlatma, rate limit, route tanımları
│   ├── api/
│   │   ├── middleware.ts     # API key auth + RapidAPI proxy secret doğrulama
│   │   └── routes.ts        # Tüm API endpoint'leri (9 endpoint)
│   ├── db/
│   │   └── index.ts         # PostgreSQL bağlantısı ve tablo oluşturma (products, price_history, api_keys, reviews)
│   ├── scraper/
│   │   └── trendyol.ts      # Playwright ile Trendyol scraping (arama, detay, trending, marka, yorum, benzer)
│   └── types/
│       └── index.ts         # TypeScript type tanımları (TrendyolProduct, TrendyolReview, TrendyolCategory, ApiKeyRecord, Tier)
├── scripts/
│   └── create-api-key.ts    # API key oluşturma scripti
├── .github/
│   └── workflows/
│       └── fly-deploy.yml   # GitHub Actions — main branch'e push'ta otomatik deploy
├── Dockerfile                # Node 20 + Chromium, production build
├── fly.toml                  # Fly.io konfigürasyonu (Frankfurt, 1GB RAM, auto-scale)
├── openapi.json              # OpenAPI 3.0.3 spesifikasyonu
├── package.json              # Dependencies ve scripts
├── tsconfig.json             # TypeScript ayarları
├── .env.example              # Environment variable şablonu
└── logo.png                  # RapidAPI marketplace logosu
```

## Veritabanı

**Neon PostgreSQL** (Serverless) kullanılıyor — EU Region.

### Tablolar

**products** — Ürün bilgileri
| Kolon | Tip | Açıklama |
|---|---|---|
| product_id | TEXT (PK) | Trendyol ürün ID'si |
| url | TEXT | Ürün sayfası URL'i |
| name | TEXT | Ürün adı |
| brand | TEXT | Marka |
| category | TEXT | Kategori |
| current_price | DECIMAL(10,2) | Güncel fiyat (TRY) |
| original_price | DECIMAL(10,2) | Orijinal fiyat (TRY) |
| discount_rate | INT | İndirim yüzdesi (0-100) |
| in_stock | BOOLEAN | Stok durumu |
| rating | NUMERIC(3,1) | Ürün puanı (0-5) |
| review_count | INT | Yorum sayısı |
| images | JSONB | Ürün görsel URL'leri |
| scraped_at | TIMESTAMPTZ | Son scrape zamanı |

**price_history** — Fiyat geçmişi
| Kolon | Tip | Açıklama |
|---|---|---|
| id | UUID (PK) | Kayıt ID'si |
| product_id | TEXT (FK) | Ürün referansı |
| price | NUMERIC(10,2) | Fiyat |
| original_price | NUMERIC(10,2) | Orijinal fiyat |
| in_stock | BOOLEAN | Stok durumu |
| recorded_at | TIMESTAMPTZ | Kayıt zamanı |

**reviews** — Ürün yorumları
| Kolon | Tip | Açıklama |
|---|---|---|
| review_id | TEXT (PK) | Yorum ID'si |
| product_id | TEXT (PK) | Ürün referansı |
| user_name | TEXT | Yorumcu adı |
| rating | NUMERIC(2,1) | Puan (0-5) |
| comment | TEXT | Yorum metni |
| review_date | TEXT | Yorum tarihi |
| seller_name | TEXT | Satıcı adı |
| likes | INT | Beğeni sayısı |
| scraped_at | TIMESTAMPTZ | Son scrape zamanı |

**api_keys** — API anahtarları ve rate limiting
| Kolon | Tip | Açıklama |
|---|---|---|
| id | UUID (PK) | Key ID'si |
| key | TEXT (UNIQUE) | API anahtarı |
| tier | TEXT | Tier (free/basic/pro/business) |
| requests_this_month | INT | Bu ayki istek sayısı |
| monthly_limit | INT | Aylık limit |
| reset_at | TIMESTAMPTZ | Limit sıfırlanma zamanı |

## Hosting & Deploy

### Fly.io
- **App**: `trendyol-price-api-lingering-river-1779`
- **URL**: `https://trendyol-price-api-lingering-river-1779.fly.dev`
- **Region**: Frankfurt (fra) — Avrupa
- **VM**: shared-cpu-1x, 1GB RAM
- **Auto-scale**: Trafik yokken makine durur, istek gelince otomatik başlar
- **Deploy**: `fly deploy` veya GitHub Actions ile otomatik (main branch push)

### Neon PostgreSQL
- **Connection**: `DATABASE_URL` environment variable ile
- **Region**: EU (aws eu-central-1)
- **Tier**: Free (0.5 GB storage, 190 compute hours/ay)

### Docker
- Base image: `node:20-bookworm-slim`
- Chromium system paketi olarak yüklü (`PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1`)
- `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH=/usr/bin/chromium`

## RapidAPI Marketplace

- **Hub URL**: https://rapidapi.com/aktasilyas875/api/trendyol-price-stock-api
- **Kategori**: eCommerce
- **Durum**: Public — herkes erişebilir

### Auth Akışı (RapidAPI)
1. Kullanıcı RapidAPI'den bir plana subscribe olur
2. RapidAPI istekleri proxy'ler ve şu header'ları ekler:
   - `X-RapidAPI-Proxy-Secret`: API doğrulama secret'ı
   - `X-RapidAPI-User`: Kullanıcı ID'si
   - `X-RapidAPI-Subscription`: Plan tier'ı (BASIC/PRO/ULTRA/MEGA)
3. Middleware secret'ı doğrular, subscription'ı internal tier'a map'ler
4. Rate limiting RapidAPI tarafından yönetilir

### RapidAPI → Internal Tier Mapping
| RapidAPI Plan | Internal Tier | Fiyat | Request Limiti |
|---|---|---|---|
| BASIC | free | $0/ay | 100/ay |
| PRO | basic | $19/ay | 1,000/ay |
| ULTRA | pro | $49/ay | 10,000/ay |
| MEGA | business | $99/ay | 50,000/ay |

## API Endpoint'leri

### Health Check
```
GET /v1/health
```
Auth gerektirmez. API'nin çalışıp çalışmadığını kontrol eder.

**Response:**
```json
{"status": "ok", "timestamp": "2026-03-13T00:48:58.463Z"}
```

### Ürün Arama
```
GET /v1/products/search?q=iphone&limit=20
X-Api-Key: ty_free_xxx
```

| Parametre | Zorunlu | Açıklama |
|---|---|---|
| q | ✅ | Arama kelimesi |
| limit | ❌ | Sonuç sayısı (1-100, varsayılan: 20) |

### Ürün Detayı
```
GET /v1/products/{productId}?fresh=true
X-Api-Key: ty_free_xxx
```

| Parametre | Zorunlu | Açıklama |
|---|---|---|
| productId | ✅ | Trendyol ürün ID'si |
| fresh | ❌ | Cache atlayıp anlık veri çek (true/false) |

### Fiyat Geçmişi (Pro+)
```
GET /v1/products/{productId}/history?days=30
X-Api-Key: ty_pro_xxx
```

| Parametre | Zorunlu | Açıklama |
|---|---|---|
| productId | ✅ | Trendyol ürün ID'si |
| days | ❌ | Kaç günlük geçmiş (1-365, varsayılan: 7) |

> ⚠️ Free ve Basic tier kullanıcılar fiyat geçmişine erişemez (403 hatası).

### Ürün Yorumları (Pro+)
```
GET /v1/products/{productId}/reviews
X-Api-Key: ty_pro_xxx
```

| Parametre | Zorunlu | Açıklama |
|---|---|---|
| productId | ✅ | Trendyol ürün ID'si |

> ⚠️ Free ve Basic tier kullanıcılar yorumlara erişemez (403 hatası).

### Benzer Ürünler (Pro+)
```
GET /v1/products/{productId}/similar
X-Api-Key: ty_pro_xxx
```

| Parametre | Zorunlu | Açıklama |
|---|---|---|
| productId | ✅ | Trendyol ürün ID'si |

> ⚠️ Free ve Basic tier kullanıcılar benzer ürünlere erişemez (403 hatası).

### Popüler Ürünler
```
GET /v1/products/trending?limit=20
X-Api-Key: ty_free_xxx
```

| Parametre | Zorunlu | Açıklama |
|---|---|---|
| limit | ❌ | Sonuç sayısı (1-100, varsayılan: 20) |

### Kategoriler
```
GET /v1/categories
X-Api-Key: ty_free_xxx
```

Trendyol ana kategori listesini döner. Parametre gerektirmez.

### Marka Ürünleri
```
GET /v1/brands/{brandName}/products?limit=20
X-Api-Key: ty_free_xxx
```

| Parametre | Zorunlu | Açıklama |
|---|---|---|
| brandName | ✅ | Marka URL slug'ı (örn: nike, apple, samsung) |
| limit | ❌ | Sonuç sayısı (1-100, varsayılan: 20) |

## Fiyatlandırma

| Tier | Fiyat | Limit/Ay | Fiyat Geçmişi | Yorumlar | Benzer Ürünler |
|---|---|---|---|---|---|
| Free | $0 | 100 | ❌ | ❌ | ❌ |
| Basic | $19/ay | 1,000 | ❌ | ❌ | ❌ |
| Pro | $49/ay | 10,000 | ✅ | ✅ | ✅ |
| Business | $99/ay | 50,000 | ✅ | ✅ | ✅ |

## Kurulum (Lokal Geliştirme)

### Gereksinimler
- Node.js 20+
- PostgreSQL (lokal veya Neon)

### Adımlar

```bash
# 1. Bağımlılıkları yükle
npm install

# 2. Environment variables
cp .env.example .env
# .env dosyasını düzenle (DATABASE_URL zorunlu)

# 3. Geliştirme sunucusunu başlat
npm run dev

# 4. API key oluştur
npx tsx scripts/create-api-key.ts free
```

### Environment Variables

| Değişken | Zorunlu | Açıklama |
|---|---|---|
| DATABASE_URL | ✅ | PostgreSQL connection string |
| PORT | ❌ | Sunucu portu (varsayılan: 3000) |
| PROXY_URL | ❌ | HTTP proxy (scraping için) |
| RAPIDAPI_PROXY_SECRET | ❌ | RapidAPI doğrulama secret'ı |
| PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH | ❌ | Chromium yolu (Docker'da gerekli) |

## Deploy

### Manuel Deploy (Fly.io)
```bash
fly deploy -a trendyol-price-api-lingering-river-1779
```

### Otomatik Deploy (GitHub Actions)
`main` branch'e push yapıldığında GitHub Actions otomatik deploy eder.

**Gerekli GitHub Secret:**
- `FLY_API_TOKEN`: Fly.io API token'ı

### Fly.io Secrets
```bash
fly secrets set DATABASE_URL="postgresql://..." -a trendyol-price-api-lingering-river-1779
fly secrets set RAPIDAPI_PROXY_SECRET="xxx" -a trendyol-price-api-lingering-river-1779
```

## Maliyet

| Kaynak | Detay | Aylık Maliyet |
|---|---|---|
| Fly.io | shared-cpu-1x, 1GB RAM, auto-scale | ~$0-7 (free tier mevcut) |
| Neon PostgreSQL | Free tier, 0.5GB storage | $0 |
| RapidAPI | API sağlayıcı olarak ücretsiz | $0 |
| **Toplam** | | **~$0-7/ay** |

## Lisans

ISC
