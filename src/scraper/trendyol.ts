// src/scraper/trendyol.ts
import { addExtra } from 'playwright-extra';
import { chromium as baseChromium, type Browser, type Page } from 'playwright';
import StealthPlugin from 'puppeteer-extra-plugin-stealth';
import type { TrendyolProduct, TrendyolReview } from '../types/index.js';

const chromium = addExtra(baseChromium);
chromium.use(StealthPlugin());

// Singleton browser instance — tüm istekler paylaşır
let browserInstance: Browser | null = null;
let browserLaunchPromise: Promise<Browser> | null = null;

async function getBrowser(proxyUrl?: string): Promise<Browser> {
  if (browserInstance?.isConnected()) return browserInstance;

  // Eşzamanlı launch isteklerini tek promise'e yönlendir
  if (!browserLaunchPromise) {
    const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined;
    browserLaunchPromise = chromium.launch({
      headless: true,
      executablePath,
      args: ['--no-sandbox', '--disable-setuid-sandbox'],
      ...(proxyUrl ? { proxy: { server: proxyUrl } } : {}),
    });
  }

  try {
    browserInstance = await browserLaunchPromise;

    // Browser kapandığında referansı temizle
    browserInstance.on('disconnected', () => {
      browserInstance = null;
      browserLaunchPromise = null;
    });

    return browserInstance;
  } catch (err) {
    browserLaunchPromise = null;
    throw err;
  }
}

// Graceful shutdown
process.on('SIGTERM', async () => {
  if (browserInstance) await browserInstance.close();
});
process.on('SIGINT', async () => {
  if (browserInstance) await browserInstance.close();
});

interface ScraperOptions {
  proxyUrl?: string;
  delayMs?: number;
}

/**
 * Sayfadaki .product-card elementlerinden ürün bilgilerini çıkaran paylaşılan helper.
 * containerSelector ile belirli bir bölümdeki kartları hedefleyebilirsin.
 */
async function extractProductCardsFromPage(
  page: Page,
  containerSelector: string = 'body'
): Promise<any[]> {
  return page.evaluate((container) => {
    const root = document.querySelector(container) || document;
    const cards = root.querySelectorAll('.product-card, [data-testid="product-card"]');
    const result: any[] = [];

    cards.forEach((card) => {
      try {
        const brand = card.querySelector('.product-brand, .prdct-desc-cntnr-brand')?.textContent?.trim() || '';
        const name = card.querySelector('.product-name, .prdct-desc-cntnr-name')?.textContent?.trim() || '';

        const priceEl =
          card.querySelector('.discounted-price') ??
          card.querySelector('.price-value') ??
          card.querySelector('.single-price') ??
          card.querySelector('.prc-box-dscntd');
        const priceText = priceEl?.textContent?.replace(/[^\d,]/g, '').replace(',', '.') || '0';
        const price = parseFloat(priceText) || 0;

        const originalPriceEl = card.querySelector('.strikethrough-price, .prc-box-orgnl');
        const originalPriceText = originalPriceEl?.textContent?.replace(/[^\d,]/g, '').replace(',', '.') || priceText;
        const originalPrice = parseFloat(originalPriceText) || price;

        const link = (card as HTMLAnchorElement).getAttribute('href') || '';
        const productId = card.getAttribute('id') || link.match(/p-(\d+)/)?.[1] || '';
        const imgEl = card.querySelector('img[data-testid="image-img"], img.p-card-img') as HTMLImageElement | null;
        const image = imgEl?.src || '';

        if (!productId || !name || price <= 0 || price > 999999) return;

        result.push({
          productId,
          url: link.startsWith('http') ? link : `https://www.trendyol.com${link}`,
          name,
          brand,
          currentPrice: price,
          originalPrice,
          inStock: true,
          rating: 0,
          reviewCount: 0,
          images: image ? [image] : [],
        });
      } catch {
        // skip
      }
    });

    return result;
  }, containerSelector);
}

/**
 * Ham product card verilerini TrendyolProduct[] formatına dönüştürür
 */
function mapToProducts(rawProducts: any[], category: string): TrendyolProduct[] {
  return rawProducts.map((p) => ({
    ...p,
    category,
    discountRate:
      p.originalPrice > p.currentPrice
        ? Math.round((1 - p.currentPrice / p.originalPrice) * 100)
        : 0,
    currency: 'TRY',
    scrapedAt: new Date(),
  }));
}

