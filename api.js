// GitHub REST API 공용 모듈 (popup, background 둘 다 사용)
const API = 'https://api.github.com';

export class GhError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export async function getToken() {
  const { token } = await chrome.storage.local.get('token');
  return token || '';
}

function errorMessage(status, data, res) {
  const m = data?.message || '';
  if (status === 401) return '토큰이 잘못됐거나 만료됐어요. 설정에서 다시 넣어주세요.';
  if ((status === 403 || status === 429) && res.headers.get('x-ratelimit-remaining') === '0') {
    const reset = Number(res.headers.get('x-ratelimit-reset')) * 1000;
    const min = Math.max(1, Math.ceil((reset - Date.now()) / 60000));
    return `API 요청 한도를 넘었어요. 약 ${min}분 뒤에 다시 시도해 주세요.`;
  }
  if (status === 403) return `권한이 부족해요. 토큰 권한을 확인해 주세요. (${m})`;
  if (status === 404) return '찾을 수 없거나, 토큰에 이 레포 권한이 없어요.';
  if (status === 410) return '이 레포에서 해당 기능이 꺼져 있어요.';
  if (status === 422) {
    const detail = (data?.errors || [])
      .map(e => (typeof e === 'string' ? e : e.message || e.code))
      .filter(Boolean)
      .join(', ');
    return `요청이 거절됐어요: ${detail || m}`;
  }
  return m || `요청 실패 (${status})`;
}

// GitHub이 응답 헤더로 토큰 만료일을 알려줌 (만료 없는 토큰이면 헤더 없음)
export function parseTokenExpiry(h) {
  const m = String(h || '').trim().match(/^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}(?::\d{2})?)\s*(UTC|Z|[+-]\d{2}:?\d{2})?$/);
  if (!m) return 0;
  let tz = m[3] || 'Z';
  if (tz === 'UTC') tz = 'Z';
  if (/^[+-]\d{4}$/.test(tz)) tz = `${tz.slice(0, 3)}:${tz.slice(3)}`;
  const t = Date.parse(`${m[1]}T${m[2]}${tz}`);
  return Number.isNaN(t) ? 0 : t;
}

let lastExp = null;
function rememberTokenExpiry(res) {
  if (!res.ok) return;
  const exp = parseTokenExpiry(res.headers.get('github-authentication-token-expiration'));
  if (exp === lastExp) return;
  lastExp = exp;
  chrome.storage.local.set({ tokenExp: exp });
}

export async function request(path, { method = 'GET', body, token } = {}) {
  token = token ?? (await getToken());
  if (!token) throw new GhError(0, '토큰이 설정되지 않았어요.');
  let res;
  try {
    res = await fetch(path.startsWith('http') ? path : API + path, {
      method,
      cache: 'no-store',
      headers: {
        Accept: 'application/vnd.github+json',
        Authorization: `Bearer ${token}`,
        'X-GitHub-Api-Version': '2022-11-28',
        ...(body ? { 'Content-Type': 'application/json' } : {})
      },
      body: body ? JSON.stringify(body) : undefined
    });
  } catch {
    throw new GhError(-1, '네트워크에 연결할 수 없어요.');
  }
  rememberTokenExpiry(res);
  let data = null;
  if (res.status !== 204) {
    try { data = await res.json(); } catch { /* 본문 없음 */ }
  }
  if (!res.ok) throw new GhError(res.status, errorMessage(res.status, data, res));
  return { data, res };
}

export async function gh(path, opts) {
  return (await request(path, opts)).data;
}

function nextLink(res) {
  const link = res.headers.get('link');
  if (!link) return null;
  const m = link.match(/<([^>]+)>;\s*rel="next"/);
  return m ? m[1] : null;
}

// 저장 공간 아끼려고 필요한 필드만 남김
export function slimRepo(r) {
  return {
    id: r.id,
    name: r.name,
    full_name: r.full_name,
    owner: r.owner?.login || '',
    private: !!r.private,
    archived: !!r.archived,
    fork: !!r.fork,
    description: r.description || '',
    homepage: r.homepage || '',
    html_url: r.html_url,
    pushed_at: r.pushed_at,
    language: r.language || '',
    stargazers_count: r.stargazers_count || 0,
    open_issues_count: r.open_issues_count || 0,
    has_pages: !!r.has_pages,
    topics: r.topics || [],
    default_branch: r.default_branch || 'main'
  };
}

export async function fetchRepos() {
  let url = '/user/repos?sort=pushed&direction=desc&per_page=100&affiliation=owner,collaborator,organization_member';
  const out = [];
  for (let i = 0; i < 10 && url; i++) {
    const { data, res } = await request(url);
    out.push(...data.map(slimRepo));
    url = nextLink(res);
  }
  return out;
}

export async function searchCount(q) {
  const d = await gh(`/search/issues?q=${encodeURIComponent(q)}&per_page=1`);
  return d.total_count;
}

export function slimRun(w) {
  return {
    id: w.id,
    name: w.name,
    title: w.display_title,
    status: w.status,
    conclusion: w.conclusion,
    branch: w.head_branch,
    event: w.event,
    url: w.html_url,
    created_at: w.created_at,
    updated_at: w.updated_at,
    started_at: w.run_started_at,
    attempt: w.run_attempt || 1,
    repo: w.repository?.full_name || ''
  };
}
