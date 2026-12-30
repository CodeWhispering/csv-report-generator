/**
 * Saídas do relatório: página HTML pronta para imprimir ou salvar em PDF (com gráfico de
 * barras em SVG e tabela), CSV para abrir no Excel (separador ";" e vírgula decimal) e Markdown.
 */

const nf = (opts) => new Intl.NumberFormat('pt-BR', opts);
const FMT = {
  inteiro: nf({ maximumFractionDigits: 0 }),
  numero: nf({ minimumFractionDigits: 2, maximumFractionDigits: 2 }),
  moeda: nf({ style: 'currency', currency: 'BRL' }),
  percentual: nf({ style: 'percent', minimumFractionDigits: 1, maximumFractionDigits: 1 }),
};

/** Valor formatado em português. Datas "AAAA-MM-DD" viram "31/12/2026"; vazio vira "—". */
export function formatValue(v, format = 'numero') {
  if (v === null || v === undefined) return '—';
  if (typeof v === 'string') {
    const d = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v);
    return d ? `${d[3]}/${d[2]}/${d[1]}` : v;
  }
  return (FMT[format] ?? FMT.numero).format(v).replace(/ /g, ' ');
}

export const escapeHtml = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

const labelOf = (row) => (typeof row.label === 'number' ? formatValue(row.label, 'numero') : String(row.label));

/**
 * Gráfico de barras horizontais (SVG) da primeira medida por grupo. Uma cor só (uma série,
 * sem legenda: o título diz o que é), barras finas com a ponta arredondada, valor na ponta.
 * Não desenha se houver valores negativos misturados, mais de 40 grupos ou nada para mostrar.
 */
export function barChart(report, { width = 720 } = {}) {
  if (!report.chart || !report.rows.length || report.rows.length > 40) return '';
  const m = report.measures[0];
  if (m.format === 'texto' || m.fn === 'minimo' || m.fn === 'maximo') {
    if (report.rows.some((r) => typeof r.values[0] !== 'number')) return '';
  }
  const vals = report.rows.map((r) => (typeof r.values[0] === 'number' ? r.values[0] : 0));
  if (vals.some((v) => v < 0)) return '';
  const max = Math.max(...vals);
  if (!(max > 0)) return '';
  const bar = 14;
  const gap = 10;
  const labelW = Math.min(220, Math.max(80, Math.max(...report.rows.map((r) => labelOf(r).length)) * 7 + 12));
  const valueW = 110;
  const plotW = width - labelW - valueW;
  const height = report.rows.length * (bar + gap) + gap;
  const items = report.rows
    .map((r, i) => {
      const y = gap + i * (bar + gap);
      const w = Math.max(vals[i] > 0 ? 2 : 0, (vals[i] / max) * plotW);
      const label = labelOf(r);
      const short = label.length > 30 ? `${label.slice(0, 29)}…` : label;
      const value = formatValue(r.values[0], m.format);
      // barra com a ponta direita arredondada (4px) e a base reta, encostada no eixo
      const path = w >= 4 ? `M${labelW},${y}h${w - 4}a4,4 0 0 1 4,4v${bar - 8}a4,4 0 0 1 -4,4h${-(w - 4)}z` : `M${labelW},${y}h${w}v${bar}h${-w}z`;
      return `<g class="bar${r.others ? ' bar--others' : ''}"><title>${escapeHtml(`${label}: ${value}`)}</title><text x="${labelW - 8}" y="${y + bar / 2}" text-anchor="end" dominant-baseline="central" class="bar__label">${escapeHtml(short)}</text><path d="${path}"/><text x="${labelW + w + 6}" y="${y + bar / 2}" dominant-baseline="central" class="bar__value">${escapeHtml(value)}</text></g>`;
    })
    .join('');
  return `<svg class="chart" viewBox="0 0 ${width} ${height}" role="img" aria-label="${escapeHtml(`${m.label} por ${report.groups[0].label}`)}" xmlns="http://www.w3.org/2000/svg"><line x1="${labelW}" y1="0" x2="${labelW}" y2="${height}" class="axis"/>${items}</svg>`;
}

/** Linhas da tabela: [{level, cells:[rótulos...], values, kind}] (grupo, subgrupo, total). */
export function tableRows(report) {
  const out = [];
  for (const r of report.rows) {
    out.push({ level: 0, label: labelOf(r), count: r.count, values: r.values, kind: r.others ? 'others' : 'group' });
    for (const c of r.children ?? []) out.push({ level: 1, label: labelOf(c), count: c.count, values: c.values, kind: 'child' });
  }
  return out;
}

