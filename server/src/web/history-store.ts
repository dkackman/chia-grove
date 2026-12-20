import { DatabaseSync } from "node:sqlite";
import { existsSync, mkdirSync, renameSync } from "node:fs";
import { dirname } from "node:path";
import type { GroveEvent } from "@grove/shared";
import { PROTOCOL_VERSION } from "@grove/shared";
import type { MediaEntry } from "./media-index.js";
import { log } from "../logger.js";

/**
 * The hub's event history on disk, so a restart or deploy keeps the last few
 * hours. Best effort throughout: opening never fails startup (a bad file is
 * moved aside), loading never throws, and a failed write is logged and
 * dropped — the live chain is served either way.
 */
/** The oldest wire protocol whose events are still valid today: v8 only added
 *  optional fields and a new event type to v7. */
const READABLE_SINCE = 7;

export class HistoryStore {
  private readonly db: DatabaseSync;
  private closed = false;
  private warned = new Set<string>();

  private constructor(
    path: string,
    private readonly capacity: number,
    private readonly protocol: number
  ) {
    if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
    this.db = new DatabaseSync(path);
    try {
      this.db.exec("PRAGMA journal_mode = WAL;");
      this.db.exec(`
        CREATE TABLE IF NOT EXISTS events (seq INTEGER PRIMARY KEY AUTOINCREMENT, json TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS media (launcher_id TEXT PRIMARY KEY, entry TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      `);
      // a file can open fine with damaged pages further in: find that now, so
      // it is moved aside instead of failing every load and write after
      const check = this.db.prepare("PRAGMA quick_check").all() as Array<Record<string, string>>;
      if (check.length !== 1 || Object.values(check[0] ?? {})[0] !== "ok") {
        throw new Error("history: database failed quick_check");
      }
      const row = this.db.prepare("SELECT value FROM meta WHERE key = 'protocol'").get() as
        { value: string } | undefined;
      const stored = row ? Number(row.value) : protocol;
      if (stored < READABLE_SINCE || stored > protocol) {
        // events written by another wire protocol may not match today's types
        log.warn(
          { stored, protocol },
          "history: unreadable protocol on disk, starting empty"
        );
        this.db.exec("DELETE FROM events; DELETE FROM media;");
      }
      this.db
        .prepare("INSERT OR REPLACE INTO meta (key, value) VALUES ('protocol', ?)")
        .run(String(protocol));
    } catch (err) {
      this.db.close();
      throw err;
    }
  }

  /**
   * Open the store at `path`. A file that isn't a usable database is renamed
   * `<path>.corrupt-<ms>` and a fresh one is created; null only when even that
   * fails (history then simply isn't kept).
   */
  static open(
    path: string,
    capacity: number,
    opts: { protocol?: number } = {}
  ): HistoryStore | null {
    const protocol = opts.protocol ?? PROTOCOL_VERSION;
    try {
      return new HistoryStore(path, capacity, protocol);
    } catch (err) {
      log.warn({ path, err }, "history: unreadable store, moving it aside");
    }
    try {
      const aside = `${path}.corrupt-${Date.now()}`;
      for (const suffix of ["", "-wal", "-shm"]) {
        if (existsSync(path + suffix)) renameSync(path + suffix, aside + suffix);
      }
      return new HistoryStore(path, capacity, protocol);
    } catch (err) {
      log.error({ path, err }, "history: store unavailable, history will not persist");
      return null;
    }
  }

  /** Append published history events (and the art of their NFT sprouts) in one
   *  transaction, trimming to capacity. */
  append(events: GroveEvent[], media: (launcherId: string) => MediaEntry | undefined): void {
    if (events.length === 0) return;
    this.guard("append", () => {
      const insert = this.db.prepare("INSERT INTO events (json) VALUES (?)");
      const upsert = this.db.prepare(
        "INSERT OR REPLACE INTO media (launcher_id, entry) VALUES (?, ?)"
      );
      const drop = this.db.prepare("DELETE FROM media WHERE launcher_id = ?");
      this.db.exec("BEGIN");
      try {
        for (const e of events) {
          insert.run(JSON.stringify(e));
          if (e.type === "sprout" && e.kind === "nft" && e.launcherId) {
            // blocked art must never come back from disk
            if (e.mediaFilter === "blocked") {
              drop.run(e.launcherId);
              continue;
            }
            const entry = media(e.launcherId);
            if (entry) upsert.run(e.launcherId, JSON.stringify(entry));
          }
        }
        this.db
          .prepare("DELETE FROM events WHERE seq <= (SELECT MAX(seq) FROM events) - ?")
          .run(this.capacity);
        this.db.exec("COMMIT");
      } catch (err) {
        this.db.exec("ROLLBACK");
        throw err;
      }
    });
  }

  /** Everything held, oldest first, plus the art entries still referenced. */
  load(): { events: GroveEvent[]; media: Array<[string, MediaEntry]> } {
    const out: { events: GroveEvent[]; media: Array<[string, MediaEntry]> } = {
      events: [],
      media: [],
    };
    this.guard("load", () => {
      const rows = this.db.prepare("SELECT json FROM events ORDER BY seq").all() as Array<{
        json: string;
      }>;
      const launchers = new Set<string>();
      for (const { json } of rows) {
        try {
          const e = JSON.parse(json) as GroveEvent;
          out.events.push(e);
          if (e.type === "sprout" && e.launcherId) launchers.add(e.launcherId);
        } catch {
          // a damaged row: skip it, keep the rest
        }
      }
      const media = this.db.prepare("SELECT launcher_id, entry FROM media").all() as Array<{
        launcher_id: string;
        entry: string;
      }>;
      const prune = this.db.prepare("DELETE FROM media WHERE launcher_id = ?");
      for (const row of media) {
        if (!launchers.has(row.launcher_id)) {
          prune.run(row.launcher_id);
          continue;
        }
        try {
          out.media.push([row.launcher_id, JSON.parse(row.entry) as MediaEntry]);
        } catch {
          prune.run(row.launcher_id);
        }
      }
    });
    return out;
  }

  /** Forget everything (a gap too long to backfill). */
  clear(): void {
    this.guard("clear", () => this.db.exec("DELETE FROM events; DELETE FROM media;"));
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.guard("close", () => this.db.close());
  }

  /** Run a store operation; log the first failure of each kind and carry on. */
  private guard(what: string, fn: () => void): void {
    if (this.closed && what !== "close") return;
    try {
      fn();
    } catch (err) {
      if (this.warned.has(what)) return;
      this.warned.add(what);
      log.warn({ err }, `history: ${what} failed (further failures not logged)`);
    }
  }
}
