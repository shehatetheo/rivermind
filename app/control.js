// Control window: lists open windows and lets you pick one to track.
const api = window.rivermind;
const list = document.getElementById('list');
const dot = document.getElementById('dot');
const statusText = document.getElementById('statusText');
const stopBtn = document.getElementById('stop');
const refreshBtn = document.getElementById('refresh');
const permHint = document.getElementById('permHint');

let status = { sidecar: 'starting', trackedId: null, message: '' };
let windows = [];

function renderStatus() {
  const connected = status.sidecar === 'connected';
  dot.classList.toggle('on', connected && status.trackedId !== null);
  stopBtn.disabled = status.trackedId === null;
  refreshBtn.disabled = !connected;
  if (status.message) statusText.textContent = status.message;
  else if (!connected) statusText.textContent = 'Starting the sidecar…';
  else if (status.trackedId !== null) {
    const w = windows.find((x) => x.id === status.trackedId);
    statusText.textContent = `Overlay is on ${w ? w.title || w.app : 'the picked window'}`;
  } else statusText.textContent = 'Ready. No window picked.';
}

function renderList() {
  list.textContent = '';
  if (!windows.length) {
    const empty = document.createElement('div');
    empty.className = 'empty';
    empty.textContent = 'No windows found yet.';
    list.append(empty);
    return;
  }
  for (const w of windows) {
    const row = document.createElement('button');
    row.className = 'win' + (w.id === status.trackedId ? ' active' : '');

    const thumb = document.createElement('div');
    thumb.className = 'thumb';
    if (w.thumb) thumb.style.backgroundImage = `url(${w.thumb})`;

    const meta = document.createElement('div');
    meta.className = 'meta';
    const title = document.createElement('div');
    title.className = 'title';
    title.textContent = w.title || w.app;
    const sub = document.createElement('div');
    sub.className = 'sub';
    sub.textContent = `${w.app} · ${Math.round(w.w)} × ${Math.round(w.h)}`;
    meta.append(title, sub);

    row.append(thumb, meta);
    if (w.id === status.trackedId) {
      const tag = document.createElement('span');
      tag.className = 'tag';
      tag.textContent = 'Tracking';
      row.append(tag);
    }
    row.addEventListener('click', () => api.track(w.id));
    list.append(row);
  }
}

async function refresh() {
  const res = await api.listWindows();
  windows = res.windows;
  permHint.hidden = res.screenAccess === 'granted' || res.screenAccess === 'unknown';
  renderList();
  renderStatus();
}

api.onStatus((s) => {
  const justConnected = status.sidecar !== 'connected' && s.sidecar === 'connected';
  status = s;
  renderStatus();
  renderList();
  if (justConnected) refresh();
});

refreshBtn.addEventListener('click', refresh);
stopBtn.addEventListener('click', () => api.untrack());
window.addEventListener('focus', () => { if (status.sidecar === 'connected') refresh(); });

api.getStatus().then((s) => {
  status = s;
  renderStatus();
  if (s.sidecar === 'connected') refresh();
  else renderList();
});
