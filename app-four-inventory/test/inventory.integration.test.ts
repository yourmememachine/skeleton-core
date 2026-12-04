// Integration tests for app-four-inventory: the service directly, and
// the CLI as a real subprocess. The domain-independence proof is
// behavioural: inventory runs end-to-end on the core's store/config/
// CLI infrastructure while the inventory module never imports the
// task or notes domains — and tasks/notes files sitting beside the
// inventory file are never touched by the inventory app.

import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { JsonStore } from "../../skeleton-core/src/index.js";
import { InventoryService, type StockItem } from "../src/inventory.js";

const run = promisify(execFile);
const cliPath = fileURLToPath(new URL("../src/main.js", import.meta.url));

async function tempStock(): Promise<{ service: InventoryService; file: string }> {
  const dir = await mkdtemp(join(tmpdir(), "skeleton-stock-"));
  const file = join(dir, "inventory.json");
  return { service: new InventoryService(new JsonStore<StockItem>(file)), file };
}

test("inventory service: add, list, adjust up and down, get, remove", async () => {
  const { service } = await tempStock();
  const a = await service.add({ sku: "wdg-001", name: "Blue widget", quantity: 10 });
  assert.equal(a.sku, "WDG-001"); // normalised to uppercase
  const b = await service.add({ sku: "GADGET-2", name: "Pocket gadget" });
  assert.equal(b.quantity, 0); // default
  assert.equal((await service.list()).length, 2);
  const sold = await service.adjust(a.id, -3);
  assert.equal(sold.quantity, 7);
  const restocked = await service.adjust(a.id, 5);
  assert.equal(restocked.quantity, 12);
  assert.equal((await service.get(b.id)).sku, "GADGET-2");
  const removed = await service.remove(b.id);
  assert.equal(removed.id, b.id);
  assert.equal((await service.list()).length, 1);
  await assert.rejects(() => service.get(b.id), /not found/i);
});

test("inventory service: stock can never go negative, and the failed sale changes nothing", async () => {
  const { service, file } = await tempStock();
  const a = await service.add({ sku: "RARE-1", name: "Rare part", quantity: 2 });
  await assert.rejects(() => service.adjust(a.id, -3), /only 2 in stock/);
  assert.equal((await service.get(a.id)).quantity, 2);
  assert.deepEqual(
    (JSON.parse(await readFile(file, "utf8")) as StockItem[]).map((i) => i.quantity),
    [2],
  );
  // Selling exactly what is there is fine.
  assert.equal((await service.adjust(a.id, -2)).quantity, 0);
});

test("inventory service: validation rejects bad skus, duplicate skus, fractional moves", async () => {
  const { service } = await tempStock();
  await assert.rejects(() => service.add({ sku: "has space", name: "x" }), /uppercase letters/);
  await assert.rejects(() => service.add({ sku: "OK-1", name: "   " }), /must not be empty/);
  await assert.rejects(() => service.add({ sku: "OK-1", name: "x", quantity: 1.5 }), /whole number/);
  await assert.rejects(() => service.add({ sku: "OK-1", name: "x", quantity: -1 }), /between 0/);
  await service.add({ sku: "OK-1", name: "Fine item", quantity: 1 });
  await assert.rejects(() => service.add({ sku: "ok-1", name: "Dupe" }), /already exists/);
  const item = (await service.list())[0] as StockItem;
  await assert.rejects(() => service.adjust(item.id, 0), /must not be zero/);
  await assert.rejects(() => service.adjust(item.id, 0.5), /whole number/);
  assert.equal((await service.list()).length, 1); // only the good add persisted
});

test("inventory CLI runs end-to-end as a subprocess on its own file", async () => {
  const dir = await mkdtemp(join(tmpdir(), "skeleton-stock-cli-"));
  const file = join(dir, "inventory.json");
  const env = { ...process.env, INVENTORY_FILE: file, LOG_LEVEL: "error" };
  const add = await run(process.execPath, [cliPath, "add", "bolt-m6", "M6 bolts, box", "--qty", "40"], { env });
  assert.match(add.stdout, /BOLT-M6/);
  const prefix = (add.stdout.trim().split(/\s+/)[0] as string);
  const adjust = await run(process.execPath, [cliPath, "adjust", prefix, "-15"], { env });
  assert.match(adjust.stdout, /×25/);
  const list = await run(process.execPath, [cliPath, "list", "--json"], { env });
  const items = JSON.parse(list.stdout) as StockItem[];
  assert.equal(items.length, 1);
  assert.equal(items[0]?.quantity, 25);
  await assert.rejects(
    () => run(process.execPath, [cliPath, "adjust", prefix, "-26"], { env }),
    /only 25 in stock/,
  );
});

test("the inventory app never touches the tasks or notes files beside its own", async () => {
  const dir = await mkdtemp(join(tmpdir(), "skeleton-stock-isolation-"));
  const stockFile = join(dir, "inventory.json");
  const tasksFile = join(dir, "tasks.json");
  const notesFile = join(dir, "notes.json");
  const tasksBefore = JSON.stringify([{ id: "t1", title: "leave me alone" }], null, 2) + "\n";
  const notesBefore = JSON.stringify([{ id: "n1", text: "leave me alone too" }], null, 2) + "\n";
  await writeFile(tasksFile, tasksBefore, "utf8");
  await writeFile(notesFile, notesBefore, "utf8");
  const service = new InventoryService(new JsonStore<StockItem>(stockFile));
  const item = await service.add({ sku: "ISO-1", name: "Isolated item", quantity: 3 });
  await service.adjust(item.id, -1);
  await service.remove(item.id);
  assert.equal(await readFile(tasksFile, "utf8"), tasksBefore);
  assert.equal(await readFile(notesFile, "utf8"), notesBefore);
});
