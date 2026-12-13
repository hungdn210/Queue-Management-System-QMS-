import { $, api } from './common.js';

const password = $('password');
const submit = $('login-submit');
const loginError = $('login-error');

function showError(message) {
  loginError.textContent = message;
  loginError.hidden = false;
  password.setAttribute('aria-invalid', 'true');
  password.focus();
  password.select();
}

password.addEventListener('input', () => {
  password.removeAttribute('aria-invalid');
  loginError.hidden = true;
});

$('login-form').addEventListener('submit', async event => {
  event.preventDefault();
  if (submit.hasAttribute('aria-busy')) return;
  if (!password.value) return showError('Vui lòng nhập mật khẩu.');

  loginError.hidden = true;
  submit.setAttribute('aria-busy', 'true');
  try {
    await api('/api/login', { method: 'POST', body: { password: password.value } });
    location.href = '/admin';
  } catch (error) {
    showError(error.message);
    submit.removeAttribute('aria-busy');
  }
});
