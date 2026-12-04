import assert from "node:assert/strict";
import { mkdtemp, readFile, stat, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { JsonStore } from "../src/index.js";

async function tempStore(): Promise<{ store: JsonStore<{ id: number }>; file: string }> {
  const dir = await mkdtemp(join(tmpdir(), "skeleton-store-"));
  const file = join(dir, "nested", "records.json");
  return { store: new JsonStore<{ id: number }>(file), file };
}

test("missing file reads as empty", async () => {
  const { store } = await tempStore();
  assert.deepEqual(await store.all(), []);
});

test("save persists and a fresh store reads it back", async () => {
  const { store, file } = await tempStore();
  await store.save([{ id: 1 }, { id: 2 }]);
  const raw = JSON.parse(await readFile(file, "utf8")) as unknown;
  assert.deepEqual(raw, [{ id: 1 }, { id: 2 }]);
  const fresh = new JsonStore<{ id: number }>(file);
  assert.deepEqual(await fresh.all(), [{ id: 1 }, { id: 2 }]);
});

test("an external rewrite is picked up on the next read (mtime reload)", async () => {
  const { store, file } = await tempStore();
  await store.save([{ id: 1 }]);
  assert.deepEqual(await store.all(), [{ id: 1 }]);
  // Simulate another process (the CLI) rewriting the shared file.
  await new Promise((resolve) => setTimeout(resolve, 10));
  await writeFile(file, JSON.stringify([{ id: 1 }, { id: 2 }]), "utf8");
  assert.deepEqual(await store.all(), [{ id: 1 }, { id: 2 }]);
});

test("a non-array store file is a hard error, not silent data loss", async () => {
  const { store, file } = await tempStore();
  const { mkdir } = await import("node:fs/promises");
  await mkdir(join(file, ".."), { recursive: true });
  await writeFile(file, JSON.stringify({ nope: true }), "utf8");
  await assert.rejects(() => store.all(), /does not contain a JSON array/);
});

test("the lock serialises two instances writing one file", async () => {
  const { store: a, file } = await tempStore();
  const b = new JsonStore<{ id: number }>(file);
  const order: string[] = [];
  const slow = a.mutate(async (all) => {
    await new Promise((resolve) => setTimeout(resolve, 150));
    order.push("a");
    return [...all, { id: 1 }];
  });
  // Give A a head start so it is holding the lock when B asks for it.
  await new Promise((resolve) => setTimeout(resolve, 30));
  const fast = b.save([{ id: 2 }]).then(() => {
    order.push("b");
  });
  await Promise.all([slow, fast]);
  assert.deepEqual(order, ["a", "b"]);
});

test("an old lock file is never stolen — the writer fails and the lock is left untouched", async () => {
  const { file } = await tempStore();
  const { mkdir } = await import("node:fs/promises");
  await mkdir(dirname(file), { recursive: true });
  const lock = `${file}.lock`;
  await writeFile(lock, "999999:0:crashed-owner\n", "utf8");
  const longAgo = new Date(Date.now() - 60_000); // far older than any live hold
  await utimes(lock, longAgo, longAgo);
  // A short wait budget keeps the test fast; the policy is the same:
  // age alone never authorises taking another process's lock.
  const store = new JsonStore<{ id: number }>(file, 300);
  await assert.rejects(() => store.save([{ id: 7 }]), /Could not acquire store lock/);
  // The foreign lock is exactly as it was left — never renamed or removed.
  assert.equal((await readFile(lock, "utf8")).trim(), "999999:0:crashed-owner");
  await assert.rejects(() => stat(file), /ENOENT/); // and nothing was written
});

test("a lock taken over mid-hold aborts the write and leaves the new owner's lock untouched", async () => {
  const { store, file } = await tempStore();
  await store.save([{ id: 1 }]);
  const lock = `${file}.lock`;
  const foreign = "424242:0:foreign-owner-token";
  await assert.rejects(
    () =>
      store.mutate(async (all) => {
        // Mid-hold, an external actor replaces our lock file — same
        // path, different ownership token (e.g. an operator clearing
        // what they believed was a dead lock).
        await writeFile(lock, `${foreign}\n`, "utf8");
        return [...all, { id: 2 }];
      }),
    /store lock .* was lost during the write/,
  );
  // The aborted write never landed: the file still holds the old data.
  assert.deepEqual(JSON.parse(await readFile(file, "utf8")) as unknown, [{ id: 1 }]);
  // And our release left the peer's live lock untouched.
  assert.equal((await readFile(lock, "utf8")).trim(), foreign);
});

test("a successor lock created after an external removal survives the first holder's release", async () => {
  const { store, file } = await tempStore();
  await store.save([{ id: 1 }]);
  const lock = `${file}.lock`;
  const { readdir, rm } = await import("node:fs/promises");
  const successor = "31337:0:successor-owner-token";
  await assert.rejects(
    () =>
      store.mutate(async (all) => {
        // An operator removes what they believe is a dead lock, and a
        // successor process immediately takes the path with its own
        // lock file — a DIFFERENT file (new inode), not a rewrite of
        // ours. Our write must abort, and our release must leave the
        // successor's lock exactly as it stands.
        await rm(lock, { force: true });
        await writeFile(lock, `${successor}\n`, { flag: "wx" });
        return [...all, { id: 2 }];
      }),
    /store lock .* was lost during the write/,
  );
  assert.deepEqual(JSON.parse(await readFile(file, "utf8")) as unknown, [{ id: 1 }]);
  assert.equal((await readFile(lock, "utf8")).trim(), successor);
  // And no releasing graveyard files were left behind either.
  const names = await readdir(dirname(file));
  assert.deepEqual(names.filter((n) => n.includes("releasing")), []);
});

test("a clean release leaves no lock or graveyard files behind", async () => {
  const { store, file } = await tempStore();
  const { readdir } = await import("node:fs/promises");
  await store.save([{ id: 1 }]);
  await store.mutate((all) => [...all, { id: 2 }]);
  const names = await readdir(dirname(file));
  assert.deepEqual(names.filter((n) => n.includes(".lock")), []);
  assert.deepEqual(JSON.parse(await readFile(file, "utf8")) as unknown, [{ id: 1 }, { id: 2 }]);
});

test("a foreign rewrite with identical size and forced identical mtime is still detected", async () => {
  const { store, file } = await tempStore();
  await store.save([{ id: 1 }]);
  // Pin the file's mtime to a whole-millisecond instant BEFORE the
  // first read caches the stamp, so the forced value below reproduces
  // the cached mtime exactly (utimes cannot carry sub-ms fractions).
  const pinned = new Date(1_700_000_000_000);
  await utimes(file, pinned, pinned);
  assert.deepEqual(await store.all(), [{ id: 1 }]); // cache the stamp
  const before = await stat(file);
  assert.equal(before.mtimeMs, 1_700_000_000_000);
  // Another process rewrites the file in place with different records
  // of exactly the same byte length, then forces the modification
  // time back to the pinned instant. Size and mtime now match the
  // cached stamp exactly — but change time cannot be set from user
  // space, so the next read must still notice and reload.
  const replacement = JSON.stringify([{ id: 9 }], null, 2) + "\n";
  assert.equal(replacement.length, (JSON.stringify([{ id: 1 }], null, 2) + "\n").length);
  await writeFile(file, replacement, "utf8");
  await utimes(file, pinned, pinned);
  const after = await stat(file);
  assert.equal(after.size, before.size);
  assert.equal(after.mtimeMs, before.mtimeMs);
  assert.deepEqual(await store.all(), [{ id: 9 }]);
});

test("sustained interleaved appends from two instances lose no records", async () => {
  const { file } = await tempStore();
  const a = new JsonStore<{ id: number }>(file);
  const b = new JsonStore<{ id: number }>(file);
  const appends: Array<Promise<unknown>> = [];
  for (let i = 0; i < 30; i++) {
    appends.push(a.mutate((all) => [...all, { id: i }]));
    appends.push(b.mutate((all) => [...all, { id: 1000 + i }]));
  }
  await Promise.all(appends);
  const final = await new JsonStore<{ id: number }>(file).all();
  assert.equal(final.length, 60);
  assert.equal(new Set(final.map((r) => r.id)).size, 60);
});

test("clear empties the store and persists the empty array", async () => {
  const { store, file } = await tempStore();
  await store.save([{ id: 1 }, { id: 2 }]);
  await store.clear();
  assert.deepEqual(await store.all(), []);
  assert.deepEqual(JSON.parse(await readFile(file, "utf8")) as unknown, []);
  assert.deepEqual(await new JsonStore<{ id: number }>(file).all(), []);
});

test("concurrent appends from two instances lose no records", async () => {
  const { file } = await tempStore();
  const a = new JsonStore<{ id: number }>(file);
  const b = new JsonStore<{ id: number }>(file);
  const appends: Array<Promise<unknown>> = [];
  for (let i = 0; i < 10; i++) {
    appends.push(a.mutate((all) => [...all, { id: i }]));
    appends.push(b.mutate((all) => [...all, { id: 100 + i }]));
  }
  await Promise.all(appends);
  const final = await new JsonStore<{ id: number }>(file).all();
  assert.equal(final.length, 20);
  assert.equal(new Set(final.map((r) => r.id)).size, 20);
});

test("returned arrays are snapshots — mutating them cannot corrupt the store", async () => {
  const { store, file } = await tempStore();
  await store.save([{ id: 1 }]);
  // Mutating what all() returned (array AND element) changes nothing.
  const read = await store.all();
  read.push({ id: 99 });
  (read[0] as { id: number }).id = 42;
  assert.deepEqual(await store.all(), [{ id: 1 }]);
  // Mutating an array after handing it to save() changes nothing.
  const ext = [{ id: 5 }];
  await store.save(ext);
  ext.push({ id: 6 });
  (ext[0] as { id: number }).id = 55;
  assert.deepEqual(await store.all(), [{ id: 5 }]);
  assert.deepEqual(JSON.parse(await readFile(file, "utf8")) as unknown, [{ id: 5 }]);
});

test("save snapshots its input before the lock wait, not after", async () => {
  const { store, file } = await tempStore();
  const input = [{ id: 1 }];
  // save() must capture the array before its first await: anything
  // the caller does to the array after invoking save() — even before
  // the returned promise settles — must never reach the file.
  const pending = store.save(input);
  (input[0] as { id: number }).id = 999;
  input.push({ id: 2 });
  await pending;
  assert.deepEqual(JSON.parse(await readFile(file, "utf8")) as unknown, [{ id: 1 }]);
  assert.deepEqual(await store.all(), [{ id: 1 }]);
});

test("a mutate callback that mutates its input then throws poisons nothing", async () => {
  const { store, file } = await tempStore();
  await store.save([{ id: 1 }]);
  await assert.rejects(
    () =>
      store.mutate((current) => {
        current.push({ id: 777 });
        throw new Error("callback failed");
      }),
    /callback failed/,
  );
  assert.deepEqual(await store.all(), [{ id: 1 }]);
  // And the next successful write does not persist the phantom record.
  await store.mutate((all) => [...all, { id: 2 }]);
  assert.deepEqual(JSON.parse(await readFile(file, "utf8")) as unknown, [{ id: 1 }, { id: 2 }]);
});

test("a corrupt or empty store file is a clear error naming the file", async () => {
  const { mkdir } = await import("node:fs/promises");
  const bad = await tempStore();
  await mkdir(dirname(bad.file), { recursive: true });
  await writeFile(bad.file, "{not json", "utf8");
  await assert.rejects(() => bad.store.all(), /does not contain valid JSON/);
  const empty = await tempStore();
  await mkdir(dirname(empty.file), { recursive: true });
  await writeFile(empty.file, "", "utf8");
  await assert.rejects(() => empty.store.all(), /does not contain valid JSON/);
});

test("a nested write inside a mutate callback is rejected at once", async () => {
  const { store } = await tempStore();
  await store.save([{ id: 1 }]);
  await assert.rejects(
    () =>
      store.mutate(async (all) => {
        await store.save([{ id: 2 }]);
        return all;
      }),
    /nested write/,
  );
  assert.deepEqual(await store.all(), [{ id: 1 }]);
});

test("a fresh foreign lock is waited out, then given up on — not broken", async () => {
  const { file } = await tempStore();
  const { mkdir } = await import("node:fs/promises");
  await mkdir(dirname(file), { recursive: true });
  const lock = `${file}.lock`;
  await writeFile(lock, "123456:0:live-owner\n", "utf8"); // fresh mtime: a live holder
  const store = new JsonStore<{ id: number }>(file, 300); // short budget; same policy
  await assert.rejects(() => store.save([{ id: 1 }]), /Could not acquire store lock/);
  // The live lock must still be there — locks are never broken by waiters.
  assert.equal((await readFile(lock, "utf8")).trim(), "123456:0:live-owner");
});
