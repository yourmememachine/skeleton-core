// app-three-notes — proof application 3: a notes CLI, a DIFFERENT
// domain from tasks, built on the same skeleton-core infrastructure
// (store, config, logging, errors, CLI transport) with zero changes
// to the core and zero reuse of the task domain. Its data lives in
// its own file: NOTES_FILE, or notes.json beside the configured
// STORE_FILE.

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
import { NotesService, type Note } from "./notes.js";

// The CLI binds no port, so PORT is not validated (requirePort: false).
let config: AppConfig;
try {
  config = loadConfig(process.env, { requirePort: false });
} catch (err) {
  console.error(`Error: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(2);
}
const log = createLogger(config.logLevel);
const notesPath = process.env.NOTES_FILE ?? join(dirname(config.storePath), "notes.json");
const notes = new NotesService(new JsonStore<Note>(notesPath));

function print(note: Note, json: boolean): void {
  if (json) {
    console.log(JSON.stringify(note, null, 2));
  } else {
    const tags = note.tags.length > 0 ? `  [${note.tags.join(", ")}]` : "";
    console.log(`${note.id.slice(0, 8)}  ${note.text}${tags}`);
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

/** Same id rule as the task CLI: a full UUID or the printed 8-char prefix. */
async function resolveId(prefix: string): Promise<string> {
  if (prefix.length !== 8 && prefix.length !== 36) {
    throw new ValidationError(
      `id must be a full UUID or the 8-character prefix shown by "list", got "${prefix}"`,
    );
  }
  const all = await notes.list();
  const matches = all.filter((n) => n.id.startsWith(prefix));
  if (matches.length === 1) return (matches[0] as Note).id;
  if (matches.length > 1) {
    throw new ValidationError(
      `id prefix "${prefix}" is ambiguous — it matches ${matches.map((n) => n.id).join(", ")}; use a full id`,
    );
  }
  return prefix; // let the service raise its own NotFoundError
}

function tagsFlag(ctx: CliContext): string[] | undefined {
  if (!("tags" in ctx.flags)) return undefined;
  const value = ctx.flags.tags;
  if (typeof value !== "string") {
    throw new ValidationError("--tags requires a comma-separated value, e.g. --tags work,ideas");
  }
  return value.split(",");
}

const cli = new Cli("notes")
  .command("add", "add <text> [--tags a,b] [--json] — words join, quoting optional", async (ctx) => {
    if (ctx.args.length === 0) throw new ValidationError(`missing text — see "help"`);
    const note = await notes.create({ text: ctx.args.join(" "), tags: tagsFlag(ctx) });
    print(note, ctx.flags.json === true);
    log.debug("note created", { id: note.id });
  })
  .command("list", "list [--tag t] [--json]", async (ctx) => {
    let tag: string | undefined;
    if ("tag" in ctx.flags) {
      if (typeof ctx.flags.tag !== "string") throw new ValidationError("--tag requires a value");
      tag = ctx.flags.tag;
    }
    const all = await notes.list(tag);
    if (ctx.flags.json === true) {
      console.log(JSON.stringify(all, null, 2));
    } else if (all.length === 0) {
      console.log("No notes.");
    } else {
      for (const note of all) print(note, false);
    }
  })
  .command("get", "get <id> [--json]", async (ctx) => {
    print(await notes.get(await resolveId(onlyArg(ctx, "id"))), ctx.flags.json === true);
  })
  .command("search", "search <words> [--json] — case-insensitive substring over note text", async (ctx) => {
    if (ctx.args.length === 0) throw new ValidationError(`missing search text — see "help"`);
    const found = await notes.search(ctx.args.join(" "));
    if (ctx.flags.json === true) {
      console.log(JSON.stringify(found, null, 2));
    } else if (found.length === 0) {
      console.log("No matching notes.");
    } else {
      for (const note of found) print(note, false);
    }
  })
  .command("remove", "remove <id> [--json]", async (ctx) => {
    const note = await notes.remove(await resolveId(onlyArg(ctx, "id")));
    if (ctx.flags.json === true) print(note, true);
    else console.log(`Removed: ${note.id.slice(0, 8)}  ${note.text}`);
  });

process.exitCode = await cli.run(process.argv.slice(2));
