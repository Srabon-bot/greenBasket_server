/**
 * Single source of truth for money math. Pure functions over integer poisha;
 * controllers and services must not re-implement totals.
 */

export type CouponLike = {
  type: 'percent' | 'flat';
  value?: number; // percent (e.g. 10 = 10%)
  amountPoisha?: number; // flat amount
  capPoisha?: number | null;
  minSpendPoisha?: number;
};

export function computeDiscountPoisha(subtotalPoisha: number, coupon: CouponLike | null): number {
  if (!coupon || subtotalPoisha <= 0) return 0;
  let discount = 0;
  if (coupon.type === 'percent') {
    discount = Math.round((subtotalPoisha * (coupon.value ?? 0)) / 100);
    if (coupon.capPoisha != null) discount = Math.min(discount, coupon.capPoisha);
  } else {
    discount = coupon.amountPoisha ?? 0;
  }
  return Math.min(Math.max(discount, 0), subtotalPoisha);
}

export function deliveryFeeForGroup(
  store: { deliveryFeePoisha: number; freeDeliveryOverPoisha?: number | null },
  groupSubtotalPoisha: number,
): number {
  if (
    store.freeDeliveryOverPoisha != null &&
    groupSubtotalPoisha >= store.freeDeliveryOverPoisha
  ) {
    return 0;
  }
  return store.deliveryFeePoisha;
}

export type PriceGroupInput = {
  storeId: string;
  subtotalPoisha: number;
  deliveryFeePoisha: number;
  freeDeliveryOverPoisha: number | null;
};

export type PricedGroup = PriceGroupInput & {
  discountPoisha: number;
  totalPoisha: number;
};

/**
 * Prices per-store groups. A coupon discount is computed once on the grand
 * subtotal, then allocated proportionally (rounding drift fixed on the last
 * group) so split orders sum exactly to the validated cart total.
 */
export function priceGroups(
  groups: PriceGroupInput[],
  coupon: CouponLike | null,
): { groups: PricedGroup[]; subtotalPoisha: number; discountPoisha: number; deliveryFeePoisha: number; totalPoisha: number } {
  const subtotalPoisha = groups.reduce((sum, g) => sum + g.subtotalPoisha, 0);
  const discountPoisha = computeDiscountPoisha(subtotalPoisha, coupon);
  const deliveryFeePoisha = groups.reduce((sum, g) => sum + g.deliveryFeePoisha, 0);

  let allocated = 0;
  const priced = groups.map((group, index) => {
    let share = 0;
    if (discountPoisha > 0 && subtotalPoisha > 0) {
      if (index === groups.length - 1) {
        share = discountPoisha - allocated;
      } else {
        share = Math.round((discountPoisha * group.subtotalPoisha) / subtotalPoisha);
      }
      share = Math.min(Math.max(share, 0), group.subtotalPoisha);
      allocated += share;
    }
    return {
      ...group,
      discountPoisha: share,
      totalPoisha: group.subtotalPoisha - share + group.deliveryFeePoisha,
    };
  });

  return {
    groups: priced,
    subtotalPoisha,
    discountPoisha,
    deliveryFeePoisha,
    totalPoisha: subtotalPoisha - discountPoisha + deliveryFeePoisha,
  };
}
