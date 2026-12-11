/** Server messages show ISO dates (2026-12-10); the owner reads French dates (10/12/2026). */
export function frenchDates(text: string): string {
  return text.replace(/\b(\d{4})-(\d{2})-(\d{2})\b/g, '$3/$2/$1');
}
