import {
  buildDaySlots,
  canCancel,
  computeOrderMoney,
  formatOrderCode,
  getPickupWindow,
  isSlotWithinWindow,
  transitionOrder,
  type Order,
} from './index.js';

describe('domain', () => {
  it('total = subtotal - promo - own box, no delivery fee', () => {
    const money = computeOrderMoney(
      [{ unitPrice: 45000, originalPrice: 56000, quantity: 2, ownBox: true }],
      { code: 'ECOBITE10K', label: '', minTotal: 80000, amount: 10000, expires: '', usable: true },
    );
    expect(money).toEqual({ subtotal: 90000, bagSavings: 22000, promoDiscount: 10000, ownBoxDiscount: 4000, total: 76000 });
  });

  it('the lifecycle is strictly linear', () => {
    const order = { status: 'paid', statusHistory: {} } as Order;
    expect(transitionOrder(order, 'preparing').status).toBe('preparing');
    expect(() => transitionOrder(order, 'ready')).toThrow('Illegal order transition');
    expect(canCancel({ status: 'paid' })).toBe(true);
    expect(canCancel({ status: 'preparing' })).toBe(false);
  });

  it('order codes use the Vietnam month', () => {
    // 31 Oct 20:00 UTC is already 1 Nov in Hà Nội.
    expect(formatOrderCode(new Date('2026-10-31T20:00:00Z'), 23)).toBe('EB-2611-023');
  });

  it('pickup slots must fit every bag window', () => {
    const window = getPickupWindow([
      { pickupWindow: { label: '', start: '17:30', end: '19:30' } },
      { pickupWindow: { label: '', start: '18:00', end: '20:00' } },
    ]);
    expect(window).toEqual({ start: '18:00', end: '19:30' });
    expect(isSlotWithinWindow({ start: '18:30', end: '18:30' }, window)).toBe(true);
    expect(isSlotWithinWindow({ start: '17:30', end: '17:30' }, window)).toBe(false);
    expect(buildDaySlots('2026-10-07', new Map([['18:30', 5]])).find((s) => s.start === '18:30')?.left).toBe(0);
  });
});
