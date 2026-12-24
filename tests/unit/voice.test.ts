import { describe, expect, it } from 'vitest';
import { formatForSpeech } from '../../apps/web/src/services/format.js';

describe('formatForSpeech', () => {
  it('converts currency, ratings, minutes, separators and markdown for natural speech', () => {
    expect(formatForSpeech('**Masala Dosa** ₹240 · 4.6/5 · 25 min')).toBe(
      'Masala Dosa 240 rupees, 4.6 out of 5, 25 minutes',
    );
  });

  it('handles decimal rupee values and standalone rupee symbols', () => {
    expect(formatForSpeech('Total is ₹1,250.50 (under ₹).')).toBe(
      'Total is 1,250.50 rupees (under rupees ).',
    );
  });

  it('strips inline markdown and collapses whitespace', () => {
    expect(formatForSpeech('  Try `Idli`   _today_!  ')).toBe('Try Idli today!');
  });
});
