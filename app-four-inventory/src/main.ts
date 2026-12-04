// app-four-inventory — proof application 4: a stock CLI, a THIRD
// domain (after tasks and notes), built on the same skeleton-core
// infrastructure (store, config, logging, errors, CLI transport)
// with zero changes to the core and zero reuse of the other domains.
// Its data lives in its own file: INVENTORY_FILE, or inventory.json
// beside the configured STORE_FILE.

import { dirname, join } from "node:path";
import {
  Cli,
  JsonStore,
  ValidationError,
  createLogger,
  loadConfig,
  type AppConfig,
  type CliContext,
} from "../../skeleton-core/src/index.js";
import { InventoryService, type StockItem } from "./inventory.js";

// The CLI binds no port, so PORT is not validated (requirePort: false).
let config: AppConfig;
try {
  config = loadConfig(process.env, { requirePort: false });
} catch (err) {
  console.error(`Error: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(2);
}
const log = createLogger(config.logLevel);
const stockPath = process.env.INVENTORY_FILE ?? join(dirname(config.storePath), "inventory.json");
const stock = new InventoryService(new JsonStore<StockItem>(stockPath));

function print(item: StockItem, json: boolean): void {
  if (json) {
    console.log(JSON.stringify(item, null, 2));
  } else {
    console.log(`${item.id.slice(0, 8)}  ${item.sku}  ${item.name}  ×${item.quantity}`);
  }
}

function onlyArg(ctx: CliContext, what: string): string {
  const value = ctx.args[0];
  if (value === undefined) throw new ValidationError(`missing ${what} — see "help"`);
  if (ctx.args.length > 1) {
    throw new ValidationError(`unexpected extra arguments: ${ctx.args.slice(1).join(" ")}`);
  }
  return value;
}

/** Same id rule as the other CLIs: a full UUID or the printed 8-char prefix. */
async function resolveId(prefix: string): Promise<string> {
  if (prefix.length !== 8 && prefix.length !== 36) {
    throw new ValidationError(
      `id must be a full UUID or the 8-character prefix shown by "list", got "${prefix}"`,
    );
  }
  const all = await stock.list();
  const matches = all.filter((i) => i.id.startsWith(prefix));
  if (matches.length === 1) return (matches[0] as StockItem).id;
  if (matches.length > 1) {
    throw new ValidationError(
      `id prefix "${prefix}" is ambiguous — it matches ${matches.map((i) => i.id).join(", ")}; use a full id`,
    );
  }
  return prefix; // let the service raise its own NotFoundError
}

function qtyFlag(ctx: CliContext): number | undefined {
  if (!("qty" in ctx.flags)) return undefined;
  const value = ctx.flags.qty;
  if (typeof value !== "string" || !/^-?\d+$/.test(value)) {
    throw new ValidationError("--qty requires a whole number, e.g. --qty 12");
  }
  return Number(value);
}

const cli = new Cli("stock")
  .command("add", "add <sku> <name...> [--qty n] [--json]", async (ctx) => {
    if (ctx.args.length < 2) throw new ValidationError(`missing sku or name — see "help"`);
    const [sku, ...nameWords] = ctx.args as [string, ...string[]];
    const item = await stock.add({ sku, name: nameWords.join(" "), quantity: qtyFlag(ctx) });
    print(item, ctx.flags.json === true);
    log.debug("item created", { id: item.id });
  })
  .command("list", "list [--json]", async (ctx) => {
    const all = await stock.list();
    if (ctx.flags.json === true) {
      console.log(JSON.stringify(all, null, 2));
    } else if (all.length === 0) {
      console.log("No stock items.");
    } else {
      for (const item of all) print(item, false);
    }
  })
  .command("get", "get <id> [--json]", async (ctx) => {
    print(await stock.get(await resolveId(onlyArg(ctx, "id"))), ctx.flags.json === true);
  })
  .command("adjust", "adjust <id> <delta> [--json] — delta is signed, e.g. -1 sells one", async (ctx) => {
    if (ctx.args.length !== 2) {
      throw new ValidationError(`adjust needs an id and a delta — see "help"`);
    }
    const [idArg, deltaArg] = ctx.args as [string, string];
    if (!/^-?\d+$/.test(deltaArg)) {
      throw new ValidationError(`delta must be a whole number, got "${deltaArg}"`);
    }
    const item = await stock.adjust(await resolveId(idArg), Number(deltaArg));
    print(item, ctx.flags.json === true);
  })
  .command("remove", "remove <id> [--json]", async (ctx) => {
    const item = await stock.remove(await resolveId(onlyArg(ctx, "id")));
    if (ctx.flags.json === true) print(item, true);
    else console.log(`Removed: ${item.id.slice(0, 8)}  ${item.sku}  ${item.name}`);
  });

process.exitCode = await cli.run(process.argv.slice(2));
