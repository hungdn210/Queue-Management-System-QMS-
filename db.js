import { randomBytes } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { createClient } from '@libsql/client';

const databaseUrl = process.env.TURSO_DATABASE_URL?.trim();
if (!databaseUrl) mkdirSync('data', { recursive: true });
const client = createClient({
  url: databaseUrl || 'file:data/qms.db',
  authToken: databaseUrl ? process.env.TURSO_AUTH_TOKEN : undefined,
  intMode: 'number',
  timeout: 5000,
});

await client.executeMultiple(`
  CREATE TABLE IF NOT EXISTS tickets (
    id INTEGER PRIMARY KEY,
    code TEXT NOT NULL UNIQUE,
    day TEXT NOT NULL,
    number INTEGER NOT NULL,
    name TEXT NOT NULL,
    phone TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('waiting', 'called', 'done', 'skipped', 'cancelled')),
    created_at TEXT NOT NULL,
    called_at TEXT,
    finished_at TEXT,
    notified_at TEXT,
    UNIQUE (day, number)
  );

  CREATE UNIQUE INDEX IF NOT EXISTS one_called_per_day
    ON tickets (day) WHERE status = 'called';

  CREATE INDEX IF NOT EXISTS tickets_day_status ON tickets (day, status, number);
`);

const dayFormat = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Ho_Chi_Minh',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

export function localDay(date = new Date()) {
  const parts = dayFormat.formatToParts(date);
  const year = parts.find(part => part.type === 'year').value;
  const month = parts.find(part => part.type === 'month').value;
  const day = parts.find(part => part.type === 'day').value;
  return `${year}-${month}-${day}`;
}

// Let each write finish before the next one takes SQLite's write lock.
let lastWrite = Promise.resolve();

function write(work) {
  const result = lastWrite.then(work);
  lastWrite = result.catch(() => {});
  return result;
}

async function transaction(work) {
  return write(async () => {
    const tx = await client.transaction('write');
    try {
      const result = await work(tx);
      await tx.commit();
      return result;
    } catch (error) {
      if (!tx.closed) await tx.rollback();
      throw error;
    } finally {
      tx.close();
    }
  });
}

export async function joinQueue(day, name, phone, now) {
  return transaction(async tx => {
    const { rows: [active] } = await tx.execute(`
      SELECT code FROM tickets WHERE day = ? AND phone = ? AND status IN ('waiting', 'called')
      ORDER BY status, number LIMIT 1
    `, [day, phone]);
    if (active) return { code: active.code, created: false };

    const insert = `
      INSERT INTO tickets (code, day, number, name, phone, status, created_at)
      VALUES (?, ?, (SELECT COALESCE(MAX(number), 0) + 1 FROM tickets WHERE day = ?),
              ?, ?, 'waiting', ?)
      ON CONFLICT(code) DO NOTHING RETURNING code
    `;
    let ticket;
    do {
      const { rows } = await tx.execute(insert, [randomBytes(6).toString('base64url'), day, day, name, phone, now]);
      ticket = rows[0];
    } while (!ticket);
    return { code: ticket.code, created: true };
  });
}

export async function getTicket(day, code) {
  const { rows } = await client.execute('SELECT * FROM tickets WHERE day = ? AND code = ?', [day, code]);
  return rows[0];
}

export async function getTicketById(day, id, db = client) {
  const { rows } = await db.execute('SELECT * FROM tickets WHERE day = ? AND id = ?', [day, id]);
  return rows[0];
}

export async function getServing(day) {
  const { rows } = await client.execute("SELECT * FROM tickets WHERE day = ? AND status = 'called'", [day]);
  return rows[0];
}

export async function getWaiting(day, limit = -1, db = client) {
  const { rows } = await db.execute(`
    SELECT * FROM tickets WHERE day = ? AND status = 'waiting' ORDER BY number LIMIT ?
  `, [day, limit]);
  return rows;
}

export async function countWaiting(day, before = null) {
  const { rows } = await client.execute(`
    SELECT COUNT(*) AS count FROM tickets WHERE day = ? AND status = 'waiting'
    ${before === null ? '' : 'AND number < ?'}
  `, before === null ? [day] : [day, before]);
  return rows[0].count;
}

export async function getAvgServiceMinutes(day) {
  const { rows } = await client.execute(`
    SELECT CASE WHEN COUNT(*) >= 3
      THEN AVG((unixepoch(finished_at, 'subsec') - unixepoch(called_at, 'subsec')) / 60)
    END AS minutes
    FROM tickets WHERE day = ? AND status = 'done'
  `, [day]);
  return rows[0].minutes;
}

export async function getRecent(day) {
  const { rows } = await client.execute(`
    SELECT * FROM tickets WHERE day = ? AND status IN ('done', 'skipped')
    ORDER BY finished_at DESC, id DESC LIMIT 8
  `, [day]);
  return rows;
}

export async function getStats(day) {
  const { rows } = await client.execute(`
    SELECT COUNT(*) FILTER (WHERE status = 'done') AS served,
           COUNT(*) FILTER (WHERE status = 'skipped') AS skipped,
           ROUND(AVG((unixepoch(called_at, 'subsec') - unixepoch(created_at, 'subsec')) / 60))
             AS avgWaitMinutes
    FROM tickets WHERE day = ?
  `, [day]);
  return rows[0];
}

export async function advanceQueue(day, now, finishStatus, id) {
  return transaction(async tx => {
    const next = id === undefined ? (await getWaiting(day, 1, tx))[0] : await getTicketById(day, id, tx);
    if (id !== undefined) {
      if (!next) return 'missing';
      if (next.status !== 'waiting' && next.status !== 'skipped') return 'conflict';
    }

    await tx.execute(`
      UPDATE tickets SET status = ?, finished_at = ? WHERE day = ? AND status = 'called'
    `, [finishStatus, now, day]);
    if (next) {
      await tx.execute(`
        UPDATE tickets SET status = 'called', called_at = ?, finished_at = NULL
        WHERE day = ? AND id = ?
      `, [now, day, next.id]);
    }
    return 'ok';
  });
}

export async function recallServing(day, now) {
  await write(() => client.execute("UPDATE tickets SET called_at = ? WHERE day = ? AND status = 'called'", [now, day]));
}

export async function cancelWaiting(day, id, now) {
  const { rowsAffected } = await write(() => client.execute(`
    UPDATE tickets SET status = 'cancelled', finished_at = ?
    WHERE day = ? AND id = ? AND status = 'waiting'
  `, [now, day, id]));
  return rowsAffected > 0;
}

export async function resetQueue(day, now) {
  await write(() => client.execute(`
    UPDATE tickets SET status = 'cancelled', finished_at = ?
    WHERE day = ? AND status IN ('waiting', 'called')
  `, [now, day]));
}

export async function markNotified(day, id, now) {
  await write(() => client.execute('UPDATE tickets SET notified_at = ? WHERE day = ? AND id = ?', [now, day, id]));
}
