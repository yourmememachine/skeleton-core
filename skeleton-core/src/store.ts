// Store: a tiny JSON-file store. One file, one array of records.
// Writes are atomic (write to a temp file, then rename) so a process
// crash mid-write can never corrupt the data file, and every write runs
// under an exclusive lockfile so two processes sharing the file (the
// API and the CLI) serialise instead of losing each other's updates.
// The lockfile carries an ownership token, and the holder keeps the
// lock file OPEN for the whole hold, so ownership is provable two
// independent ways: the token written inside it, and the identity
// (inode) of the very file the holder created, read back through the
// open handle. A write commits only after re-checking both — if the
// lock file was removed or replaced externally mid-hold, the write
// aborts instead of landing on top of another writer's work.
// Release never deletes by pathname. The holder renames the lock
// file aside first — a rename moves exactly the file sitting at the
// path in that instant, and no successor's lock can be sitting there
// while the holder's own file still is — then confirms the moved
// file's inode is the one it created, and only then removes it. A
// successor's lock, which can only exist at the path once the
// holder's file is gone, is therefore never the file that gets
// removed. The store never steals a lock either, however old it
// looks. A waiter whose budget runs out fails with an error that
// explains how to recover a genuinely abandoned lock by hand.
// Read-modify-write goes through mutate(): inside the lock the file's
// stamp is re-checked and the contents reloaded if another process
// rewrote them, so a change computed from stale in-memory records can
// never clobber the other writer's newer ones. Reads are cached, keyed
// on the file's stamp — inode, change time, modification time and
// size. Every write lands by rename, so a rewrite always arrives with
// a new inode; and change time cannot be set from user space, so a
// rewrite that forces the modification time back and keeps the size
// identical still shows up in the stamp. That is what lets two
// skeleton apps share one data file with no integration code.
//
// Two contracts callers must know:
// - Snapshots, not references. Every array that crosses the store's
//   boundary — out of all()/mutate(), into save() — is a deep copy, so
//   mutating a returned array (or one you just saved) can never corrupt
//   the cache or bypass another layer's validation.
// - Short holds. The lock is held only for one read-modify-write of a
//   small file (milliseconds). A mutate() callback must not do slow
//   work, and must never call save()/clear()/mutate() on the same
//   store — nested writes are rejected immediately instead of
//   deadlocking against the store's own lockfile.
// - Locks are never stolen. A lock left behind by a crashed writer
//   blocks other writers until their wait budget expires; they then
//   fail with an error naming the lock file. Deleting that file by
//   hand — after checking no writer is actually running — is the
//   recovery path. If a lock file is removed or replaced externally
//   while a write holds it, that write aborts before committing;
//   retry the operation, never ignore the abort.
// Deliberately boring beyond that: swap this one module when a real
// database shows up.

