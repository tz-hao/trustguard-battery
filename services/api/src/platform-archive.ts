import {DatabaseSync} from 'node:sqlite';
import {chmodSync} from 'node:fs';

type Pack = {id:string; code:string; steps:{tx:string}[]};
type Event = {id:string; kind:string; org:string|null; tx:string|null; packRef:string|null; updatedAt:Date|string};

// This disposable index holds the same public evidence fields as the management feed.
// User-authored reviews live in a separate store and survive an index rebuild.
export function updatePlatformArchive(file:string, packs:Pack[], events:Event[], updatedAt:string) {
  const db = new DatabaseSync(file);
  try {
    chmodSync(file,0o600);
    db.exec(`PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL;
      CREATE TABLE IF NOT EXISTS packs(id TEXT PRIMARY KEY,code TEXT UNIQUE COLLATE NOCASE NOT NULL,body TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS pack_transactions(pack TEXT NOT NULL, tx TEXT NOT NULL,PRIMARY KEY(pack,tx));
      CREATE INDEX IF NOT EXISTS pack_tx_lookup ON pack_transactions(tx,pack);
      CREATE TABLE IF NOT EXISTS events(id TEXT PRIMARY KEY,pack_ref TEXT,tx TEXT,at TEXT NOT NULL,body TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS event_pack ON events(pack_ref,at);
      CREATE INDEX IF NOT EXISTS event_tx ON events(tx);
      CREATE TABLE IF NOT EXISTS published(id INTEGER PRIMARY KEY CHECK(id=1),at TEXT NOT NULL);
      BEGIN IMMEDIATE`);
    const priorPacks=new Map((db.prepare('SELECT id,body FROM packs').all() as {id:string;body:string}[]).map(p=>[p.id,p.body]));
    const putPack=db.prepare('INSERT INTO packs VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET code=excluded.code,body=excluded.body');
    const clearTx=db.prepare('DELETE FROM pack_transactions WHERE pack=?');
    const putTx=db.prepare('INSERT INTO pack_transactions VALUES(?,?)');
    for (const pack of packs) {
      const body=JSON.stringify(pack);
      if (priorPacks.get(pack.id)!==body) {
        putPack.run(pack.id,pack.code,body);
        clearTx.run(pack.id);
        for(const tx of new Set(pack.steps.map(s=>s.tx).filter(Boolean))) putTx.run(pack.id,tx);
      }
      priorPacks.delete(pack.id);
    }
    const removePack=db.prepare('DELETE FROM packs WHERE id=?');
    for(const id of priorPacks.keys()) {removePack.run(id);clearTx.run(id);}
    const priorEvents=new Set((db.prepare('SELECT id FROM events').all() as {id:string}[]).map(e=>e.id));
    const putEvent=db.prepare(`INSERT INTO events VALUES(?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET
      pack_ref=excluded.pack_ref,tx=excluded.tx,at=excluded.at,body=excluded.body WHERE events.body<>excluded.body`);
    for (const event of events) {
      putEvent.run(event.id,event.packRef,event.tx,new Date(event.updatedAt).toISOString(),JSON.stringify(event));
      priorEvents.delete(event.id);
    }
    const removeEvent=db.prepare('DELETE FROM events WHERE id=?');
    for(const id of priorEvents) removeEvent.run(id);
    db.prepare('INSERT OR REPLACE INTO published VALUES(1,?)').run(updatedAt);
    db.exec('COMMIT');
  } finally { db.close(); }
}
