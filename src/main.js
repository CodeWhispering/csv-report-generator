import '@fontsource/public-sans/400.css';
import '@fontsource/public-sans/600.css';
import '@fontsource/public-sans/800.css';
import '@fontsource/ibm-plex-mono/400.css';
import './style.css';

import { CsvError, decode, readTable } from '../shared/csv.js';
import { renderCsv, renderHtml, renderMarkdown } from '../shared/render.js';
import { DATE_PARTS, FORMATS, FUNCTIONS, OPERATORS, SpecError, buildReport } from '../shared/report.js';
import { $, $$, fill, h, toast } from './dom.js';

const STORE = 'relata:modelos';
const MAX_BYTES = 80 * 1024 * 1024;
const FORMAT_LABEL = { auto: 'automático', inteiro: 'inteiro', numero: 'número (0,00)', moeda: 'moeda (R$)', percentual: 'percentual' };
const TYPE_LABEL = { number: 'número', date: 'data', text: 'texto' };

const state = { file: null, table: null, spec: null, report: null, error: null };

// ------------------------------------------------------------------ modelos salvos no navegador
function savedModels() {
  try {
    const list = JSON.parse(localStorage.getItem(STORE));
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}
function storeModels(list) {
  try {
    localStorage.setItem(STORE, JSON.stringify(list));
    return true;
  } catch {
    toast('Não foi possível salvar no navegador (modo privativo?). Use "Exportar modelo".');
    return false;
  }
}

function download(name, content, type) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const a = h('a', { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
const slug = (s) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'relatorio';

// ------------------------------------------------------------------ abrir o arquivo
function showStart() {
  state.file = null;
  state.table = null;
  const input = h('input', { type: 'file', id: 'file', accept: '.csv,.txt,.tsv,text/csv', class: 'sr-only', onchange: (e) => e.target.files[0] && openFile(e.target.files[0]) });
  const zone = h(
    'label',
    { class: 'drop', for: 'file', id: 'drop' },
    h('span', { class: 'drop__icon', 'aria-hidden': 'true' }, h('i'), h('i'), h('i')),
    h('b', {}, 'Arraste um arquivo CSV aqui'),
    h('span', {}, 'ou clique para escolher'),
  );
  zone.addEventListener('dragover', (e) => (e.preventDefault(), zone.classList.add('is-over')));
  zone.addEventListener('dragleave', () => zone.classList.remove('is-over'));
  zone.addEventListener('drop', (e) => {
    e.preventDefault();
    zone.classList.remove('is-over');
    const f = e.dataTransfer?.files?.[0];
    if (f) openFile(f);
  });
  fill(
    $('#main'),
    h(
      'section',
      { class: 'start' },
      h('div', { class: 'start__intro' }, h('h1', {}, 'Do CSV ao relatório pronto para imprimir'), h('p', {}, 'Agrupe por mês, por cliente ou por categoria, some, conte, filtre, fique com os 10 maiores. Saem um gráfico, uma tabela com totais e o PDF. Monte o modelo uma vez e gere de novo todo mês, aqui ou na linha de comando.')),
      input,
      zone,
      h('p', { class: 'error', id: 'file-error', role: 'alert' }),
      h('div', { class: 'start__more' }, h('button', { type: 'button', class: 'btn btn--ghost', id: 'sample', onclick: openSample }, 'Usar o exemplo de vendas'), h('span', { class: 'muted small' }, '746 vendas fictícias de uma papelaria, no formato que o Excel exporta.')),
      h(
        'ul',
        { class: 'facts' },
        h('li', {}, h('b', {}, 'Excel em português'), ' separador ";", vírgula decimal, R$ e datas dd/mm/aaaa'),
        h('li', {}, h('b', {}, 'Sistemas e bancos'), ' vírgula ou tabulação, ponto decimal, UTF-8 ou Windows-1252'),
        h('li', {}, h('b', {}, 'Nada é enviado'), ' o arquivo é lido e calculado aqui no navegador'),
      ),
    ),
  );
  document.body.dataset.state = 'ready';
}

async function openSample() {
  try {
    const res = await fetch('/exemplos/vendas.csv');
    if (!res.ok) throw new Error();
    await openBytes('vendas.csv', await res.arrayBuffer());
  } catch {
    $('#file-error').textContent = 'Não foi possível carregar o exemplo.';
  }
}

async function openFile(file) {
  const err = $('#file-error');
  if (err) err.textContent = '';
  if (file.size > MAX_BYTES) {
    if (err) err.textContent = `O arquivo tem ${(file.size / 1024 / 1024).toFixed(0)} MB; o limite aqui é ${MAX_BYTES / 1024 / 1024} MB. Use a linha de comando para arquivos maiores.`;
    return;
  }
  await openBytes(file.name, await file.arrayBuffer());
}

async function openBytes(name, buffer) {
  document.body.dataset.state = 'loading';
  try {
    const { text, encoding } = decode(buffer);
    const table = readTable(text);
    if (!table.records.length) throw new CsvError('O arquivo só tem o cabeçalho, sem linhas de dados.');
    state.file = { name, encoding, size: buffer.byteLength };
    state.table = table;
    state.spec = defaultSpec(table, name);
    showBuilder();
  } catch (error) {
    const err = $('#file-error');
    const msg = error instanceof CsvError ? error.message : 'Não foi possível ler este arquivo como CSV.';
    if (err) err.textContent = msg;
    else toast(msg);
  }
  document.body.dataset.state = 'ready';
}

/** Um primeiro relatório que já faça sentido: por mês (se tiver data) ou pela categoria com menos valores, somando o dinheiro. */
function defaultSpec(table, name) {
  const cols = table.columns;
  const date = cols.find((c) => c.type === 'date');
  const distinct = (c) => new Set(table.records.map((r) => r[c.name])).size;
  const category = cols.filter((c) => c.type === 'text' && distinct(c) > 1 && distinct(c) <= 50).sort((a, b) => distinct(a) - distinct(b))[0];
  // a coluna de dinheiro com a maior soma (o "Total" do pedido, não o "Valor unitário")
  const total = (c) => table.records.reduce((sum, r) => sum + Math.abs(r[c.name] ?? 0), 0);
  const pickBiggest = (list) => list.sort((a, b) => total(b) - total(a))[0];
  const money = pickBiggest(cols.filter((c) => c.format === 'moeda')) ?? pickBiggest(cols.filter((c) => c.format === 'numero'));
  const title = name.replace(/\.[^.]+$/, '').replace(/[-_]+/g, ' ').trim();
  return {
    title: `Relatório de ${title.charAt(0).toLowerCase()}${title.slice(1)}`,
    subtitle: '',
    groups: date ? [{ column: date.name, by: 'mes' }] : category ? [{ column: category.name }] : [],
    measures: [...(money ? [{ fn: 'soma', column: money.name, label: '', format: 'auto' }] : []), { fn: 'contagem', label: '', format: 'auto' }],
    filters: [],
    sort: date ? { by: 'grupo', desc: false } : { by: 0, desc: true },
    top: null,
    totals: true,
    chart: true,
  };
}

// ------------------------------------------------------------------ montar o relatório
const select = (value, options, attrs = {}) => h('select', attrs, options.map(([v, l]) => h('option', { value: v, selected: String(v) === String(value ?? '') }, l)));
const columnOptions = (filter = () => true, empty = null) => [...(empty ? [['', empty]] : []), ...state.table.columns.filter(filter).map((c) => [c.name, `${c.name} · ${TYPE_LABEL[c.type]}`])];
const colType = (name) => state.table.columns.find((c) => c.name === name)?.type;

function update(mutate, { redraw = false } = {}) {
  mutate(state.spec);
  if (redraw) drawForm();
  recompute();
}

function drawForm() {
  const s = state.spec;
  const field = (label, control, key, hint) => h('label', { class: 'field', dataset: key ? { field: key } : {} }, h('span', { class: 'field__label' }, label), control, hint ? h('small', { class: 'muted' }, hint) : '');
  const groupRow = (i) => {
    const g = s.groups[i];
    const isDate = g && colType(g.column) === 'date';
    return h(
      'div',
      { class: 'row', dataset: { field: `groups.${i}.column` } },
      field(
        i === 0 ? 'Agrupar por' : 'E depois por',
        select(g?.column ?? '', columnOptions(() => true, i === 0 ? 'Sem agrupar (só totais)' : 'Nada'), {
          id: `group-${i}`,
          onchange: (e) =>
            update(
              (sp) => {
                const v = e.target.value;
                if (!v) sp.groups = sp.groups.slice(0, i);
                else sp.groups[i] = { column: v, by: colType(v) === 'date' ? 'mes' : null };
                if (i === 0 && !v) sp.groups = [];
              },
              { redraw: true },
            ),
        }),
      ),
      isDate ? field('Período', select(g.by ?? 'mes', Object.entries(DATE_PARTS), { id: `group-${i}-by`, onchange: (e) => update((sp) => (sp.groups[i].by = e.target.value)) })) : '',
    );
  };
  const measureRow = (m, i) => {
    const needsColumn = m.fn !== 'contagem';
    const allowed = m.fn === 'soma' || m.fn === 'media' ? (c) => c.type === 'number' : m.fn === 'minimo' || m.fn === 'maximo' ? (c) => c.type !== 'text' : () => true;
    return h(
      'li',
      { class: 'item', dataset: { field: `measures.${i}` } },
      h(
        'div',
        { class: 'row row--measure' },
        select(m.fn, Object.entries(FUNCTIONS), { 'aria-label': `Medida ${i + 1}: cálculo`, class: 'm-fn', onchange: (e) => update((sp) => {
          sp.measures[i].fn = e.target.value;
          const col = sp.measures[i].column;
          const ok = !col ? e.target.value === 'contagem' : e.target.value === 'contagem' || e.target.value === 'distintos' || (['soma', 'media'].includes(e.target.value) ? colType(col) === 'number' : colType(col) !== 'text');
          if (!ok) {
            // prefere uma coluna de valores (moeda/decimal) a um código inteiro como "Pedido"
            const fits = state.table.columns.filter((c) => (['soma', 'media'].includes(e.target.value) ? c.type === 'number' : c.type !== 'text'));
            sp.measures[i].column = (fits.find((c) => c.format === 'moeda' || c.format === 'numero') ?? fits[0])?.name ?? null;
          }
        }, { redraw: true }) }),
        select(m.column ?? '', columnOptions(allowed, needsColumn ? null : 'todas as linhas'), { 'aria-label': `Medida ${i + 1}: coluna`, class: 'm-col', onchange: (e) => update((sp) => (sp.measures[i].column = e.target.value || null)) }),
        h('button', { type: 'button', class: 'icon', 'aria-label': `Tirar medida ${i + 1}`, title: 'Tirar', disabled: s.measures.length === 1, onclick: () => update((sp) => sp.measures.splice(i, 1), { redraw: true }) }, '×'),
      ),
      h(
        'div',
        { class: 'row row--sub' },
        h('input', { type: 'text', value: m.label ?? '', placeholder: 'Nome da coluna no relatório', 'aria-label': `Medida ${i + 1}: nome`, maxlength: 60, oninput: (e) => update((sp) => (sp.measures[i].label = e.target.value)) }),
        select(m.format ?? 'auto', FORMATS.map((f) => [f, FORMAT_LABEL[f]]), { 'aria-label': `Medida ${i + 1}: formato`, onchange: (e) => update((sp) => (sp.measures[i].format = e.target.value)) }),
      ),
    );
  };
  const filterRow = (f, i) => {
    const noValue = f.op === 'vazio' || f.op === 'preenchido';
    const type = colType(f.column);
    return h(
      'li',
      { class: 'item', dataset: { field: `filters.${i}` } },
      h(
        'div',
        { class: 'row row--filter' },
        select(f.column, columnOptions(), { 'aria-label': `Filtro ${i + 1}: coluna`, onchange: (e) => update((sp) => (sp.filters[i].column = e.target.value), { redraw: true }) }),
        select(f.op, Object.entries(OPERATORS).filter(([k]) => type !== 'text' || !['>', '>=', '<', '<='].includes(k)), { 'aria-label': `Filtro ${i + 1}: condição`, onchange: (e) => update((sp) => (sp.filters[i].op = e.target.value), { redraw: true }) }),
        h('button', { type: 'button', class: 'icon', 'aria-label': `Tirar filtro ${i + 1}`, title: 'Tirar', onclick: () => update((sp) => sp.filters.splice(i, 1), { redraw: true }) }, '×'),
      ),
      noValue ? '' : h('input', { type: 'text', value: f.value ?? '', placeholder: type === 'date' ? '31/12/2026' : type === 'number' ? '1.000,00' : 'valor', 'aria-label': `Filtro ${i + 1}: valor`, oninput: (e) => update((sp) => (sp.filters[i].value = e.target.value)) }),
    );
  };
  const models = savedModels();
  fill(
    $('#builder'),
    h(
      'fieldset',
      { class: 'group' },
      h('legend', {}, 'Título'),
      field('Título', h('input', { type: 'text', id: 'title', value: s.title, maxlength: 120, oninput: (e) => update((sp) => (sp.title = e.target.value)) })),
      field('Subtítulo (opcional)', h('input', { type: 'text', id: 'subtitle', value: s.subtitle ?? '', maxlength: 240, oninput: (e) => update((sp) => (sp.subtitle = e.target.value)) })),
    ),
    h('fieldset', { class: 'group' }, h('legend', {}, 'Linhas do relatório'), groupRow(0), s.groups[0] ? groupRow(1) : ''),
    h(
      'fieldset',
      { class: 'group' },
      h('legend', {}, 'Colunas (medidas)'),
      h('ul', { class: 'items', id: 'measures' }, s.measures.map(measureRow)),
      h('button', { type: 'button', class: 'add', id: 'add-measure', onclick: () => update((sp) => sp.measures.push({ fn: 'contagem', label: '', format: 'auto' }), { redraw: true }) }, '+ Medida'),
    ),
    h(
      'fieldset',
      { class: 'group' },
      h('legend', {}, 'Filtros'),
      s.filters.length ? h('ul', { class: 'items', id: 'filters' }, s.filters.map(filterRow)) : h('p', { class: 'muted small' }, 'Sem filtro: todas as linhas entram.'),
      h('button', { type: 'button', class: 'add', id: 'add-filter', onclick: () => update((sp) => sp.filters.push({ column: state.table.columns[0].name, op: '=', value: '' }), { redraw: true }) }, '+ Filtro'),
    ),
    h(
      'fieldset',
      { class: 'group' },
      h('legend', {}, 'Ordem e destaques'),
      h(
        'div',
        { class: 'row' },
        field('Ordenar por', select(String(s.sort.by), [['grupo', 'nome do grupo'], ...s.measures.map((m, i) => [String(i), m.label || (m.fn === 'contagem' && !m.column ? 'Quantidade' : `${FUNCTIONS[m.fn]} de ${m.column}`)])], { id: 'sort', onchange: (e) => update((sp) => (sp.sort.by = e.target.value === 'grupo' ? 'grupo' : Number(e.target.value))) })),
        field('Sentido', select(s.sort.desc ? '1' : '0', [['0', 'crescente'], ['1', 'decrescente']], { id: 'sort-dir', onchange: (e) => update((sp) => (sp.sort.desc = e.target.value === '1')) })),
      ),
      field('Mostrar só os maiores', h('input', { type: 'number', id: 'top', min: 1, max: 1000, inputmode: 'numeric', placeholder: 'todos', value: s.top ?? '', oninput: (e) => update((sp) => (sp.top = e.target.value === '' ? null : Number(e.target.value))) }), 'top', 'O resto é somado numa linha "Outros".'),
      h('label', { class: 'check' }, h('input', { type: 'checkbox', id: 'totals', checked: s.totals, onchange: (e) => update((sp) => (sp.totals = e.target.checked)) }), 'Linha de total e indicadores'),
      h('label', { class: 'check' }, h('input', { type: 'checkbox', id: 'chart', checked: s.chart, onchange: (e) => update((sp) => (sp.chart = e.target.checked)) }), 'Gráfico de barras (primeira medida)'),
    ),
    h(
      'fieldset',
      { class: 'group group--models' },
      h('legend', {}, 'Modelo'),
      h('p', { class: 'muted small' }, 'Guarde estas escolhas para o arquivo do mês que vem, ou exporte o modelo para a linha de comando.'),
      h('div', { class: 'row row--models' }, h('button', { type: 'button', class: 'btn btn--ghost', id: 'save-model', onclick: saveModel }, 'Salvar no navegador'), h('button', { type: 'button', class: 'btn btn--ghost', id: 'export-model', onclick: exportModel }, 'Exportar .json')),
      h('label', { class: 'btn btn--ghost btn--file' }, 'Importar .json', h('input', { type: 'file', accept: '.json,application/json', id: 'import-model', class: 'sr-only', onchange: (e) => e.target.files[0] && importModel(e.target.files[0]) })),
      models.length
        ? h(
            'ul',
            { class: 'models', id: 'models' },
            models.map((m, i) =>
              h(
                'li',
                {},
                h('button', { type: 'button', class: 'link', onclick: () => useModel(m.spec, m.name) }, m.name),
                h('button', { type: 'button', class: 'icon', 'aria-label': `Apagar o modelo ${m.name}`, title: 'Apagar', onclick: () => (storeModels(models.filter((_, j) => j !== i)), drawForm()) }, '×'),
              ),
            ),
          )
        : '',
    ),
  );
  markError();
}

function saveModel() {
  const name = (state.spec.title || 'Modelo').trim();
  const list = savedModels().filter((m) => m.name.toLowerCase() !== name.toLowerCase());
  if (storeModels([{ name, spec: structuredClone(state.spec), savedAt: new Date().toISOString() }, ...list].slice(0, 30))) {
    toast(`Modelo "${name}" salvo neste navegador.`);
    drawForm();
  }
}
const exportModel = () => download(`${slug(state.spec.title)}.json`, `${JSON.stringify({ relata: 1, spec: state.spec }, null, 2)}\n`, 'application/json');

async function importModel(file) {
  try {
    const data = JSON.parse(await file.text());
    const spec = data?.relata ? data.spec : data;
    if (!spec || !Array.isArray(spec.measures)) throw new Error();
    useModel(spec, file.name);
  } catch {
    toast('Esse arquivo não é um modelo do Relata.');
  }
}

/** Aplica um modelo ao arquivo aberto; o que não existir neste arquivo aparece como erro no campo. */
function useModel(spec, name) {
  state.spec = { ...defaultSpec(state.table, state.file.name), ...structuredClone(spec) };
  drawForm();
  recompute();
  toast(`Modelo "${name}" aplicado.`);
}

// ------------------------------------------------------------------ prévia e saídas
function recompute() {
  try {
    state.report = buildReport(state.table, state.spec);
    state.error = null;
  } catch (error) {
    if (!(error instanceof SpecError)) throw error;
    state.error = { message: error.message, field: error.field };
  }
  markError();
  drawPreview();
}

function markError() {
  for (const el of $$('.has-error')) el.classList.remove('has-error');
  for (const el of $$('.field-error')) el.remove();
  const box = $('#spec-error');
  if (!box) return;
  box.textContent = state.error?.message ?? '';
  box.hidden = !state.error;
  if (!state.error?.field) return;
  // "measures.1.column" → marca o item da medida 2
  const parts = state.error.field.split('.');
  for (let n = parts.length; n > 0; n -= 1) {
    const el = $(`[data-field="${parts.slice(0, n).join('.')}"]`);
    if (el) {
      el.classList.add('has-error');
      // o motivo também aparece junto do campo (a mensagem de cima pode estar fora da tela)
      el.append(h('p', { class: 'field-error' }, state.error.message));
      break;
    }
  }
}

let frameTimer;
function drawPreview() {
  const frame = $('#report');
  for (const b of $$('.actions button')) b.disabled = Boolean(state.error) || !state.report;
  if (!state.report) return;
  $('#preview').classList.toggle('is-stale', Boolean(state.error));
  if (state.error) return; // mantém a última prévia boa, apagadinha
  const html = renderHtml(state.report, { source: state.file.name });
  clearTimeout(frameTimer);
  frame.srcdoc = html;
  const c = state.report.counts;
  $('#counts').textContent = `${c.used.toLocaleString('pt-BR')} de ${c.total.toLocaleString('pt-BR')} linhas entram${c.filteredOut ? ` (${c.filteredOut.toLocaleString('pt-BR')} filtradas)` : ''} · ${state.report.rows.length} grupo(s)`;
}

function fitFrame() {
  const frame = $('#report');
  try {
    const doc = frame.contentDocument;
    const page = doc?.querySelector('.report');
    if (page) frame.style.height = `${Math.ceil(page.getBoundingClientRect().height) + 8}px`;
  } catch {
    // sem acesso ao documento: fica com a altura mínima
  }
}

function showBuilder() {
  const f = state.file;
  const t = state.table;
  const sep = { ';': '";"', ',': '","', '\t': 'tabulação', '|': '"|"' }[t.delimiter];
  const frame = h('iframe', { id: 'report', class: 'report-frame', title: 'Prévia do relatório', sandbox: 'allow-same-origin allow-modals' });
  frame.addEventListener('load', fitFrame);
  fill(
    $('#main'),
    h(
      'section',
      { class: 'filebar', 'aria-label': 'Arquivo' },
      h('div', { class: 'filebar__name' }, h('b', { id: 'file-name' }, f.name), h('span', { class: 'muted small', id: 'file-info' }, `${t.records.length.toLocaleString('pt-BR')} linhas · ${t.columns.length} colunas · separador ${sep} · ${f.encoding}`)),
      t.warnings.length ? h('details', { class: 'warn' }, h('summary', {}, `${t.warnings.length} aviso(s) na leitura`), h('ul', {}, t.warnings.map((w) => h('li', {}, w)))) : '',
      h(
        'details',
        { class: 'cols' },
        h('summary', {}, 'Colunas detectadas'),
        h(
          'ul',
          { id: 'columns' },
          t.columns.map((c) => h('li', {}, h('span', {}, c.name), h('span', { class: `type type--${c.type}` }, c.type === 'number' ? (c.format === 'moeda' ? 'R$' : c.format === 'percentual' ? '%' : '123') : c.type === 'date' ? 'data' : 'texto'), c.empty ? h('small', { class: 'muted' }, `${c.empty} vazio(s)`) : '')),
        ),
      ),
      h('button', { type: 'button', class: 'btn btn--ghost', id: 'change-file', onclick: showStart }, 'Trocar arquivo'),
    ),
    h(
      'div',
      { class: 'layout' },
      h('form', { class: 'builder', id: 'builder', onsubmit: (e) => e.preventDefault(), 'aria-label': 'Montar o relatório' }),
      h(
        'section',
        { class: 'preview', id: 'preview', 'aria-label': 'Prévia' },
        h(
          'div',
          { class: 'preview__bar' },
          h('p', { class: 'muted small', id: 'counts', 'aria-live': 'polite' }),
          h(
            'div',
            { class: 'actions' },
            h('button', { type: 'button', class: 'btn', id: 'print', onclick: () => $('#report').contentWindow?.print() }, 'Imprimir / PDF'),
            h('button', { type: 'button', class: 'btn btn--ghost', id: 'dl-html', onclick: () => download(`${slug(state.report.title)}.html`, renderHtml(state.report, { source: f.name }), 'text/html') }, 'HTML'),
            h('button', { type: 'button', class: 'btn btn--ghost', id: 'dl-csv', onclick: () => download(`${slug(state.report.title)}.csv`, renderCsv(state.report), 'text/csv') }, 'CSV (Excel)'),
            h('button', { type: 'button', class: 'btn btn--ghost', id: 'copy-md', onclick: copyMarkdown }, 'Copiar Markdown'),
          ),
        ),
        h('p', { class: 'spec-error', id: 'spec-error', role: 'alert', hidden: true }),
        frame,
      ),
    ),
  );
  drawForm();
  recompute();
}

async function copyMarkdown() {
  const md = renderMarkdown(state.report);
  try {
    await navigator.clipboard.writeText(md);
    toast('Markdown copiado.');
  } catch {
    download(`${slug(state.report.title)}.md`, md, 'text/markdown');
  }
}

showStart();
export { state };