import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";
import { mkdir, open, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import type { FileHandle } from "node:fs/promises";
import { dirname } from "node:path";

/**
 * Default for how long a writer waits for the lock before giving
 * up. A time budget, not an attempt count: under a burst of queued
 * writers each hold is short, so what a waiter needs is patience
 * proportional to the queue, and a fixed attempt count starves
 * exactly then.
 */
const LOCK_WAIT_MS = 8_000;
/** Backoff between lock attempts: 20–50 ms, jittered. */
const LOCK_RETRY_MIN_MS = 20;
const LOCK_RETRY_SPREAD_MS = 30;

const delay = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

interface FileStamp {
  ino: number;
  ctimeMs: number;
  mtimeMs: number;
  size: number;
}

/**
 * A held lock: the ownership token written into the lock file, the
 * inode of the file this holder created, and the handle that keeps
 * that file open for the whole hold. Identity is the pair (inode,
 * token): an external replacement either lands on a different inode
 * (a fresh file at the same path) or keeps the inode and changes the
 * token (an in-place rewrite) — checking both catches each.
 */
interface HeldLock {
  token: string;
  ino: number;
  handle: FileHandle;
}

export class JsonStore<T> {
  private records: T[] | null = null;
  private loadedStamp: FileStamp | null = null;
  /**
   * Marks the async context of a mutate() callback. A write entered
   * while this is set is a NESTED write (the callback calling back
   * into its own store) and is rejected; concurrent writes from
   * independent callers carry no mark and simply serialise on the
   * lockfile, as they should.
   */
  private readonly writeContext = new AsyncLocalStorage<boolean>();
  /** The lock this instance currently holds, if any. */
  private heldLock: HeldLock | null = null;

  /**
   * @param lockWaitMs How long a write waits for the lock before
   * failing. The default suits real use; tests pass a short budget
   * so lock-contention cases stay fast.
   */
  constructor(
    private readonly filePath: string,
    private readonly lockWaitMs: number = LOCK_WAIT_MS,
  ) {}

  /** Load from disk; reloads if the file changed since the last load. */
  async all(): Promise<T[]> {
    const stamp = await this.stamp();
    if (this.records !== null && sameStamp(stamp, this.loadedStamp)) {
      return structuredClone(this.records);
    }
    let loaded: T[];
    try {
      const raw = await readFile(this.filePath, "utf8");
      let parsed: unknown;
      try {
        parsed = JSON.parse(raw);
      } catch (err) {
        throw new Error(
          `Store file ${this.filePath} does not contain valid JSON: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
      if (!Array.isArray(parsed)) {
        throw new Error(`Store file ${this.filePath} does not contain a JSON array`);
      }
      loaded = parsed as T[];
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") {
        loaded = [];
      } else {
        throw err;
      }
    }
    this.records = loaded;
    this.loadedStamp = stamp;
    return structuredClone(loaded);
  }

  /** Replace the whole contents and persist atomically, under the lock. */
  async save(records: T[]): Promise<void> {
    // Snapshot before the first await: the caller may mutate its
    // array the moment save() returns a promise, while lock
    // acquisition is still waiting — the snapshot is the contract.
    const snapshot = structuredClone(records);
    await this.withLock(() => this.writeAll(snapshot));
  }

  /** Empty the store and persist the empty array, under the lock. */
  async clear(): Promise<void> {
    await this.withLock(() => this.writeAll([]));
  }

  /**
   * Read-modify-write as one locked step. The current contents come
   * from all() *inside* the lock, whose stamp check reloads the file
   * if it changed since this instance last loaded it — so `update`
   * merges onto the freshest data instead of overwriting a concurrent
   * writer's records. Returns the persisted contents.
   */
  async mutate(update: (current: T[]) => T[] | Promise<T[]>): Promise<T[]> {
    return this.withLock(async () => {
      const current = await this.all();
      const next = await this.writeContext.run(true, () => update(current));
      await this.writeAll(next);
      return next;
    });
  }

  /** The atomic write itself: private temp file, then rename over the target. */
  private async writeAll(records: T[]): Promise<void> {
    // Never persist a caller-owned reference, and never share a temp
    // path: each write stages into a temp file only it can name, so
    // an aborted write cleans up after itself and can never touch
    // another writer's staging file.
    const snapshot = structuredClone(records);
    const tmp = `${this.filePath}.${randomUUID()}.tmp`;
    try {
      await writeFile(tmp, JSON.stringify(snapshot, null, 2) + "\n", { encoding: "utf8", flag: "wx" });
      const tmpStat = await stat(tmp);
      // Commit only while the lock is still ours — proven by identity,
      // not by content alone: the file at the lock path must be the
      // very file this hold created (same inode as the open handle)
      // AND still carry our token. If the lock file was removed or
      // replaced externally mid-hold, landing this rename could
      // clobber another writer's work — abort instead and let the
      // caller retry the whole operation.
      const lockPath = `${this.filePath}.lock`;
      let stillOurs = false;
      if (this.heldLock !== null) {
        try {
          const atPath = await stat(lockPath);
          const token = (await readFile(lockPath, "utf8")).trim();
          stillOurs = atPath.ino === this.heldLock.ino && token === this.heldLock.token;
        } catch {
          stillOurs = false;
        }
      }
      if (!stillOurs) {
        throw new Error(
          `JsonStore: store lock ${lockPath} was lost during the write (the lock file was removed or replaced while the write was in flight) — the write was aborted rather than risk clobbering a concurrent writer; retry the operation`,
        );
      }
      await rename(tmp, this.filePath);
      this.records = structuredClone(snapshot);
      // Adopt the stamp of the file now at the target path — but only
      // when it is provably the file we just renamed there (same
      // inode). A foreign write landing after our rename has a
      // different stamp, so the cache can never adopt a foreign write's
      // stamp for our own contents; in that case force a reload.
      try {
        const landed = await stat(this.filePath);
        this.loadedStamp =
          landed.ino === tmpStat.ino
            ? { ino: landed.ino, ctimeMs: landed.ctimeMs, mtimeMs: landed.mtimeMs, size: landed.size }
            : null;
      } catch {
        this.loadedStamp = null;
      }
    } finally {
      // After a successful rename the temp path no longer exists;
      // after an abort it is ours alone to remove.
      await rm(tmp, { force: true }).catch(() => undefined);
    }
  }

  private async withLock<R>(fn: () => Promise<R>): Promise<R> {
    if (this.writeContext.getStore() === true) {
      throw new Error(
        "JsonStore: nested write — save/clear/mutate cannot be called from inside a mutate callback",
      );
    }
    await mkdir(dirname(this.filePath), { recursive: true });
    const held = await this.acquireLock();
    this.heldLock = held;
    try {
      return await fn();
    } finally {
      this.heldLock = null;
      await this.releaseLock(held);
    }
  }

  /**
   * Take the lockfile by creating it exclusively ("wx" fails if it
   * already exists) and KEEPING IT OPEN: the returned handle pins
   * the created file's identity for the whole hold. The ownership
   * token is written through the handle. Retries with a small
   * jittered backoff until the wait budget runs out. An existing
   * lock is never removed or renamed by a waiter, however old it
   * looks: stealing one can always take a successor's live lock
   * instead. Returns the held lock.
   */
  private async acquireLock(): Promise<HeldLock> {
    const lockPath = `${this.filePath}.lock`;
    const token = `${process.pid}:${Date.now()}:${randomUUID()}`;
    const deadline = Date.now() + this.lockWaitMs;
    for (;;) {
      try {
        const handle = await open(lockPath, "wx");
        try {
          await handle.writeFile(`${token}\n`, "utf8");
          const st = await handle.stat();
          return { token, ino: st.ino, handle };
        } catch (err) {
          await handle.close().catch(() => undefined);
          await rm(lockPath, { force: true }).catch(() => undefined);
          throw err;
        }
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code !== "EEXIST") throw err;
      }
      if (Date.now() >= deadline) break;
      await delay(LOCK_RETRY_MIN_MS + Math.random() * LOCK_RETRY_SPREAD_MS);
    }
    throw new Error(
      `Could not acquire store lock ${lockPath} after ${this.lockWaitMs / 1000}s of waiting — another process holds it, or a crashed process left it behind. The store never removes a lock it does not own; if no writer is running, delete the lock file and retry`,
    );
  }

  /**
   * Release the lock — without ever deleting a successor's file.
   * The file at the lock path must first prove it is ours (same
   * inode as the file this hold created, same token inside). It is
   * then renamed aside under a name only this hold can pick: the
   * rename moves exactly the file at the path in that instant, and
   * while our file was there no successor could have created theirs
   * at the same path, so the moved file can only be ours — its
   * inode is re-checked after the move anyway, and only then is it
   * removed. If the proof fails at any step (our lock was removed
   * or replaced mid-hold), whatever sits at the path now belongs to
   * someone else and is left strictly alone. The handle is closed
   * in all cases.
   */
  private async releaseLock(held: HeldLock): Promise<void> {
    const lockPath = `${this.filePath}.lock`;
    try {
      const atPath = await stat(lockPath).catch(() => null);
      if (atPath === null || atPath.ino !== held.ino) return;
      const token = (await readFile(lockPath, "utf8")).trim();
      if (token !== held.token) return;
      const aside = `${lockPath}.releasing-${held.token}`;
      await rename(lockPath, aside);
      const moved = await stat(aside).catch(() => null);
      if (moved !== null && moved.ino === held.ino) {
        await rm(aside, { force: true });
      }
      // If the moved file is somehow not ours, it stays under its
      // releasing name — visible, inert, and never silently deleted.
    } catch {
      // Lock already gone or unreadable — nothing of ours to remove.
    } finally {
      await held.handle.close().catch(() => undefined);
    }
  }

  private async stamp(): Promise<FileStamp | null> {
    try {
      const s = await stat(this.filePath);
      return { ino: s.ino, ctimeMs: s.ctimeMs, mtimeMs: s.mtimeMs, size: s.size };
    } catch {
      return null;
    }
  }
}

function sameStamp(a: FileStamp | null, b: FileStamp | null): boolean {
  if (a === null || b === null) return a === b;
  return a.ino === b.ino && a.ctimeMs === b.ctimeMs && a.mtimeMs === b.mtimeMs && a.size === b.size;
}
