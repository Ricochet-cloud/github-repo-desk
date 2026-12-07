import { gh, fetchRepos, getToken, searchCount, slimRun } from './api.js';
import { pipConfig, pipSay, pipOncePerDay } from './pip.js';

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
    await chrome.action.setBadgeText({ text: '' });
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
    const { counts: prevCounts = null } = await chrome.storage.local.get('counts');
    await chrome.storage.local.set({
      repos, reposAt: Date.now(), login: me.login, avatar: me.avatar_url, counts
    });
    await watchActions();
    await paintBadge();
    pipAfterRefresh(prevCounts, counts).catch(() => {});
    return { ok: true };
  } catch (e) {
    if (e.status === 401) {
      await chrome.action.setBadgeText({ text: '!' });
      await chrome.action.setBadgeBackgroundColor({ color: '#cf222e' });
      pipOncePerDay('token401', '🔑 Repo Desk 토큰이 만료됐거나 잘못됐어!\n새로 넣어줘', {
        mood: 'worried', url: 'https://github.com/settings/personal-access-tokens'
      }).catch(() => {});
    }
    return { ok: false, error: e.message };
  }
}

// 배지 우선순위: 토큰 오류(!) > Actions 실패(빨강 ✕) > 열린 이슈+PR 개수(파랑)
async function paintBadge() {
  const { counts = null, runs = {} } = await chrome.storage.local.get(['counts', 'runs']);
  const { showBadge = true, badgeFail = true } = await chrome.storage.sync.get(['showBadge', 'badgeFail']);
  const failing = Object.entries(runs)
    .filter(([, r]) => r.status === 'completed' && FAILED.has(r.conclusion)
      && Date.now() - new Date(r.updated_at) < 3 * 86400e3)
    .map(([full]) => full.split('/')[1]);
  const n = counts ? counts.issues + counts.prs : 0;
  let text = '';
  let color = '#1f6feb';
  if (badgeFail && failing.length) {
    text = failing.length > 1 ? `✕${failing.length}` : '✕';
    color = '#cf222e';
  } else if (showBadge && n > 0) {
    text = n > 99 ? '99+' : String(n);
  }
  await chrome.action.setBadgeText({ text });
  await chrome.action.setBadgeBackgroundColor({ color });
  if (chrome.action.setBadgeTextColor) await chrome.action.setBadgeTextColor({ color: '#ffffff' });
  const lines = ['Repo Desk'];
  if (counts) lines.push(`열린 이슈 ${counts.issues} · PR ${counts.prs}`);
  if (failing.length) lines.push(`Actions 실패: ${failing.join(', ')}`);
  await chrome.action.setTitle({ title: lines.join('\n') });
}

/* ---------- Actions 감시 ----------
   감시 대상: 고정 레포 + 최근 3일 안에 push한 레포 + 팝업에서 방금 재실행/수동실행한 레포 (최대 12개)
   실행이 끝나면(성공/실패) 알림을 띄움 */
const NOTIFY = new Set(['success', 'failure', 'timed_out', 'startup_failure']);
const FAILED = new Set(['failure', 'timed_out', 'startup_failure']);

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
  await paintBadge();
  if (notifyActions) toNotify.forEach(notifyRun);
}

/* ---------- 핍 연동 ---------- */
async function pipAfterRefresh(prev, now) {
  if (!(await pipConfig()).enabled) return;

  // 새 이슈·PR
  if (prev && now) {
    const di = now.issues - prev.issues;
    const dp = now.prs - prev.prs;
    if (di > 0 || dp > 0) {
      const what = [di > 0 ? `이슈 ${di}개` : '', dp > 0 ? `PR ${dp}개` : ''].filter(Boolean).join(' · ');
      await pipSay(`🐙 새 ${what} 생겼어!\n열린 이슈 ${now.issues} · PR ${now.prs}`, {
        mood: 'happy', url: dp > 0 ? 'https://github.com/pulls' : 'https://github.com/issues'
      });
    }
  }

  // 토큰 만료 3일 전부터 하루 한 번
  const { tokenExp = 0 } = await chrome.storage.local.get('tokenExp');
  const left = tokenExp - Date.now();
  if (tokenExp && left > 0 && left < 3 * 86400e3) {
    const days = Math.floor(left / 86400e3);
    await pipOncePerDay('tokenExp', `🔑 Repo Desk 토큰이 ${days < 1 ? '오늘' : `${days}일 뒤`} 만료돼!\n미리 새로 만들어두자`, {
      mood: 'worried', url: 'https://github.com/settings/personal-access-tokens'
    });
  }
}

