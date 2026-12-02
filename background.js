import { gh, fetchRepos, getToken, searchCount, slimRun } from './api.js';

const ALARM = 'repo-desk-refresh';   // 레포 목록·배지 (15분)
const WATCH = 'repo-desk-actions';   // Actions 감시·알림 (2분)

function ensureAlarms() {
  chrome.alarms.get(ALARM, a => { if (!a) chrome.alarms.create(ALARM, { periodInMinutes: 15 }); });
  chrome.alarms.get(WATCH, a => { if (!a) chrome.alarms.create(WATCH, { periodInMinutes: 2 }); });
}

chrome.runtime.onInstalled.addListener(() => { ensureAlarms(); refresh(); });
chrome.runtime.onStartup.addListener(() => { ensureAlarms(); refresh(); });
chrome.alarms.onAlarm.addListener(a => {
  if (a.name === ALARM) refresh();
  if (a.name === WATCH) watchActions();
});

/* ---------- 레포 목록 + 배지 ---------- */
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
    await watchActions();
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

/* ---------- Actions 감시 ----------
   감시 대상: 고정 레포 + 최근 3일 안에 push한 레포 + 팝업에서 방금 재실행/수동실행한 레포 (최대 12개)
   실행이 끝나면(성공/실패) 알림을 띄움 */
const NOTIFY = new Set(['success', 'failure', 'timed_out', 'startup_failure']);

let watching = null;
function watchActions() {
  if (!watching) watching = doWatch().catch(() => {}).finally(() => { watching = null; });
  return watching;
}

async function doWatch() {
  if (!(await getToken())) return;
  const local = await chrome.storage.local.get(['runStates', 'runsAt', 'watchExtra', 'repos', 'runs']);
  const { runStates = {}, runsAt = 0, watchExtra = {}, repos = [], runs: prevRuns = {} } = local;
  const { pins = [], notifyActions = true } = await chrome.storage.sync.get(['pins', 'notifyActions']);

  const now = Date.now();
  const recent = await gh('/user/repos?sort=pushed&direction=desc&per_page=10&affiliation=owner,collaborator,organization_member');
  const archived = new Set([
    ...repos.filter(r => r.archived).map(r => r.full_name),
    ...recent.filter(r => r.archived).map(r => r.full_name)
  ]);
  const extra = Object.fromEntries(Object.entries(watchExtra).filter(([, t]) => now - t < 3600e3));
  const watch = [...new Set([
    ...pins,
    ...Object.keys(extra),
    ...recent.filter(r => r.pushed_at && now - new Date(r.pushed_at) < 3 * 86400e3).map(r => r.full_name)
  ])].filter(f => !archived.has(f)).slice(0, 12);

  const results = await Promise.allSettled(watch.map(f => gh(`/repos/${f}/actions/runs?per_page=5`)));
  const runs = {};
  const states = {};
  const toNotify = [];
  results.forEach((res, i) => {
    const full = watch[i];
    if (res.status !== 'fulfilled') {
      if (prevRuns[full]) runs[full] = prevRuns[full];
      return;
    }
    const list = (res.value.workflow_runs || []).map(slimRun);
    if (list[0]) runs[full] = list[0];
    for (const run of list) {
      states[run.id] = run.status;
      const justFinished = runsAt
        && run.status === 'completed'
        && runStates[run.id] !== 'completed'
        && new Date(run.updated_at).getTime() > runsAt - 60e3;
      if (justFinished && NOTIFY.has(run.conclusion)) toNotify.push(run);
    }
  });

  await chrome.storage.local.set({ runs, runStates: states, runsAt: now, watchExtra: extra });
  if (notifyActions) toNotify.forEach(notifyRun);
}

function notifyRun(run) {
  const ok = run.conclusion === 'success';
  const repo = run.repo.split('/')[1] || run.repo;
  chrome.notifications.create(run.url, {
    type: 'basic',
    iconUrl: 'icons/icon128.png',
    title: `${ok ? '✅' : '❌'} ${repo} · ${ok ? '성공' : '실패'}`,
    message: `${run.name}${run.title ? ` — ${run.title}` : ''}`,
    contextMessage: run.branch ? `브랜치 ${run.branch}` : '',
    priority: ok ? 0 : 1
  });
}

chrome.notifications.onClicked.addListener(id => {
  if (id.startsWith('https://')) chrome.tabs.create({ url: id });
  chrome.notifications.clear(id);
});

/* ---------- 팝업과 통신 ---------- */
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
  if (msg?.type === 'watchRepo' && msg.full) {
    chrome.storage.local.get('watchExtra')
      .then(({ watchExtra = {} }) => chrome.storage.local.set({ watchExtra: { ...watchExtra, [msg.full]: Date.now() } }))
      .then(() => send({ ok: true }));
    return true;
  }
});
