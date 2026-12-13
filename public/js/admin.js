import { $, api, clock, formatPhone, minutesSince, setOnline } from './common.js';

const dialog = $('confirm-dialog');
const nextButton = $('btn-next');
let queueRequest;
let actionRunning = false;
let toastTimer;

function showToast(message, isError = false) {
  const toast = $('toast');
  clearTimeout(toastTimer);
  toast.hidden = true;
  toast.textContent = message;
  toast.classList.toggle('error', isError);
  void toast.offsetWidth;
  toast.hidden = false;
  toastTimer = setTimeout(() => { toast.hidden = true; }, 2500);
}

function ask(title, text, okLabel) {
  if (actionRunning || dialog.open) return Promise.resolve(false);
  $('confirm-title').textContent = title;
  $('confirm-text').textContent = text;
  $('confirm-ok').textContent = okLabel;
  dialog.returnValue = '';
  dialog.showModal();
  return new Promise(resolve => {
    dialog.addEventListener('close', () => resolve(dialog.returnValue === 'ok'), { once: true });
  });
}

function fillPhone(link, phone) {
  link.textContent = formatPhone(phone);
  link.href = `tel:${phone}`;
}

function renderServing(serving) {
  $('serving-info').hidden = !serving;
  $('serving-empty').hidden = !!serving;
  const number = $('s-number');
  if (!serving) {
    number.textContent = '';
    $('s-time').textContent = '';
    return;
  }

  if (number.textContent !== String(serving.number)) {
    number.textContent = serving.number;
    number.classList.remove('flash');
    void number.offsetWidth;
    number.classList.add('flash');
  }
  $('s-name').textContent = serving.name;
  fillPhone($('s-phone'), serving.phone);
  const elapsed = minutesSince(serving.calledAt);
  $('s-time').textContent = `Gọi lúc ${clock(serving.calledAt)} · ${elapsed ? `${elapsed} phút trước` : 'vừa xong'}`;
}

function ticketRow(template, ticket) {
  const row = $(template).content.firstElementChild.cloneNode(true);
  row.querySelector('.row-num').textContent = ticket.number;
  row.querySelector('.row-name').textContent = ticket.name;
  row.querySelector('.row-call').onclick = event => {
    update(`/api/admin/tickets/${ticket.id}/call`, event.currentTarget, calledMessage);
  };
  return row;
}

function waitingRow(ticket) {
  const row = ticketRow('row-tpl', ticket);
  const elapsed = minutesSince(ticket.createdAt);
  row.querySelector('.row-time').textContent = elapsed ? `chờ ${elapsed} phút` : 'vừa đến';
  fillPhone(row.querySelector('.row-phone'), ticket.phone);
  row.querySelector('.tag-sms').hidden = !ticket.notifiedAt;
  const remove = row.querySelector('.row-remove');
  remove.onclick = async () => {
    if (await ask(`Xoá số ${ticket.number} khỏi hàng chờ?`, `${ticket.name} sẽ không còn trong danh sách chờ.`, 'Xoá')) {
      update(`/api/admin/tickets/${ticket.id}/remove`, remove, () => `Đã xoá số ${ticket.number}`);
    }
  };
  return row;
}

function recentRow(ticket) {
  const row = ticketRow('recent-tpl', ticket);
  const skipped = ticket.status === 'skipped';
  row.querySelector('.row-time').textContent = `${skipped ? 'Vắng' : 'Xong'} lúc ${clock(ticket.finishedAt)}`;
  const status = row.querySelector('.row-status');
  status.textContent = skipped ? 'Vắng mặt' : 'Đã phục vụ';
  status.dataset.status = ticket.status;
  row.querySelector('.row-call').hidden = !skipped;
  return row;
}

function render({ serving, waiting, recent, stats, joinUrl }) {
  const today = new Date().toLocaleDateString('vi-VN', { weekday: 'long', day: 'numeric', month: 'long' });
  $('today').textContent = today[0].toLocaleUpperCase('vi-VN') + today.slice(1);
  renderServing(serving);
  nextButton.disabled = !serving && !waiting.length;
  $('btn-recall').disabled = $('btn-skip').disabled = !serving;
  const next = waiting[0];
  $('next-hint').textContent = next ? `Tiếp theo: số ${next.number} · ${next.name}` : 'Không có ai đang chờ.';
  $('stat-waiting').textContent = stats.waiting;
  $('stat-served').textContent = stats.served;
  $('stat-wait').textContent = stats.avgWaitMinutes ?? '—';
  $('stat-wait-unit').hidden = stats.avgWaitMinutes === null;
  $('waiting-list').replaceChildren(...waiting.map(waitingRow));
  $('waiting-empty').hidden = waiting.length > 0;
  $('recent-list').replaceChildren(...recent.map(recentRow));
  $('recent-empty').hidden = recent.length > 0;
  $('join-url').textContent = joinUrl.replace(/^https?:\/\//i, '').replace(/\/$/, '');
}

async function update(path = '/api/admin/queue', button, message) {
  if (actionRunning || (!button && (queueRequest || dialog.open))) return;
  actionRunning = Boolean(button);
  button?.setAttribute('aria-busy', 'true');
  const request = api(path, { method: button ? 'POST' : 'GET' });
  queueRequest = request;
  try {
    const queue = await request;
    // A staff action can supersede a poll that was already in flight.
    if (queueRequest !== request || dialog.open) return;
    setOnline(true);
    if (path === '/api/logout') {
      location.href = '/login';
      return;
    }
    render(queue);
    if (message) showToast(message(queue.serving));
  } catch (error) {
    if (error.status === 401) {
      location.href = '/login';
      return;
    }
    if (queueRequest !== request) return;
    setOnline(false);
    if (button) showToast(error.message, true);
  } finally {
    if (queueRequest === request) {
      queueRequest = null;
      actionRunning = false;
    }
    button?.removeAttribute('aria-busy');
  }
}

function calledMessage(serving, recall = false) {
  if (!serving) return 'Không còn ai đang chờ';
  return recall ? `Đã gọi lại số ${serving.number}` : `Đã gọi số ${serving.number}`;
}

for (const action of ['next', 'skip', 'recall']) {
  $(`btn-${action}`).onclick = event => {
    update(`/api/admin/${action}`, event.currentTarget, serving => calledMessage(serving, action === 'recall'));
  };
}

$('btn-reset').onclick = async event => {
  const button = event.currentTarget;
  if (await ask('Xoá toàn bộ hàng chờ?', 'Tất cả số đang chờ và đang phục vụ sẽ bị huỷ. Không thể hoàn tác.', 'Xoá hàng chờ')) {
    update('/api/admin/reset', button, () => 'Đã xoá hàng chờ');
  }
};

$('logout').onclick = event => update('/api/logout', event.currentTarget);

document.addEventListener('keydown', event => {
  if (event.key.toLowerCase() !== 'n' || event.repeat || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
  if (dialog.open || document.activeElement?.closest('input, textarea, select, [contenteditable]')) return;
  if (!nextButton.disabled) nextButton.click();
});

update();
setInterval(update, 4000);
