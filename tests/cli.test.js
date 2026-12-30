import { execFile } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { beforeEach, describe, expect, it } from 'vitest';
import { main, parseArgs } from '../bin/relata.js';

const EXAMPLES = resolve(__dirname, '../examples');
let dir;
const run = (args) => {
  const out = [];
  const code = main(args, { log: (s = '') => out.push(String(s)), now: () => new Date(2026, 11, 7, 8, 0) });
  return { code, text: out.join('\n') };
};
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'relata-'));
  writeFileSync(join(dir, 'jan.csv'), 'Data;Produto;Total;Quantidade\n05/01/2026;Caneta;10,00;2\n06/01/2026;Caderno;30,50;1\n07/01/2026;Caneta;5,00;1\n');
  // fevereiro exportado por outro sistema: vírgula, ponto decimal e Windows-1252
  writeFileSync(join(dir, 'fev.csv'), Buffer.from('Data,Produto,Total,Quantidade\n2026-02-01,Caderno de anotações,"1,000.00",4\n', 'latin1'));
});

describe('linha de comando', () => {
  it('lê as opções e os filtros', () => {
    const a = parseArgs(['gerar', 'x.csv', '--modelo', 'm.json', '--filtro', 'UF=SP', '--filtro', 'Total >= 100', '--filtro', 'Produto~caneta', '--saida', 'r.html']);
    expect(a.filters).toEqual([
      { column: 'UF', op: '=', value: 'SP' },
      { column: 'Total', op: '>=', value: '100' },
      { column: 'Produto', op: 'contem', value: 'caneta' },
    ]);
    expect(() => parseArgs(['gerar', 'x', '--formato', 'pdf'])).toThrow(/html, csv ou md/);
    expect(() => parseArgs(['gerar', 'x', '--filtro', 'sem operador'])).toThrow(/--filtro no formato/);
  });

  it('colunas mostra tipo, separador e codificação', () => {
    const r = run(['colunas', join(dir, 'fev.csv')]);
    expect(r.code).toBe(0);
    expect(r.text).toContain('fev.csv: 1 linha(s), separador vírgula (,), Windows-1252');
    expect(r.text).toMatch(/Total\s+número \(moeda, ponto decimal\)/);
    expect(r.text).toMatch(/Data\s+data/);
  });

  it('gera na tela (Markdown), em arquivo HTML/CSV e com filtro a mais', () => {
    const md = run(['gerar', join(dir, 'jan.csv'), '--modelo', join(EXAMPLES, 'top-produtos.json')]);
    expect(md.code).toBe(0);
    expect(md.text).toContain('| Caneta | R$ 15,00 | 3 |');
    expect(md.text).toContain('| **Total** | **R$ 45,50** | **4** |');

    writeFileSync(join(dir, 'mes.json'), JSON.stringify({ relata: 1, spec: { title: 'Por mês', groups: [{ column: 'Data', by: 'mes' }], measures: [{ fn: 'soma', column: 'Total' }] } }));
    const html = run(['gerar', join(dir, 'jan.csv'), '--modelo', join(dir, 'mes.json'), '--saida', join(dir, 'rel.html'), '--titulo', 'Janeiro']);
    expect(html.text).toMatch(/✓ jan\.csv → .*rel\.html \(3 de 3 linhas\)/);
    const page = readFileSync(join(dir, 'rel.html'), 'utf8');
    expect(page).toContain('<title>Janeiro</title>');
    expect(page).toContain('Gerado em 07/12/2026, 08:00');

    run(['gerar', join(dir, 'jan.csv'), '--modelo', join(EXAMPLES, 'top-produtos.json'), '--saida', join(dir, 'rel.csv'), '--filtro', 'Produto=caneta']);
    expect(readFileSync(join(dir, 'rel.csv'), 'utf8')).toBe('﻿Produto;Faturamento;Unidades\r\nCaneta;15;3\r\nTotal;15;3\r\n');
  });

  it('pasta inteira: um relatório por CSV (cada um no seu formato de origem)', () => {
    const out = join(dir, 'relatorios');
    const r = run(['gerar', dir, '--modelo', join(EXAMPLES, 'top-produtos.json'), '--saida', out]);
    expect(r.code).toBe(0);
    expect(readdirSync(out).sort()).toEqual(['fev.html', 'jan.html']);
    expect(readFileSync(join(out, 'fev.html'), 'utf8')).toContain('Caderno de anotações');
    expect(readFileSync(join(out, 'fev.html'), 'utf8')).toContain('R$ 1.000,00');
  });

  it('erros explicados: coluna do modelo que não existe, arquivo, modelo inválido, uso', () => {
    writeFileSync(join(dir, 'm.json'), JSON.stringify({ groups: [{ column: 'Região' }], measures: [{ fn: 'contagem' }] }));
    const bad = run(['gerar', join(dir, 'jan.csv'), '--modelo', join(dir, 'm.json')]);
    expect(bad.code).toBe(1);
    expect(bad.text).toMatch(/A coluna "Região" não existe neste arquivo. Colunas: Data, Produto, Total, Quantidade/);
    writeFileSync(join(dir, 'quebrado.json'), '{');
    expect(run(['gerar', join(dir, 'jan.csv'), '--modelo', join(dir, 'quebrado.json')]).text).toMatch(/não é um JSON válido/);
    expect(run(['gerar', join(dir, 'nada.csv'), '--modelo', join(EXAMPLES, 'top-produtos.json')]).text).toMatch(/Não foi possível ler/);
    expect(run(['gerar', join(dir, 'jan.csv')]).code).toBe(2);
    mkdirSync(join(dir, 'vazia'));
    expect(run(['gerar', join(dir, 'vazia'), '--modelo', join(EXAMPLES, 'top-produtos.json')]).text).toMatch(/Nenhum arquivo \.csv/);
    expect(run([]).text).toContain('Uso:');
    // numa pasta, um arquivo com problema não impede os outros
    writeFileSync(join(dir, 'zzz.csv'), 'Outra;Coisa\n1;2\n');
    const partial = run(['gerar', dir, '--modelo', join(EXAMPLES, 'top-produtos.json'), '--saida', join(dir, 'out')]);
    expect(partial.code).toBe(3);
    expect(partial.text).toMatch(/✗ zzz\.csv: A coluna "Produto" não existe/);
    expect(readdirSync(join(dir, 'out')).sort()).toEqual(['fev.html', 'jan.html']);
  });

  it('o comando de verdade (processo separado)', async () => {
    const { stdout } = await promisify(execFile)(process.execPath, [resolve(__dirname, '../bin/relata.js'), 'gerar', join(dir, 'jan.csv'), '--modelo', join(EXAMPLES, 'top-produtos.json'), '--formato', 'csv'], { env: { ...process.env, NO_COLOR: '1' } });
    expect(stdout).toContain('Produto;Faturamento;Unidades');
  });
});
