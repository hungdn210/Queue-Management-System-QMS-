export async function api(path, { method = 'GET', body } = {}) {
  const options = { method };
  if (body !== undefined) {
    options.headers = { 'Content-Type': 'application/json' };
    options.body = JSON.stringify(body);
  }

  const response = await fetch(path, options);
  if (response.ok) return response.json();

  const data = await response.json().catch(() => null);
  const error = new Error(data?.error || `Lỗi máy chủ (${response.status}).`);
  error.status = response.status;
  throw error;
}

export const $ = id => document.getElementById(id);

export function formatPhone(phone) {
  return phone.replace(/^(\d{4})(\d{3})(\d{3})$/, '$1 $2 $3');
}

export function clock(iso) {
  return new Date(iso).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' });
}

export function minutesSince(iso) {
  return Math.max(0, Math.floor((Date.now() - Date.parse(iso)) / 60000));
}

export function setOnline(ok) {
  document.body.classList.toggle('offline', !ok);
}

let audio;

export async function chime() {
  try {
    audio ??= new (window.AudioContext || window.webkitAudioContext)();
    await audio.resume();

    const tone = audio.createOscillator();
    const volume = audio.createGain();
    tone.connect(volume);
    volume.connect(audio.destination);

    const start = audio.currentTime;
    tone.frequency.setValueAtTime(659.25, start);
    tone.frequency.setValueAtTime(523.25, start + 0.19);
    for (const time of [start, start + 0.19]) {
      volume.gain.setValueAtTime(0, time);
      volume.gain.linearRampToValueAtTime(0.16, time + 0.02);
      volume.gain.exponentialRampToValueAtTime(0.001, time + 0.18);
    }
    const ended = new Promise(resolve => tone.addEventListener('ended', resolve, { once: true }));
    tone.start(start);
    tone.stop(start + 0.38);
    await ended;
    tone.disconnect();
    volume.disconnect();
  } catch {
    // Browsers may block audio until the user interacts with the page.
  }
}
