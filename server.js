import { createHmac, timingSafeEqual } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import QRCode from 'qrcode';
import {
  advanceQueue, cancelWaiting, countWaiting, getAvgServiceMinutes, getRecent,
  getServing, getStats, getTicket, getTicketById, getWaiting, joinQueue, localDay,
  markNotified, recallServing, resetQueue,
} from './db.js';
import { sendSms } from './sms.js';

const port = Number(process.env.PORT || 3000);
const shopName = process.env.SHOP_NAME || 'Quầy dịch vụ';
const baseUrl = (process.env.BASE_URL || '').trim().replace(/\/+$/, '');
const adminPassword = process.env.ADMIN_PASSWORD || 'admin';
const notifyAhead = Number(process.env.NOTIFY_AHEAD || 2);
const avgMinutes = Number(process.env.AVG_MINUTES || 5);
const publicDir = fileURLToPath(new URL('./public/', import.meta.url));
const cookieName = 'qms_admin';

if (!process.env.ADMIN_PASSWORD) console.warn('Chưa đặt ADMIN_PASSWORD. Đang dùng mật khẩu "admin".');
if (!Number.isSafeInteger(notifyAhead) || notifyAhead < 0) {
  throw new Error('NOTIFY_AHEAD phải là số nguyên không âm.');
}
if (!Number.isFinite(avgMinutes) || avgMinutes <= 0) throw new Error('AVG_MINUTES phải lớn hơn 0.');

const app = express();
const api = express.Router();
app.disable('x-powered-by');
app.set('trust proxy', 1);
app.use('/api', api);

function joinUrl(req) {
  return `${baseUrl || `${req.protocol}://${req.get('host')}`}/`;
}

