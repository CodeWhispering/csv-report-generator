import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { decode, readTable } from '../shared/csv.js';
import { barChart, formatValue, renderCsv, renderHtml, renderMarkdown, tableRows } from '../shared/render.js';
import { SpecError, buildReport, dateKey, normalizeSpec } from '../shared/report.js';

const CSV = `Data;Cidade;Categoria;Total;Qtd;Vendedor
05/01/2026;Piracicaba;Cadernos;100,00;2;Ana
20/01/2026;Campinas;Arte;50,50;1;Bruno
03/02/2026;Piracicaba;Arte;200,00;4;Ana
15/02/2026;piracicaba;Cadernos;0,10;1;
16/02/2026;Limeira;Cadernos;0,20;1;Carla
01/04/2026;;Mochilas;1.000,00;1;Ana`;
const table = readTable(CSV);
const report = (spec) => buildReport(table, { measures: [{ fn: 'soma', column: 'Total' }], ...spec });

describe('relatório', () => {
  it('agrupa por mês (datas), soma sem erro de arredondamento e totaliza', () => {
    const r = report({ groups: [{ column: 'Data', by: 'mes' }], measures: [{ fn: 'soma', column: 'Total' }, { fn: 'contagem' }, { fn: 'media', column: 'Qtd' }] });
    expect(r.rows.map((x) => [x.label, ...x.values])).toEqual([
      ['jan/2026', 150.5, 2, 1.5],
      ['fev/2026', 200.3, 3, 2],
      ['abr/2026', 1000, 1, 1],
    ]);
    expect(r.totals).toEqual([1350.8, 6, 10 / 6]);
    expect(r.measures.map((m) => [m.label, m.format])).toEqual([
      ['Soma de Total', 'moeda'],
      ['Quantidade', 'inteiro'],
      ['Média de Qtd', 'numero'],
    ]);
    expect(r.groups[0].label).toBe('Data (mês)');
  });

  it('texto agrupa sem diferenciar maiúsculas e acentos; vazio vira "(vazio)" no fim; ordena pela medida', () => {
    const r = report({ groups: [{ column: 'Cidade' }] });
    expect(r.rows.map((x) => [x.label, x.values[0]])).toEqual([
      ['Piracicaba', 300.1],
      ['Campinas', 50.5],
      ['Limeira', 0.2],
      ['(vazio)', 1000],
    ].sort((a, b) => b[1] - a[1]));
    // por ordem alfabética
    const az = report({ groups: [{ column: 'Cidade' }], sort: { by: 'grupo', desc: false } });
    expect(az.rows.map((x) => x.label)).toEqual(['Campinas', 'Limeira', 'Piracicaba', '(vazio)']);
  });

  it('dois níveis com subtotais, top N com "Outros" e distintos', () => {
    const r = report({ groups: [{ column: 'Categoria' }, { column: 'Vendedor' }], measures: [{ fn: 'soma', column: 'Total' }, { fn: 'distintos', column: 'Cidade' }], top: 2 });
    expect(r.rows.map((x) => [x.label, ...x.values])).toEqual([
      ['Mochilas', 1000, 0],
      ['Arte', 250.5, 2],
      ['Outros (1)', 100.3, 2],
    ]);
    expect(r.rows[1].children.map((c) => [c.label, c.values[0]])).toEqual([
      ['Ana', 200],
      ['Bruno', 50.5],
    ]);
    expect(r.rows[2].others).toBe(true);
    expect(tableRows(r).map((x) => `${'  '.repeat(x.level)}${x.label}`)).toEqual(['Mochilas', '  Ana', 'Arte', '  Ana', '  Bruno', 'Outros (1)', '  Ana', '  Carla', '  (vazio)']);
  });

  it('filtros: texto sem acento/maiúscula, número em formato brasileiro, data, contém e vazio', () => {
    const count = (filters) => report({ filters, measures: [{ fn: 'contagem' }] }).totals[0];
    expect(count([{ column: 'Cidade', op: '=', value: 'PIRACICABA' }])).toBe(3);
    expect(count([{ column: 'Total', op: '>=', value: '1.000' }])).toBe(1);
    expect(count([{ column: 'Total', op: '<', value: '0,15' }])).toBe(1);
    expect(count([{ column: 'Data', op: '>=', value: '01/02/2026' }, { column: 'Data', op: '<', value: '2026-03-01' }])).toBe(3);
    expect(count([{ column: 'Categoria', op: 'contem', value: 'cad' }])).toBe(3);
    expect(count([{ column: 'Vendedor', op: 'vazio' }])).toBe(1);
    expect(count([{ column: 'Cidade', op: '!=', value: 'Piracicaba' }])).toBe(3); // vazio conta como diferente
    const r = report({ filters: [{ column: 'Cidade', op: '=', value: 'Nenhuma' }], groups: [{ column: 'Cidade' }] });
    expect(r.counts).toEqual({ total: 6, used: 0, filteredOut: 6 });
    expect(r.totals).toEqual([null]);
  });

  it('mínimo e máximo de datas; sem grupo, uma linha só de totais', () => {
    const r = report({ measures: [{ fn: 'minimo', column: 'Data', label: 'Primeira' }, { fn: 'maximo', column: 'Data', label: 'Última' }, { fn: 'maximo', column: 'Total' }] });
    expect(r.rows).toEqual([]);
    expect(r.totals).toEqual(['2026-01-05', '2026-04-01', 1000]);
    expect(formatValue(r.totals[0])).toBe('05/01/2026');
  });

  it('datas por dia, semana, trimestre e ano', () => {
    expect(dateKey('2026-01-01', 'semana')).toEqual({ key: '2026-S01', label: 'semana 1/2026' });
    expect(dateKey('2027-01-01', 'semana').key).toBe('2026-S53');
    expect(dateKey('2026-08-15', 'trimestre')).toEqual({ key: '2026-T3', label: '3º tri/2026' });
    expect(dateKey('2026-08-15', 'dia').label).toBe('15/08/2026');
    expect(report({ groups: [{ column: 'Data', by: 'ano' }] }).rows.map((x) => x.label)).toEqual(['2026']);
  });

  it('explica o erro no modelo apontando o campo', () => {
    const err = (spec) => {
      try {
        normalizeSpec(spec, table.columns);
      } catch (error) {
        expect(error).toBeInstanceOf(SpecError);
        return [error.field, error.message];
      }
      throw new Error('não falhou');
    };
    expect(err({ measures: [] })).toEqual(['measures', expect.stringMatching(/pelo menos uma medida/)]);
    expect(err({ measures: [{ fn: 'soma', column: 'Cidade' }] })).toEqual(['measures.0.column', expect.stringMatching(/precisa de uma coluna de números, e "Cidade" é de texto/)]);
    expect(err({ measures: [{ fn: 'contagem' }], groups: [{ column: 'Região' }] })).toEqual(['groups.0.column', expect.stringMatching(/"Região" não existe neste arquivo/)]);
    expect(err({ measures: [{ fn: 'contagem' }], filters: [{ column: 'Total', op: '>', value: 'mil' }] })[1]).toMatch(/não é um número/);
    expect(err({ measures: [{ fn: 'contagem' }], filters: [{ column: 'Data', op: '>', value: '31/02/2026' }] })[1]).toMatch(/não é uma data/);
    expect(err({ measures: [{ fn: 'contagem' }], top: 0 })[0]).toBe('top');
  });
});

