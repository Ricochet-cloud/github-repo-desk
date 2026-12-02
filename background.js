import { gh, fetchRepos, getToken, searchCount } from './api.js';

const ALARM = 'repo-desk-refresh';

function ensureAlarm() {
  chrome.alarms.get(ALARM, a => {
    if (!a) chrome.alarms.create(ALARM, { periodInMinutes: 15 });
  });
}

chrome.runtime.onInstalled.addListener(() => { ensureAlarm(); refresh(); });
chrome.runtime.onStartup.addListener(() => { ensureAlarm(); refresh(); });
chrome.alarms.onAlarm.addListener(a => { if (a.name === ALARM) refresh(); });

// 동시에 여러 번 눌려도 한 번만 돌게
let running = null;
function refresh() {
  if (!running) running = doRefresh().finally(() => { running = null; });
  return running;
}

async function doRefresh() {
  const token = await getToken();
  if (!token) {
    await paintBadge(null);
    return { ok: false, error: '토큰이 없어요.' };
  }
  try {
    const me = await gh('/user');
    const repos = await fetchRepos();
    let counts = null;
    try {
      const base = `is:open archived:false user:${me.login}`;
      const [issues, prs] = await Promise.all([
        searchCount(`${base} is:issue`),
        searchCount(`${base} is:pr`)
      ]);
      counts = { issues, prs };
    } catch { /* 검색 실패해도 목록은 살림 */ }
    await chrome.storage.local.set({
      repos, reposAt: Date.now(), login: me.login, avatar: me.avatar_url, counts
    });
    await paintBadge(counts);
    return { ok: true };
  } catch (e) {
    if (e.status === 401) {
      await chrome.action.setBadgeText({ text: '!' });
      await chrome.action.setBadgeBackgroundColor({ color: '#cf222e' });
    }
    return { ok: false, error: e.message };
  }
}

async function paintBadge(counts) {
  const { showBadge = true } = await chrome.storage.sync.get('showBadge');
  const n = counts ? counts.issues + counts.prs : 0;
  await chrome.action.setBadgeText({ text: showBadge && n > 0 ? (n > 99 ? '99+' : String(n)) : '' });
  await chrome.action.setBadgeBackgroundColor({ color: '#1f6feb' });
  if (chrome.action.setBadgeTextColor) await chrome.action.setBadgeTextColor({ color: '#ffffff' });
  await chrome.action.setTitle({
    title: counts ? `Repo Desk — 열린 이슈 ${counts.issues} · PR ${counts.prs}` : 'Repo Desk'
  });
}

chrome.runtime.onMessage.addListener((msg, _sender, send) => {
  if (msg?.type === 'refresh') {
    refresh().then(send);
    return true;
  }
  if (msg?.type === 'badge') {
    chrome.storage.local.get('counts')
      .then(({ counts }) => paintBadge(counts || null))
      .then(() => send({ ok: true }));
    return true;
  }
});
