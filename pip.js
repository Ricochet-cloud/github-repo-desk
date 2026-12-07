// 핍(Pip, 픽셀 데스크톱 펫) 연동
// 핍이 켜져 있으면 로컬 알림 통로(http://127.0.0.1:<포트>/say)로 말풍선 알림을 보냄
export const PIP_DEFAULT_PORT = 47321;

export async function pipConfig() {
  const { pipEnabled = false, pipPort = PIP_DEFAULT_PORT, pipOnly = true } =
    await chrome.storage.sync.get(['pipEnabled', 'pipPort', 'pipOnly']);
  const { pipKey = '' } = await chrome.storage.local.get('pipKey');
  return { enabled: pipEnabled && !!pipKey, port: Number(pipPort) || PIP_DEFAULT_PORT, key: pipKey, only: pipOnly };
}

/**
 * 핍한테 말 시키기
 * mood: talk | happy | worried | alarm,  url: 말풍선 클릭하면 열 주소 (https만)
 * 결과: { ok, status, error }
 */
export async function pipSay(text, { mood = 'talk', url, test = false } = {}) {
  const cfg = await pipConfig();
  if (!test && !cfg.enabled) return { ok: false, error: 'off' };
  if (!cfg.key) return { ok: false, error: 'nokey' };
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 1500);
  try {
    const res = await fetch(`http://127.0.0.1:${cfg.port}/say`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Pip-Key': cfg.key },
      body: JSON.stringify({ text: String(text).slice(0, 140), mood, url }),
      signal: ctrl.signal
    });
    return { ok: res.ok, status: res.status, error: res.ok ? '' : (res.status === 403 ? 'key' : 'http') };
  } catch {
    return { ok: false, error: 'offline' }; // 핍이 꺼져 있음
  } finally {
    clearTimeout(timer);
  }
}

// 하루에 한 번만 말하기 (같은 key면 그날은 다시 안 함)
export async function pipOncePerDay(key, text, opts) {
  const today = new Date().toDateString();
  const { pipOnce = {} } = await chrome.storage.local.get('pipOnce');
  if (pipOnce[key] === today) return { ok: false, error: 'done' };
  const r = await pipSay(text, opts);
  if (r.ok) await chrome.storage.local.set({ pipOnce: { ...pipOnce, [key]: today } });
  return r;
}
