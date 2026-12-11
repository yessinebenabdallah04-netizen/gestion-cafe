import { formatMillimes } from '@/lib/money';

import { parseClosing } from './closing';
import { buildClosingHtml, closingPdfFileName, escapeHtml, formatStamp } from './pdf';

const hours = Array.from({ length: 24 }, (_, hour) => ({ hour, revenue: 0, sales: 0 }));

function closing(overrides: Record<string, unknown> = {}, snapshot: Record<string, unknown> = {}) {
  return parseClosing({
    id: 'k1',
    business_date: '2026-12-09',
    total_revenue_millimes: 1234500,
    total_transactions: 2,
    cancelled_transactions: 1,
    total_products_sold: 5,
    average_sale_millimes: 617250,
    closed_at: '2026-12-09T21:30:00Z',
    integrity_sha256: '0123456789abcdef'.repeat(4),
    closure_intact: true,
    snapshot: {
      business_date: '2026-12-09',
      cafe_name: 'Café <Les "Amis">',
      totals: { revenue: 1234500, sales: 2, items: 5, cancelled: 1 },
      average_sale: 617250,
      products: [
        { id: 'p1', name: 'Express', category: 'Café', active: true, quantity: 2, revenue: 3000, share_bp: 24 },
        { id: 'p2', name: 'Plateau', category: 'Autre', active: false, quantity: 3, revenue: 1231500, share_bp: 9976 },
        { id: 'p3', name: 'Thé menthe', category: 'Thé', active: true, quantity: 0, revenue: 0, share_bp: 0 },
      ],
      categories: [
        { id: 'c1', name: 'Café', quantity: 2, revenue: 3000, share_bp: 24 },
        { id: 'c2', name: 'Autre', quantity: 3, revenue: 1231500, share_bp: 9976 },
        { id: 'c3', name: 'Thé', quantity: 0, revenue: 0, share_bp: 0 },
      ],
      hours,
      ...snapshot,
    },
    ...overrides,
  });
}

const generatedAt = new Date('2026-12-11T21:05:00Z'); // 22:05 in Tunis

describe('closing PDF', () => {
  const html = buildClosingHtml(closing(), { generatedAt });

  it('is a French A4 document with the café name, date and both timestamps (Tunis time)', () => {
    expect(html).toMatch(/^<!DOCTYPE html>/);
    expect(html).toContain('<html lang="fr">');
    expect(html).toContain('size: A4');
    expect(html).toContain('Café &lt;Les &quot;Amis&quot;&gt;');
    expect(html).not.toContain('<Les');
    expect(html).toContain('Rapport de clôture journalière');
    expect(html).toContain('Mercredi 9 décembre 2026');
    expect(html).toContain('Clôturée le 09/12/2026 à 22:30');
    expect(html).toContain('Rapport généré le 11/12/2026 à 22:05');
  });

  it('formats every amount in DT from millimes', () => {
    expect(formatMillimes(1234500)).toMatch(/^1\s234\.500 DT$/);
    expect(html).toContain(formatMillimes(1234500));
    expect(html).toContain('617.250 DT');
    expect(html).toContain('3.000 DT');
    expect(html).toContain('99,76 %');
    expect(html).toContain('0,24 %');
  });

  it('shows sales, cancelled sales and quantities, and never calls revenue a profit', () => {
    expect(html).toContain('Chiffre d’affaires brut');
    expect(html).toContain('Ventes validées</div><div class="kpi-value">2</div>');
    expect(html).toContain('Ventes annulées</div><div class="kpi-value">1</div>');
    expect(html).toContain('Articles vendus</div><div class="kpi-value">5</div>');
    expect(html).toContain('Ce n’est pas le bénéfice');
    expect(html).not.toMatch(/bénéfice net|profit net|résultat net/i);
  });

  it('breaks revenue down by product (best first, inactive marked) and by category', () => {
    const products = html.slice(html.indexOf('Détail par produit'), html.indexOf('Détail par catégorie'));
    expect(products.indexOf('Plateau')).toBeLessThan(products.indexOf('Express'));
    expect(products).toContain('(inactif)');
    expect(products).toContain('Produits sans vente ce jour (1) : Thé menthe.');
    const categories = html.slice(html.indexOf('Détail par catégorie'));
    expect(categories).toContain('Autre');
    expect(categories).not.toContain('<td>Thé</td>');
    expect(categories).toContain('100 %');
  });

  it('states that the closing is final and verified, or warns when it was changed', () => {
    expect(html).toContain('contrôle d’intégrité réussi (empreinte 0123456789abcdef…)');
    const changed = buildClosingHtml(closing({ closure_intact: false }), { generatedAt });
    expect(changed).toContain('modifiée en dehors de l’application');
    expect(changed).not.toContain('contrôle d’intégrité réussi');
  });

  it('handles a day without sales', () => {
    const empty = buildClosingHtml(
      closing(
        {
          total_revenue_millimes: 0,
          total_transactions: 0,
          cancelled_transactions: 0,
          total_products_sold: 0,
          average_sale_millimes: 0,
        },
        { totals: { revenue: 0, sales: 0, items: 0, cancelled: 0 }, average_sale: 0, products: [], categories: [] },
      ),
      { generatedAt },
    );
    expect(empty).toContain('Aucune vente validée ce jour.');
    expect(empty).toContain('Aucun produit vendu.');
    expect(empty).toContain('0.000 DT');
  });

  it('falls back to the current café name, then to CaféManager', () => {
    const unnamed = closing({}, { cafe_name: null });
    expect(buildClosingHtml(unnamed, { generatedAt, currentCafeName: 'Le Patio' })).toContain(
      '<div class="cafe">Le Patio</div>',
    );
    expect(buildClosingHtml(unnamed, { generatedAt })).toContain('<div class="cafe">CaféManager</div>');
  });

  it('names the file after the business day', () => {
    expect(closingPdfFileName({ date: '2026-12-09' })).toBe('Cloture-2026-12-09.pdf');
  });

  it('escapes HTML and stamps dates in Tunis time across midnight UTC', () => {
    expect(escapeHtml(`<a href="x">'&'</a>`)).toBe('&lt;a href=&quot;x&quot;&gt;&#39;&amp;&#39;&lt;/a&gt;');
    expect(formatStamp(new Date('2026-12-09T23:30:00Z'))).toBe('10/12/2026 à 00:30');
  });
});
