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
  /** Closed list: repeat_purchase, ordered_bag, favorite_restaurant, ordered_restaurant, taste_match, your_area, good_value, explore, cold_start. */
  reasons: string[];
  /** Passed back on the bag's view event so the funnel knows this card led to it (valid once the card is reported as shown). */
  impressionId: string;
  /** Signed receipt: sent back, and only then, when this card is really on screen. Null when the backend sent none (the card is then never reported). */
  impressionToken: string | null;
}

export interface ForYouFeed {
  requestId: string;
  /** `cold_start` = nothing to personalize from yet: the list is ordered by area and discount. */
  mode: 'personalized' | 'cold_start';
  items: ForYouItem[];
}

/** A card the backend has stored as shown; `impressionId` is the one to attach to the tap (it may belong to an earlier request). */
export interface ShownReceipt {
  bagId: string;
  impressionId: string;
}

export interface PersonalizationService {
  /** `null` = the app is not connected to the backend (mock mode): there is no feed and none is invented. */
  getForYou(limit?: number): Promise<ForYouFeed | null>;
  /** Reports the tokens of the cards that were rendered on screen. Returns what the backend stored (nothing in mock mode). */
  reportShown(tokens: string[]): Promise<ShownReceipt[]>;
}
