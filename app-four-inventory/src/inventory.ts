// Inventory: a third domain service, written for app-four-inventory
// only. It shares nothing with the task or notes domains — no types,
// no rules, no code. What it reuses is the skeleton's infrastructure:
// the JSON store, the error types, and (in main.ts) config, logging
// and the CLI transport. That is the reuse claim the skeleton makes,
// now exercised by three unrelated domains: a new domain stands up
// on the core without the core changing. Validation lives here,
// never in the transport.
//
// The domain rule that matters: stock can never go negative. An
// adjustment that would take a quantity below zero is rejected
// inside the store's locked read-modify-write, so two processes
// selling the last unit at the same moment cannot both succeed —
// the second one re-reads the committed quantity and fails.

import { randomUUID } from "node:crypto";
import { NotFoundError, ValidationError } from "../../skeleton-core/src/index.js";
import type { JsonStore } from "../../skeleton-core/src/index.js";

export interface StockItem {
  id: string;
  sku: string;
  name: string;
  quantity: number;
  createdAt: string;
  updatedAt: string;
}

const MAX_NAME = 120;
const MAX_QUANTITY = 1_000_000;
const SKU_PATTERN = /^[A-Z0-9][A-Z0-9-]{1,19}$/;

function cleanSku(raw: unknown): string {
  if (typeof raw !== "string") throw new ValidationError("sku must be a string");
  const sku = raw.trim().toUpperCase();
  if (!SKU_PATTERN.test(sku)) {
    throw new ValidationError(
      `sku "${raw}" must be 2–20 characters of uppercase letters, digits and hyphens, starting with a letter or digit`,
    );
  }
  return sku;
}

function cleanName(raw: unknown): string {
  if (typeof raw !== "string") throw new ValidationError("name must be a string");
  const name = raw.trim();
  if (name.length === 0) throw new ValidationError("name must not be empty");
  if (name.length > MAX_NAME) {
    throw new ValidationError(`name must be at most ${MAX_NAME} characters`);
  }
  return name;
}

function cleanQuantity(raw: unknown, what: string): number {
  if (typeof raw !== "number" || !Number.isInteger(raw)) {
    throw new ValidationError(`${what} must be a whole number`);
  }
  return raw;
}

export class InventoryService {
  constructor(private readonly store: JsonStore<StockItem>) {}

  async add(input: { sku?: unknown; name?: unknown; quantity?: unknown }): Promise<StockItem> {
    if (input === null || typeof input !== "object") {
      throw new ValidationError("item input must be an object");
    }
    const sku = cleanSku(input.sku);
    const name = cleanName(input.name);
    const quantity = input.quantity === undefined ? 0 : cleanQuantity(input.quantity, "quantity");
    if (quantity < 0 || quantity > MAX_QUANTITY) {
      throw new ValidationError(`quantity must be between 0 and ${MAX_QUANTITY}`);
    }
    const now = new Date().toISOString();
    const item: StockItem = { id: randomUUID(), sku, name, quantity, createdAt: now, updatedAt: now };
    await this.store.mutate((current) => {
      if (current.some((i) => i.sku === sku)) {
        throw new ValidationError(`sku ${sku} already exists — adjust its quantity instead`);
      }
      return [...current, item];
    });
    return item;
  }

  async list(): Promise<StockItem[]> {
    return [...(await this.store.all())];
  }

  async get(id: string): Promise<StockItem> {
    const item = (await this.store.all()).find((i) => i.id === id);
    if (!item) throw new NotFoundError(`item ${id}`);
    return item;
  }

  /** Move stock by a signed whole-number delta; never below zero. */
  async adjust(id: string, delta: unknown): Promise<StockItem> {
    const change = cleanQuantity(delta, "adjustment");
    if (change === 0) throw new ValidationError("adjustment must not be zero");
    let updated: StockItem | undefined;
    await this.store.mutate((current) => {
      const existing = current.find((i) => i.id === id);
      if (!existing) throw new NotFoundError(`item ${id}`);
      const next = existing.quantity + change;
      if (next < 0) {
        throw new ValidationError(
          `cannot take ${-change} from ${existing.sku}: only ${existing.quantity} in stock`,
        );
      }
      if (next > MAX_QUANTITY) {
        throw new ValidationError(`quantity for ${existing.sku} would exceed ${MAX_QUANTITY}`);
      }
      updated = { ...existing, quantity: next, updatedAt: new Date().toISOString() };
      return current.map((i) => (i.id === id ? (updated as StockItem) : i));
    });
    return updated as StockItem;
  }

  async remove(id: string): Promise<StockItem> {
    let removed: StockItem | undefined;
    await this.store.mutate((current) => {
      const existing = current.find((i) => i.id === id);
      if (!existing) throw new NotFoundError(`item ${id}`);
      removed = existing;
      return current.filter((i) => i.id !== id);
    });
    return removed as StockItem;
  }
}
