import { $, api, formatPhone } from './common.js';

const nameInput = $('name');
const phoneInput = $('phone');
const submit = $('submit');
const formError = $('form-error');

nameInput.value = localStorage.getItem('qms_name') || '';
phoneInput.value = formatPhone(localStorage.getItem('qms_phone') || '');

async function refreshStatus() {
  try {
    const { serving, waiting } = await api('/api/status');
    $('serving').textContent = serving ? `Số ${serving.number}` : '—';
    $('waiting').textContent = waiting;
  } catch {
    // Keep the last status visible until the next refresh.
  }
}

async function showExistingTicket() {
  const code = localStorage.getItem('qms_ticket');
  if (!code) return;
  try {
    const ticket = await api(`/api/tickets/${encodeURIComponent(code)}`);
    if (localStorage.getItem('qms_ticket') !== code) return;
    if (ticket.status === 'waiting' || ticket.status === 'called') {
      $('existing').href = `/t/${encodeURIComponent(code)}`;
      $('existing-number').textContent = ticket.number;
      $('existing').hidden = false;
    } else {
      localStorage.removeItem('qms_ticket');
    }
  } catch {
    // The join form can still be used if the stored ticket can't be loaded.
  }
}

function showError(message, input) {
  formError.textContent = message;
  formError.hidden = false;
  input?.setAttribute('aria-invalid', 'true');
  input?.focus();
}

for (const input of [nameInput, phoneInput]) {
  input.addEventListener('input', () => {
    input.removeAttribute('aria-invalid');
    formError.hidden = true;
  });
}

$('join-form').addEventListener('submit', async event => {
  event.preventDefault();
  if (submit.disabled) return;
  const name = nameInput.value.trim();
  const phone = phoneInput.value.replace(/[\s.()-]/g, '').replace(/^00/, '+').replace(/^\+?84/, '0');
  if (!name) return showError('Vui lòng nhập họ tên.', nameInput);
  if (!/^0(3|5|7|8|9)\d{8}$/.test(phone) && !/^\+[1-9]\d{7,14}$/.test(phone)) {
    return showError('Số điện thoại chưa đúng. Ví dụ: 0912 345 678, hoặc số nước ngoài bắt đầu bằng +.', phoneInput);
  }

  formError.hidden = true;
  submit.setAttribute('aria-busy', 'true');
  submit.disabled = true;
  try {
    const { code } = await api('/api/tickets', { method: 'POST', body: { name, phone } });
    localStorage.setItem('qms_ticket', code);
    localStorage.setItem('qms_name', name);
    localStorage.setItem('qms_phone', phone);
    location.href = `/t/${encodeURIComponent(code)}`;
  } catch (error) {
    showError(error.message);
    submit.removeAttribute('aria-busy');
    submit.disabled = false;
  }
});

refreshStatus();
setInterval(refreshStatus, 15000);
showExistingTicket();