async function notifyRun(run) {
  const ok = run.conclusion === 'success';
  const repo = run.repo.split('/')[1] || run.repo;

  // 핍이 켜져 있으면 핍이 말풍선으로 알려줌
  const cfg = await pipConfig();
  if (cfg.enabled) {
    const r = await pipSay(`${ok ? '✅' : '❌'} ${repo} · Actions ${ok ? '성공' : '실패'}\n${run.name}${run.title ? ` — ${run.title}` : ''}`, {
      mood: ok ? 'happy' : 'worried', url: run.url
    });
    if (r.ok && cfg.only) return; // 윈도우 알림은 생략
  }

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
    chrome.storage.local.get('token')
      .then(({ token }) => (token ? paintBadge() : chrome.action.setBadgeText({ text: '' })))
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

/* ---------- 주소창 검색: gh <검색어> [탭] ----------
   예) gh 옷장          → 레포 열기
       gh 옷장 actions  → Actions 페이지 열기  (i·issues / pr / a·actions / s·settings / p·pages / c·commits) */
const SUFFIX = {
  i: 'issues', issue: 'issues', issues: 'issues', 이슈: 'issues',
  pr: 'pulls', pulls: 'pulls',
  a: 'actions', action: 'actions', actions: 'actions', 액션: 'actions',
  s: 'settings', settings: 'settings', 설정: 'settings',
  p: 'settings/pages', pages: 'settings/pages',
  c: 'commits', commits: 'commits', 커밋: 'commits'
};
const SUFFIX_LABEL = { issues: '이슈', pulls: 'PR', actions: 'Actions', settings: '설정', 'settings/pages': 'Pages 설정', commits: '커밋' };

const xml = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[c]));

function parseQuery(text) {
  const words = text.trim().split(/\s+/).filter(Boolean);
  let suffix = '';
  if (words.length > 1 && SUFFIX[words.at(-1).toLowerCase()]) suffix = SUFFIX[words.pop().toLowerCase()];
  return { q: words.join(' ').toLowerCase(), suffix };
}

async function matchRepos(q) {
  const { repos = [] } = await chrome.storage.local.get('repos');
  const { pins = [], groups = {} } = await chrome.storage.sync.get(['pins', 'groups']);
  const scored = [];
  for (const r of repos) {
    const name = r.name.toLowerCase();
    const full = r.full_name.toLowerCase();
    let score = 0;
    if (!q) score = 1;
    else if (name === q || full === q) score = 100;
    else if (name.startsWith(q)) score = 80;
    else if (name.includes(q) || full.includes(q)) score = 60;
    else if ((groups[r.full_name] || []).some(g => g.toLowerCase().includes(q))) score = 45;
    else if ((r.topics || []).some(t => t.includes(q))) score = 40;
    else if ((r.description || '').toLowerCase().includes(q)) score = 30;
    if (!score) continue;
    if (pins.includes(r.full_name)) score += 10;
    if (r.archived) score -= 20;
    scored.push({ r, score, t: new Date(r.pushed_at || 0).getTime() });
  }
  return scored.sort((a, b) => b.score - a.score || b.t - a.t).map(x => x.r);
}

chrome.omnibox.setDefaultSuggestion({ description: 'Repo Desk: 레포 이름이나 설명을 입력하세요 (뒤에 actions · i · pr · s 붙이면 바로 그 페이지)' });

chrome.omnibox.onInputChanged.addListener(async (text, suggest) => {
  const { q, suffix } = parseQuery(text);
  const list = (await matchRepos(q)).slice(0, 6);
  const tail = suffix ? ` <dim>→ ${xml(SUFFIX_LABEL[suffix])}</dim>` : '';
  chrome.omnibox.setDefaultSuggestion({
    description: list[0]
      ? `<match>${xml(list[0].full_name)}</match>${tail} <dim>${xml(list[0].description)}</dim>`
      : `GitHub에서 "${xml(q)}" 검색`
  });
  suggest(list.slice(1).map(r => ({
    content: `${r.full_name}${suffix ? ` ${Object.keys(SUFFIX).find(k => SUFFIX[k] === suffix)}` : ''}`,
    description: `<match>${xml(r.full_name)}</match>${tail} <dim>${xml(r.description)}</dim>`
  })));
});

chrome.omnibox.onInputEntered.addListener(async (text, disposition) => {
  const { q, suffix } = parseQuery(text);
  const [best] = await matchRepos(q);
  const url = best
    ? `${best.html_url}${suffix ? `/${suffix}` : ''}`
    : `https://github.com/search?q=${encodeURIComponent(q)}&type=repositories`;
  if (disposition === 'currentTab') chrome.tabs.update({ url });
  else chrome.tabs.create({ url, active: disposition === 'newForegroundTab' });
});

chrome.storage.onChanged.addListener((ch, area) => {
  if (area === 'sync' && (ch.showBadge || ch.badgeFail)) paintBadge();
});
