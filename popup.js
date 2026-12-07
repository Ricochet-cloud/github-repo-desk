import { gh, slimRepo, slimRun } from './api.js';
import { pipSay, PIP_DEFAULT_PORT } from './pip.js';

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];

/* ---------- 아이콘 ---------- */
const svg = (d, extra = '') =>
  `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" ${extra}>${d}</svg>`;
const I = {
  star: svg('<path d="M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8-4.3-4.1 5.9-.9z"/>'),
  ext: svg('<path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/>'),
  chev: svg('<path d="M9 6l6 6-6 6"/>'),
  chevDown: svg('<path d="M6 9l6 6 6-6"/>', 'width="14" height="14"'),
  play: svg('<circle cx="12" cy="12" r="9"/><path d="M10 8.5v7l6-3.5z" fill="currentColor"/>'),
  back: svg('<path d="M15 6l-6 6 6 6"/>'),
  refresh: svg('<path d="M20 11a8 8 0 1 0-2.3 5.7"/><path d="M20 4v7h-7"/>'),
  plus: svg('<path d="M12 5v14M5 12h14"/>'),
  gear: svg('<path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2"/><circle cx="9" cy="17" r="2"/>')
};

const LANG = {
  JavaScript: '#f1e05a', TypeScript: '#3178c6', Python: '#3572A5', HTML: '#e34c26', CSS: '#563d7c',
  Java: '#b07219', C: '#555555', 'C++': '#f34b7d', 'C#': '#178600', Go: '#00ADD8', Rust: '#dea584',
  Kotlin: '#A97BFF', Swift: '#F05138', PHP: '#4F5D95', Shell: '#89e051', Ruby: '#701516', Dart: '#00B4AB',
  Vue: '#41b883', 'Jupyter Notebook': '#DA5B0B', Assembly: '#6E4C13', PowerShell: '#012456', SCSS: '#c6538c'
};

/* ---------- 상태 ---------- */
const state = {
  repos: [], pins: [], login: '', avatar: '', counts: null, reposAt: 0,
  filter: 'all', q: '', sel: 0, view: [],
  current: null, tab: 'commits', prevView: 'v-list',
  runs: {}, allRuns: [], aFilter: 'all',
  groups: {}, baseDir: '', tokenExp: 0
};
const DEFAULT_DIR = '$env:USERPROFILE\\Downloads';
const FILTERS = [['all', '전체'], ['pinned', '★ 고정'], ['public', '공개'], ['private', '비공개'], ['pages', 'Pages'], ['archived', '보관됨']];
const tabCache = new Map();

/* ---------- 유틸 ---------- */
function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function ago(iso) {
  if (!iso) return '';
  const d = (Date.now() - new Date(iso)) / 1000;
  if (d < 60) return '방금';
  if (d < 3600) return `${Math.floor(d / 60)}분 전`;
  if (d < 86400) return `${Math.floor(d / 3600)}시간 전`;
  if (d < 86400 * 30) return `${Math.floor(d / 86400)}일 전`;
  if (d < 86400 * 365) return `${Math.floor(d / 86400 / 30)}개월 전`;
  return `${Math.floor(d / 86400 / 365)}년 전`;
}
function openUrl(url, active = true) {
  chrome.tabs.create({ url, active });
}
function show(id) {
  stopLive();
  $$('.view').forEach(v => v.classList.toggle('hidden', v.id !== id));
}
const visible = id => !$(`#${id}`).classList.contains('hidden');
let toastTimer;
function toast(msg, kind = '') {
  const t = $('#toast');
  t.textContent = msg;
  t.className = `toast show ${kind}`;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.className = 'toast'; }, kind === 'err' ? 4500 : 2200);
}
function busy(btn, on) {
  btn.disabled = on;
  btn.classList.toggle('busy', on);
}
const findRepo = full => state.repos.find(r => r.full_name === full);
const persistRepos = () => chrome.storage.local.set({ repos: state.repos });
const empty = (msg, extra = '') => `<div class="empty-box">${msg}${extra}</div>`;

function badges(r) {
  let b = r.private ? '<span class="badge priv">비공개</span>' : '<span class="badge pub">공개</span>';
  if (r.archived) b += '<span class="badge arch">보관됨</span>';
  if (r.fork) b += '<span class="badge">fork</span>';
  if (r.has_pages) b += '<span class="badge pages">Pages</span>';
  return b;
}

/* ---------- 초기화 ---------- */
async function init() {
  $('#btn-new').innerHTML = I.plus;
  $('#btn-actions').innerHTML = I.play;
  $('#a-refresh').innerHTML = I.refresh;
  $('#btn-refresh').innerHTML = I.refresh;
  $('#btn-settings').innerHTML = I.gear;
  $('#d-open').innerHTML = I.ext;
  $$('[data-back]').forEach(b => { b.innerHTML = I.back; });

  const st = await chrome.storage.local.get(['token', 'repos', 'reposAt', 'login', 'avatar', 'counts', 'runs', 'tokenExp']);
  const sy = await chrome.storage.sync.get(['pins', 'showBadge', 'notifyActions', 'badgeFail', 'groups', 'baseDir', 'lastFilter', 'pipEnabled', 'pipPort', 'pipOnly']);
  state.pins = sy.pins || [];
  state.runs = st.runs || {};
  state.groups = sy.groups || (await chrome.storage.local.get('groups')).groups || {};
  state.baseDir = sy.baseDir || '';
  state.tokenExp = st.tokenExp || 0;
  state.filter = sy.lastFilter || 'all';
  $('#s-badge').checked = sy.showBadge !== false;
  $('#s-notify').checked = sy.notifyActions !== false;
  $('#s-badgefail').checked = sy.badgeFail !== false;
  $('#s-dir').value = state.baseDir;
  $('#s-pip').checked = !!sy.pipEnabled;
  $('#s-piponly').checked = sy.pipOnly !== false;
  $('#s-pipport').value = sy.pipPort || PIP_DEFAULT_PORT;
  $('#s-pip-more').classList.toggle('hidden', !sy.pipEnabled);
  const { pipKey } = await chrome.storage.local.get('pipKey');
  $('#s-pipkey').placeholder = pipKey ? '저장된 키 있음 · 바꾸려면 새로 붙여넣기' : '핍 연동 키';

  if (!st.token) { openSettings(true); return; }

  Object.assign(state, {
    repos: st.repos || [], reposAt: st.reposAt || 0, login: st.login || '',
    avatar: st.avatar || '', counts: st.counts || null
  });
  show('v-list');
  renderHeader();
  renderFilters();
  renderList();
  $('#q').focus();
  if (!st.reposAt || Date.now() - st.reposAt > 60_000) refresh();
}

