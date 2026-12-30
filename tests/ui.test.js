// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { beforeAll, describe, expect, it, vi } from 'vitest';

const $ = (s, root = document) => root.querySelector(s);
const $$ = (s, root = document) => [...root.querySelectorAll(s)];
const SAMPLE = readFileSync(path.resolve(__dirname, '../public/exemplos/vendas.csv'));
const downloads = [];

async function waitFor(check, { timeout = 3000, message = 'condição' } = {}) {
  const start = Date.now();
  for (;;) {
    try {
      const v = check();
      if (v) return v;
    } catch {
      // ainda não
    }
    if (Date.now() - start > timeout) throw new Error(`tempo esgotado esperando ${message}`);
    await new Promise((r) => setTimeout(r, 10));
  }
}
const text = (el) => (typeof el === 'string' ? $(el) : el)?.textContent.replace(/\s+/g, ' ').trim();
const button = (label) => $$('button').find((b) => b.textContent.trim() === label);
/** O relatório é a página do iframe (srcdoc): lida como documento à parte. */
const reportDoc = () => new DOMParser().parseFromString($('#report').getAttribute('srcdoc') ?? '', 'text/html');
const reportRows = () => [...reportDoc().querySelectorAll('tbody tr, tfoot tr')].map((tr) => [...tr.cells].map((c) => c.textContent.trim()).join(' | '));
const set = (el, value, event = 'input') => {
  el.value = value;
  el.dispatchEvent(new Event(event, { bubbles: true }));
};
const choose = (el, value) => set(el, value, 'change');
const measure = (i) => $$('#measures .item')[i];
function pickFile(input, name, bytes, type = 'text/csv') {
  const file = new File([bytes], name, { type });
  Object.defineProperty(input, 'files', { value: [file], configurable: true });
  input.dispatchEvent(new Event('change', { bubbles: true }));
}
const hideToast = () => ($('#toast').hidden = true);
const toastText = () => waitFor(() => !$('#toast').hidden && $('#toast').textContent, { message: 'aviso' });

beforeAll(async () => {
  globalThis.fetch = vi.fn(async (url) => (String(url).endsWith('/exemplos/vendas.csv') ? new Response(SAMPLE) : new Response('', { status: 404 })));
  URL.createObjectURL = vi.fn((blob) => {
    downloads.push(blob);
    return 'blob:relata';
  });
  URL.revokeObjectURL = vi.fn();
  HTMLAnchorElement.prototype.click = function click() {
    downloads.at(-1).fileName = this.download;
  };
  localStorage.clear();
  document.documentElement.innerHTML = readFileSync(path.resolve(__dirname, '../index.html'), 'utf8').replace(/<script[\s\S]*?<\/script>/g, '');
  await import('../src/main.js');
  await waitFor(() => document.body.dataset.state === 'ready');
});

