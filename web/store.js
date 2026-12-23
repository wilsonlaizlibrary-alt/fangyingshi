// 手機上的儲存：小資料放 IndexedDB，影片放瀏覽器私有空間（OPFS）
const db = await new Promise((ok) => { let r; try { r = indexedDB.open('fangyingshi', 1); } catch { return ok(null); } r.onupgradeneeded = () => r.result.createObjectStore('kv'); r.onsuccess = () => ok(r.result); r.onerror = () => ok(null); });
const mem = new Map();
const tx = (mode, f) => new Promise((ok) => { if (!db) return ok(); const t = db.transaction('kv', mode); f(t.objectStore('kv')); t.oncomplete = () => ok(true); t.onerror = t.onabort = () => ok(false); });
await tx('readonly', (s) => { s.openCursor().onsuccess = (e) => { const c = e.target.result; if (c) { mem.set(c.key, c.value); c.continue(); } }; });
for (const [k, v] of mem) if (k.startsWith('net:') && Date.now() - v.at > 14 * 864e5) { mem.delete(k); tx('readwrite', (s) => s.delete(k)); }
export const kv = {
  get: (k) => mem.get(k),
  set: (k, v) => { v = structuredClone(v); mem.set(k, v); return tx('readwrite', (s) => s.put(v, k)); },
  del: (k) => { mem.delete(k); return tx('readwrite', (s) => s.delete(k)); },
};

const dir = async () => { if (!navigator.storage?.getDirectory || !globalThis.FileSystemFileHandle?.prototype.createWritable) throw new Error('這個系統版本太舊，不能存影片。iPhone 請更新到 iOS 26 以上，Android請更新 Chrome'); return (await navigator.storage.getDirectory()).getDirectoryHandle('films', { create: true }); };
const list = () => mem.get('films') || [];
export const poster = (id) => list().find((f) => f.id === id)?.poster || '';
export const films = {
  all: list,
  get: (id) => list().find((f) => f.id === id),
  save: (f) => kv.set('films', [f, ...list().filter((x) => x.id !== f.id)]),
  handle: async (id, create) => (await dir()).getFileHandle(id, { create }),
  file: async (id) => { try { return await (await (await dir()).getFileHandle(id)).getFile(); } catch { throw new Error('影片檔案不見了，可能是系統空間不足時被清掉了，請重新下載'); } },
  remove: async (id) => { await kv.set('films', list().filter((f) => f.id !== id)); try { await (await dir()).removeEntry(id); } catch { /* 本來就沒有 */ } },
};
// 上次沒下載完的半成品直接清掉，免得佔空間
for (const f of list().filter((x) => !x.done)) films.remove(f.id);

// ---------- 進行中的工作（下載、轉換），畫面隨時可以問進度 ----------
export const jobs = new Map();
const bell = new EventTarget();
export const onJobs = (f) => { bell.addEventListener('x', f); return () => bell.removeEventListener('x', f); };
const ring = () => bell.dispatchEvent(new Event('x'));
let lock;
async function awake() { try { if (jobs.size && (!lock || lock.released)) lock = await navigator.wakeLock?.request('screen'); else if (!jobs.size) { await lock?.release(); lock = null; } } catch { /* 省電模式不給 */ } }
document.addEventListener('visibilitychange', () => { if (!document.hidden) awake(); });

export async function runJob(film, verb, work) {
  const job = { id: film.id, title: film.title, verb, pct: 0, cancel: () => {}, stopped: false };
  jobs.set(film.id, job); ring(); awake(); navigator.storage?.persist?.().catch(() => {});
  let last = 0;
  const step = (p) => { job.pct = Math.min(99, Math.floor(p * 100)); if (Date.now() - last > 250) { last = Date.now(); ring(); } };
  try {
    await films.save({ ...film, done: false });
    const extra = await work(job, step);
    const size = (await films.file(film.id)).size;
    await films.save({ ...film, ...extra, size, path: film.title, done: true, added: Date.now() });
    return true;
  } catch (e) {
    await films.remove(film.id);
    if (job.stopped) return false;
    throw e.name === 'QuotaExceededError' ? new Error('手機空間不夠，請先清出一些空間') : /fetch|network|load failed/i.test(e.message) ? new Error('下載中斷了。下載時請讓畫面亮著、別切走') : e;
  } finally { jobs.delete(film.id); ring(); awake(); }
}
/** 邊下邊寫進儲存，不佔記憶體。斷線會自己重連：片源支援就從斷點續，不支援就跳過已存的部分 */
export async function saveStream(id, open, total, step, job) {
  const w = await (await films.handle(id, true)).createWritable(), ac = new AbortController(); let n = 0, stuck = 0;
  job.cancel = () => { job.stopped = true; ac.abort(); };
  const rest = (ms) => new Promise((f) => { const t = setTimeout(f, ms); ac.signal.addEventListener('abort', () => { clearTimeout(t); f(); }, { once: true }); });
  try {
    for (;;) {
      const from = n;
      try {
        const o = await open(n, ac.signal); total = o.total || total;
        let skip = n - o.at; if (skip < 0) throw new Error('network');
        const r = o.stream.getReader();
        for (;;) {
          const { done, value } = await r.read(); if (done) break;
          if (skip >= value.length) { skip -= value.length; continue; }
          const v = skip ? value.subarray(skip) : value; skip = 0;
          await w.write(v); n += v.length; step(n / (total || n * 2));
        }
        if (!total || n >= total) break;
        throw new Error('network');
      } catch (e) {
        if (job.stopped || e.fatal || e.name === 'QuotaExceededError' || !/fetch|network|load failed|abort|terminated|connection/i.test(`${e.name} ${e.message}`)) throw e;
        stuck = n > from ? 0 : stuck + 1;
        if (stuck > 5) throw new Error('network');
        job.note = '網路斷了，正在重連'; ring();
        await rest(Math.min(8000, 800 * 2 ** stuck)); if (job.stopped) throw e;
        while (!navigator.onLine && !job.stopped) await rest(1500);
        if (job.stopped) throw e; job.note = '';
      }
    }
    await w.close();
  } catch (e) { await w.abort().catch(() => {}); throw e; }
}
