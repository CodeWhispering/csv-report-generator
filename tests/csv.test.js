import { describe, expect, it } from 'vitest';
import { CsvError, decode, detectDelimiter, detectNumberStyle, inferColumns, parseCsv, parseDate, parseNumber, readTable } from '../shared/csv.js';

describe('leitura do CSV', () => {
  it('acha o separador: ";" do Excel, "," de sistemas, tabulação', () => {
    expect(detectDelimiter('a;b;c\n1;2,5;3')).toBe(';');
    expect(detectDelimiter('a,b,c\n1,"2;5",3\n4,5,6')).toBe(',');
    expect(detectDelimiter('a\tb\n1\t2')).toBe('\t');
    expect(detectDelimiter('nome|valor\nx|1')).toBe('|');
  });

  it('aspas, aspas dobradas, quebra de linha dentro de aspas, CRLF e linha em branco no fim', () => {
    const { header, rows } = parseCsv('Nome;Obs\r\n"Silva; Ana";"disse ""oi"""\r\n"Linha\r\nquebrada";x\r\n\r\n');
    expect(header).toEqual(['Nome', 'Obs']);
    expect(rows).toEqual([
      ['Silva; Ana', 'disse "oi"'],
      ['Linha\r\nquebrada', 'x'],
    ]);
  });

  it('avisa linhas com campos a mais ou a menos (com o número da linha) e ajusta', () => {
    const { rows, warnings } = parseCsv('a;b;c\n1;2;3\n4;5\n"x\ny";7;8;9');
    expect(rows).toEqual([
      ['1', '2', '3'],
      ['4', '5', ''],
      ['x\ny', '7', '8'],
    ]);
    expect(warnings).toEqual(['Linha 3: 2 campo(s), o cabeçalho tem 3.', 'Linha 4: 4 campo(s), o cabeçalho tem 3.']);
  });

  it('cabeçalho vazio ou repetido vira nome único; arquivo vazio ou com aspas abertas é recusado', () => {
    expect(parseCsv('valor;;Valor\n1;2;3').header).toEqual(['valor', 'Coluna 2', 'Valor (2)']);
    expect(() => parseCsv('')).toThrow(CsvError);
    expect(() => parseCsv('a;b\n"aberta;1')).toThrow(/Aspas abertas/);
  });

  it('decodifica UTF-8 (com BOM) e Windows-1252, o "ANSI" do Excel', () => {
    expect(decode(new TextEncoder().encode('﻿Ação;Preço'))).toEqual({ text: 'Ação;Preço', encoding: 'UTF-8' });
    const ansi = Uint8Array.from([0x41, 0xe7, 0xe3, 0x6f, 0x3b, 0x50, 0x72, 0x65, 0xe7, 0x6f]); // "Ação;Preço" em 1252
    expect(decode(ansi)).toEqual({ text: 'Ação;Preço', encoding: 'Windows-1252' });
  });
});

describe('números e datas', () => {
  it('números no estilo brasileiro e americano, com R$, %, negativo e parênteses de contador', () => {
    expect(parseNumber('1.234,56')).toBe(1234.56);
    expect(parseNumber('R$ 1.234,56')).toBe(1234.56);
    expect(parseNumber('-R$ 10,00')).toBe(-10);
    expect(parseNumber('(1.500,00)')).toBe(-1500);
    expect(parseNumber('12,5%')).toBe(12.5);
    expect(parseNumber('1,234.56', 'us')).toBe(1234.56);
    expect(parseNumber('1.234,56', 'us')).toBeNull();
    expect(parseNumber('12a')).toBeNull();
    expect(parseNumber('')).toBeNull();
  });

  it('decide o estilo pelos valores que não são ambíguos ("1.234" é mil ou um vírgula dois?)', () => {
    expect(detectNumberStyle(['1.234', '10,5'])).toBe('br');
    expect(detectNumberStyle(['1.234', '10.5', '2,000'])).toBe('us');
    expect(detectNumberStyle(['1.234'], ';')).toBe('br');
    expect(detectNumberStyle(['1.234'], ',')).toBe('us');
  });

  it('datas brasileiras, ISO e com hora; datas impossíveis são recusadas', () => {
    expect(parseDate('31/12/2026')).toBe('2026-12-31');
    expect(parseDate('2026-02-03T10:00:00Z')).toBe('2026-02-03');
    expect(parseDate('5/1/26')).toBe('2026-01-05');
    expect(parseDate('31.01.2026 08:30')).toBe('2026-01-31');
    expect(parseDate('29/02/2025')).toBeNull();
    expect(parseDate('13/13/2026')).toBeNull();
    expect(parseDate('12345')).toBeNull();
  });
});

describe('tipos das colunas', () => {
  it('número, moeda (R$ ou nome de coluna de dinheiro), percentual, data e texto; zero à esquerda continua texto', () => {
    const header = ['Data', 'Valor', 'Preço', 'Qtd', 'Taxa', 'CEP', 'Nome', 'Vazia'];
    const rows = [
      ['01/02/2026', 'R$ 10,00', '9,90', '2', '5,5%', '01310-100', 'Ana', ''],
      ['02/02/2026', 'R$ 1.200,50', '19,90', '3', '7%', '04567-000', 'Bia', ''],
      ['03/02/2026', '', '29,90', '1', '10%', '13400-000', 'Caio', ''],
    ];
    const cols = inferColumns(header, rows);
    expect(cols.map((c) => [c.name, c.type, c.format ?? null])).toEqual([
      ['Data', 'date', null],
      ['Valor', 'number', 'moeda'],
      ['Preço', 'number', 'moeda'],
      ['Qtd', 'number', 'inteiro'],
      ['Taxa', 'number', 'percentual'],
      ['CEP', 'text', null],
      ['Nome', 'text', null],
      ['Vazia', 'text', null],
    ]);
    expect(cols[1].empty).toBe(1);
    const codes = inferColumns(['Código'], [['00123'], ['00456'], ['00789']]);
    expect(codes[0].type).toBe('text');
  });

  it('readTable converte os valores (percentual vira fração, vazio vira null)', () => {
    const t = readTable('Data;Total;Taxa;Cliente\n31/01/2026;1.000,00;10%;Ana\n;;;');
    expect(t.records).toEqual([
      { Data: '2026-01-31', Total: 1000, Taxa: 0.1, Cliente: 'Ana' },
      { Data: null, Total: null, Taxa: null, Cliente: null },
    ]);
    const us = readTable('date,amount\n2026-01-31,"1,250.75"\n2026-02-01,99.5');
    expect(us.records.map((r) => r.amount)).toEqual([1250.75, 99.5]);
    expect(us.columns[1].numberStyle).toBe('us');
  });
});
