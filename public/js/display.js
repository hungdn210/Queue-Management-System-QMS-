import { $, api, chime, clock } from './common.js';

const number = $('d-number');
const soundButton = $('sound-btn');
let lastCall;
let soundOn = false;
let refreshing = false;

async function announce(calledNumber) {
  await chime();
  const speech = window.speechSynthesis;
  const voice = speech?.getVoices().find(item => item.lang.toLowerCase().startsWith('vi'));
  if (!voice) return;
  const message = new SpeechSynthesisUtterance(`Mời số ${calledNumber} đến quầy`);
  message.lang = 'vi-VN';
  message.voice = voice;
  speech.speak(message);
}

function render({ serving, next }) {
  number.textContent = serving?.number ?? '—';
  $('d-sub-called').hidden = !serving;
  $('d-sub-idle').hidden = !!serving;
  const upcoming = next.map(value => {
    const item = document.createElement('li');
    item.textContent = value;
    return item;
  });
  $('d-next').replaceChildren(...upcoming);
  $('d-next-empty').hidden = next.length > 0;

  const call = serving ? `${serving.number}/${serving.calledAt}` : null;
  if (serving && lastCall !== undefined && call !== lastCall) {
    number.classList.remove('flash');
    void number.offsetWidth;
    number.classList.add('flash');
    if (soundOn) announce(serving.number);
  }
  lastCall = call;
}

async function refresh() {
  if (refreshing) return;
  refreshing = true;
  try {
    render(await api('/api/status'));
  } catch {
    // Keep the current numbers visible until the next refresh.
  } finally {
    refreshing = false;
  }
}

function updateClock() {
  $('d-clock').textContent = clock(new Date());
}

async function keepAwake() {
  if (document.visibilityState !== 'visible') return;
  try {
    await navigator.wakeLock?.request('screen');
  } catch {
    // A screen wake lock may be unavailable on this device.
  }
}

soundButton.addEventListener('click', () => {
  soundOn = true;
  chime();
  soundButton.hidden = true;
});

document.addEventListener('visibilitychange', keepAwake);
keepAwake();
updateClock();
setInterval(updateClock, 10000);
refresh();
setInterval(refresh, 3000);