function escapeHtml(value) {
  const entities = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  return value.replace(/[&<>"']/g, char => entities[char]);
}

async function sendPage(req, res, file) {
  const html = await readFile(join(publicDir, file), 'utf8');
  const values = {
    SHOP_NAME: escapeHtml(shopName),
    JOIN_URL: escapeHtml(joinUrl(req).replace(/^https?:\/\//i, '').replace(/\/$/, '')),
  };
  return res.type('html').send(html.replace(/\{\{(SHOP_NAME|JOIN_URL)\}\}/g, (_, key) => values[key]));
}

function adminToken(password) {
  return createHmac('sha256', adminPassword).update(password).digest('hex');
}

const expectedToken = Buffer.from(adminToken(adminPassword));

function matchesToken(token) {
  const value = Buffer.from(token);
  return value.length === expectedToken.length && timingSafeEqual(value, expectedToken);
}

function isAdmin(req) {
  const cookies = (req.get('cookie') || '').split(';');
  const cookie = cookies.map(value => value.trim()).find(value => value.startsWith(`${cookieName}=`));
  return cookie !== undefined && matchesToken(cookie.slice(cookieName.length + 1));
}

function cookieOptions(req) {
  return { httpOnly: true, sameSite: 'lax', secure: req.secure || baseUrl.startsWith('https://') };
}

app.get('/', (req, res) => sendPage(req, res, 'join.html'));
app.get('/t/:code', (req, res) => sendPage(req, res, 'ticket.html'));
app.get('/display', (req, res) => sendPage(req, res, 'display.html'));
app.get('/login', (req, res) => {
  res.set('Cache-Control', 'no-store');
  if (isAdmin(req)) return res.redirect('/admin');
  return sendPage(req, res, 'login.html');
});

for (const page of ['admin', 'poster']) {
  app.get(`/${page}`, (req, res) => {
    res.set('Cache-Control', 'no-store');
    if (!isAdmin(req)) return res.redirect('/login');
    return sendPage(req, res, `${page}.html`);
  });
}

let qr;
app.get('/qr.svg', async (req, res) => {
  const url = joinUrl(req);
  if (qr?.url !== url) qr = { url, svg: await QRCode.toString(url, { type: 'svg', margin: 0 }) };
  res.type('svg').send(qr.svg);
});

// Serve only assets here so the HTML pages go through their routes.
for (const dir of ['css', 'js', 'img']) {
  app.use(`/${dir}`, express.static(join(publicDir, dir), { index: false, redirect: false }));
}

function fail(res, status, message) {
  return res.status(status).json({ error: message });
}

api.use((req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
});

api.use(['/admin', '/logout'], (req, res, next) => {
  if (!isAdmin(req)) return fail(res, 401, 'Vui lòng đăng nhập.');
  next();
});

api.use(express.json({ limit: '16kb' }));
api.use(async (req, res, next) => {
  const now = new Date();
  req.day = localDay(now);
  req.now = now.toISOString();
  next();
});

let smsChecks = Promise.resolve();

function removeDiacritics(text) {
  return text.normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/g, 'd').replace(/Đ/g, 'D');
}

async function notifyWaiting(day, url) {
  const waiting = await getWaiting(day, notifyAhead + 1);
  await Promise.all(waiting.map(async (ticket, ahead) => {
    if (ticket.notified_at) return;
    const message = `${removeDiacritics(shopName)}: So ${ticket.number} cua ban sap den luot (con ${ahead} nguoi). `
      + `Vui long quay lai quay. Xem: ${url}t/${ticket.code}`;
    try {
      await sendSms(ticket.phone, message);
      await markNotified(day, ticket.id, new Date().toISOString());
    } catch (error) {
      console.error(`Gửi SMS cho vé #${ticket.id} thất bại:`, error.message);
    }
  }));
}

function scheduleSms(req) {
  const { day } = req;
  const url = joinUrl(req);
  setImmediate(() => {
    smsChecks = smsChecks.then(() => notifyWaiting(day, url))
      .catch(error => console.error('Không thể kiểm tra SMS:', error.message));
  });
}

api.get('/status', async (req, res) => {
  const [serving, next, waiting] = await Promise.all([
    getServing(req.day), getWaiting(req.day, 5), countWaiting(req.day),
  ]);
  res.json({
    shopName,
    serving: serving ? { number: serving.number, calledAt: serving.called_at } : null,
    next: next.map(ticket => ticket.number),
    waiting,
  });
});

api.post('/tickets', async (req, res) => {
  const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
  if (!name || [...name].length > 60) return fail(res, 400, 'Vui lòng nhập tên từ 1 đến 60 ký tự.');

  // Vietnamese mobiles are stored as 0xxxxxxxxx; foreign numbers keep their +country code.
  const phone = typeof req.body?.phone === 'string'
    ? req.body.phone.replace(/[\s.()-]/g, '').replace(/^00/, '+').replace(/^\+?84/, '0')
    : '';
  if (!/^0(3|5|7|8|9)\d{8}$/.test(phone) && !/^\+[1-9]\d{7,14}$/.test(phone)) {
    return fail(res, 400, 'Số điện thoại không hợp lệ.');
  }

  const { code, created } = await joinQueue(req.day, name, phone, req.now);
  res.status(created ? 201 : 200).json({ code });
});

api.get('/tickets/:code', async (req, res) => {
  const ticket = await getTicket(req.day, req.params.code);
  if (!ticket) return fail(res, 404, 'Không tìm thấy vé.');

  const waiting = ticket.status === 'waiting';
  const [ahead, avg, serving] = await Promise.all([
    waiting ? countWaiting(req.day, ticket.number) : 0,
    waiting ? getAvgServiceMinutes(req.day) : null,
    getServing(req.day),
  ]);
  res.json({
    number: ticket.number,
    name: ticket.name,
    phone: `${ticket.phone.slice(0, 2)}•• ••• ${ticket.phone.slice(-3)}`,
    status: ticket.status,
    ahead,
    serving: serving?.number ?? null,
    etaMinutes: waiting ? Math.ceil((ahead + 1) * (avg ?? avgMinutes)) : null,
    notifyAhead,
    createdAt: ticket.created_at,
    calledAt: ticket.called_at,
  });
});

api.post('/tickets/:code/cancel', async (req, res) => {
  const ticket = await getTicket(req.day, req.params.code);
  if (!ticket) return fail(res, 404, 'Không tìm thấy vé.');
  if (!await cancelWaiting(req.day, ticket.id, req.now)) return fail(res, 409, 'Chỉ có thể hủy vé đang chờ.');
  res.json({ ok: true });
  scheduleSms(req);
});

api.post('/login', (req, res) => {
  const password = req.body?.password;
  if (typeof password !== 'string' || !matchesToken(adminToken(password))) {
    return fail(res, 401, 'Mật khẩu không đúng.');
  }
  res.cookie(cookieName, expectedToken.toString(), cookieOptions(req)).json({ ok: true });
});

api.post('/logout', (req, res) => {
  res.clearCookie(cookieName, cookieOptions(req)).json({ ok: true });
});

function adminTicket(ticket) {
  if (!ticket) return null;
  return {
    id: ticket.id,
    number: ticket.number,
    name: ticket.name,
    phone: ticket.phone,
    status: ticket.status,
    createdAt: ticket.created_at,
    calledAt: ticket.called_at,
    finishedAt: ticket.finished_at,
    notifiedAt: ticket.notified_at,
  };
}

async function sendQueue(req, res, moved = false) {
  const { day } = req;
  const [serving, waiting, recent, stats] = await Promise.all([
    getServing(day), getWaiting(day), getRecent(day), getStats(day),
  ]);
  res.json({
    shopName,
    joinUrl: joinUrl(req),
    notifyAhead,
    serving: adminTicket(serving),
    waiting: waiting.map(adminTicket),
    recent: recent.map(adminTicket),
    stats: { waiting: waiting.length, ...stats },
  });
  if (moved) scheduleSms(req);
}

function ticketId(req) {
  const value = req.params.id;
  const id = Number(value);
  return /^\d+$/.test(value) && Number.isSafeInteger(id) ? id : 0;
}

async function advance(req, res, finishStatus, id) {
  const result = await advanceQueue(req.day, req.now, finishStatus, id);
  if (result === 'missing') return fail(res, 404, 'Không tìm thấy vé.');
  if (result === 'conflict') return fail(res, 409, 'Chỉ có thể gọi vé đang chờ hoặc đã bỏ qua.');
  return sendQueue(req, res, true);
}

api.get('/admin/queue', (req, res) => sendQueue(req, res));
api.post('/admin/next', (req, res) => advance(req, res, 'done'));
api.post('/admin/skip', (req, res) => advance(req, res, 'skipped'));
api.post('/admin/tickets/:id/call', (req, res) => advance(req, res, 'done', ticketId(req)));

api.post('/admin/recall', async (req, res) => {
  await recallServing(req.day, req.now);
  return sendQueue(req, res);
});

api.post('/admin/tickets/:id/remove', async (req, res) => {
  const ticket = await getTicketById(req.day, ticketId(req));
  if (!ticket) return fail(res, 404, 'Không tìm thấy vé.');
  if (!await cancelWaiting(req.day, ticket.id, req.now)) return fail(res, 409, 'Chỉ có thể hủy vé đang chờ.');
  return sendQueue(req, res, true);
});

api.post('/admin/reset', async (req, res) => {
  await resetQueue(req.day, req.now);
  return sendQueue(req, res, true);
});

api.use((req, res) => fail(res, 404, 'Không tìm thấy đường dẫn.'));
api.use((error, req, res, next) => {
  if (res.headersSent) return next(error);
  if (error.status === 413) return fail(res, 413, 'Dữ liệu gửi lên quá lớn.');
  if (error.status === 415) return fail(res, 415, 'Định dạng dữ liệu không được hỗ trợ.');
  if (error.status === 400) return fail(res, 400, 'Dữ liệu gửi lên không hợp lệ.');
  console.error(error);
  return fail(res, 500, 'Lỗi máy chủ.');
});

async function notFound(req, res, next) {
  try {
    await sendPage(req, res.status(404), '404.html');
  } catch (error) {
    if (res.headersSent) return next(error);
    res.type('text').send('Không tìm thấy trang.');
  }
}

app.use(notFound);
app.use((error, req, res, next) => {
  if (res.headersSent) return next(error);
  if (error.status === 404) return notFound(req, res, next);
  if (error.status === 400) return res.status(400).type('text').send('Đường dẫn không hợp lệ.');
  console.error(error);
  return res.status(500).type('text').send('Lỗi máy chủ.');
});

const server = app.listen(port, () => {
  console.log(`${shopName} đang chạy tại cổng ${server.address().port}.`);
});
