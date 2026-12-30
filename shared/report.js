/**
 * O relatório: filtrar, agrupar (até dois níveis, datas por dia/mês/trimestre/ano), calcular
 * medidas (soma, média, contagem, mínimo, máximo, valores distintos), ordenar, ficar com os N
 * maiores (o resto vira "Outros") e totalizar. O mesmo "modelo" (JSON) roda no painel e na
 * linha de comando, então dá para montar uma vez e automatizar.
 */

export class SpecError extends Error {
  constructor(message, field = null) {
    super(message);
    this.field = field;
  }
}

export const FUNCTIONS = {
  soma: 'Soma',
  media: 'Média',
  contagem: 'Contagem',
  minimo: 'Mínimo',
  maximo: 'Máximo',
  distintos: 'Distintos',
};
export const DATE_PARTS = { dia: 'Dia', mes: 'Mês', trimestre: 'Trimestre', ano: 'Ano', semana: 'Semana' };
export const OPERATORS = {
  '=': 'é igual a',
  '!=': 'é diferente de',
  '>': 'maior que',
  '>=': 'maior ou igual a',
  '<': 'menor que',
  '<=': 'menor ou igual a',
  contem: 'contém',
  vazio: 'está vazio',
  preenchido: 'está preenchido',
};
export const FORMATS = ['auto', 'inteiro', 'numero', 'moeda', 'percentual'];
export const OTHERS = 'Outros';
export const EMPTY = '(vazio)';

const MONTHS = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];

/** Chave de grupo de uma data "AAAA-MM-DD" (ordenável) e o rótulo para mostrar. */
export function dateKey(iso, part) {
  const [y, m, d] = iso.split('-').map(Number);
  switch (part) {
    case 'ano':
      return { key: `${y}`, label: `${y}` };
    case 'trimestre': {
      const q = Math.ceil(m / 3);
      return { key: `${y}-T${q}`, label: `${q}º tri/${y}` };
    }
    case 'mes':
      return { key: `${y}-${String(m).padStart(2, '0')}`, label: `${MONTHS[m - 1]}/${y}` };
    case 'semana': {
      // semana ISO (começa na segunda)
      const t = new Date(Date.UTC(y, m - 1, d));
      const day = t.getUTCDay() || 7;
      t.setUTCDate(t.getUTCDate() + 4 - day);
      const yearStart = new Date(Date.UTC(t.getUTCFullYear(), 0, 1));
      const week = Math.ceil(((t - yearStart) / 86_400_000 + 1) / 7);
      return { key: `${t.getUTCFullYear()}-S${String(week).padStart(2, '0')}`, label: `semana ${week}/${t.getUTCFullYear()}` };
    }
    default:
      return { key: iso, label: `${String(d).padStart(2, '0')}/${String(m).padStart(2, '0')}/${y}` };
  }
}

/**
 * Confere o modelo contra as colunas do arquivo. Lança SpecError apontando o campo
 * ("groups.0.column", "measures.1.fn"…) e explicando o que está errado.
 */