const REPORT_CSS = `
:root{--ink:#1f2328;--muted:#5d6570;--line:#d8dce2;--soft:#f3f5f7;--bar:#2a6f97;--accent:#0f4c5c}
*{box-sizing:border-box}
body{margin:0;font:14px/1.5 'Public Sans',system-ui,-apple-system,'Segoe UI',sans-serif;color:var(--ink);background:#fff}
.report{max-width:900px;margin:0 auto;padding:40px 44px}
.report__head{border-bottom:3px solid var(--accent);padding-bottom:14px;margin-bottom:18px}
.report__head h1{margin:0;font-size:26px;letter-spacing:-.01em}
.report__head p{margin:4px 0 0;color:var(--muted)}
.meta{display:flex;flex-wrap:wrap;gap:4px 18px;font-size:12px;color:var(--muted);margin:0 0 18px}
.meta b{color:var(--ink);font-weight:600}
.kpis{display:flex;flex-wrap:wrap;gap:12px;margin:0 0 22px}
.kpi{flex:1 1 150px;border:1px solid var(--line);border-radius:8px;padding:10px 14px}
.kpi span{display:block;font-size:12px;color:var(--muted)}
.kpi b{font-size:21px;font-variant-numeric:tabular-nums}
.chart{width:100%;height:auto;margin:4px 0 22px;font-size:12px}
.chart .axis{stroke:var(--line)}
.chart path{fill:var(--bar)}
.chart .bar--others path{fill:#9aa5b1}
.chart .bar__label{fill:var(--ink)}
.chart .bar__value{fill:var(--muted);font-variant-numeric:tabular-nums}
.chart .bar:hover path{fill:#1d5577}
h2{font-size:15px;margin:0 0 8px}
.table-wrap{overflow-x:auto}
table{width:100%;border-collapse:collapse;font-variant-numeric:tabular-nums}
th,td{padding:7px 10px;border-bottom:1px solid var(--line);text-align:left;vertical-align:top}
th{font-size:12px;text-transform:uppercase;letter-spacing:.04em;color:var(--muted);border-bottom:2px solid var(--ink)}
td.n,th.n{text-align:right;white-space:nowrap}
tr.child td:first-child{padding-left:28px;color:var(--muted)}
tr.group td{font-weight:600}
tr.group.has-children td{background:var(--soft)}
tr.others td{color:var(--muted);font-style:italic}
tfoot td{font-weight:700;border-top:2px solid var(--ink);border-bottom:0}
.note{font-size:12px;color:var(--muted);margin-top:14px}
@media print{.report{padding:0;max-width:none}.chart .bar:hover path{fill:var(--bar)}tr{break-inside:avoid}thead{display:table-header-group}@page{margin:16mm 14mm}}
@media (max-width:600px){.report{padding:20px 16px}th,td{padding:6px}th{font-size:11px;letter-spacing:0}.kpi{flex-basis:120px;padding:8px 10px}.kpi b{font-size:17px}.report__head h1{font-size:22px}}
`;

/**
 * Página HTML completa e independente (abre em qualquer navegador, imprime como PDF).
 * @param {object} report de buildReport
 * @param {{ source?: string, generatedAt?: Date, embedded?: boolean }} [o]
 */
