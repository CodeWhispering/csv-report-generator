/**
 * Gera public/exemplos/vendas.csv: vendas FICTÍCIAS de uma loja de artigos de papelaria, no
 * formato que o Excel em português exporta (";" e vírgula decimal, datas dd/mm/aaaa, UTF-8
 * com BOM). Determinístico: rodar de novo gera o mesmo arquivo.
 */
import { writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

let seed = 20260101;
const rand = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
const pick = (list) => list[Math.floor(rand() * list.length)];

const produtos = [
  ['Cadernos', 'Caderno universitário 10 matérias', 32.9],
  ['Cadernos', 'Caderno brochura capa dura', 18.5],
  ['Cadernos', 'Planner semanal 2026', 59.9],
  ['Escrita', 'Caneta gel 0,7 (caixa c/ 12)', 44.0],
  ['Escrita', 'Lapiseira 0,5', 12.9],
  ['Escrita', 'Marca-texto pastel (kit 6)', 27.5],
  ['Arte', 'Aquarela 24 cores', 89.0],
  ['Arte', 'Bloco canson A4 140g', 24.9],
  ['Arte', 'Pincel chato (kit 5)', 36.0],
  ['Escritório', 'Grampeador de mesa', 38.9],
  ['Escritório', 'Papel sulfite A4 (resma)', 29.9],
  ['Escritório', 'Pasta sanfonada 12 divisões', 34.5],
  ['Mochilas', 'Mochila escolar reforçada', 189.9],
  ['Mochilas', 'Estojo duplo', 39.9],
];
const cidades = [['Piracicaba', 'SP'], ['Campinas', 'SP'], ['São Paulo', 'SP'], ['Limeira', 'SP'], ['Rio Claro', 'SP'], ['Belo Horizonte', 'MG'], ['Curitiba', 'PR'], ['Uberlândia', 'MG']];
const vendedores = ['Ana', 'Bruno', 'Carla', 'Diego', 'Loja virtual'];
const pagamentos = ['Pix', 'Cartão de crédito', 'Cartão de débito', 'Boleto'];
const money = (n) => n.toFixed(2).replace('.', ',').replace(/\B(?=(\d{3})+(?!\d))/g, '.');

const lines = ['Data;Pedido;Cidade;UF;Categoria;Produto;Quantidade;Valor unitário;Total;Vendedor;Pagamento'];
let pedido = 10_400;
for (let day = 0; day < 181; day += 1) {
  const date = new Date(2026, 0, 1 + day);
  const weekday = date.getDay();
  const perDay = weekday === 0 ? 0 : 2 + Math.floor(rand() * (weekday === 6 ? 3 : 5)) + (date.getMonth() === 0 || date.getMonth() === 1 ? 3 : 0); // volta às aulas
  for (let k = 0; k < perDay; k += 1) {
    pedido += 1;
    const [cat, prod, price] = pick(produtos);
    const [cidade, uf] = rand() < 0.45 ? cidades[0] : pick(cidades);
    const qtd = cat === 'Mochilas' ? 1 + Math.floor(rand() * 2) : 1 + Math.floor(rand() * 6);
    const unit = Math.round(price * (rand() < 0.15 ? 0.9 : 1) * 100) / 100;
    const vendedor = cidade === 'Piracicaba' ? pick(vendedores.slice(0, 4)) : 'Loja virtual';
    const d = `${String(date.getDate()).padStart(2, '0')}/${String(date.getMonth() + 1).padStart(2, '0')}/${date.getFullYear()}`;
    const produto = prod.includes(';') || prod.includes('"') ? `"${prod.replace(/"/g, '""')}"` : prod;
    lines.push([d, pedido, cidade, uf, cat, produto, qtd, money(unit), money(unit * qtd), vendedor, pick(pagamentos)].join(';'));
  }
}
const out = resolve(dirname(fileURLToPath(import.meta.url)), '../public/exemplos/vendas.csv');
writeFileSync(out, `﻿${lines.join('\r\n')}\r\n`);
console.log(`${lines.length - 1} vendas em ${out}`);