export async function scrapeSearchPage(
  searchUrl: string,
  options: ScraperOptions = {}
): Promise<TrendyolProduct[]> {
  const { proxyUrl, delayMs = 2000 } = options;
  const browser = await getBrowser(proxyUrl);
  const page = await browser.newPage();

  try {
    await page.goto(searchUrl, { waitUntil: 'networkidle' });
    await page.waitForTimeout(delayMs + Math.random() * 1000);

    await page.waitForSelector('.product-card, [data-testid="product-card"]', { timeout: 15000 }).catch(() => {
      console.warn('product-card not found');
    });

    const products = await extractProductCardsFromPage(page);
    const category = extractCategoryFromUrl(searchUrl);

    return mapToProducts(products, category);
  } finally {
    await page.close();
  }
}

export async function scrapeProductPage(
  productUrl: string,
  options: ScraperOptions = {}
): Promise<TrendyolProduct | null> {
  const { proxyUrl, delayMs = 2000 } = options;
  const browser = await getBrowser(proxyUrl);
  const page = await browser.newPage();

  try {
    await page.goto(productUrl, { waitUntil: 'networkidle' });
    await page.waitForTimeout(delayMs);

    await page.waitForSelector('.price-section, .featured-prices', { timeout: 15000 })
      .catch(() => console.warn('Price element not found'));

    const product = await page.evaluate(() => {
      const getPrice = (selector: string) => {
        const el = document.querySelector(selector);
        return parseFloat(el?.textContent?.replace(/[^\d,]/g, '').replace(',', '.') || '0');
      };

      const productIdMatch = window.location.pathname.match(/p-(\d+)/);
      const name = document.querySelector('h1.pr-new-br span, .product-name')?.textContent?.trim() || '';
      const brand = document.querySelector('h1.pr-new-br a, .product-brand')?.textContent?.trim() || '';
      const currentPrice =
        getPrice('.discounted-price') ||
        getPrice('.price-value') ||
        getPrice('.single-price');
      const originalPrice = getPrice('.strikethrough-price') || currentPrice;
      const rating = parseFloat(
        document.querySelector('.pr-rnr-sm-txt')?.textContent?.replace(/[^\d.]/g, '') || '0'
      );
      const reviewText = document.querySelector('.pr-rnr-sm-txt')?.textContent || '';
      const reviewCount = parseInt(reviewText.match(/(\d+)/)?.[1] || '0', 10);
      const inStock = !document.querySelector('.out-of-stock-text');
      const images = Array.from(
        document.querySelectorAll('.product-slide img') as NodeListOf<HTMLImageElement>
      )
        .map((img) => img.src)
        .filter(Boolean);
      const category =
        document.querySelector('.breadcrumb-item:last-child')?.textContent?.trim() || '';

      return {
        productId: productIdMatch?.[1] || '',
        url: window.location.href,
        name,
        brand,
        currentPrice,
        originalPrice,
        inStock,
        rating,
        reviewCount,
        images,
        category,
      };
    });

    if (!product.productId || !product.name || product.currentPrice <= 0) return null;

    return {
      ...product,
      discountRate:
        product.originalPrice > product.currentPrice
          ? Math.round((1 - product.currentPrice / product.originalPrice) * 100)
          : 0,
      currency: 'TRY',
      scrapedAt: new Date(),
    };
  } finally {
    await page.close();
  }
}

/**
 * Trendyol en çok satanlar / popüler ürünler sayfasını scrape eder
 */
export async function scrapeTrendingPage(
  options: ScraperOptions = {}
): Promise<TrendyolProduct[]> {
  const { proxyUrl, delayMs = 2000 } = options;
  const browser = await getBrowser(proxyUrl);
  const page = await browser.newPage();

  // Farklı bestseller URL'leri — ilk çalışanı kullan
  const trendingUrls = [
    'https://www.trendyol.com/butik/liste/en-cok-satanlar',
    'https://www.trendyol.com/sr?q=&ob=1',
    'https://www.trendyol.com/sr?q=en+cok+satan',
  ];

  try {
    for (const url of trendingUrls) {
      await page.goto(url, { waitUntil: 'networkidle' });
      await page.waitForTimeout(delayMs + Math.random() * 1000);

      await page.waitForSelector('.product-card, [data-testid="product-card"], .p-card-wrppr', { timeout: 10000 }).catch(() => {
        console.warn(`product-card not found on: ${url}`);
      });

      const products = await extractProductCardsFromPage(page);
      if (products.length > 0) {
        return mapToProducts(products, 'bestsellers');
      }
    }

    // Hiçbir URL çalışmadıysa boş döndür
    return [];
  } finally {
    await page.close();
  }
}