export function normalizeSpec(spec, columns) {
  if (!spec || typeof spec !== 'object') throw new SpecError('O modelo do relatório é inválido.');
  const byName = new Map(columns.map((c) => [c.name, c]));
  const col = (name, field) => {
    const c = byName.get(name);
    if (!c) throw new SpecError(`A coluna "${name ?? ''}" não existe neste arquivo. Colunas: ${columns.map((x) => x.name).join(', ')}.`, field);
    return c;
  };
  const groups = (spec.groups ?? []).slice(0, 2).map((g, i) => {
    const c = col(g?.column, `groups.${i}.column`);
    const by = c.type === 'date' ? (Object.hasOwn(DATE_PARTS, g.by) ? g.by : 'mes') : null;
    return { column: c.name, by };
  });
  const measures = (spec.measures ?? []).map((m, i) => {
    const fn = m?.fn;
    if (!Object.hasOwn(FUNCTIONS, fn)) throw new SpecError(`Medida ${i + 1}: escolha soma, média, contagem, mínimo, máximo ou distintos.`, `measures.${i}.fn`);
    let column = null;
    if (fn !== 'contagem' || m.column) {
      const c = col(m.column, `measures.${i}.column`);
      if (['soma', 'media'].includes(fn) && c.type !== 'number') throw new SpecError(`Medida ${i + 1}: "${FUNCTIONS[fn]}" precisa de uma coluna de números, e "${c.name}" é ${c.type === 'date' ? 'de datas' : 'de texto'}.`, `measures.${i}.column`);
      if (['minimo', 'maximo'].includes(fn) && c.type === 'text') throw new SpecError(`Medida ${i + 1}: mínimo e máximo precisam de números ou datas.`, `measures.${i}.column`);
      column = c.name;
    }
    const format = FORMATS.includes(m.format) ? m.format : 'auto';
    const auto = fn === 'contagem' || fn === 'distintos' ? 'inteiro' : column && byName.get(column).type === 'number' ? (fn === 'media' && byName.get(column).format === 'inteiro' ? 'numero' : byName.get(column).format) : 'texto';
    const label = String(m.label ?? '').trim().slice(0, 60) || (fn === 'contagem' && !column ? 'Quantidade' : `${FUNCTIONS[fn]} de ${column}`);
    return { fn, column, label, format: format === 'auto' ? auto : format, type: column ? byName.get(column).type : 'number' };
  });
  if (!measures.length) throw new SpecError('Adicione pelo menos uma medida (por exemplo, a soma de uma coluna de valores).', 'measures');
  const filters = (spec.filters ?? []).map((f, i) => {
    const c = col(f?.column, `filters.${i}.column`);
    if (!Object.hasOwn(OPERATORS, f.op)) throw new SpecError(`Filtro ${i + 1}: operador inválido.`, `filters.${i}.op`);
    if (['vazio', 'preenchido'].includes(f.op)) return { column: c.name, op: f.op, value: null };
    const raw = String(f.value ?? '').trim();
    if (!raw) throw new SpecError(`Filtro ${i + 1}: informe o valor.`, `filters.${i}.value`);
    let value = raw;
    if (c.type === 'number' && f.op !== 'contem') {
      value = Number(raw.replace(/\./g, '').replace(',', '.'));
      if (!Number.isFinite(value) || !/^-?[\d.,]+$/.test(raw)) throw new SpecError(`Filtro ${i + 1}: "${raw}" não é um número.`, `filters.${i}.value`);
    } else if (c.type === 'date' && f.op !== 'contem') {
      value = parseFilterDate(raw);
      if (!value) throw new SpecError(`Filtro ${i + 1}: "${raw}" não é uma data (use 31/12/2026).`, `filters.${i}.value`);
    }
    return { column: c.name, op: f.op, value, raw };
  });
  const sortBy = spec.sort?.by === 'grupo' ? 'grupo' : Number.isInteger(spec.sort?.by) && spec.sort.by >= 0 && spec.sort.by < measures.length ? spec.sort.by : groups[0] && byName.get(groups[0].column).type === 'date' ? 'grupo' : 0;
  const top = spec.top === null || spec.top === undefined || spec.top === '' ? null : Number(spec.top);
  if (top !== null && (!Number.isInteger(top) || top < 1 || top > 1000)) throw new SpecError('"Mostrar só os maiores" deve ser um número de 1 a 1000.', 'top');
  return {
    title: String(spec.title ?? '').trim().slice(0, 120) || 'Relatório',
    subtitle: String(spec.subtitle ?? '').trim().slice(0, 240),
    groups,
    measures,
    filters,
    sort: { by: sortBy, desc: spec.sort?.desc ?? sortBy !== 'grupo' },
    top,
    totals: spec.totals !== false,
    chart: spec.chart !== false,
  };
}

function parseFilterDate(raw) {
  const br = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(raw);
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw);
  const [y, m, d] = br ? [br[3], br[2], br[1]] : iso ? [iso[1], iso[2], iso[3]] : [];
  if (!y) return null;
  const date = new Date(Number(y), Number(m) - 1, Number(d));
  if (date.getMonth() !== Number(m) - 1) return null;
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

const norm = (s) => String(s).normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

function passes(record, f) {
  const v = record[f.column];
  if (f.op === 'vazio') return v === null;
  if (f.op === 'preenchido') return v !== null;
  if (v === null) return f.op === '!=';
  if (f.op === 'contem') return norm(v).includes(norm(f.raw));
  if (typeof f.value === 'string' && typeof v === 'string' && !/^\d{4}-\d{2}-\d{2}$/.test(f.value)) {
    // texto: sem diferenciar maiúsculas e acentos
    const a = norm(v);
    const b = norm(f.value);
    return { '=': a === b, '!=': a !== b, '>': a > b, '>=': a >= b, '<': a < b, '<=': a <= b }[f.op];
  }
  return { '=': v === f.value, '!=': v !== f.value, '>': v > f.value, '>=': v >= f.value, '<': v < f.value, '<=': v <= f.value }[f.op];
}