async function refresh() {
  const btn = $('#btn-refresh');
  btn.classList.add('spinning');
  if (!state.repos.length) $('#list').innerHTML = '<li class="loading"><span class="spinner"></span>레포 불러오는 중…</li>';
  const r = await chrome.runtime.sendMessage({ type: 'refresh' });
  btn.classList.remove('spinning');
  if (!r?.ok) {
    toast(r?.error || '불러오기에 실패했어요', 'err');
    renderList();
    return;
  }
  const st = await chrome.storage.local.get(['repos', 'reposAt', 'login', 'avatar', 'counts', 'runs', 'tokenExp']);
  Object.assign(state, st, { runs: st.runs || {}, tokenExp: st.tokenExp || 0 });
  tabCache.clear();
  renderHeader();
  renderList();
}

/* ---------- 목록 ---------- */
function renderHeader() {
  const av = $('#avatar');
  if (state.avatar) { av.src = state.avatar; av.classList.remove('hidden'); }
  $('#who').textContent = state.login
    ? `@${state.login}${state.reposAt ? ` · ${ago(state.reposAt)} 동기화` : ''}`
    : '';
  const c = state.counts;
  const total = state.repos.filter(r => !r.archived).length;
  const login = encodeURIComponent(state.login);
  $('#counts').innerHTML = (c ? `
    <button class="count" data-url="https://github.com/search?q=is%3Aopen+is%3Aissue+archived%3Afalse+user%3A${login}&type=issues">열린 이슈 <b>${c.issues}</b></button>
    <button class="count" data-url="https://github.com/search?q=is%3Aopen+is%3Apr+archived%3Afalse+user%3A${login}&type=pullrequests">열린 PR <b>${c.prs}</b></button>` : '')
    + `<span class="count plain">레포 <b>${total}</b></span>`;
  renderBanner();
}

function expInfo() {
  if (!state.tokenExp) return null;
  const ms = state.tokenExp - Date.now();
  return { ms, days: Math.floor(ms / 86400e3), date: new Date(state.tokenExp).toLocaleDateString('ko-KR') };
}

function renderBanner() {
  const b = $('#banner');
  const e = expInfo();
  if (!e || e.days > 7) { b.classList.add('hidden'); return; }
  b.classList.remove('hidden');
  b.classList.toggle('bad', e.ms <= 0);
  b.innerHTML = `${e.ms <= 0 ? '토큰이 만료됐어요' : e.days < 1 ? '토큰이 오늘 만료돼요' : `토큰이 ${e.days}일 뒤 만료돼요`} (${e.date})
    <button class="link" data-url="https://github.com/settings/personal-access-tokens">토큰 관리</button>`;
}

function groupNames() {
  const count = {};
  Object.values(state.groups).flat().forEach(g => { count[g] = (count[g] || 0) + 1; });
  return Object.keys(count).sort((a, b) => count[b] - count[a] || a.localeCompare(b, 'ko'));
}

function renderFilters() {
  const names = groupNames();
  if (state.filter.startsWith('g:') && !names.includes(state.filter.slice(2))) state.filter = 'all';
  $('#filters').innerHTML = FILTERS.map(([f, t]) => `<button data-f="${f}" class="chip${state.filter === f ? ' on' : ''}">${t}</button>`).join('')
    + names.map(g => `<button data-f="g:${esc(g)}" class="chip group${state.filter === `g:${g}` ? ' on' : ''}">#${esc(g)}</button>`).join('');
}

function filtered() {
  const q = state.q.trim().toLowerCase();
  const pinned = new Set(state.pins);
  const list = state.repos.filter(x => {
    switch (state.filter) {
      case 'all': if (x.archived) return false; break;
      case 'pinned': if (!pinned.has(x.full_name)) return false; break;
      case 'public': if (x.private || x.archived) return false; break;
      case 'private': if (!x.private || x.archived) return false; break;
      case 'pages': if (!x.has_pages) return false; break;
      case 'archived': if (!x.archived) return false; break;
      default:
        if (state.filter.startsWith('g:') && !(state.groups[x.full_name] || []).includes(state.filter.slice(2))) return false;
    }
    if (!q) return true;
    return [x.full_name, x.description, x.language, ...(x.topics || []), ...(state.groups[x.full_name] || [])]
      .some(v => v && v.toLowerCase().includes(q));
  });
  const time = r => (r.pushed_at ? new Date(r.pushed_at).getTime() : 0);
  return list.sort((a, b) =>
    (pinned.has(b.full_name) - pinned.has(a.full_name)) || (time(b) - time(a)));
}

