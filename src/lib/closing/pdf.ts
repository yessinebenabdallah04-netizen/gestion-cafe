/**
 * French PDF report of a daily closing, as an HTML document printed to PDF by
 * expo-print. Pure: every value comes from the stored closing, every amount
 * is formatted from integer millimes.
 */
import { formatBusinessDateFr, formatDateTimeFr } from '@/lib/dates';
import { formatMillimes } from '@/lib/money';
import { formatShare } from '@/lib/stats/report';

import { displayCafeName, soldCategories, soldProducts, topProducts, type Closing } from './closing';

/** A4 at 72 points per inch, as expo-print expects. */
export const PDF_PAGE = { width: 595, height: 842 } as const;

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function capitalizeFirst(value: string): string {
  return value.charAt(0).toUpperCase() + value.slice(1);
}

/** "Cloture-2026-12-09.pdf" (no accent, safe on every file system). */
export function closingPdfFileName(closing: Pick<Closing, 'date'>): string {
  return `Cloture-${closing.date}.pdf`;
}

/** "11/12/2026 à 22:15" in the Africa/Tunis time zone. */
export function formatStamp(date: Date): string {
  const text = formatDateTimeFr(date);
  // fr-FR gives "11/12/2026 22:15" (some engines add a comma).
  return text.replace(/^(\d{2}\/\d{2}\/\d{4}),?\s+/, '$1 à ');
}

export type ClosingPdfOptions = {
  generatedAt: Date;
  /** Used when the café name was not set at closing time. */
  currentCafeName?: string | null;
};

