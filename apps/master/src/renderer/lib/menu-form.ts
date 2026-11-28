/**
 * The tan narx (cost price) box of the Menyu forms (money rules D4): a food dish needs one, above zero.
 * Unlike the price it may be fractional: a Keldi stores paid / qty unrounded and the form sends it back
 * on every save (PRD 14 G3). Returns the message to show, or null when the text is fine.
 */
export function costPriceError(kind: 'FOOD' | 'SERVICE', raw: string): string | null {
  if (kind === 'SERVICE') return null;
  const text = raw.replace(/[\s ]/g, '');
  if (text === '') return 'Tan narxini kiriting';
  if (!/^\d+(\.\d+)?$/.test(text)) return "Tan narx noto'g'ri";
  if (Number(text) <= 0) return "Tan narx 0 dan katta bo'lsin";
  return null;
}
