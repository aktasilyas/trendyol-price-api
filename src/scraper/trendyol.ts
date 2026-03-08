// src/scraper/trendyol.ts
import { addExtra } from 'playwright-extra';
import { chromium as baseChromium } from 'playwright';
import StealthPlugin from 'puppeteer-extra-plugin-stealth';
import type { TrendyolProduct } from '../types/index.js';

const chromium = addExtra(baseChromium);
chromium.use(StealthPlugin());

interface ScraperOptions {
  proxyUrl?: string;
  delayMs?: number;
}

export async function scrapeSearchPage(
  searchUrl: string,
  options: ScraperOptions = {}
): Promise<TrendyolProduct[]> {
  const { proxyUrl, delayMs = 2000 } = options;

  const browser = await chromium.launch({
    headless: true,
    args: ['--no-sandbox', '--disable-setuid-sandbox'],
    ...(proxyUrl ? { proxy: { server: proxyUrl } } : {}),
  });

  try {
    const page = await browser.newPage();
    await page.goto(searchUrl, { waitUntil: 'networkidle' });
    await page.waitForTimeout(delayMs + Math.random() * 1000);

    await page.waitForSelector('.product-card', { timeout: 15000 }).catch(() => {
      console.warn('product-card not found');
    });

    const products = await page.evaluate(() => {
      const cards = document.querySelectorAll('.product-card');
      const result: any[] = [];

      cards.forEach((card) => {
        try {
          const brand = card.querySelector('.product-brand')?.textContent?.trim() || '';
          const name = card.querySelector('.product-name')?.textContent?.trim() || '';

          const priceEl =
            card.querySelector('.discounted-price') ??
            card.querySelector('.price-value') ??
            card.querySelector('.single-price');
          const priceText = priceEl?.textContent?.replace(/[^\d,]/g, '').replace(',', '.') || '0';
          const price = parseFloat(priceText) || 0;

          const originalPriceEl = card.querySelector('.strikethrough-price');
          const originalPriceText = originalPriceEl?.textContent?.replace(/[^\d,]/g, '').replace(',', '.') || priceText;
          const originalPrice = parseFloat(originalPriceText) || price;

          // .product-card kendisi <a> elementi
          const link = (card as HTMLAnchorElement).getAttribute('href') || '';
          const productId = card.getAttribute('id') || link.match(/p-(\d+)/)?.[1] || '';
          const image = (card.querySelector('img[data-testid="image-img"]') as HTMLImageElement)?.src || '';

          if (!productId || price <= 0 || price > 999999) return;

          result.push({
            productId,
            url: `https://www.trendyol.com${link}`,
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
    });

    const category = extractCategoryFromUrl(searchUrl);

    return products.map((p) => ({
      ...p,
      category,
      discountRate:
        p.originalPrice > p.currentPrice
          ? Math.round((1 - p.currentPrice / p.originalPrice) * 100)
          : 0,
      currency: 'TRY',
      scrapedAt: new Date(),
    }));
  } finally {
    await browser.close();
  }
}

export async function scrapeProductPage(
  productUrl: string,
  options: ScraperOptions = {}
): Promise<TrendyolProduct | null> {
  const { proxyUrl, delayMs = 2000 } = options;

  const browser = await chromium.launch({
    headless: true,
    args: ['--no-sandbox', '--disable-setuid-sandbox'],
    ...(proxyUrl ? { proxy: { server: proxyUrl } } : {}),
  });

  try {
    const page = await browser.newPage();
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

    if (!product.productId) return null;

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
    await browser.close();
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