export function buildClosingHtml(closing: Closing, options: ClosingPdfOptions): string {
  const { summary } = closing;
  const cafe = escapeHtml(displayCafeName(summary, options.currentCafeName ?? null));
  const day = escapeHtml(capitalizeFirst(formatBusinessDateFr(closing.date)));
  const closedAt = escapeHtml(formatStamp(new Date(closing.closedAt)));
  const generatedAt = escapeHtml(formatStamp(options.generatedAt));
  const t = summary.totals;
  const products = soldProducts(summary);
  const unsold = summary.products.filter((p) => p.quantity === 0);
  const categories = soldCategories(summary);
  const top = topProducts(summary, 3);

  const kpi = (label: string, value: string, note = '', main = false) =>
    `<div class="kpi${main ? ' main' : ''}"><div class="kpi-label">${label}</div><div class="kpi-value">${value}</div>${
      note ? `<div class="kpi-note">${note}</div>` : ''
    }</div>`;

  const productRows = products
    .map(
      (p, i) => `<tr>
        <td class="rank">${i + 1}</td>
        <td>${escapeHtml(p.name)}${p.active ? '' : ' <span class="muted">(inactif)</span>'}</td>
        <td>${escapeHtml(p.category)}</td>
        <td class="num">${p.quantity}</td>
        <td class="num">${formatMillimes(p.revenue)}</td>
        <td class="num">${formatShare(p.shareBp)}</td>
      </tr>`,
    )
    .join('');

  const categoryRows = categories
    .map(
      (c) => `<tr>
        <td>${escapeHtml(c.name)}</td>
        <td class="num">${c.quantity}</td>
        <td class="num">${formatMillimes(c.revenue)}</td>
        <td class="num">${formatShare(c.shareBp)}</td>
      </tr>`,
    )
    .join('');

  const totalRow = (cols: number) =>
    `<tr class="total"><td colspan="${cols}">Total</td><td class="num">${t.items}</td><td class="num">${formatMillimes(
      t.revenue,
    )}</td><td class="num">${t.revenue > 0 ? '100 %' : '0 %'}</td></tr>`;

  const integrity = closing.intact
    ? `Clôture définitive, contrôle d’intégrité réussi${
        closing.fingerprint ? ` (empreinte ${escapeHtml(closing.fingerprint.slice(0, 16))}…)` : ''
      }.`
    : '<strong class="danger">Attention : cette clôture a été modifiée en dehors de l’application. Ses chiffres ne sont pas fiables.</strong>';

  return `<!DOCTYPE html>
<html lang="fr">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>Clôture du ${escapeHtml(closing.date)} – ${cafe}</title>
<style>
  @page { size: A4; margin: 18mm 14mm; }
  * { box-sizing: border-box; }
  body { font-family: -apple-system, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; color: #3E2723; font-size: 11px; margin: 0; }
  header { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 3px solid #2E7D32; padding-bottom: 10px; margin-bottom: 14px; }
  .cafe { font-size: 20px; font-weight: 700; color: #2E7D32; }
  .doc { font-size: 13px; font-weight: 600; margin-top: 2px; }
  .date { font-size: 15px; font-weight: 700; text-align: right; }
  .meta { color: #6D4C41; text-align: right; margin-top: 2px; }
  .kpis { display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 6px; }
  .kpi { flex: 1 1 22%; border: 1px solid #D7CCC8; border-radius: 6px; padding: 8px 10px; }
  .kpi.main { flex-basis: 100%; background: #E8F5E9; border-color: #A5D6A7; }
  .kpi-label { color: #6D4C41; font-size: 10px; text-transform: uppercase; letter-spacing: 0.4px; }
  .kpi-value { font-size: 16px; font-weight: 700; margin-top: 2px; }
  .kpi.main .kpi-value { font-size: 22px; color: #2E7D32; }
  .kpi-note { color: #6D4C41; font-size: 9.5px; margin-top: 2px; }
  .note { color: #6D4C41; font-size: 10px; margin: 4px 0 14px; }
  h2 { font-size: 13px; color: #2E7D32; margin: 16px 0 6px; border-bottom: 1px solid #D7CCC8; padding-bottom: 3px; }
  table { width: 100%; border-collapse: collapse; }
  th { text-align: left; font-size: 9.5px; text-transform: uppercase; color: #6D4C41; border-bottom: 1px solid #A1887F; padding: 4px 6px; }
  td { padding: 4px 6px; border-bottom: 1px solid #EFEBE9; }
  tr { page-break-inside: avoid; }
  .num { text-align: right; white-space: nowrap; font-variant-numeric: tabular-nums; }
  th.num { text-align: right; }
  .rank { width: 22px; color: #6D4C41; }
  .total td { font-weight: 700; border-top: 1px solid #A1887F; border-bottom: none; }
  .muted { color: #8D6E63; }
  .top { margin: 0; padding-left: 18px; }
  .top li { margin: 2px 0; }
  .empty { color: #6D4C41; font-style: italic; }
  .danger { color: #B3261E; }
  footer { margin-top: 18px; border-top: 1px solid #D7CCC8; padding-top: 6px; color: #6D4C41; font-size: 9.5px; }
</style>
</head>
<body>
<header>
  <div>
    <div class="cafe">${cafe}</div>
    <div class="doc">Rapport de clôture journalière</div>
  </div>
  <div>
    <div class="date">${day}</div>
    <div class="meta">Clôturée le ${closedAt}</div>
  </div>
</header>

<section class="kpis">
  ${kpi('Chiffre d’affaires brut', formatMillimes(t.revenue), 'Total des ventes validées', true)}
  ${kpi('Ventes validées', String(t.sales))}
  ${kpi('Ventes annulées', String(t.cancelled), 'Non comptées')}
  ${kpi('Articles vendus', String(t.items))}
  ${kpi('Panier moyen', formatMillimes(summary.average))}
</section>
<p class="note">Chiffre d’affaires brut : somme des ventes validées, sans déduction des coûts ni des charges. Ce n’est pas le bénéfice. Les ventes annulées ne sont comptées ni dans le chiffre d’affaires ni dans les quantités.</p>

<h2>Meilleures ventes (par quantité)</h2>
${
  top.length
    ? `<ol class="top">${top
        .map(
          (p) =>
            `<li><strong>${escapeHtml(p.name)}</strong> : ${p.quantity} vendu${p.quantity > 1 ? 's' : ''}, ${formatMillimes(p.revenue)}</li>`,
        )
        .join('')}</ol>`
    : '<p class="empty">Aucune vente validée ce jour.</p>'
}

<h2>Détail par produit</h2>
${
  products.length
    ? `<table>
  <thead><tr><th></th><th>Produit</th><th>Catégorie</th><th class="num">Qté</th><th class="num">Chiffre d’affaires</th><th class="num">Part</th></tr></thead>
  <tbody>${productRows}${totalRow(3)}</tbody>
</table>`
    : '<p class="empty">Aucun produit vendu.</p>'
}
${
  unsold.length
    ? `<p class="note">Produits sans vente ce jour (${unsold.length}) : ${unsold.map((p) => escapeHtml(p.name)).join(', ')}.</p>`
    : ''
}

<h2>Détail par catégorie</h2>
${
  categories.length
    ? `<table>
  <thead><tr><th>Catégorie</th><th class="num">Qté</th><th class="num">Chiffre d’affaires</th><th class="num">Part</th></tr></thead>
  <tbody>${categoryRows}<tr class="total"><td>Total</td><td class="num">${t.items}</td><td class="num">${formatMillimes(
    t.revenue,
  )}</td><td class="num">${t.revenue > 0 ? '100 %' : '0 %'}</td></tr></tbody>
</table>`
    : '<p class="empty">Aucune catégorie vendue.</p>'
}

<footer>
  <div>${integrity}</div>
  <div>Montants en dinars tunisiens (DT, 1 DT = 1000 millimes). Dates et heures : Africa/Tunis.</div>
  <div>Rapport généré le ${generatedAt} avec CaféManager.</div>
</footer>
</body>
</html>`;
}
