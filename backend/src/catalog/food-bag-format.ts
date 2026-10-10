import type { FoodBagDoc } from '../database/schemas.js';
import {
  type FoodArt,
  type FoodBag,
  PICKUP_SLOT_FIRST,
  PICKUP_SLOT_LAST,
  type PickupWindow,
} from '../domain/index.js';

/**
 * The `foodbags` collection is maintained by the team (also by the AI
 * assistant's side) and its documents do not always carry every field the app
 * shows. This turns a stored document into the app's `FoodBag` with READ-ONLY
 * defaults for the missing fields; nothing is written back.
 *
 *  - `pickupWindow` missing → the whole pickup day (16:30 – 21:30)
 *  - `summary` missing      → the contents, comma-separated
 *  - `art` missing          → from `categoryTags` (RICE → rice, …), else rice
 *
 * Extra fields of the stored document (`categoryTags`, `dietTags`, …) are kept.
 */
export const DEFAULT_PICKUP_WINDOW: PickupWindow = {
  label: `${PICKUP_SLOT_FIRST} – ${PICKUP_SLOT_LAST}`,
  start: PICKUP_SLOT_FIRST,
  end: PICKUP_SLOT_LAST,
};

/** Most specific first: a sushi bag tagged [RICE, SEAFOOD] is drawn as sushi. Tags are the AI assistant's labels. */
const ART_BY_TAG: [string, FoodArt][] = [
  ['SUSHI', 'sushi'],
  ['SEAFOOD', 'sushi'],
  ['NOODLES', 'noodle'],
  ['NOODLE', 'noodle'],
  ['DESSERT', 'dessert'],
  ['SWEET', 'dessert'],
  ['SALAD', 'salad'],
  ['HEALTHY', 'salad'],
  ['CLAY', 'clay'],
  ['CLAYPOT', 'clay'],
  ['RICE', 'rice'],
];

const isTime = (value: unknown): value is string =>
  typeof value === 'string' && /^\d{2}:\d{2}$/.test(value);

const toPickupWindow = (value: unknown): PickupWindow => {
  const window = value as Partial<PickupWindow> | null | undefined;
  if (!window || !isTime(window.start) || !isTime(window.end)) return DEFAULT_PICKUP_WINDOW;
  return {
    start: window.start,
    end: window.end,
    label: window.label || `${window.start} – ${window.end}`,
  };
};

export function toFoodBag(doc: FoodBagDoc): FoodBag {
  const { _id, ...stored } = doc as FoodBagDoc & Record<string, unknown>;
  const contents = Array.isArray(stored.contents) ? stored.contents : [];
  const tags = Array.isArray(stored.categoryTags) ? (stored.categoryTags as string[]) : [];
  const upper = new Set(tags.map((t) => String(t).toUpperCase()));
  const tagArt = ART_BY_TAG.find(([tag]) => upper.has(tag))?.[1];
  return {
    ...stored,
    id: _id,
    contents,
    summary: stored.summary || contents.join(', '),
    pickupWindow: toPickupWindow(stored.pickupWindow),
    art: stored.art || tagArt || 'rice',
    left: typeof stored.left === 'number' ? stored.left : 0,
  } as FoodBag;
}