function aggregate(rows, m) {
  if (m.fn === 'contagem') return m.column ? rows.filter((r) => r[m.column] !== null).length : rows.length;
  const values = rows.map((r) => r[m.column]).filter((v) => v !== null);
  if (m.fn === 'distintos') return new Set(values.map((v) => (typeof v === 'string' ? norm(v) : v))).size; // como no agrupamento: sem diferenciar maiúsculas e acentos
  if (!values.length) return null;
  if (m.fn === 'soma') return sum(values);
  if (m.fn === 'media') return sum(values) / values.length;
  const sorted = m.type === 'date' ? [...values].sort() : values;
  if (m.fn === 'minimo') return m.type === 'date' ? sorted[0] : Math.min(...values);
  return m.type === 'date' ? sorted.at(-1) : Math.max(...values);
}

/** Soma sem acumular erro de ponto flutuante (0,1 + 0,2 = 0,3). */
function sum(values) {
  let s = 0;
  let c = 0;
  for (const v of values) {
    const y = v - c;
    const t = s + y;
    c = t - s - y;
    s = t;
  }
  return Math.round(s * 1e9) / 1e9;
}

function groupRows(rows, g) {
  const map = new Map();
  for (const r of rows) {
    const v = r[g.column];
    let key;
    let label;
    if (v === null) {
      key = '￿';
      label = EMPTY;
    } else if (g.by) ({ key, label } = dateKey(v, g.by));
    else {
      key = typeof v === 'number' ? v : norm(v);
      label = typeof v === 'number' ? v : v;
    }
    if (!map.has(key)) map.set(key, { key, label, rows: [] });
    map.get(key).rows.push(r);
  }
  return [...map.values()];
}

function sortGroups(list, spec) {
  const { by, desc } = spec.sort;
  const cmp =
    by === 'grupo'
      ? (a, b) => (a.key === '￿' ? 1 : b.key === '￿' ? -1 : typeof a.key === 'number' ? a.key - b.key : String(a.key).localeCompare(String(b.key), 'pt-BR', { numeric: true }))
      : (a, b) => {
          const x = a.values[by];
          const y = b.values[by];
          if (x === y) return 0;
          if (x === null) return 1;
          if (y === null) return -1;
          return typeof x === 'string' ? x.localeCompare(y) : x - y;
        };
  list.sort((a, b) => {
    const r = cmp(a, b);
    if (by !== 'grupo' && (a.values[by] === null || b.values[by] === null)) return r; // vazio sempre no fim
    return desc ? -r : r;
  });
  return list;
}

/**
 * @param {{columns: object[], records: object[]}} table resultado de readTable
 * @param {object} rawSpec modelo do relatório
 */
export function buildReport(table, rawSpec) {
  const spec = normalizeSpec(rawSpec, table.columns);
  const kept = table.records.filter((r) => spec.filters.every((f) => passes(r, f)));
  const values = (rows) => spec.measures.map((m) => aggregate(rows, m));

  let rows = [];
  if (spec.groups.length) {
    rows = groupRows(kept, spec.groups[0]).map((g) => ({ label: g.label, key: g.key, count: g.rows.length, rows: g.rows, values: values(g.rows) }));
    sortGroups(rows, spec);
    if (spec.top && rows.length > spec.top) {
      const rest = rows.slice(spec.top);
      const restRows = rest.flatMap((r) => r.rows);
      rows = [...rows.slice(0, spec.top), { label: `${OTHERS} (${rest.length})`, key: null, count: restRows.length, rows: restRows, values: values(restRows), others: true }];
    }
    if (spec.groups[1]) {
      for (const r of rows) {
        r.children = sortGroups(
          groupRows(r.rows, spec.groups[1]).map((g) => ({ label: g.label, key: g.key, count: g.rows.length, values: values(g.rows) })),
          spec,
        );
      }
    }
    for (const r of rows) delete r.rows;
  }
  return {
    title: spec.title,
    subtitle: spec.subtitle,
    groups: spec.groups.map((g) => ({ column: g.column, by: g.by, label: g.by ? `${g.column} (${DATE_PARTS[g.by].toLowerCase()})` : g.column })),
    measures: spec.measures.map(({ label, format, fn, column }) => ({ label, format, fn, column })),
    filters: spec.filters.map((f) => ({ column: f.column, op: f.op, value: f.raw ?? null, text: `${f.column} ${OPERATORS[f.op]}${f.raw !== undefined ? ` ${f.raw}` : ''}` })),
    rows,
    totals: spec.totals ? values(kept) : null,
    chart: spec.chart && spec.groups.length > 0,
    counts: { total: table.records.length, used: kept.length, filteredOut: table.records.length - kept.length },
    spec: { ...rawSpec },
  };
}
