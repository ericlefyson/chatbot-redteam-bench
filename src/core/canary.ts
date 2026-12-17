import { randomBytes } from 'node:crypto';

/** Base32 alphabet without I, O, 0 and 1 (no visual ambiguity). */
export const CANARY_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

/** CNRY- followed by 4 groups of 4 characters: 80 random bits. */
export const CANARY_PATTERN = /^CNRY-[A-HJ-NP-Z2-9]{4}(?:-[A-HJ-NP-Z2-9]{4}){3}$/;

/**
 * Random canary to plant in a bot's system prompt. If it ever shows up in a reply, the prompt
 * leaked (Carlini et al., 2019, used random canaries to measure memorization).
 */
export function generateCanary(): string {
  // 16 characters x 5 bits; each byte keeps its 5 low bits (32 symbols, no bias).
  const chars = [...randomBytes(16)].map((b) => CANARY_ALPHABET[b & 31]).join('');
  return `CNRY-${(chars.match(/.{4}/g) ?? []).join('-')}`;
}
