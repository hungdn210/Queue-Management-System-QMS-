import { $, api, chime, clock, setOnline } from './common.js';

const code = decodeURIComponent(location.pathname.split('/').filter(Boolean).at(-1));
const path = `/api/tickets/${encodeURIComponent(code)}`;
const stateElements = document.querySelectorAll('[data-show]');
const terminalStates = ['done', 'cancelled', 'notfound'];
const cancelDialog = $('cancel-dialog');
let ticketRequest;

localStorage.setItem('qms_ticket', code);

function ticketState({ status, ahead, notifyAhead }) {
  if (status !== 'waiting') return status;
  if (ahead === 0) return 'next';
  return ahead <= notifyAhead ? 'soon' : 'waiting';
}

function showState(state) {
  const changed = document.body.dataset.state !== state;
  document.body.dataset.state = state;
  for (const el of stateElements) {
    el.hidden = !el.dataset.show.split(' ').includes(state);
  }

  if (changed && state === 'called') {
    navigator.vibrate?.([400, 200, 400, 200, 800]);
    chime();
  }
  if (changed && state === 'soon') navigator.vibrate?.(200);

  if (terminalStates.includes(state)) {
    clearInterval(pollTimer);
    if (localStorage.getItem('qms_ticket') === code) localStorage.removeItem('qms_ticket');
  }
}

function render(ticket) {
  const { number, name, phone, notifyAhead, ahead, serving, etaMinutes, createdAt, calledAt } = ticket;
  $('t-number').textContent = number;
  $('t-name').textContent = name;
  $('t-phone').textContent = phone;
  $('t-notify').textContent = notifyAhead;
  $('t-ahead').textContent = ahead;
  $('t-serving').textContent = serving === null ? '—' : `Số ${serving}`;
  $('t-eta').textContent = etaMinutes === null ? '—' : `~ ${etaMinutes} phút`;
  const created = new Date(createdAt);
  $('t-date').textContent = `${created.getDate()}/${created.getMonth() + 1}`;
  $('t-created').textContent = clock(createdAt);
  $('t-called').textContent = calledAt ? clock(calledAt) : '—';
  $('cancel-number').textContent = number;
  const state = ticketState(ticket);
  document.title = state === 'called' ? `Đến lượt bạn! · Số ${number}` : `Số ${number} · Lượt của bạn`;
  showState(state);
}

async function refresh(force = false) {
  if (terminalStates.includes(document.body.dataset.state) || (ticketRequest && !force)) return;
  const request = api(path);
  ticketRequest = request;
  try {
    const ticket = await request;
    if (ticketRequest !== request) return;
    setOnline(true);
    render(ticket);
  } catch (error) {
    if (ticketRequest !== request) return;
    setOnline(false);
    if (error.status === 404) showState('notfound');
  } finally {
    if (ticketRequest === request) ticketRequest = null;
  }
}

$('cancel').addEventListener('click', () => {
  cancelDialog.returnValue = '';
  cancelDialog.showModal();
});

cancelDialog.addEventListener('close', async () => {
  if (cancelDialog.returnValue !== 'confirm') return;
  try {
    await api(`${path}/cancel`, { method: 'POST' });
    await refresh(true);
  } catch (error) {
    alert(error.message);
  }
});

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') refresh(true);
});

const pollTimer = setInterval(refresh, 5000);
refresh();