describe('painel', () => {
  it('início: arquivo inválido explicado; o exemplo abre com um primeiro relatório que já faz sentido', async () => {
    expect(text('.start h1')).toBe('Do CSV ao relatório pronto para imprimir');
    pickFile($('#file'), 'vazio.csv', 'Data;Total\n');
    await waitFor(() => text('#file-error'), { message: 'erro do arquivo' });
    expect(text('#file-error')).toBe('O arquivo só tem o cabeçalho, sem linhas de dados.');
    pickFile($('#file'), 'cortado.csv', 'a;b\n"aberta;1');
    await waitFor(() => text('#file-error').startsWith('Aspas abertas'), { message: 'aspas' });

    button('Usar o exemplo de vendas').click();
    await waitFor(() => $('#report'), { message: 'montagem' });
    expect(text('#file-info')).toBe('746 linhas · 11 colunas · separador ";" · UTF-8');
    expect($$('#columns li').map((li) => text(li))).toContain('TotalR$');
    // padrão: por mês (há uma coluna de data), somando a coluna de dinheiro de maior total
    expect($('#group-0').value).toBe('Data');
    expect($('#group-0-by').value).toBe('mes');
    expect(measure(0).querySelector('.m-col').value).toBe('Total');
    const doc = reportDoc();
    expect(text(doc.querySelector('h1'))).toBe('Relatório de vendas');
    expect(reportRows()[0]).toBe('jan/2026 | R$ 23.173,80 | 184');
    expect(reportRows().at(-1)).toBe('Total | R$ 98.507,50 | 746');
    expect(doc.querySelector('svg.chart')).not.toBeNull();
    expect(text('#counts')).toBe('746 de 746 linhas entram · 6 grupo(s)');
  });

  it('título, segundo nível, nova medida com nome e formato: a prévia acompanha', async () => {
    set($('#title'), 'Vendas do semestre');
    choose($('#group-1'), 'Categoria');
    $('#add-measure').click();
    choose(measure(2).querySelector('.m-fn'), 'media');
    expect(measure(2).querySelector('.m-col').value).toBe('Valor unitário'); // a primeira coluna de números que serve
    choose(measure(2).querySelector('.m-col'), 'Total');
    set(measure(2).querySelector('input[type="text"]'), 'Ticket médio');
    set(measure(0).querySelector('input[type="text"]'), 'Faturamento');
    const doc = reportDoc();
    expect(text(doc.querySelector('h1'))).toBe('Vendas do semestre');
    expect([...doc.querySelectorAll('thead th')].map((th) => th.textContent)).toEqual(['Data (mês) / Categoria', 'Faturamento', 'Quantidade', 'Ticket médio']);
    expect(reportRows().slice(0, 2)).toEqual(['jan/2026 | R$ 23.173,80 | 184 | R$ 125,94', 'Arte | R$ 5.717,58 | 36 | R$ 158,82']);
    choose(measure(2).querySelector('select:not(.m-fn):not(.m-col)'), 'numero');
    expect(reportRows()[0]).toBe('jan/2026 | R$ 23.173,80 | 184 | 125,94');
  });

  it('filtro, ordem e os N maiores com "Outros"', async () => {
    choose($('#group-1'), '');
    choose($('#group-0'), 'Produto');
    expect($('#group-0-by')).toBeNull();
    $('#add-filter').click();
    choose($('#filters .item select'), 'UF');
    set($('#filters .item input'), 'sp');
    choose($('#sort'), '0');
    choose($('#sort-dir'), '1');
    set($('#top'), '3');
    expect(reportRows()).toEqual([
      'Aquarela 24 cores | R$ 11.507,70 | 41 | 280,68',
      'Mochila escolar reforçada | R$ 11.469,96 | 39 | 294,10',
      'Planner semanal 2026 | R$ 8.427,93 | 40 | 210,70',
      'Outros (11) | R$ 47.005,10 | 478 | 98,34',
      'Total | R$ 78.410,69 | 598 | 131,12',
    ]);
    expect(text('#counts')).toBe('598 de 746 linhas entram (148 filtradas) · 4 grupo(s)');
    expect(reportDoc().querySelector('.meta').textContent).toContain('Filtros: UF é igual a sp');
  });

  it('erro no modelo: marca o campo, explica e mantém a última prévia (apagada) sem deixar exportar', async () => {
    const before = $('#report').getAttribute('srcdoc');
    choose($('#filters .item select'), 'Total');
    set($('#filters .item input'), 'mil');
    expect(text('#spec-error')).toBe('Filtro 1: "mil" não é um número.');
    expect($('#filters .item').classList.contains('has-error')).toBe(true);
    expect(text($('#filters .item .field-error'))).toBe('Filtro 1: "mil" não é um número.');
    expect($('#preview').classList.contains('is-stale')).toBe(true);
    expect($('#report').getAttribute('srcdoc')).toBe(before);
    expect($('#dl-csv').disabled).toBe(true);
    set($('#filters .item input'), '100');
    choose($('#filters .item select:nth-of-type(2)'), '>=');
    expect($('#spec-error').hidden).toBe(true);
    expect($('.has-error')).toBeNull();
    expect(text('#counts')).toMatch(/^376 de 746 linhas entram/);
    $('#filters .item .icon').click();
    expect($('#filters')).toBeNull();
  });

  it('exporta CSV para o Excel e HTML; salva, carrega e importa modelos', async () => {
    downloads.length = 0;
    $('#dl-csv').click();
    expect(downloads[0].fileName).toBe('vendas-do-semestre.csv');
    const csv = await downloads[0].text();
    // Blob.text() tira o BOM; ele está nos bytes (para o Excel abrir com acentos)
    expect([...new Uint8Array(await downloads[0].arrayBuffer()).slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    expect(csv.split('\r\n').slice(0, 2)).toEqual(['Produto;Faturamento;Quantidade;Ticket médio', 'Aquarela 24 cores;15245,7;53;287,654717']);
    $('#dl-html').click();
    expect(await downloads[1].text()).toMatch(/^<!doctype html>[\s\S]*<title>Vendas do semestre<\/title>/);

    hideToast();
    $('#save-model').click();
    expect(await toastText()).toBe('Modelo "Vendas do semestre" salvo neste navegador.');
    expect(JSON.parse(localStorage.getItem('relata:modelos'))[0]).toMatchObject({ name: 'Vendas do semestre', spec: { top: 3, groups: [{ column: 'Produto' }] } });
    // muda tudo e volta pelo modelo salvo
    choose($('#group-0'), 'Cidade');
    set($('#top'), '');
    button('Vendas do semestre').click();
    expect($('#group-0').value).toBe('Produto');
    expect($('#top').value).toBe('3');

    $('#export-model').click();
    const exported = JSON.parse(await downloads.at(-1).text());
    expect(exported).toMatchObject({ relata: 1, spec: { title: 'Vendas do semestre', top: 3 } });
    // importar um modelo com coluna que não existe: aplica e mostra o erro no campo
    hideToast();
    pickFile($('#import-model'), 'outro.json', JSON.stringify({ relata: 1, spec: { title: 'Por região', groups: [{ column: 'Região' }], measures: [{ fn: 'contagem' }] } }), 'application/json');
    expect(await toastText()).toBe('Modelo "outro.json" aplicado.');
    expect(text('#spec-error')).toMatch(/A coluna "Região" não existe neste arquivo/);
    hideToast();
    pickFile($('#import-model'), 'lixo.json', 'não é json', 'application/json');
    expect(await toastText()).toBe('Esse arquivo não é um modelo do Relata.');
    // apagar o modelo salvo
    $('#models .icon').click();
    expect($('#models')).toBeNull();
  });

  it('troca para um CSV de outro sistema (vírgula, ponto decimal, Windows-1252)', async () => {
    button('Trocar arquivo').click();
    const bytes = Buffer.from('Data,Região,Receita\n2026-03-01,Sudeste,"1,500.00"\n2026-03-15,Nordeste,250.5\n2026-04-02,Sudeste,99.99\n', 'latin1');
    pickFile($('#file'), 'receitas-2026.csv', bytes);
    await waitFor(() => $('#report'), { message: 'arquivo novo' });
    expect(text('#file-info')).toBe('3 linhas · 3 colunas · separador "," · Windows-1252');
    expect(text(reportDoc().querySelector('h1'))).toBe('Relatório de receitas 2026');
    expect(reportRows()).toEqual(['mar/2026 | R$ 1.750,50 | 2', 'abr/2026 | R$ 99,99 | 1', 'Total | R$ 1.850,49 | 3']);
    choose($('#group-0'), 'Região');
    expect(reportRows().slice(0, 2)).toEqual(['Nordeste | R$ 250,50 | 1', 'Sudeste | R$ 1.599,99 | 2']);
  });
});