describe('saídas', () => {
  const r = report({ title: 'Vendas <teste>', groups: [{ column: 'Categoria' }], measures: [{ fn: 'soma', column: 'Total', label: 'Faturamento' }, { fn: 'contagem' }], filters: [{ column: 'Total', op: '>', value: '0,15' }] });

  it('HTML completo, escapado, com indicadores, gráfico e tabela com total', () => {
    const html = renderHtml(r, { source: 'vendas.csv', generatedAt: new Date(2026, 11, 7, 9, 30) });
    expect(html).toMatch(/^<!doctype html>/);
    expect(html).toContain('<title>Vendas &lt;teste&gt;</title>');
    expect(html).toContain('Fonte: <b>vendas.csv</b>');
    expect(html).toContain('Linhas usadas: <b>5</b> de 6');
    expect(html).toContain('Filtros: <b>Total maior que 0,15</b>');
    expect(html).toContain('Gerado em 07/12/2026, 09:30');
    expect(html).toContain('<div class="kpi"><span>Faturamento</span><b>R$ 1.350,70</b></div>');
    expect(html).toContain('<svg class="chart"');
    expect(html).toContain('<title>Mochilas: R$ 1.000,00</title>');
    expect(html).toMatch(/<tfoot><tr><td>Total<\/td><td class="n">R\$ 1\.350,70<\/td><td class="n">5<\/td><\/tr><\/tfoot>/);
  });

  it('gráfico: não desenha com negativos ou grupos demais', () => {
    expect(barChart({ ...r, rows: [{ label: 'a', values: [-1] }, { label: 'b', values: [2] }] })).toBe('');
    expect(barChart({ ...r, rows: Array.from({ length: 41 }, (_, i) => ({ label: `g${i}`, values: [i + 1] })) })).toBe('');
    expect(barChart({ ...r, chart: false })).toBe('');
  });

  it('CSV para o Excel brasileiro e Markdown', () => {
    expect(renderCsv(r)).toBe('﻿Categoria;Faturamento;Quantidade\r\nMochilas;1000;1\r\nArte;250,5;2\r\nCadernos;100,2;2\r\nTotal;1350,7;5\r\n');
    const two = report({ groups: [{ column: 'Data', by: 'mes' }, { column: 'Categoria' }], sort: { by: 'grupo' } });
    expect(renderCsv(two).split('\r\n').slice(0, 3)).toEqual(['﻿Data (mês);Categoria;Soma de Total', 'jan/2026;Arte;50,5', 'jan/2026;Cadernos;100']);
    expect(renderMarkdown(r)).toBe(`# Vendas <teste>

Filtros: Total maior que 0,15

| Categoria | Faturamento | Quantidade |
| --- | ---: | ---: |
| Mochilas | R$ 1.000,00 | 1 |
| Arte | R$ 250,50 | 2 |
| Cadernos | R$ 100,20 | 2 |
| **Total** | **R$ 1.350,70** | **5** |
`);
  });

  it('o exemplo de vendas (746 linhas, formato do Excel) com os modelos de examples/', () => {
    const t = readTable(decode(readFileSync(path.resolve(__dirname, '../public/exemplos/vendas.csv'))).text);
    expect(t.records).toHaveLength(746);
    for (const file of ['vendas-por-mes.json', 'top-produtos.json']) {
      const { spec } = JSON.parse(readFileSync(path.resolve(__dirname, '../examples', file), 'utf8'));
      const rep = buildReport(t, spec);
      expect(rep.counts.used).toBe(746);
      const sumRows = rep.rows.reduce((s, x) => s + x.values[0], 0);
      expect(Math.abs(sumRows - rep.totals[0])).toBeLessThan(0.01); // as linhas fecham com o total
    }
  });
});
