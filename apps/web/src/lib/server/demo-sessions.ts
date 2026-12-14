import { createHash, randomBytes } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';

export const CODE_LAB_SCOPE='@lab:A7:read';
export const SESSION_COOKIE = 'tg_demo_session';
const lifetimeMs = 8 * 60 * 60 * 1000;

export class DemoSessions {
  private readonly db: DatabaseSync;

  constructor(filename: string) {
    this.db = new DatabaseSync(filename);
    this.db.exec(`PRAGMA busy_timeout=3000;
      CREATE TABLE IF NOT EXISTS sessions (
        digest TEXT PRIMARY KEY, organization TEXT NOT NULL, actor TEXT NOT NULL, expires INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS session_lineage (
        digest TEXT PRIMARY KEY, family TEXT NOT NULL, expires INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS session_scopes (
        digest TEXT PRIMARY KEY, workspace TEXT NOT NULL, task_asset TEXT
      );
      CREATE TRIGGER IF NOT EXISTS session_scope_cleanup AFTER DELETE ON sessions
      BEGIN DELETE FROM session_scopes WHERE digest=OLD.digest; END;
      CREATE INDEX IF NOT EXISTS session_family ON session_lineage(family)`);
    this.db.exec(`BEGIN IMMEDIATE;
      CREATE TABLE IF NOT EXISTS session_upgrades (name TEXT PRIMARY KEY);
      UPDATE sessions SET expires=0 WHERE digest IN (SELECT digest FROM session_scopes WHERE workspace='management')
        AND NOT EXISTS(SELECT 1 FROM session_upgrades WHERE name='admin-password-v1');
      INSERT OR IGNORE INTO session_upgrades VALUES('admin-password-v1');
      COMMIT`);
  }

  private digest(token: string) {
    return createHash('sha256').update(token).digest('hex');
  }

  read(token?: string) {
    if (!token || !/^[a-f0-9]{64}$/.test(token)) return undefined;
    return this.db.prepare('SELECT organization, actor, workspace, task_asset AS taskAsset FROM sessions JOIN session_scopes USING(digest) WHERE digest=? AND expires>? AND organization<>\'\'')
      .get(this.digest(token), Date.now()) as { organization: string; actor: string; workspace: "business" | "management"; taskAsset: string | null } | undefined;
  }

  select(previous: string | undefined, organization: string, actor: string, workspace: "business" | "management" = "business", taskAsset: string | null = null) {
    const token = randomBytes(32).toString('hex');
    const digest = this.digest(token);
    const expires = Date.now() + (taskAsset?.startsWith('@lab:') ? 90000 : lifetimeMs);
    let family = digest;
    this.db.exec('BEGIN IMMEDIATE');
    try {
      if (previous) {
        const session = this.read(previous);
        if (!session || session.workspace !== workspace || session.organization !== organization) {
          this.db.exec('ROLLBACK');
          return undefined;
        }
        const prior = this.digest(previous);
        const lineage = this.db.prepare('SELECT family FROM session_lineage WHERE digest=?')
          .get(prior) as { family: string } | undefined;
        family = lineage?.family ?? prior;
        this.db.prepare('INSERT OR REPLACE INTO session_lineage VALUES(?,?,?)').run(prior, family, expires);
        this.db.prepare('DELETE FROM sessions WHERE digest=?').run(prior);
      }
      this.db.prepare('DELETE FROM sessions WHERE expires<=?').run(Date.now());
      this.db.prepare('DELETE FROM session_lineage WHERE expires<=?').run(Date.now());
      this.db.prepare('INSERT INTO sessions VALUES(?,?,?,?)')
        .run(digest, organization, actor, expires);
      this.db.prepare('INSERT INTO session_scopes VALUES(?,?,?)').run(digest, workspace, taskAsset);
      this.db.prepare('INSERT INTO session_lineage VALUES(?,?,?)').run(digest, family, expires);
      this.db.exec('COMMIT');
      return token;
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  revoke(token?: string) {
    if (!token) return;
    const digest = this.digest(token);
    // A logout racing an in-flight role switch must revoke its successor as well.
    this.db.prepare(`DELETE FROM sessions WHERE digest=? OR digest IN (
      SELECT digest FROM session_lineage WHERE family=(SELECT family FROM session_lineage WHERE digest=? AND expires>?)
    )`).run(digest, digest, Date.now());
  }
}
