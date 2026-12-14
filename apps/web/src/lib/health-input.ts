export const MAX_CYCLES = 2147483647;

export function validHealthCount(value: unknown, max: number): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= max;
}