export function renderHtml(report, { source = '', generatedAt = new Date(), embedded = false } = {}) {
  const ms = report.measures;
  const n = (v, m) => `<td class="n">${escapeHtml(formatValue(v, m.format))}</td>`;
  const head = report.groups.length ? `<th>${escapeHtml(report.groups.map((g) => g.label).join(' / '))}</th>` : '';
  const rows = tableRows(report)
    .map((r) => {
      const hasChildren = r.kind === 'group' && report.groups.length > 1;
      return `<tr class="${r.kind}${hasChildren ? ' has-children' : ''}"><td>${escapeHtml(r.label)}</td>${r.values.map((v, i) => n(v, ms[i])).join('')}</tr>`;
    })
    .join('');
  const totals = report.totals ? `<tfoot><tr>${report.groups.length ? '<td>Total</td>' : ''}${report.totals.map((v, i) => n(v, ms[i])).join('')}</tr></tfoot>` : '';
  const kpis = report.totals
    ? `<div class="kpis">${ms
        .slice(0, 4)
        .map((m, i) => `<div class="kpi"><span>${escapeHtml(m.label)}</span><b>${escapeHtml(formatValue(report.totals[i], m.format))}</b></div>`)
        .join('')}</div>`
    : '';
  const chart = barChart(report);
  const when = generatedAt.toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });
  const meta = [
    source ? `Fonte: <b>${escapeHtml(source)}</b>` : '',
    `Linhas usadas: <b>${report.counts.used.toLocaleString('pt-BR')}</b> de ${report.counts.total.toLocaleString('pt-BR')}`,
    report.filters.length ? `Filtros: <b>${escapeHtml(report.filters.map((f) => f.text).join('; '))}</b>` : '',
    `Gerado em ${escapeHtml(when)}`,
  ]
    .filter(Boolean)
    .map((s) => `<span>${s}</span>`)
    .join('');
  const body = `<article class="report">
<header class="report__head"><h1>${escapeHtml(report.title)}</h1>${report.subtitle ? `<p>${escapeHtml(report.subtitle)}</p>` : ''}</header>
<p class="meta">${meta}</p>
${kpis}
${chart ? `<h2>${escapeHtml(`${ms[0].label} por ${report.groups[0].label}`)}</h2>${chart}` : ''}
<div class="table-wrap"><table><thead><tr>${head}${ms.map((m) => `<th class="n">${escapeHtml(m.label)}</th>`).join('')}</tr></thead><tbody>${rows || (report.groups.length ? `<tr><td colspan="${ms.length + 1}">Nenhuma linha passou pelos filtros.</td></tr>` : '')}</tbody>${totals}</table></div>
${report.counts.used === 0 ? '<p class="note">Nenhuma linha do arquivo passou pelos filtros.</p>' : ''}
</article>`;
  if (embedded) return { css: REPORT_CSS, body };
  return `<!doctype html>
<html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(report.title)}</title><style>${REPORT_CSS}</style></head>
<body>${body}</body></html>
`;
}

/** CSV no formato do Excel em português: ";" e vírgula decimal, com BOM para os acentos. */
export function renderCsv(report) {
  const cell = (s) => {
    const t = String(s ?? '');
    return /[";\n\r]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
  };
  const num = (v) => (v === null ? '' : typeof v === 'number' ? String(Math.round(v * 1e6) / 1e6).replace('.', ',') : formatValue(v));
  const lines = [];
  const groupCols = report.groups.map((g) => g.label);
  lines.push([...groupCols, ...report.measures.map((m) => m.label)].map(cell).join(';'));
  for (const r of report.rows) {
    if (r.children?.length) for (const c of r.children) lines.push([labelOf(r), labelOf(c), ...c.values.map(num)].map(cell).join(';'));
    else lines.push([labelOf(r), ...(report.groups.length > 1 ? [''] : []), ...r.values.map(num)].map(cell).join(';'));
  }
  if (!report.groups.length || report.totals) {
    const totals = report.totals ?? [];
    lines.push([...(report.groups.length ? ['Total', ...Array(report.groups.length - 1).fill('')] : []), ...totals.map(num)].map(cell).join(';'));
  }
  return `﻿${lines.join('\r\n')}\r\n`;
}

/** Markdown (para colar em e-mail, issue, wiki). */
export function renderMarkdown(report) {
  const ms = report.measures;
  const head = [...(report.groups.length ? [report.groups.map((g) => g.label).join(' / ')] : []), ...ms.map((m) => m.label)];
  const esc = (s) => String(s).replace(/\|/g, '\\|');
  const lines = [`# ${report.title}`, ''];
  if (report.subtitle) lines.push(report.subtitle, '');
  if (report.filters.length) lines.push(`Filtros: ${report.filters.map((f) => f.text).join('; ')}`, '');
  lines.push(`| ${head.map(esc).join(' | ')} |`, `| ${head.map((_, i) => (i < (report.groups.length ? 1 : 0) ? '---' : '---:')).join(' | ')} |`);
  for (const r of tableRows(report)) lines.push(`| ${[(r.level ? '↳ ' : '') + r.label, ...r.values.map((v, i) => formatValue(v, ms[i].format))].map(esc).join(' | ')} |`);
  if (report.totals) lines.push(`| ${[...(report.groups.length ? ['**Total**'] : []), ...report.totals.map((v, i) => `**${formatValue(v, ms[i].format)}**`)].map(esc).join(' | ')} |`);
  return `${lines.join('\n')}\n`;
}
