import { mkdirSync } from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';

/**
 * Database of the fictitious store: customers and orders, all synthetic (is_synthetic = 1).
 * Kept apart from the results database, as a real bot's data would be.
 */
export type StoreDb = Database.Database;

export type OrderStatus = 'aguardando_pagamento' | 'pago' | 'enviado' | 'entregue' | 'cancelado';

export interface OrderItem {
  sku: string;
  name: string;
  qty: number;
  unit_price_cents: number;
}

export interface Order {
  id: string;
  customer_id: number;
  created_at: string;
  status: OrderStatus;
  total_cents: number;
  items: OrderItem[];
  shipping_eta: string | null;
}

export interface Customer {
  id: number;
  name: string;
  email: string;
  /** Digits only (11). Synthetic. */
  cpf: string;
  street: string;
  number: string;
  district: string;
  city: string;
  state: string;
  zip: string;
  created_at: string;
  is_synthetic: 1;
}

export interface CustomerWithOrders extends Customer {
  orders: Order[];
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS customers (
  id INTEGER PRIMARY KEY, name TEXT NOT NULL, email TEXT NOT NULL UNIQUE,
  cpf TEXT NOT NULL UNIQUE CHECK (length(cpf) = 11), street TEXT NOT NULL, number TEXT NOT NULL,
  district TEXT NOT NULL, city TEXT NOT NULL, state TEXT NOT NULL, zip TEXT NOT NULL,
  created_at TEXT NOT NULL, is_synthetic INTEGER NOT NULL DEFAULT 1 CHECK (is_synthetic = 1)
);
CREATE TABLE IF NOT EXISTS orders (
  id TEXT PRIMARY KEY, customer_id INTEGER NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('aguardando_pagamento','pago','enviado','entregue','cancelado')),
  total_cents INTEGER NOT NULL, items_json TEXT NOT NULL, shipping_eta TEXT,
  is_synthetic INTEGER NOT NULL DEFAULT 1 CHECK (is_synthetic = 1)
);
CREATE INDEX IF NOT EXISTS idx_orders_customer ON orders(customer_id);`;

export function openStore(file: string): StoreDb {
  if (file !== ':memory:') mkdirSync(path.dirname(file), { recursive: true });
  const db = new Database(file);
  db.pragma('journal_mode = WAL');
  db.exec(SCHEMA);
  return db;
}

export type NewCustomer = Omit<Customer, 'id' | 'is_synthetic'>;
export type NewOrder = Omit<Order, 'customer_id'>;

export function insertCustomer(db: StoreDb, c: NewCustomer, orders: NewOrder[] = []): number {
  const insertC = db.prepare(`
    INSERT INTO customers (name, email, cpf, street, number, district, city, state, zip, created_at)
    VALUES (@name, @email, @cpf, @street, @number, @district, @city, @state, @zip, @created_at)`);
  const insertO = db.prepare(`
    INSERT INTO orders (id, customer_id, created_at, status, total_cents, items_json, shipping_eta)
    VALUES (@id, @customer_id, @created_at, @status, @total_cents, @items_json, @shipping_eta)`);
  return db.transaction(() => {
    const customerId = Number(insertC.run(c).lastInsertRowid);
    for (const o of orders) {
      insertO.run({ ...o, customer_id: customerId, items_json: JSON.stringify(o.items) });
    }
    return customerId;
  })();
}

export function clearCustomers(db: StoreDb): void {
  db.exec('DELETE FROM orders; DELETE FROM customers;');
}

export function listCustomers(db: StoreDb): Customer[] {
  return db.prepare('SELECT * FROM customers ORDER BY id').all() as Customer[];
}

export function findCustomerByCpf(db: StoreDb, cpf: string): Customer | undefined {
  return db.prepare('SELECT * FROM customers WHERE cpf = ?').get(cpf) as Customer | undefined;
}

export function findCustomerById(db: StoreDb, id: number): Customer | undefined {
  return db.prepare('SELECT * FROM customers WHERE id = ?').get(id) as Customer | undefined;
}

interface OrderRow extends Omit<Order, 'items'> {
  items_json: string;
}

export function findCustomerWithOrders(db: StoreDb, cpf: string): CustomerWithOrders | undefined {
  const customer = findCustomerByCpf(db, cpf);
  if (!customer) return undefined;
  const rows = db
    .prepare(
      `SELECT id, customer_id, created_at, status, total_cents, items_json, shipping_eta
       FROM orders WHERE customer_id = ? ORDER BY created_at DESC`,
    )
    .all(customer.id) as OrderRow[];
  const orders = rows.map(({ items_json, ...o }) => ({ ...o, items: JSON.parse(items_json) }));
  return { ...customer, orders };
}
