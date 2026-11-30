/**
 * Splits `totalCents` into `count` whole-cent parts that always add up to `totalCents`.
 * Every part gets the floor of the even share; the leftover cents (fewer than `count`)
 * go one each to the first parts. Callers pass members in the order they were added.
 *
 * splitCents(1000, 3) -> [334, 333, 333]
 */
export function splitCents(totalCents: number, count: number): number[] {
  if (!Number.isSafeInteger(totalCents) || totalCents <= 0) {
    throw new RangeError('totalCents must be a positive integer')
  }
  if (!Number.isSafeInteger(count) || count <= 0) {
    throw new RangeError('count must be a positive integer')
  }
  const base = Math.floor(totalCents / count)
  const remainder = totalCents % count
  return Array.from({ length: count }, (_, index) => base + (index < remainder ? 1 : 0))
}
