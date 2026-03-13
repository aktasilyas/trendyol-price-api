// src/types/index.ts

export interface TrendyolProduct {
  productId: string;
  url: string;
  name: string;
  brand: string;
  category: string;
  currentPrice: number;
  originalPrice: number;
  discountRate: number;
  currency: string;
  inStock: boolean;
  rating: number;
  reviewCount: number;
  images: string[];
  scrapedAt: Date;
}

export interface PriceHistory {
  id: string;
  productId: string;
  price: number;
  originalPrice: number;
  inStock: boolean;
  recordedAt: Date;
}

export interface ApiKeyRecord {
  id: string;
  key: string;
  tier: Tier;
  requests_this_month: number;
  monthly_limit: number;
  reset_at: string;
  created_at: string;
}

export type Tier = 'free' | 'basic' | 'pro' | 'business';

export const TIER_LIMITS: Record<Tier, number> = {
  free: 100,       // 100 istek/ay
  basic: 1000,     // $19/ay
  pro: 10000,      // $49/ay
  business: 50000, // $99/ay
};

export interface TrendyolCategory {
  categoryId: string;
  name: string;
  slug: string;
  url: string;
}

export interface TrendyolReview {
  reviewId: string;
  productId: string;
  userName: string;
  rating: number;
  comment: string;
  date: string;
  sellerName?: string;
  likes?: number;
}

// Express Request tipini genişlet
declare global {
  namespace Express {
    interface Request {
      apiKey?: ApiKeyRecord;
    }
  }
}
