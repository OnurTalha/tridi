import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR, UPLOAD_DIR } from './config.ts';

fs.mkdirSync(UPLOAD_DIR, { recursive: true });

export const db = new DatabaseSync(path.join(DATA_DIR, 'printdesk.db'));
db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');

const NOW = `(strftime('%Y-%m-%dT%H:%M:%fZ','now'))`;

// Append new migrations to the end; never edit one that has shipped.
const migrations: string[] = [
  `
  CREATE TABLE users (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    email TEXT NOT NULL UNIQUE COLLATE NOCASE,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('admin', 'user')),
    created_at TEXT NOT NULL DEFAULT ${NOW}
  );

  CREATE TABLE sessions (
    token_hash TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at INTEGER NOT NULL
  );

  CREATE TABLE settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );

  CREATE TABLE printers (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    model TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'idle',
    build_x REAL NOT NULL DEFAULT 256,
    build_y REAL NOT NULL DEFAULT 256,
    build_z REAL NOT NULL DEFAULT 256,
    nozzle REAL NOT NULL DEFAULT 0.4,
    max_colors INTEGER NOT NULL DEFAULT 1,
    flow_rate REAL NOT NULL DEFAULT 7,
    power_watts REAL NOT NULL DEFAULT 120,
    hourly_rate REAL NOT NULL DEFAULT 0,
    busy_until TEXT,
    notes TEXT NOT NULL DEFAULT '',
    active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL DEFAULT ${NOW}
  );

  CREATE TABLE filaments (
    id INTEGER PRIMARY KEY,
    material TEXT NOT NULL,
    brand TEXT NOT NULL DEFAULT '',
    color_name TEXT NOT NULL,
    color_hex TEXT NOT NULL,
    spool_weight REAL NOT NULL DEFAULT 1000,
    remaining REAL NOT NULL DEFAULT 1000,
    cost_per_kg REAL NOT NULL DEFAULT 0,
    density REAL NOT NULL DEFAULT 1.24,
    diameter REAL NOT NULL DEFAULT 1.75,
    notes TEXT NOT NULL DEFAULT '',
    active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL DEFAULT ${NOW}
  );

  CREATE TABLE uploads (
    id TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    filename TEXT NOT NULL,
    size INTEGER NOT NULL,
    format TEXT NOT NULL,
    analysis TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT ${NOW}
  );

  CREATE TABLE jobs (
    id INTEGER PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    upload_id TEXT NOT NULL REFERENCES uploads(id) ON DELETE CASCADE,
    printer_id INTEGER REFERENCES printers(id) ON DELETE SET NULL,
    title TEXT NOT NULL,
    notes TEXT NOT NULL DEFAULT '',
    source_url TEXT NOT NULL DEFAULT '',
    settings TEXT NOT NULL,
    quantity INTEGER NOT NULL DEFAULT 1,
    est_time_s INTEGER NOT NULL,
    est_grams REAL NOT NULL,
    estimate_source TEXT NOT NULL,
    cost TEXT NOT NULL,
    price REAL NOT NULL,
    status TEXT NOT NULL DEFAULT 'queued',
    status_note TEXT NOT NULL DEFAULT '',
    paid INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT ${NOW},
    started_at TEXT,
    finished_at TEXT,
    updated_at TEXT NOT NULL DEFAULT ${NOW}
  );
  CREATE INDEX jobs_status ON jobs(status);
  CREATE INDEX jobs_user ON jobs(user_id);
  CREATE INDEX jobs_printer ON jobs(printer_id);

  CREATE TABLE job_filaments (
    job_id INTEGER NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
    slot INTEGER NOT NULL,
    filament_id INTEGER REFERENCES filaments(id) ON DELETE SET NULL,
    material TEXT NOT NULL,
    color_name TEXT NOT NULL,
    color_hex TEXT NOT NULL,
    grams REAL NOT NULL,
    used_grams REAL,
    PRIMARY KEY (job_id, slot)
  );
  CREATE INDEX job_filaments_filament ON job_filaments(filament_id);
  `,
  // v2: live printer status, server-side slicing, email notifications.
  `
  ALTER TABLE printers ADD COLUMN bambu_host TEXT NOT NULL DEFAULT '';
  ALTER TABLE printers ADD COLUMN bambu_serial TEXT NOT NULL DEFAULT '';
  ALTER TABLE printers ADD COLUMN bambu_access_code TEXT NOT NULL DEFAULT '';
  ALTER TABLE printers ADD COLUMN bed_type TEXT NOT NULL DEFAULT 'Textured PEI Plate';
  ALTER TABLE users ADD COLUMN email_notify INTEGER NOT NULL DEFAULT 1;
  ALTER TABLE jobs ADD COLUMN slice_key TEXT;

  CREATE TABLE slices (
    key TEXT PRIMARY KEY,
    upload_id TEXT NOT NULL REFERENCES uploads(id) ON DELETE CASCADE,
    status TEXT NOT NULL,
    error TEXT NOT NULL DEFAULT '',
    result TEXT,
    created_at TEXT NOT NULL DEFAULT ${NOW},
    finished_at TEXT
  );
  CREATE INDEX slices_upload ON slices(upload_id);
  `,
  // v3: drafts. An upload that hasn't been sent yet keeps the setup its owner was working on.
  `
  ALTER TABLE uploads ADD COLUMN draft TEXT;
  ALTER TABLE uploads ADD COLUMN draft_updated_at TEXT;
  CREATE INDEX uploads_user ON uploads(user_id);
  `,
  // v4: each person's language for the app and their emails ('' until first set).
  `
  ALTER TABLE users ADD COLUMN language TEXT NOT NULL DEFAULT '';
  `,
  // v5: spools imported from the AMS. A Bambu spool's RFID tag id identifies it exactly;
  // ams_skipped remembers the AMS spools the owner chose not to add, so they aren't asked again.
  `
  ALTER TABLE filaments ADD COLUMN rfid TEXT NOT NULL DEFAULT '';
  CREATE INDEX filaments_rfid ON filaments(rfid) WHERE rfid != '';
  CREATE TABLE ams_skipped (
    key TEXT PRIMARY KEY,
    created_at TEXT NOT NULL DEFAULT ${NOW}
  );
  `,
  // v6: the filament manager. Every change to a spool's grams is logged (spool_log), spools know
  // their empty weight (for weighing) and spare rolls, and the owner's own prints seen on the printer
  // are kept until their filament is counted (printer_runs). Past requests' usage starts the log.
  `
  ALTER TABLE filaments ADD COLUMN empty_weight REAL;
  ALTER TABLE filaments ADD COLUMN spares INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE filaments ADD COLUMN shop_url TEXT NOT NULL DEFAULT '';

  CREATE TABLE printer_runs (
    id INTEGER PRIMARY KEY,
    printer_id INTEGER REFERENCES printers(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    file TEXT NOT NULL DEFAULT '',
    started_at TEXT,
    ended_at TEXT,
    outcome TEXT,
    progress REAL,
    status TEXT NOT NULL DEFAULT 'running',
    spools TEXT NOT NULL DEFAULT '[]'
  );
  CREATE INDEX printer_runs_status ON printer_runs(status);

  CREATE TABLE spool_log (
    id INTEGER PRIMARY KEY,
    filament_id INTEGER NOT NULL REFERENCES filaments(id) ON DELETE CASCADE,
    at TEXT NOT NULL DEFAULT ${NOW},
    kind TEXT NOT NULL,
    delta REAL NOT NULL,
    remaining REAL,
    job_id INTEGER REFERENCES jobs(id) ON DELETE SET NULL,
    run_id INTEGER REFERENCES printer_runs(id) ON DELETE SET NULL,
    note TEXT NOT NULL DEFAULT ''
  );
  CREATE INDEX spool_log_filament ON spool_log(filament_id, at);

  INSERT INTO spool_log (filament_id, at, kind, delta, remaining, job_id)
    SELECT jf.filament_id, COALESCE(j.finished_at, j.updated_at), 'print', -jf.used_grams, NULL, j.id
    FROM job_filaments jf JOIN jobs j ON j.id = jf.job_id
    WHERE jf.filament_id IS NOT NULL AND jf.used_grams > 0 AND j.status IN ('completed', 'failed');
  `,
  // v7: sign-up is open to anyone, so the invite code is gone.
  `
  DELETE FROM settings WHERE key = 'inviteCode';
  `,
  // v8: new details the owner sent for a request, as JSON (JobChange), while they wait for the person's answer.
  `
  ALTER TABLE jobs ADD COLUMN change TEXT;
  `,
  // v9: requests with several plates. Each plate is a print of its own on the printer, so a request
  // counts how many it needs (plates) and where it is (plate_state, JSON: PlateState in repo.ts).
  // own: the owner said this run is their own print, so the queue doesn't ask about it again.
  `
  ALTER TABLE jobs ADD COLUMN plates INTEGER NOT NULL DEFAULT 1;
  ALTER TABLE jobs ADD COLUMN plate_state TEXT;
  ALTER TABLE printer_runs ADD COLUMN own INTEGER NOT NULL DEFAULT 0;
  UPDATE jobs SET plates = quantity * (SELECT json_extract(u.analysis, '$.sliced.plates') FROM uploads u WHERE u.id = jobs.upload_id)
    WHERE upload_id IN (SELECT id FROM uploads WHERE json_extract(analysis, '$.sliced.plates') > 1);
  `,
  // v10: signing in with Google. google_sub is Google's permanent id for the person; their email can change.
  // An account made with Google has an empty password_hash until its owner sets a password.
  `
  ALTER TABLE users ADD COLUMN google_sub TEXT;
  CREATE UNIQUE INDEX users_google_sub ON users(google_sub) WHERE google_sub IS NOT NULL;
  `,
  // v11: Makers and Users. Until now there was one print desk, run by the site owner (role 'admin').
  // Now every Maker has their own printers, spools, settings and requests, and the site owner is a
  // Maker like the others. What was there goes to the first site owner; everyone else becomes a User.
  // kind stays NULL until someone has said which one they are. The old rows in settings are left alone.
  `
  ALTER TABLE users ADD COLUMN kind TEXT CHECK (kind IN ('maker', 'user'));
  UPDATE users SET kind = CASE role WHEN 'admin' THEN 'maker' ELSE 'user' END;

  ALTER TABLE printers ADD COLUMN maker_id INTEGER REFERENCES users(id) ON DELETE CASCADE;
  ALTER TABLE filaments ADD COLUMN maker_id INTEGER REFERENCES users(id) ON DELETE CASCADE;
  ALTER TABLE jobs ADD COLUMN maker_id INTEGER REFERENCES users(id) ON DELETE SET NULL;
  UPDATE printers SET maker_id = (SELECT MIN(id) FROM users WHERE role = 'admin');
  UPDATE filaments SET maker_id = (SELECT MIN(id) FROM users WHERE role = 'admin');
  UPDATE jobs SET maker_id = (SELECT MIN(id) FROM users WHERE role = 'admin');
  CREATE INDEX printers_maker ON printers(maker_id);
  CREATE INDEX filaments_maker ON filaments(maker_id);
  CREATE INDEX jobs_maker ON jobs(maker_id);

  CREATE TABLE maker_settings (
    maker_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    key TEXT NOT NULL,
    value TEXT NOT NULL,
    PRIMARY KEY (maker_id, key)
  );
  INSERT INTO maker_settings (maker_id, key, value)
    SELECT a.id, s.key, s.value FROM settings s JOIN (SELECT MIN(id) AS id FROM users WHERE role = 'admin') a ON a.id IS NOT NULL
    WHERE s.key IN ('announcement', 'paymentInfo', 'startupMinutes', 'changeoverMinutes', 'electricityPrice', 'baseFee',
                    'markupPct', 'minCharge', 'roundTo', 'wastePct', 'notifyOwner');

  ALTER TABLE ams_skipped RENAME TO ams_skipped_old;
  CREATE TABLE ams_skipped (
    maker_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
    key TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT ${NOW},
    UNIQUE (maker_id, key)
  );
  INSERT INTO ams_skipped (maker_id, key, created_at) SELECT (SELECT MIN(id) FROM users WHERE role = 'admin'), key, created_at FROM ams_skipped_old;
  DROP TABLE ams_skipped_old;
  `,
  // v12: a Maker's own page, messages on a request, accepting a request, and links for a new password.
  // Each page has an address of its own. Nobody has to accept a print they sent themselves.
  // read_at: when the other person saw a message. Only a hash of a password link's secret is kept.
  `
  CREATE UNIQUE INDEX maker_page_address ON maker_settings(value) WHERE key = 'pageAddress' AND value != '';

  ALTER TABLE jobs ADD COLUMN accepted_at TEXT;
  UPDATE jobs SET accepted_at = created_at WHERE user_id = maker_id;

  CREATE TABLE messages (
    id INTEGER PRIMARY KEY,
    job_id INTEGER NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    body TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT ${NOW},
    read_at TEXT
  );
  CREATE INDEX messages_job ON messages(job_id);

  CREATE TABLE password_resets (
    token_hash TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at INTEGER NOT NULL
  );
  `,
  // v13: requests without an account. A link lets a guest in, or holds a request until its sender has
  // confirmed their email address (request, JSON: PendingRequest in guests.ts; user_id is NULL until then).
  // Only a hash of the link's secret is kept.
  `
  CREATE TABLE guest_links (
    token_hash TEXT PRIMARY KEY,
    user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
    request TEXT,
    expires_at INTEGER NOT NULL
  );
  CREATE INDEX guest_links_user ON guest_links(user_id);
  `,
];

const { user_version: current } = db.prepare('PRAGMA user_version').get() as { user_version: number };
for (let v = current; v < migrations.length; v++) {
  db.exec('BEGIN');
  try {
    db.exec(migrations[v]);
    db.exec(`PRAGMA user_version = ${v + 1}`);
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

// If a version from before v11 ran on this database for a while (going back after an update), what was
// added then has no Maker yet. It belongs to the first site owner, as everything did in that version.
db.exec(`
  UPDATE printers SET maker_id = (SELECT MIN(id) FROM users WHERE role = 'admin') WHERE maker_id IS NULL;
  UPDATE filaments SET maker_id = (SELECT MIN(id) FROM users WHERE role = 'admin') WHERE maker_id IS NULL;
  UPDATE jobs SET maker_id = (SELECT maker_id FROM printers WHERE id = printer_id) WHERE maker_id IS NULL AND printer_id IS NOT NULL;
`);

/** Run fn inside a write transaction. */
export function tx<T>(fn: () => T): T {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

export const nowIso = () => new Date().toISOString();
