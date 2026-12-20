/**
 * Money is integer poisha (1 taka = 100 poisha) everywhere in storage and
 * arithmetic. Taka numbers exist only at the API boundary.
 */
export function takaToPoisha(taka: number): number {
  return Math.round(taka * 100);
}

export function poishaToTaka(poisha: number): number {
  return Math.round(poisha) / 100;
}

/** Final selling price: an explicit discounted price wins when it is a real discount. */
export function computeFinalPoisha(pricePoisha: number, discountPricePoisha?: number | null): number {
  if (
    discountPricePoisha != null &&
    discountPricePoisha > 0 &&
    discountPricePoisha < pricePoisha
  ) {
    return discountPricePoisha;
  }
  return pricePoisha;
}

export function discountPercent(pricePoisha: number, finalPoisha: number): number {
  if (pricePoisha <= 0 || finalPoisha >= pricePoisha) return 0;
  return Math.round((1 - finalPoisha / pricePoisha) * 100);
}

export function formatTaka(poisha: number): string {
  return `BDT ${poishaToTaka(poisha).toFixed(2)}`;
}