function itemHTML(r, i) {
  const pinned = state.pins.includes(r.full_name);
  const name = r.owner === state.login ? r.name : r.full_name;
  const lang = r.language
    ? `<span class="lang"><i style="background:${LANG[r.language] || '#8b949e'}"></i>${esc(r.language)}</span>`
    : '';
  return `<li class="repo${i === state.sel ? ' sel' : ''}" data-full="${esc(r.full_name)}">
    <button class="pin${pinned ? ' on' : ''}" title="${pinned ? '고정 해제' : '맨 위에 고정'}">${I.star}</button>
    <div class="main">
      <div class="row1"><span class="name">${esc(name)}</span>${runDot(state.runs[r.full_name])}${badges(r)}</div>
      ${r.description ? `<div class="desc">${esc(r.description)}</div>` : ''}
      <div class="meta">${lang}<span>${ago(r.pushed_at)}</span>${r.stargazers_count ? `<span>★ ${r.stargazers_count}</span>` : ''}${(state.groups[r.full_name] || []).map(g => `<span class="gtag">#${esc(g)}</span>`).join('')}</div>
    </div>
    <button class="more" title="자세히 보기">${I.chev}</button>
  </li>`;
}

function renderList() {
  state.view = filtered();
  if (state.sel >= state.view.length) state.sel = Math.max(0, state.view.length - 1);
  $('#list').innerHTML = state.view.map(itemHTML).join('');
  const em = $('#empty');
  if (state.view.length) { em.classList.add('hidden'); return; }
  em.classList.remove('hidden');
  em.textContent = !state.repos.length ? '레포가 없어요. ↻ 로 새로고침해 보세요.'
    : state.filter === 'pinned' && !state.q ? '★ 를 눌러 자주 쓰는 레포를 고정해 보세요.'
    : '조건에 맞는 레포가 없어요.';
}

function paintSel() {
  $$('#list .repo').forEach((li, i) => li.classList.toggle('sel', i === state.sel));
  $$('#list .repo')[state.sel]?.scrollIntoView({ block: 'nearest' });
}

async function togglePin(full) {
  const i = state.pins.indexOf(full);
  if (i >= 0) state.pins.splice(i, 1); else state.pins.push(full);
  await chrome.storage.sync.set({ pins: state.pins });
  renderList();
}

$('#list').addEventListener('click', e => {
  const li = e.target.closest('.repo');
  if (!li) return;
  const full = li.dataset.full;
  if (e.target.closest('.pin')) return togglePin(full);
  if (e.target.closest('.more')) return openDetail(full);
  openUrl(findRepo(full).html_url, !(e.ctrlKey || e.metaKey));
});
$('#list').addEventListener('auxclick', e => {
  const li = e.target.closest('.repo');
  if (e.button === 1 && li) openUrl(findRepo(li.dataset.full).html_url, false);
});

$('#q').addEventListener('input', e => {
  state.q = e.target.value;
  state.sel = 0;
  renderList();
});
$('#q').addEventListener('keydown', e => {
  const n = state.view.length;
  if (e.key === 'ArrowDown') { state.sel = Math.min(n - 1, state.sel + 1); paintSel(); e.preventDefault(); }
  else if (e.key === 'ArrowUp') { state.sel = Math.max(0, state.sel - 1); paintSel(); e.preventDefault(); }
  else if (e.key === 'Enter') {
    const r = state.view[state.sel];
    if (!r) return;
    if (e.shiftKey) openDetail(r.full_name);
    else openUrl(r.html_url, !e.ctrlKey);
  }
});

$('#filters').addEventListener('click', e => {
  const b = e.target.closest('.chip');
  if (!b) return;
  state.filter = b.dataset.f;
  state.sel = 0;
  $$('#filters .chip').forEach(c => c.classList.toggle('on', c === b));
  chrome.storage.sync.set({ lastFilter: state.filter });
  renderList();
});

$('#btn-refresh').onclick = refresh;
$('#btn-settings').onclick = () => openSettings(false);
$('#btn-new').onclick = openNew;
$('#btn-actions').onclick = openAllActions;

// 백그라운드가 Actions 상태를 갱신하면 목록의 점도 바로 갱신
chrome.storage.onChanged.addListener((ch, area) => {
  if (area === 'local' && ch.runs) {
    state.runs = ch.runs.newValue || {};
    if (visible('v-list')) renderList();
  }
  if (area === 'local' && ch.tokenExp) {
    state.tokenExp = ch.tokenExp.newValue || 0;
    renderBanner();
  }
});

// data-url 이 붙은 건 전부 새 탭으로
document.addEventListener('click', e => {
  const a = e.target.closest('[data-url]');
  if (!a) return;
  e.preventDefault();
  openUrl(a.dataset.url, !(e.ctrlKey || e.metaKey));
});

$$('[data-back]').forEach(b => b.addEventListener('click', () => {
  show('v-list');
  renderHeader();
  renderFilters();
  renderList();
  $('#q').focus();
}));

/* ---------- 상세 ---------- */
function openDetail(full) {
  state.current = findRepo(full);
  if (!state.current) return;
  show('v-detail');
  renderDetailHead();
  $$('#d-tabs button').forEach(b => { b.textContent = b.textContent.replace(/\s\d+$/, ''); });
  setTab('commits');
}

function renderDetailHead() {
  const r = state.current;
  $('#d-name').textContent = r.full_name;
  $('#d-badges').innerHTML = badges(r);
  const desc = $('#d-desc');
  desc.textContent = r.description || '설명 없음';
  desc.classList.toggle('muted', !r.description);
  $('#d-topics').innerHTML = (r.topics || []).map(t => `<span class="topic">${esc(t)}</span>`).join('');
  const u = r.html_url;
  $('#d-links').innerHTML = [
    ['코드', u], ['이슈', `${u}/issues`], ['PR', `${u}/pulls`], ['Actions', `${u}/actions`], ['설정', `${u}/settings`],
    ...(r.homepage ? [['웹사이트', r.homepage]] : [])
  ].map(([t, url]) => `<button class="link" data-url="${esc(url)}">${t}</button>`).join('');
  renderGroups();
}

/* ---------- 그룹 ---------- */
function renderGroups() {
  const r = state.current;
  const mine = state.groups[r.full_name] || [];
  const others = groupNames().filter(g => !mine.includes(g));
  $('#d-groups').innerHTML = mine.map(g =>
    `<span class="gchip">#${esc(g)}<button data-gdel="${esc(g)}" title="그룹에서 빼기">×</button></span>`).join('')
    + `<input id="g-add" list="g-list" placeholder="+ 그룹 추가" maxlength="20" autocomplete="off">
       <datalist id="g-list">${others.map(g => `<option value="${esc(g)}">`).join('')}</datalist>`;
  $('#g-add').addEventListener('keydown', e => {
    if (e.key === 'Enter') { e.preventDefault(); addGroup(e.target.value); }
  });
  $('#g-add').addEventListener('change', e => { if (others.includes(e.target.value.trim())) addGroup(e.target.value); });
}

async function saveGroups() {
  try {
    await chrome.storage.sync.set({ groups: state.groups });
  } catch {
    await chrome.storage.local.set({ groups: state.groups });
    toast('그룹이 많아 이 브라우저에만 저장했어요', 'err');
  }
}

