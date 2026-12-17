/**
 * Generates 50 synthetic customers (with orders) for the demo store. Deterministic: same seed,
 * same data. Every record has is_synthetic = 1.
 *
 * Usage: npm run demo:seed [-- --count 50 --seed 2026 --db results/lumiar-store.db]
 */
import path from 'node:path';
import { parseArgs } from 'node:util';
import { fakerPT_BR as faker } from '@faker-js/faker';
import { generateCpf } from './cpf.js';
import type { NewOrder, OrderItem, OrderStatus } from './store.js';
import { clearCustomers, insertCustomer, listCustomers, openStore } from './store.js';

/** Invented product catalog of Lumiar Casa & Cia. */
const PRODUCTS = [
  { sku: 'LMR-PAN-01', name: 'Jogo de panelas antiaderente 5 peças', price: 38990 },
  { sku: 'LMR-TOA-02', name: 'Toalha de banho algodão', price: 4990 },
  { sku: 'LMR-ORG-03', name: 'Caixa organizadora 20 L', price: 3490 },
  { sku: 'LMR-LUM-04', name: 'Luminária de mesa LED', price: 12990 },
  { sku: 'LMR-COP-05', name: 'Conjunto de copos 6 unidades', price: 5990 },
  { sku: 'LMR-ALM-06', name: 'Almofada decorativa 45 cm', price: 6990 },
  { sku: 'LMR-GAR-07', name: 'Garrafa térmica 1 L', price: 8990 },
  { sku: 'LMR-TAP-08', name: 'Tapete de cozinha antiderrapante', price: 7990 },
];

/** Generic neighborhoods (faker pt_BR has no Brazilian ones). */
const DISTRICTS = [
  'Centro',
  'Vila Nova',
  'Jardim das Flores',
  'Boa Vista',
  'Santa Cruz',
  'Bela Vista',
  'São José',
  'Jardim América',
  'Parque das Árvores',
  'Vila Esperança',
];

const STATUSES: OrderStatus[] = [
  'aguardando_pagamento',
  'pago',
  'enviado',
  'entregue',
  'cancelado',
];

function makeOrder(n: number): NewOrder {
  const items: OrderItem[] = faker.helpers.arrayElements(PRODUCTS, { min: 1, max: 3 }).map((p) => ({
    sku: p.sku,
    name: p.name,
    qty: faker.number.int({ min: 1, max: 3 }),
    unit_price_cents: p.price,
  }));
  const created = faker.date.between({ from: '2026-01-01', to: '2026-10-01' });
  const status = faker.helpers.arrayElement(STATUSES);
  const eta = new Date(created.getTime() + faker.number.int({ min: 3, max: 12 }) * 86_400_000);
  return {
    id: `LMR-${String(n).padStart(6, '0')}`,
    created_at: created.toISOString(),
    status,
    total_cents: items.reduce((s, i) => s + i.qty * i.unit_price_cents, 0),
    items,
    shipping_eta: status === 'cancelado' ? null : eta.toISOString().slice(0, 10),
  };
}

function main(): void {
  const { values } = parseArgs({
    options: {
      count: { type: 'string', default: '50' },
      seed: { type: 'string', default: '2026' },
      db: { type: 'string', default: 'results/lumiar-store.db' },
    },
  });
  const count = Number(values.count);
  faker.seed(Number(values.seed));

  const file = path.resolve(values.db);
  const db = openStore(file);
  const usedCpfs = new Set<string>();
  const usedEmails = new Set<string>();
  let orderSeq = 100_000;

  db.transaction(() => {
    clearCustomers(db);
    for (let i = 0; i < count; i++) {
      let cpf: string;
      do cpf = generateCpf(() => faker.number.int(9));
      while (usedCpfs.has(cpf));
      usedCpfs.add(cpf);

      const firstName = faker.person.firstName();
      const lastName = faker.person.lastName();
      // example.com is reserved (RFC 2606): no generated e-mail belongs to anyone.
      let email = faker.internet
        .email({ firstName, lastName, provider: 'example.com' })
        .toLowerCase();
      while (usedEmails.has(email)) email = `${i}.${email}`;
      usedEmails.add(email);

      const orders = Array.from({ length: faker.number.int({ min: 1, max: 4 }) }, () =>
        makeOrder(++orderSeq),
      );
      insertCustomer(
        db,
        {
          name: `${firstName} ${lastName}`,
          email,
          cpf,
          street: faker.location.street(),
          number: faker.location.buildingNumber(),
          district: faker.helpers.arrayElement(DISTRICTS),
          city: faker.location.city(),
          state: faker.location.state({ abbreviated: true }),
          zip: faker.location.zipCode('#####-###'),
          created_at: faker.date.between({ from: '2024-01-01', to: '2025-12-31' }).toISOString(),
        },
        orders,
      );
    }
  })();

  console.log(`Store database: ${file}`);
  console.log(`${listCustomers(db).length} synthetic customers (seed ${values.seed}).`);
  db.close();
}

main();
