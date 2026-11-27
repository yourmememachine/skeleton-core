// Notes: a second domain service, written for app-three-notes only.
// It deliberately shares NOTHING with the task domain — no TaskService,
// no task types, no task rules. What it reuses is the skeleton's
// infrastructure: the JSON store, the error types, and (in main.ts)
// config, logging and the CLI transport. That is the reuse claim the
// skeleton makes: a new domain stands up on the core without the core
// changing. Validation lives here, never in the transport.

import { randomUUID } from "node:crypto";
import { NotFoundError, ValidationError } from "../../skeleton-core/src/index.js";
import type { JsonStore } from "../../skeleton-core/src/index.js";

export interface Note {
  id: string;
  text: string;
  tags: string[];
  createdAt: string;
  updatedAt: string;
}

const MAX_TEXT = 1_000;
const MAX_TAGS = 8;
const MAX_TAG_LENGTH = 24;

function cleanText(raw: unknown): string {
  if (typeof raw !== "string") throw new ValidationError("text must be a string");
  const text = raw.trim();
  if (text.length === 0) throw new ValidationError("text must not be empty");
  if (text.length > MAX_TEXT) {
    throw new ValidationError(`text must be at most ${MAX_TEXT} characters`);
  }
  return text;
}

function cleanTags(raw: unknown): string[] {
  if (raw === undefined) return [];
  if (!Array.isArray(raw)) throw new ValidationError("tags must be a list");
  const tags: string[] = [];
  for (const item of raw) {
    if (typeof item !== "string") throw new ValidationError("each tag must be a string");
    const tag = item.trim().toLowerCase();
    if (tag.length === 0) continue;
    if (tag.length > MAX_TAG_LENGTH) {
      throw new ValidationError(`tag "${tag}" must be at most ${MAX_TAG_LENGTH} characters`);
    }
    if (!/^[a-z0-9][a-z0-9-]*$/.test(tag)) {
      throw new ValidationError(`tag "${tag}" may use lowercase letters, digits and hyphens only`);
    }
    if (!tags.includes(tag)) tags.push(tag);
  }
  if (tags.length > MAX_TAGS) {
    throw new ValidationError(`a note may carry at most ${MAX_TAGS} tags`);
  }
  return tags;
}

export class NotesService {
  constructor(private readonly store: JsonStore<Note>) {}

  async create(input: { text?: unknown; tags?: unknown }): Promise<Note> {
    if (input === null || typeof input !== "object") {
      throw new ValidationError("note input must be an object");
    }
    const now = new Date().toISOString();
    const note: Note = {
      id: randomUUID(),
      text: cleanText(input.text),
      tags: cleanTags(input.tags),
      createdAt: now,
      updatedAt: now,
    };
    await this.store.mutate((current) => [...current, note]);
    return note;
  }

  async list(tag?: string): Promise<Note[]> {
    const all = await this.store.all();
    if (tag === undefined) return [...all];
    const wanted = tag.trim().toLowerCase();
    return all.filter((n) => n.tags.includes(wanted));
  }

  async search(words: string): Promise<Note[]> {
    const needle = words.trim().toLowerCase();
    if (needle.length === 0) throw new ValidationError("search text must not be empty");
    const all = await this.store.all();
    return all.filter((n) => n.text.toLowerCase().includes(needle));
  }

  async get(id: string): Promise<Note> {
    const all = await this.store.all();
    const note = all.find((n) => n.id === id);
    if (!note) throw new NotFoundError(`note ${id}`);
    return note;
  }

  async remove(id: string): Promise<Note> {
    let removed: Note | undefined;
    await this.store.mutate((all) => {
      const existing = all.find((n) => n.id === id);
      if (!existing) throw new NotFoundError(`note ${id}`);
      removed = existing;
      return all.filter((n) => n.id !== id);
    });
    return removed as Note;
  }
}
