// Integration tests for app-three-notes: the service directly, and
// the CLI as a real subprocess. The domain-independence proof is
// behavioural: notes run end-to-end on the core's store/config/CLI
// infrastructure while the notes module never imports the task
// domain — and a tasks file sitting beside the notes file is never
// touched by the notes app.

import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { JsonStore } from "../../skeleton-core/src/index.js";
import { NotesService, type Note } from "../src/notes.js";

const run = promisify(execFile);
const cliPath = fileURLToPath(new URL("../src/main.js", import.meta.url));

async function tempNotes(): Promise<{ service: NotesService; file: string }> {
  const dir = await mkdtemp(join(tmpdir(), "skeleton-notes-"));
  const file = join(dir, "notes.json");
  return { service: new NotesService(new JsonStore<Note>(file)), file };
}

test("notes service: create, list by tag, search, get, remove", async () => {
  const { service } = await tempNotes();
  const a = await service.create({ text: "Call the plumber about the sink", tags: ["Home", "urgent"] });
  const b = await service.create({ text: "Idea: a shelf for the hallway", tags: ["home"] });
  assert.deepEqual(a.tags, ["home", "urgent"]); // normalised + deduped
  assert.equal((await service.list()).length, 2);
  assert.equal((await service.list("home")).length, 2);
  assert.equal((await service.list("urgent")).length, 1);
  assert.equal((await service.search("PLUMBER")).length, 1);
  assert.equal((await service.get(b.id)).text, b.text);
  const removed = await service.remove(a.id);
  assert.equal(removed.id, a.id);
  assert.equal((await service.list()).length, 1);
  await assert.rejects(() => service.get(a.id), /not found/i);
});

test("notes service: validation rejects empty text, bad tags, oversize input", async () => {
  const { service } = await tempNotes();
  await assert.rejects(() => service.create({ text: "   " }), /must not be empty/);
  await assert.rejects(() => service.create({ text: "x".repeat(1001) }), /at most 1000/);
  await assert.rejects(() => service.create({ text: "ok", tags: ["has space"] }), /lowercase letters/);
  await assert.rejects(
    () => service.create({ text: "ok", tags: ["a", "b", "c", "d", "e", "f", "g", "h", "i"] }),
    /at most 8 tags/,
  );
  assert.equal((await service.list()).length, 0); // nothing partial persisted
});

test("notes CLI runs end-to-end as a subprocess on its own file", async () => {
  const dir = await mkdtemp(join(tmpdir(), "skeleton-notes-cli-"));
  const file = join(dir, "notes.json");
  const env = { ...process.env, NOTES_FILE: file, LOG_LEVEL: "error" };
  const add = await run(process.execPath, [cliPath, "add", "Water the plants", "--tags", "home"], { env });
  const prefix = (add.stdout.trim().split(/\s+/)[0] as string).slice(0, 8);
  assert.equal(prefix.length, 8);
  const list = await run(process.execPath, [cliPath, "list", "--json"], { env });
  const parsed = JSON.parse(list.stdout) as Note[];
  assert.equal(parsed.length, 1);
  assert.equal(parsed[0]?.text, "Water the plants");
  const search = await run(process.execPath, [cliPath, "search", "plants"], { env });
  assert.match(search.stdout, /Water the plants/);
  const remove = await run(process.execPath, [cliPath, "remove", prefix], { env });
  assert.match(remove.stdout, /Removed:/);
  const empty = await run(process.execPath, [cliPath, "list"], { env });
  assert.match(empty.stdout, /No notes\./);
});

test("the notes app never touches a neighbouring tasks file", async () => {
  const dir = await mkdtemp(join(tmpdir(), "skeleton-notes-isolation-"));
  const tasksFile = join(dir, "tasks.json");
  const tasksRaw = JSON.stringify([{ id: "t1", title: "do not touch", status: "todo" }]);
  await writeFile(tasksFile, tasksRaw, "utf8");
  const env = {
    ...process.env,
    STORE_FILE: tasksFile, // the core config points at the tasks file…
    NOTES_FILE: join(dir, "notes.json"), // …and the notes app still uses its own
    LOG_LEVEL: "error",
  };
  await run(process.execPath, [cliPath, "add", "separate domain, separate file"], { env });
  assert.equal(await readFile(tasksFile, "utf8"), tasksRaw); // byte-identical
  const notes = JSON.parse(await readFile(join(dir, "notes.json"), "utf8")) as Note[];
  assert.equal(notes.length, 1);
  assert.equal(notes[0]?.text, "separate domain, separate file");
});
