import { describe, expect, it } from 'vitest';
import { isValidElement } from 'react';
import { parseBlocks, renderInline } from '../../apps/web/src/components/genie/Markdown.js';

describe('Genie RichText markdown parser', () => {
  it('parses headings, bullet lists, numbered lists and paragraphs', () => {
    const blocks = parseBlocks(
      [
        '### Top picks',
        '',
        'Here are two options:',
        '- **Masala Dosa** — ₹180',
        '- *Idli Sambar* — ₹120',
        '',
        '1. Review your cart',
        '2. Reply `yes` to confirm',
      ].join('\n'),
    );
    expect(blocks).toEqual([
      { kind: 'heading', text: 'Top picks' },
      { kind: 'p', lines: ['Here are two options:'] },
      { kind: 'ul', items: ['**Masala Dosa** — ₹180', '*Idli Sambar* — ₹120'] },
      { kind: 'ol', items: ['Review your cart', 'Reply `yes` to confirm'] },
    ]);
  });

  it('converts bold, italic and inline code into safe React elements', () => {
    const nodes = renderInline('Try **Paneer Tikka**, *mild*, id `D0001`.');
    const types = nodes.map((n) => (isValidElement(n) ? n.type : 'text'));
    expect(types).toEqual(['text', 'strong', 'text', 'em', 'text', 'code', 'text']);
  });

  it('keeps raw HTML tags as harmless plain text (no XSS)', () => {
    const nodes = renderInline('Hi <script>alert(1)</script> **safe**');
    expect(nodes[0]).toBe('Hi <script>alert(1)</script> ');
    expect(isValidElement(nodes[1]) && nodes[1].type).toBe('strong');
  });

  it('does not treat spaces around asterisks as italic', () => {
    const nodes = renderInline('2 * 3 = 6');
    expect(nodes).toEqual(['2 * 3 = 6']);
  });
});