/**
 * Marka sayfasını scrape eder — https://www.trendyol.com/BRAND_SLUG
 */
export async function scrapeBrandPage(
  brandSlug: string,
  options: ScraperOptions = {}
): Promise<TrendyolProduct[]> {
  const { proxyUrl, delayMs = 2000 } = options;
  const browser = await getBrowser(proxyUrl);
  const page = await browser.newPage();

  // Slug'ı normalize et
  const normalizedSlug = brandSlug.toLowerCase().replace(/\s+/g, '-');

  try {
    await page.goto(`https://www.trendyol.com/${normalizedSlug}`, { waitUntil: 'networkidle' });
    await page.waitForTimeout(delayMs + Math.random() * 1000);

    await page.waitForSelector('.product-card, [data-testid="product-card"]', { timeout: 15000 }).catch(() => {
      console.warn(`product-card not found for brand: ${brandSlug}`);
    });

    const products = await extractProductCardsFromPage(page);
    return mapToProducts(products, normalizedSlug);
  } finally {
    await page.close();
  }
}

/**
 * Ürün sayfasındaki yorumları scrape eder
 */
export async function scrapeReviewsPage(
  productUrl: string,
  options: ScraperOptions = {}
): Promise<TrendyolReview[]> {
  const { proxyUrl, delayMs = 2000 } = options;
  const browser = await getBrowser(proxyUrl);
  const page = await browser.newPage();

  try {
    await page.goto(productUrl, { waitUntil: 'networkidle' });
    await page.waitForTimeout(delayMs);

    // Yorumlar sekmesine tıklamayı dene
    const reviewTab = await page.$('.pr-rnr-cn, .tab-link:has-text("Değerlendirmeler"), [data-tab="ratings"]');
    if (reviewTab) {
      await reviewTab.click();
      await page.waitForTimeout(1500);
    }

    // Yorumların yüklenmesini bekle
    await page.waitForSelector('.rnr-com-w, .pr-rvw-crd, .comment', { timeout: 10000 })
      .catch(() => console.warn('Review elements not found'));

    const productIdMatch = productUrl.match(/p-(\d+)/);
    const productId = productIdMatch?.[1] || '';

    const reviews = await page.evaluate((pId: string) => {
      const reviewCards = document.querySelectorAll('.rnr-com-w, .pr-rvw-crd, .comment');
      const result: any[] = [];

      reviewCards.forEach((card, index) => {
        try {
          const userName = card.querySelector('.rnr-com-usr, .comment-author, .pr-rvw-nm')?.textContent?.trim() || 'Anonim';
          const comment = card.querySelector('.rnr-com-tx, .comment-text, .pr-rvw-txt')?.textContent?.trim() || '';
          const dateEl = card.querySelector('.rnr-com-dt, .comment-date, .pr-rvw-dt');
          const date = dateEl?.textContent?.trim() || '';

          // Yıldız sayısını hesapla
          const fullStars = card.querySelectorAll('.rnr-str-f, .full, .star-w .full').length;
          const rating = fullStars || 0;

          const sellerName = card.querySelector('.rnr-com-slr, .seller-name')?.textContent?.trim() || '';
          const likesText = card.querySelector('.rnr-com-like, .like-count')?.textContent?.trim() || '0';
          const likes = parseInt(likesText.replace(/\D/g, '') || '0', 10);

          // reviewId: hash oluştur
          const reviewId = `${pId}-${index}-${userName.slice(0, 5)}`;

          if (!comment) return;

          result.push({
            reviewId,
            productId: pId,
            userName,
            rating,
            comment,
            date,
            sellerName: sellerName || undefined,
            likes,
          });
        } catch {
          // skip
        }
      });

      return result;
    }, productId);

    return reviews;
  } finally {
    await page.close();
  }
}

/**
 * Ürün sayfasındaki benzer ürünler / öneriler bölümünü scrape eder
 */
