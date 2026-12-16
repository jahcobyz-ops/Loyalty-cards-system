// Phone numbers are stored as digits with the country code, e.g. 13455551234.
// A 7-digit number is treated as a Cayman number (+1 345).

export function normalizePhone(input) {
  const raw = String(input || '').trim();
  let digits = raw.replace(/\D/g, '');
  if (raw.startsWith('+')) return digits.length >= 8 && digits.length <= 15 ? digits : null;
  if (digits.startsWith('00')) digits = digits.slice(2);
  if (digits.length === 7) return `1345${digits}`;
  if (digits.length === 10 && digits.startsWith('345')) return `1${digits}`;
  if (digits.length === 10) return `1${digits}`; // other North American number
  if (digits.length >= 11 && digits.length <= 15) return digits;
  return null;
}

export function formatPhone(digits) {
  if (/^1\d{10}$/.test(digits)) return `+1 (${digits.slice(1, 4)}) ${digits.slice(4, 7)}-${digits.slice(7)}`;
  return `+${digits}`;
}
