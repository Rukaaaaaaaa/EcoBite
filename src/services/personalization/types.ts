/**
 * The personalized feed as the backend returns it (`GET /api/ai-data/recommendations`). The feed only names bags by id plus the
 * numbers it ranked; everything else on a card (rating, summary, photo) comes from the catalog, never from here.
 */
export interface ForYouItem {
  rank: number;
  bagId: string;
  restaurantId: string;
  restaurantName: string;
  name: string;
  price: number;
  originalPrice: number;
  left: number;
  /** Closed list: taste_match, favorite_restaurant, your_area, good_value, explore, cold_start. */
  reasons: string[];
  /** Passed back on the bag's view event so the funnel knows this card led to it. */
  impressionId: string;
}

export interface ForYouFeed {
  requestId: string;
  /** `cold_start` = not enough history yet: the list is ordered by area and discount, not by taste. */
  mode: 'personalized' | 'cold_start';
  items: ForYouItem[];
}

export interface PersonalizationService {
  /** `null` = the app is not connected to the backend (mock mode): there is no feed and none is invented. */
  getForYou(limit?: number): Promise<ForYouFeed | null>;
}