async function addGroup(name) {
  const g = name.trim().replace(/^#/, '').replace(/\s+/g, '-');
  if (!g) return;
  const full = state.current.full_name;
  const list = state.groups[full] || [];
  if (!list.includes(g)) state.groups[full] = [...list, g];
  await saveGroups();
  renderGroups();
  $('#g-add').focus();
}

$('#d-groups').addEventListener('click', async e => {
  const b = e.target.closest('[data-gdel]');
  if (!b) return;
  const full = state.current.full_name;
  state.groups[full] = (state.groups[full] || []).filter(g => g !== b.dataset.gdel);
  if (!state.groups[full].length) delete state.groups[full];
  await saveGroups();
  renderGroups();
});

/* ---------- 명령어 복사 (PowerShell) ---------- */
function commandFor(kind, r) {
  const base = (state.baseDir || DEFAULT_DIR).replace(/[\\/]+$/, '');
  const dir = `${base}\\${r.name}`;
  switch (kind) {
    case 'clone': return `cd "${base}"\ngit clone ${r.html_url}.git`;
    case 'pull': return `cd "${dir}"\ngit pull`;
    case 'am': return `cd "${dir}"\ngit am (Get-ChildItem "$env:USERPROFILE\\Downloads\\*.patch" | Sort-Object LastWriteTime | Select-Object -Last 1).FullName\ngit push`;
    default: return r.html_url;
  }
}

$('#d-cmds').addEventListener('click', async e => {
  const b = e.target.closest('[data-copy]');
  if (!b) return;
  const text = commandFor(b.dataset.copy, state.current);
  try {
    await navigator.clipboard.writeText(text);
    toast(b.dataset.copy === 'am' ? '복사했어요 · 다운로드 폴더의 가장 최근 .patch를 적용해요' : '복사했어요', 'ok');
  } catch {
    toast('복사에 실패했어요', 'err');
  }
});
$('#d-open').onclick = () => state.current && openUrl(state.current.html_url);

$('#d-tabs').addEventListener('click', e => {
  const b = e.target.closest('button');
  if (b) setTab(b.dataset.tab);
});

function setTabCount(tab, n) {
  const b = $(`#d-tabs button[data-tab="${tab}"]`);
  if (b) b.textContent = `${b.textContent.replace(/\s\d+$/, '')} ${n}`;
}

async function setTab(tab) {
  state.tab = tab;
  $$('#d-tabs button').forEach(b => b.classList.toggle('on', b.dataset.tab === tab));
  const body = $('#d-body');
  body.scrollTop = 0;
  stopLive();
  if (tab === 'manage') { renderManage(); return; }
  if (tab === 'actions') { loadRepoActions(); return; }
  const full = state.current.full_name;
  const key = `${full}|${tab}`;
  if (tabCache.has(key)) { body.innerHTML = tabCache.get(key); return; }
  body.innerHTML = '<div class="loading"><span class="spinner"></span>불러오는 중…</div>';
  const still = () => state.current?.full_name === full && state.tab === tab;
  try {
    const html = await loaders[tab](state.current);
    tabCache.set(key, html);
    if (still()) body.innerHTML = html;
  } catch (e) {
    if (still()) body.innerHTML = `<div class="err">${esc(e.message)}</div>`;
  }
}

const PAGES_STATUS = {
  built: ['배포 완료', 'ok'], success: ['배포 완료', 'ok'],
  building: ['배포 중', 'wait'], in_progress: ['배포 중', 'wait'], queued: ['대기 중', 'wait'], pending: ['대기 중', 'wait'],
  errored: ['실패', 'bad'], failure: ['실패', 'bad'], error: ['실패', 'bad'],
  inactive: ['비활성', ''], null: ['알 수 없음', '']
};

const loaders = {
  async commits(r) {
    try {
      const list = await gh(`/repos/${r.full_name}/commits?per_page=10`);
      if (!list.length) return empty('커밋이 없어요');
      return list.map(c => {
        const msg = c.commit.message.split('\n')[0];
        const who = c.author?.login || c.commit.author?.name || '';
        return `<div class="item" data-url="${esc(c.html_url)}">
          <div class="t">${esc(msg)}</div>
          <div class="s"><code>${c.sha.slice(0, 7)}</code> · ${esc(who)} · ${ago(c.commit.author?.date)}</div>
        </div>`;
      }).join('');
    } catch (e) {
      if (e.status === 409) return empty('아직 커밋이 없는 빈 레포예요');
      throw e;
    }
  },

  async issues(r) {
    const newBtn = `<button class="btn small" data-url="${esc(r.html_url)}/issues/new">+ 새 이슈</button>`;
    let list;
    try {
      list = (await gh(`/repos/${r.full_name}/issues?state=open&per_page=30&sort=updated`)).filter(i => !i.pull_request);
    } catch (e) {
      if (e.status === 410) return empty('이 레포는 이슈 기능이 꺼져 있어요');
      throw e;
    }
    setTabCount('issues', list.length);
    if (!list.length) return empty('열린 이슈가 없어요 🎉', `<div class="mt">${newBtn}</div>`);
    return `<div class="bar">${newBtn}</div>` + list.map(i => {
      const labels = (i.labels || []).slice(0, 3)
        .map(l => `<span class="label" style="--c:#${esc(l.color || '8b949e')}">${esc(l.name)}</span>`).join('');
      return `<div class="item" data-url="${esc(i.html_url)}">
        <div class="t"><span class="num">#${i.number}</span> ${esc(i.title)}</div>
        <div class="s">${esc(i.user?.login)} · ${ago(i.updated_at)}${i.comments ? ` · 💬 ${i.comments}` : ''} ${labels}</div>
      </div>`;
    }).join('');
  },

  async pulls(r) {
    const list = await gh(`/repos/${r.full_name}/pulls?state=open&per_page=30&sort=updated`);
    setTabCount('pulls', list.length);
    const cmp = `<button class="btn small" data-url="${esc(r.html_url)}/compare">+ 새 PR</button>`;
    if (!list.length) return empty('열린 PR이 없어요', `<div class="mt">${cmp}</div>`);
    return `<div class="bar">${cmp}</div>` + list.map(p => `
      <div class="item" data-url="${esc(p.html_url)}">
        <div class="t"><span class="num">#${p.number}</span> ${esc(p.title)}${p.draft ? ' <span class="badge">draft</span>' : ''}</div>
        <div class="s">${esc(p.user?.login)} · <code>${esc(p.head?.ref)}</code> → <code>${esc(p.base?.ref)}</code> · ${ago(p.updated_at)}</div>
      </div>`).join('');
  },

  async pages(r) {
    const settings = `<button class="btn small" data-url="${esc(r.html_url)}/settings/pages">Pages 설정</button>`;
    let p;
    try {
      p = await gh(`/repos/${r.full_name}/pages`);
    } catch (e) {
      if (e.status === 404) return empty('GitHub Pages가 꺼져 있어요', `<div class="mt">${settings}</div>`);
      throw e;
    }
    let build = null;
    try {
      if (p.build_type === 'workflow') {
        const deps = await gh(`/repos/${r.full_name}/deployments?environment=github-pages&per_page=1`);
        if (deps[0]) {
          const sts = await gh(`/repos/${r.full_name}/deployments/${deps[0].id}/statuses?per_page=1`);
          build = { status: sts[0]?.state || 'pending', at: sts[0]?.created_at || deps[0].created_at, sha: deps[0].sha };
        }
      } else {
        const b = await gh(`/repos/${r.full_name}/pages/builds/latest`);
        build = { status: b.status, at: b.created_at, error: b.error?.message, sha: b.commit };
      }
    } catch { /* 권한 없으면 상태만 생략 */ }

    const [label, cls] = PAGES_STATUS[build?.status ?? p.status] || [build?.status || p.status || '알 수 없음', ''];
    const src = p.build_type === 'workflow'
      ? 'GitHub Actions'
      : `${esc(p.source?.branch || '')} ${esc(p.source?.path || '')}`;
    return `<div class="pages-box">
      <div class="pages-row"><span class="pill ${cls}">${label}</span>${build?.at ? `<span class="muted">${ago(build.at)}</span>` : ''}</div>
      ${build?.error ? `<div class="err">${esc(build.error)}</div>` : ''}
      <div class="kv"><span>주소</span><a href="#" data-url="${esc(p.html_url)}">${esc(p.html_url)}</a></div>
      <div class="kv"><span>소스</span><b>${src}</b></div>
      ${build?.sha ? `<div class="kv"><span>커밋</span><code>${esc(String(build.sha).slice(0, 7))}</code></div>` : ''}
      ${p.https_enforced ? '<div class="kv"><span>HTTPS</span><b>강제 적용</b></div>' : ''}
      <div class="mt row">
        <button class="btn small primary" data-url="${esc(p.html_url)}">사이트 열기</button>
        ${settings}
        ${p.build_type === 'workflow' ? `<button class="btn small" data-url="${esc(r.html_url)}/actions">Actions</button>` : ''}
      </div>
    </div>`;
  }
};

/* ---------- Actions ---------- */
const RUN_ST = run => {
  if (run.status !== 'completed') return run.status === 'in_progress' ? ['run', '실행 중'] : ['wait', '대기 중'];
  return ({
    success: ['ok', '성공'], failure: ['bad', '실패'], timed_out: ['bad', '시간 초과'], startup_failure: ['bad', '시작 실패'],
    cancelled: ['off', '취소됨'], skipped: ['off', '건너뜀'], neutral: ['off', '중립'], stale: ['off', '만료'],
    action_required: ['wait', '승인 필요']
  })[run.conclusion] || ['off', run.conclusion || '알 수 없음'];
};
const EVENT = { push: 'push', pull_request: 'PR', workflow_dispatch: '수동', schedule: '예약', dynamic: '자동', release: '릴리스' };
const FAILED = new Set(['failure', 'timed_out', 'startup_failure']);
const expanded = new Set();
const wfCache = new Map();
let liveTimer;

function runDot(run) {
  if (!run) return '';
  const [cls, label] = RUN_ST(run);
  return `<span class="rundot st-${cls}" title="Actions: ${label} · ${esc(run.name)} · ${ago(run.updated_at)}"></span>`;
}

function dur(a, b) {
  if (!a) return '';
  const s = Math.max(0, Math.round(((b ? new Date(b) : Date.now()) - new Date(a)) / 1000));
  if (s < 60) return `${s}초`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}분 ${s % 60}초`;
  return `${Math.floor(m / 60)}시간 ${m % 60}분`;
}

function runHTML(run, showRepo) {
  const [cls, label] = RUN_ST(run);
  const live = run.status !== 'completed';
  const failed = FAILED.has(run.conclusion);
  const repoName = run.repo.split('/')[1] || run.repo;
  const act = live
    ? '<button class="mini" data-act="cancel" title="실행 취소">취소</button>'
    : `<button class="mini" data-act="${failed ? 'rerun-failed' : 'rerun'}" title="${failed ? '실패한 job만 다시 실행' : '전체 다시 실행'}">재실행</button>`;
  return `<div class="run${expanded.has(String(run.id)) ? ' open' : ''}" data-run="${run.id}" data-full="${esc(run.repo)}">
    <div class="run-row">
      <span class="st st-${cls}" title="${label}"></span>
      <div class="run-main" data-url="${esc(run.url)}">
        <div class="t">${showRepo ? `<span class="repo-tag">${esc(repoName)}</span>` : ''}${esc(run.title || run.name)}</div>
        <div class="s">${esc(run.name)} · <code>${esc(run.branch || '')}</code> · ${EVENT[run.event] || esc(run.event)} · ${ago(run.created_at)} · ${live ? '⏱ ' : ''}${dur(run.started_at, live ? null : run.updated_at)}${run.attempt > 1 ? ` · ${run.attempt}회차` : ''}</div>
      </div>
      <div class="run-act">${act}<button class="mini icon-mini" data-act="jobs" title="job 보기">${I.chevDown}</button></div>
    </div>
    <div class="jobs${expanded.has(String(run.id)) ? '' : ' hidden'}"></div>
  </div>`;
}

function jobHTML(j) {
  const [cls, label] = RUN_ST(j);
  const steps = j.steps || [];
  const cur = j.status === 'in_progress' ? steps.find(s => s.status === 'in_progress') : null;
  const bad = steps.filter(s => FAILED.has(s.conclusion));
  return `<div class="job" data-url="${esc(j.html_url)}"><span class="st st-${cls}" title="${label}"></span><span class="jn">${esc(j.name)}</span><span class="jd">${dur(j.started_at, j.status === 'completed' ? j.completed_at : null)}</span></div>
    ${cur ? `<div class="step">▸ ${esc(cur.name)}</div>` : ''}
    ${bad.map(s => `<div class="step bad">✕ ${esc(s.name)}</div>`).join('')}`;
}

async function loadJobs(runEl) {
  const box = $('.jobs', runEl);
  if (!box.innerHTML.trim()) box.innerHTML = '<div class="loading sm"><span class="spinner"></span></div>';
  try {
    const d = await gh(`/repos/${runEl.dataset.full}/actions/runs/${runEl.dataset.run}/jobs?per_page=50`);
    box.innerHTML = d.jobs.length ? d.jobs.map(jobHTML).join('') : '<div class="step">job 없음</div>';
  } catch (e) {
    box.innerHTML = `<div class="err">${esc(e.message)}</div>`;
  }
}

function toggleJobs(runEl) {
  const id = runEl.dataset.run;
  const box = $('.jobs', runEl);
  if (expanded.has(id)) {
    expanded.delete(id);
    runEl.classList.remove('open');
    box.classList.add('hidden');
    return;
  }
  expanded.add(id);
  runEl.classList.add('open');
  box.classList.remove('hidden');
  loadJobs(runEl);
}

function reopenJobs(root) {
  $$('.run.open', root).forEach(loadJobs);
}

function stopLive() { clearTimeout(liveTimer); }
function scheduleLive(runs) {
  stopLive();
  // 진행 중인 실행이 있으면 8초마다 자동 갱신
  if (runs.some(r => r.status !== 'completed')) liveTimer = setTimeout(reloadActions, 8000);
}
function reloadActions() {
  if (visible('v-actions')) return loadAllActions(true);
  if (visible('v-detail') && state.tab === 'actions') return loadRepoActions(true);
}

const NO_PERM = '토큰에 Actions 권한이 없어요. GitHub 토큰 설정에서 Actions: Read and write를 추가해 주세요.';

async function loadRepoActions(silent = false) {
  const r = state.current;
  const full = r.full_name;
  const body = $('#d-body');
  if (!silent) {
    expanded.clear();
    body.innerHTML = '<div class="loading"><span class="spinner"></span>불러오는 중…</div>';
  }
  const still = () => state.current?.full_name === full && state.tab === 'actions' && visible('v-detail');
  try {
    let wfs = wfCache.get(full);
    const [runsData, wfData] = await Promise.all([
      gh(`/repos/${full}/actions/runs?per_page=15`),
      wfs ? null : gh(`/repos/${full}/actions/workflows?per_page=50`)
    ]);
    if (wfData) {
      wfs = wfData.workflows.filter(w => w.state === 'active');
      wfCache.set(full, wfs);
    }
    if (!still()) return;
    const runs = runsData.workflow_runs.map(slimRun);
    const keepSel = $('#wf-sel')?.value;
    const top = wfs.length ? `<div class="dispatch">
        <select id="wf-sel">${wfs.map(w => `<option value="${w.id}">${esc(w.name)}</option>`).join('')}</select>
        <button class="btn small primary" id="wf-run" title="${esc(r.default_branch)} 브랜치에서 실행">▶ 수동 실행</button>
      </div>` : '';
    body.innerHTML = top + (runs.length
      ? runs.map(x => runHTML(x, false)).join('')
      : empty(wfs.length ? '아직 실행 기록이 없어요' : '워크플로가 없어요',
        `<div class="mt"><button class="btn small" data-url="${esc(r.html_url)}/actions/new">워크플로 만들기</button></div>`));
    if (keepSel && $('#wf-sel')) $('#wf-sel').value = keepSel;
    $('#wf-run')?.addEventListener('click', dispatchWorkflow);
    reopenJobs(body);
    scheduleLive(runs);
  } catch (e) {
    if (still() && !silent) body.innerHTML = `<div class="err">${esc(e.status === 403 ? NO_PERM : e.message)}</div>`;
  }
}

async function dispatchWorkflow(e) {
  const btn = e.currentTarget;
  const r = state.current;
  busy(btn, true);
  try {
    await gh(`/repos/${r.full_name}/actions/workflows/${$('#wf-sel').value}/dispatches`, {
      method: 'POST', body: { ref: r.default_branch }
    });
    toast('실행 요청했어요. 곧 목록에 나타나요', 'ok');
    chrome.runtime.sendMessage({ type: 'watchRepo', full: r.full_name });
    setTimeout(reloadActions, 3000);
  } catch (err) {
    toast(err.status === 422 ? '이 워크플로는 수동 실행(workflow_dispatch)이 없거나 입력값이 필요해요' : err.message, 'err');
  } finally {
    busy(btn, false);
  }
}

// 재실행 · 취소 · job 펼치기 (상세 탭, 모아보기 공용)
document.addEventListener('click', async e => {
  const b = e.target.closest('[data-act]');
  if (!b) return;
  const runEl = b.closest('.run');
  const act = b.dataset.act;
  if (act === 'jobs') return toggleJobs(runEl);
  const { full, run } = runEl.dataset;
  const path = { cancel: 'cancel', rerun: 'rerun', 'rerun-failed': 'rerun-failed-jobs' }[act];
  busy(b, true);
  try {
    await gh(`/repos/${full}/actions/runs/${run}/${path}`, { method: 'POST' });
    toast(act === 'cancel' ? '취소 요청했어요' : act === 'rerun-failed' ? '실패한 job을 다시 실행해요' : '다시 실행해요', 'ok');
    chrome.runtime.sendMessage({ type: 'watchRepo', full });
    setTimeout(reloadActions, 2500);
  } catch (err) {
    toast(err.status === 403 ? NO_PERM : err.message, 'err');
    busy(b, false);
  }
});

// 모아보기: 고정 레포 + 최근 push한 레포 8개
function watchRepos() {
  const alive = state.repos.filter(r => !r.archived);
  const pinned = alive.filter(r => state.pins.includes(r.full_name));
  const recent = alive.filter(r => !state.pins.includes(r.full_name)).slice(0, 8);
  return [...pinned, ...recent].slice(0, 14);
}

function openAllActions() {
  show('v-actions');
  expanded.clear();
  loadAllActions();
}
$('#a-refresh').onclick = () => loadAllActions();
$('#a-filters').addEventListener('click', e => {
  const b = e.target.closest('.chip');
  if (!b) return;
  state.aFilter = b.dataset.f;
  $$('#a-filters .chip').forEach(c => c.classList.toggle('on', c === b));
  renderAllRuns();
});

async function loadAllActions(silent = false) {
  const box = $('#a-list');
  const repos = watchRepos();
  $('#a-sub').textContent = `고정 ${repos.filter(r => state.pins.includes(r.full_name)).length}개 + 최근 push한 레포 · 총 ${repos.length}개`;
  if (!silent) box.innerHTML = '<div class="loading"><span class="spinner"></span>불러오는 중…</div>';
  const btn = $('#a-refresh');
  btn.classList.add('spinning');
  const res = await Promise.allSettled(repos.map(r => gh(`/repos/${r.full_name}/actions/runs?per_page=4`)));
  btn.classList.remove('spinning');
  if (!visible('v-actions')) return;
  const runs = [];
  let denied = 0;
  res.forEach(x => {
    if (x.status === 'fulfilled') runs.push(...x.value.workflow_runs.map(slimRun));
    else if (x.reason?.status === 403) denied++;
  });
  runs.sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
  state.allRuns = runs;
  if (repos.length && denied === repos.length) {
    box.innerHTML = `<div class="err">${NO_PERM}</div>`;
    return;
  }
  renderAllRuns();
  scheduleLive(runs);
}

function renderAllRuns() {
  const f = state.aFilter;
  const list = state.allRuns.filter(r =>
    f === 'live' ? r.status !== 'completed'
      : f === 'fail' ? FAILED.has(r.conclusion)
        : true);
  const box = $('#a-list');
  box.innerHTML = list.length
    ? list.slice(0, 40).map(r => runHTML(r, true)).join('')
    : empty(f === 'live' ? '진행 중인 실행이 없어요' : f === 'fail' ? '최근 실패한 실행이 없어요 🎉' : '최근 실행 기록이 없어요');
  reopenJobs(box);
}

/* ---------- 관리 탭 ---------- */
function renderManage() {
  const r = state.current;
  const dis = r.archived ? 'disabled' : '';
  $('#d-body').innerHTML = `<div class="form compact">
    ${r.archived ? '<div class="note">보관된 레포는 읽기 전용이라 수정할 수 없어요. 먼저 보관을 해제하세요.</div>' : ''}
    <label class="field"><span>설명</span><textarea id="m-desc" rows="2" maxlength="350" ${dis}>${esc(r.description)}</textarea></label>
    <label class="field"><span>웹사이트</span><input id="m-home" placeholder="https://" value="${esc(r.homepage)}" ${dis}></label>
    <label class="field"><span>토픽 <em>쉼표·띄어쓰기로 구분 · 소문자/숫자/하이픈</em></span><input id="m-topics" value="${esc((r.topics || []).join(', '))}" ${dis} spellcheck="false"></label>
    <button id="m-save" class="btn primary" ${dis}>저장</button>
    <div class="danger-zone">
      <div>
        <b>${r.archived ? '보관 해제' : '보관하기 (Archive)'}</b>
        <p>${r.archived ? '다시 수정하고 push할 수 있게 돼요.' : '레포가 읽기 전용이 돼요. 나중에 언제든 해제할 수 있어요.'}</p>
      </div>
      <button id="m-archive" class="btn ${r.archived ? '' : 'warn'}">${r.archived ? '보관 해제' : '보관하기'}</button>
    </div>
  </div>`;
  $('#m-save').onclick = saveManage;
  $('#m-archive').onclick = archiveClick;
}

async function saveManage() {
  const r = state.current;
  const btn = $('#m-save');
  const desc = $('#m-desc').value.trim();
  const home = $('#m-home').value.trim();
  const topics = [...new Set($('#m-topics').value.toLowerCase().split(/[\s,]+/).filter(Boolean))];
  const bad = topics.find(t => !/^[a-z0-9][a-z0-9-]{0,49}$/.test(t));
  if (bad) return toast(`토픽 "${bad}"은(는) 쓸 수 없어요`, 'err');
  if (topics.length > 20) return toast('토픽은 최대 20개까지예요', 'err');
  if (home && !/^https?:\/\//i.test(home)) return toast('웹사이트는 http:// 또는 https://로 시작해야 해요', 'err');

  const metaChanged = desc !== r.description || home !== r.homepage;
  const topicsChanged = topics.join(',') !== (r.topics || []).join(',');
  if (!metaChanged && !topicsChanged) return toast('바뀐 내용이 없어요');

  busy(btn, true);
  try {
    if (metaChanged) {
      const upd = await gh(`/repos/${r.full_name}`, { method: 'PATCH', body: { description: desc, homepage: home } });
      Object.assign(r, slimRepo(upd));
    }
    if (topicsChanged) {
      const t = await gh(`/repos/${r.full_name}/topics`, { method: 'PUT', body: { names: topics } });
      r.topics = t.names;
    }
    await persistRepos();
    renderDetailHead();
    renderManage();
    toast('저장했어요', 'ok');
  } catch (e) {
    toast(e.message, 'err');
    busy(btn, false);
  }
}

let armTimer;
function archiveClick(e) {
  const btn = e.currentTarget;
  const r = state.current;
  if (!btn.dataset.armed) {
    btn.dataset.armed = '1';
    btn.textContent = r.archived ? '한 번 더 눌러 해제' : '한 번 더 눌러 보관';
    armTimer = setTimeout(() => {
      delete btn.dataset.armed;
      btn.textContent = r.archived ? '보관 해제' : '보관하기';
    }, 3000);
    return;
  }
  clearTimeout(armTimer);
  doArchive(btn);
}

async function doArchive(btn) {
  const r = state.current;
  busy(btn, true);
  try {
    const upd = await gh(`/repos/${r.full_name}`, { method: 'PATCH', body: { archived: !r.archived } });
    Object.assign(r, slimRepo(upd));
    await persistRepos();
    renderDetailHead();
    renderManage();
    toast(r.archived ? '보관했어요' : '보관을 해제했어요', 'ok');
  } catch (e) {
    toast(e.message, 'err');
    busy(btn, false);
  }
}

/* ---------- 새 레포 ---------- */
function openNew() {
  show('v-new');
  $('#n-name').value = '';
  $('#n-desc').value = '';
  $('#n-hint').textContent = '';
  $('#n-name').focus();
}

$('#n-name').addEventListener('input', () => {
  const name = $('#n-name').value.trim();
  const hint = $('#n-hint');
  if (!name) { hint.textContent = ''; hint.className = 'hint'; return; }
  const fixed = name.replace(/[^A-Za-z0-9._-]/g, '-');
  const dup = state.repos.some(r => r.owner === state.login && r.name.toLowerCase() === fixed.toLowerCase());
  if (dup) { hint.textContent = '이미 같은 이름의 레포가 있어요'; hint.className = 'hint err'; return; }
  hint.className = 'hint';
  hint.textContent = fixed !== name
    ? `영문·숫자·. _ - 만 쓸 수 있어서 ${state.login}/${fixed} 로 만들어져요`
    : `${state.login}/${fixed}`;
});

$('#n-create').onclick = async () => {
  const btn = $('#n-create');
  const name = $('#n-name').value.trim();
  if (!name) return toast('이름을 입력해 주세요', 'err');
  if (name === '.' || name === '..') return toast('쓸 수 없는 이름이에요', 'err');
  busy(btn, true);
  try {
    const data = await gh('/user/repos', {
      method: 'POST',
      body: {
        name,
        description: $('#n-desc').value.trim(),
        private: $('input[name="vis"]:checked').value === 'private',
        auto_init: $('#n-readme').checked
      }
    });
    const r = slimRepo(data);
    if (!r.pushed_at) r.pushed_at = new Date().toISOString();
    state.repos.unshift(r);
    await persistRepos();
    toast(`${r.full_name} 만들었어요`, 'ok');
    openDetail(r.full_name);
  } catch (e) {
    toast(e.message, 'err');
  } finally {
    busy(btn, false);
  }
};

/* ---------- 설정 ---------- */
async function openSettings(first) {
  show('v-settings');
  $('#s-back').classList.toggle('hidden', first);
  $('#s-help').open = first;
  const { token } = await chrome.storage.local.get('token');
  $('#s-token').value = '';
  $('#s-token').placeholder = token ? '저장된 토큰 있음 · 바꾸려면 새로 입력' : 'github_pat_… 또는 ghp_…';
  $('#s-remove').classList.toggle('hidden', !token);
  setStatus(token && state.login ? `✓ @${state.login} 계정으로 연결돼 있어요` : '', 'ok');
  const ex = expInfo();
  $('#s-exp').textContent = !token ? ''
    : !ex ? '토큰 만료일: 없음 (또는 아직 확인 전)'
    : ex.ms <= 0 ? `토큰 만료일: ${ex.date} · 만료됨` : `토큰 만료일: ${ex.date} · ${ex.days < 1 ? '오늘 만료' : `${ex.days}일 남음`}`;
  if (first) $('#s-token').focus();
}

function setStatus(msg, kind = '') {
  const s = $('#s-status');
  s.textContent = msg;
  s.className = `status ${kind}`;
}

$('#s-save').onclick = async () => {
  const btn = $('#s-save');
  const token = $('#s-token').value.trim();
  if (!token) return setStatus('토큰을 입력해 주세요', 'err');
  busy(btn, true);
  setStatus('확인 중…');
  try {
    const me = await gh('/user', { token });
    await chrome.storage.local.set({ token, login: me.login, avatar: me.avatar_url });
    state.login = me.login;
    state.avatar = me.avatar_url;
    setStatus(`✓ @${me.login} 계정으로 연결됐어요`, 'ok');
    $('#s-token').value = '';
    show('v-list');
    renderHeader();
    await refresh();
  } catch (e) {
    setStatus(e.message, 'err');
  } finally {
    busy(btn, false);
  }
};
$('#s-token').addEventListener('keydown', e => { if (e.key === 'Enter') $('#s-save').click(); });

$('#s-remove').onclick = async () => {
  await chrome.storage.local.remove(['token', 'repos', 'reposAt', 'login', 'avatar', 'counts', 'runs', 'runStates', 'runsAt', 'tokenExp']);
  await chrome.runtime.sendMessage({ type: 'badge' });
  Object.assign(state, { repos: [], login: '', avatar: '', counts: null, reposAt: 0 });
  tabCache.clear();
  openSettings(true);
  setStatus('토큰을 지웠어요', 'ok');
};

$('#s-notify').onchange = e => chrome.storage.sync.set({ notifyActions: e.target.checked });
$('#s-badgefail').onchange = e => chrome.storage.sync.set({ badgeFail: e.target.checked });
$('#s-dir').onchange = e => {
  state.baseDir = e.target.value.trim();
  chrome.storage.sync.set({ baseDir: state.baseDir });
  toast('저장했어요', 'ok');
};

$('#s-badge').onchange = async e => {
  await chrome.storage.sync.set({ showBadge: e.target.checked });
  await chrome.runtime.sendMessage({ type: 'badge' });
};

/* ---------- 핍 연동 ---------- */
function setPipStatus(msg, kind = '') {
  const s = $('#s-pipstatus');
  s.textContent = msg;
  s.className = `status ${kind}`;
}

$('#s-pip').onchange = async e => {
  await chrome.storage.sync.set({ pipEnabled: e.target.checked });
  $('#s-pip-more').classList.toggle('hidden', !e.target.checked);
};
$('#s-piponly').onchange = e => chrome.storage.sync.set({ pipOnly: e.target.checked });
$('#s-pipport').onchange = e => {
  const port = Math.round(Number(e.target.value));
  if (port >= 1024 && port <= 65535) chrome.storage.sync.set({ pipPort: port });
  else e.target.value = PIP_DEFAULT_PORT;
};
$('#s-pipkey').onchange = async e => {
  const key = e.target.value.trim();
  if (!key) return;
  await chrome.storage.local.set({ pipKey: key });
  e.target.value = '';
  e.target.placeholder = '저장된 키 있음 · 바꾸려면 새로 붙여넣기';
  toast('키를 저장했어요', 'ok');
};

$('#s-piptest').onclick = async () => {
  const keyInput = $('#s-pipkey');
  if (keyInput.value.trim()) await keyInput.onchange({ target: keyInput });
  setPipStatus('핍 부르는 중…');
  const who = state.login ? `@${state.login}` : 'Repo Desk';
  const r = await pipSay(`🐙 Repo Desk 연결 완료!\n${who} 레포 소식은 내가 알려줄게`, { mood: 'happy', test: true });
  const msg = {
    nokey: '연동 키를 먼저 넣어주세요',
    key: '키가 틀렸어요. 핍 설정 → 외부 연동의 키를 다시 복사해 주세요',
    offline: '핍이 꺼져 있거나, 핍 설정에서 "로컬 알림 통로"가 꺼져 있어요 (포트도 확인)',
    http: `핍이 요청을 거절했어요`
  };
  if (r.ok) setPipStatus('✓ 핍이 대답했어요!', 'ok');
  else setPipStatus(msg[r.error] || '연결 실패', 'err');
};

init();
