#!/usr/bin/env node
/**
 * Relata na linha de comando: gera o relatório de um CSV a partir de um modelo (o mesmo JSON
 * que o painel exporta). Serve para automatizar: agendar no Agendador de Tarefas do Windows ou
 * no cron e ter o relatório pronto toda segunda-feira.
 *
 *   relata colunas <arquivo.csv>
 *   relata gerar <arquivo.csv | pasta> --modelo <modelo.json> [--saida <arquivo|pasta>] [--formato html|csv|md]
 */
import { mkdirSync, readFileSync, readdirSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { basename, extname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { CsvError, decode, readTable } from '../shared/csv.js';
import { renderCsv, renderHtml, renderMarkdown } from '../shared/render.js';
import { SpecError, buildReport } from '../shared/report.js';

const color = process.stdout.isTTY && !process.env.NO_COLOR;
const paint = (code) => (s) => (color ? `\x1b[${code}m${s}\x1b[0m` : String(s));
const bold = paint(1);
const dim = paint(2);
const green = paint(32);
const yellow = paint(33);
const red = paint(31);

export const USAGE = `Uso:
  relata colunas <arquivo.csv>
      mostra as colunas, o tipo detectado de cada uma, o separador e a codificação

  relata gerar <arquivo.csv | pasta> --modelo <modelo.json> [opções]
      gera o relatório; com uma pasta, gera um relatório para cada .csv dela

Opções de gerar:
  --saida <arquivo | pasta>   onde salvar (sem --saida, mostra em Markdown na tela)
  --formato html|csv|md       padrão: pela extensão da saída, ou html para pastas
  --titulo "<texto>"          troca o título do modelo
  --filtro "<coluna><op><valor>"   filtro a mais, ex.: "UF=SP", "Total>=100", "Data>=01/06/2026"
                              (pode repetir; operadores: = != > >= < <= ~ para "contém")

O modelo é o JSON exportado pelo painel ("Exportar modelo"). Veja examples/.`;

const FILTER = /^(.+?)(>=|<=|!=|=|>|<|~)(.*)$/;

export function parseArgs(argv) {
  const out = { command: argv[0], input: null, model: null, output: null, format: null, title: null, filters: [] };
  for (let i = 1; i < argv.length; i += 1) {
    const a = argv[i];
    const value = () => {
      const v = argv[++i];
      if (v === undefined) throw new Error(`${a} precisa de um valor.`);
      return v;
    };
    if (a === '--modelo') out.model = value();
    else if (a === '--saida' || a === '--saída') out.output = value();
    else if (a === '--formato') {
      out.format = value();
      if (!['html', 'csv', 'md'].includes(out.format)) throw new Error('--formato aceita html, csv ou md.');
    } else if (a === '--titulo' || a === '--título') out.title = value();
    else if (a === '--filtro') {
      const m = FILTER.exec(value());
      if (!m) throw new Error('--filtro no formato "Coluna=valor" (ou >=, <=, !=, >, <, ~).');
      out.filters.push({ column: m[1].trim(), op: m[2] === '~' ? 'contem' : m[2], value: m[3].trim() });
    } else if (a.startsWith('-')) throw new Error(`Opção desconhecida: ${a}`);
    else if (!out.input) out.input = a;
    else throw new Error(`Argumento a mais: ${a}`);
  }
  return out;
}

function readCsvFile(path) {
  let bytes;
  try {
    bytes = readFileSync(path);
  } catch {
    throw new Error(`Não foi possível ler "${path}".`);
  }
  const { text, encoding } = decode(bytes);
  return { ...readTable(text), encoding };
}

function readModel(path) {
  let raw;
  try {
    raw = readFileSync(path, 'utf8');
  } catch {
    throw new Error(`Não foi possível ler o modelo "${path}".`);
  }
  try {
    const m = JSON.parse(raw.replace(/^﻿/, ''));
    return m.relata ? m.spec : m; // aceita o arquivo exportado pelo painel ({ relata: 1, spec }) ou só o spec
  } catch {
    throw new Error(`O modelo "${path}" não é um JSON válido.`);
  }
}

const RENDER = { html: renderHtml, csv: renderCsv, md: renderMarkdown };

export function main(argv = process.argv.slice(2), { log = console.log, now = () => new Date() } = {}) {
  let args;
  try {
    args = parseArgs(argv);
  } catch (error) {
    log(red(error.message));
    return 2;
  }
  try {
    if (args.command === 'colunas') {
      if (!args.input) throw Object.assign(new Error('Informe o arquivo CSV.'), { usage: true });
      const t = readCsvFile(args.input);
      const sep = { ';': 'ponto e vírgula (;)', ',': 'vírgula (,)', '\t': 'tabulação', '|': 'barra (|)' }[t.delimiter];
      log(`${bold(basename(args.input))}: ${t.records.length.toLocaleString('pt-BR')} linha(s), separador ${sep}, ${t.encoding}`);
      for (const c of t.columns) {
        const kind = c.type === 'number' ? `número (${c.format}${c.numberStyle === 'us' ? ', ponto decimal' : ''})` : c.type === 'date' ? 'data' : 'texto';
        log(`  ${c.name.padEnd(24)} ${kind}${c.empty ? dim(`  ${c.empty} vazio(s)`) : ''}${c.invalid ? yellow(`  ${c.invalid} valor(es) fora do tipo`) : ''}`);
      }
      for (const w of t.warnings) log(yellow(`  ${w}`));
      return 0;
    }
    if (args.command === 'gerar') {
      if (!args.input) throw Object.assign(new Error('Informe o arquivo CSV (ou uma pasta).'), { usage: true });
      if (!args.model) throw Object.assign(new Error('Informe o modelo: --modelo modelo.json (exporte pelo painel ou veja examples/).'), { usage: true });
      const model = readModel(args.model);
      const spec = { ...model, filters: [...(model.filters ?? []), ...args.filters], ...(args.title ? { title: args.title } : {}) };
      const isDir = statSync(args.input, { throwIfNoEntry: false })?.isDirectory();
      const inputs = isDir ? readdirSync(args.input).filter((n) => extname(n).toLowerCase() === '.csv').sort().map((n) => join(args.input, n)) : [args.input];
      if (!inputs.length) throw new Error(`Nenhum arquivo .csv em "${args.input}".`);
      const outIsDir = isDir || (args.output && !extname(args.output));
      if (outIsDir && args.output) mkdirSync(args.output, { recursive: true });
      let failed = 0;
      for (const file of inputs) {
        try {
          const table = readCsvFile(file);
          const report = buildReport(table, spec);
          const format = args.format ?? (args.output && !outIsDir ? { '.csv': 'csv', '.md': 'md' }[extname(args.output).toLowerCase()] ?? 'html' : args.output ? 'html' : 'md');
          const content = format === 'html' ? renderHtml(report, { source: basename(file), generatedAt: now() }) : RENDER[format](report);
          if (!args.output) {
            log(content.trimEnd());
            continue;
          }
          const target = outIsDir ? join(args.output, `${basename(file, extname(file))}.${format}`) : args.output;
          writeFileSync(target, content);
          log(`${green('✓')} ${basename(file)} ${dim('→')} ${resolve(target)} ${dim(`(${report.counts.used} de ${report.counts.total} linhas)`)}`);
          for (const w of table.warnings.slice(0, 3)) log(yellow(`  ${w}`));
        } catch (error) {
          if (!(error instanceof CsvError || error instanceof SpecError) || inputs.length === 1) throw error;
          failed += 1;
          log(red(`✗ ${basename(file)}: ${error.message}`));
        }
      }
      return failed ? 3 : 0;
    }
    log(USAGE);
    return args.command ? 2 : 0;
  } catch (error) {
    log(red(error.message));
    return error.usage ? 2 : 1;
  }
}

// executado direto (node bin/relata.js, npm run relata ou o comando "relata" instalado)
const isMain = (() => {
  try {
    return import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href;
  } catch {
    return false;
  }
})();
if (isMain) process.exitCode = main();