export async function scrapeSimilarProducts(
  productUrl: string,
  options: ScraperOptions = {}
): Promise<TrendyolProduct[]> {
  const { proxyUrl, delayMs = 2000 } = options;
  const browser = await getBrowser(proxyUrl);
  const page = await browser.newPage();

  try {
    await page.goto(productUrl, { waitUntil: 'networkidle' });
    await page.waitForTimeout(delayMs);

    // Sayfayı aşağı scroll et — benzer ürünler lazy loaded olabilir
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    await page.waitForTimeout(2000);

    // Benzer ürünler bölümünü bul
    const containerSelector = '.product-recommendations, .similar-products, .sldr-wrpr, .recommendation-product-list';

    await page.waitForSelector(`${containerSelector} .product-card, ${containerSelector} [data-testid="product-card"]`, { timeout: 10000 })
      .catch(() => {
        console.warn('Similar products section not found, trying fallback');
      });

    // Önce özel container'dan dene, yoksa sayfadaki tüm öneri kartlarından çek
    let products = await page.evaluate((container) => {
      const root = document.querySelector(container);
      if (!root) return [];

      const cards = root.querySelectorAll('.product-card, [data-testid="product-card"], .p-card-wrppr');
      const result: any[] = [];

      cards.forEach((card) => {
        try {
          const brand = card.querySelector('.product-brand, .prdct-desc-cntnr-brand')?.textContent?.trim() || '';
          const name = card.querySelector('.product-name, .prdct-desc-cntnr-name')?.textContent?.trim() || '';

          const priceEl =
            card.querySelector('.discounted-price') ??
            card.querySelector('.price-value') ??
            card.querySelector('.single-price') ??
            card.querySelector('.prc-box-dscntd');
          const priceText = priceEl?.textContent?.replace(/[^\d,]/g, '').replace(',', '.') || '0';
          const price = parseFloat(priceText) || 0;

          const originalPriceEl = card.querySelector('.strikethrough-price, .prc-box-orgnl');
          const originalPriceText = originalPriceEl?.textContent?.replace(/[^\d,]/g, '').replace(',', '.') || priceText;
          const originalPrice = parseFloat(originalPriceText) || price;

          const link = (card.querySelector('a') as HTMLAnchorElement)?.getAttribute('href') || '';
          const productId = link.match(/p-(\d+)/)?.[1] || '';
          const imgEl = card.querySelector('img') as HTMLImageElement | null;
          const image = imgEl?.src || '';

          if (!productId || !name || price <= 0 || price > 999999) return;

          result.push({
            productId,
            url: link.startsWith('http') ? link : `https://www.trendyol.com${link}`,
            name,
            brand,
            currentPrice: price,
            originalPrice,
            inStock: true,
            rating: 0,
            reviewCount: 0,
            images: image ? [image] : [],
          });
        } catch {
          // skip
        }
      });

      return result;
    }, containerSelector);

    // Eğer özel container bulunamadıysa, sayfadaki tüm recommendation section'lardan dene
    if (products.length === 0) {
      products = await page.evaluate(() => {
        // Tüm slider/recommendation wrapper'larını bul
        const wrappers = document.querySelectorAll('.sldr-wrpr, .rcmnd-prdct, .product-recommendations');
        const result: any[] = [];

        wrappers.forEach((wrapper) => {
          const items = wrapper.querySelectorAll('a[href*="/p-"]');
          items.forEach((item) => {
            try {
              const link = (item as HTMLAnchorElement).getAttribute('href') || '';
              const productId = link.match(/p-(\d+)/)?.[1] || '';
              const name = item.querySelector('.product-name, .prdct-desc-cntnr-name, img')?.getAttribute('alt')
                || item.querySelector('.product-name, .prdct-desc-cntnr-name')?.textContent?.trim() || '';
              const imgEl = item.querySelector('img') as HTMLImageElement | null;
              const image = imgEl?.src || '';

              const priceEl = item.querySelector('.discounted-price, .price-value, .single-price, .prc-box-dscntd');
              const priceText = priceEl?.textContent?.replace(/[^\d,]/g, '').replace(',', '.') || '0';
              const price = parseFloat(priceText) || 0;

              if (!productId || productId.length < 3) return;

              result.push({
                productId,
                url: link.startsWith('http') ? link : `https://www.trendyol.com${link}`,
                name: name || `Product ${productId}`,
                brand: '',
                currentPrice: price,
                originalPrice: price,
                inStock: true,
                rating: 0,
                reviewCount: 0,
                images: image ? [image] : [],
              });
            } catch {
              // skip
            }
          });
        });

        return result;
      });
    }

    return mapToProducts(products, 'similar');
  } finally {
    await page.close();
  }
}

function extractCategoryFromUrl(url: string): string {
  try {
    const urlObj = new URL(url);
    const q = urlObj.searchParams.get('q');
    if (q) return decodeURIComponent(q);
    const parts = urlObj.pathname.split('/').filter(Boolean);
    return parts[0] || 'unknown';
  } catch {
    return 'unknown';
  }
}
