const PERU_MOBILE = /^9\d{8}$/;
const PERU_MOBILE_WITH_CODE = /^519\d{8}$/;

/**
 * Normalizes a stored customer phone to the international format WhatsApp's click-to-chat
 * expects (`51` + 9-digit mobile). Returns `null` for anything that is not a Peruvian mobile, so
 * the screen hides the WhatsApp action instead of opening a chat with the wrong number.
 */
export function toWhatsAppNumber(phone: string | null | undefined): string | null {
  const digits = (phone ?? '').replace(/\D/g, '');
  if (PERU_MOBILE.test(digits)) return `51${digits}`;
  if (PERU_MOBILE_WITH_CODE.test(digits)) return digits;
  return null;
}

/** WhatsApp only pre-fills text through this link; it cannot attach files. */
export function whatsAppChatUrl(whatsAppNumber: string, text: string): string {
  return `https://wa.me/${whatsAppNumber}?text=${encodeURIComponent(text)}`;
}

export function formatWhatsAppNumber(whatsAppNumber: string): string {
  return whatsAppNumber.slice(2).replace(/(\d{3})(\d{3})(\d{3})/, '$1 $2 $3');
}
