// 帳號持有資料的指紋：鍵排序後的 JSON → FNV-1a 32 位元。瀏覽器與 Node 共用，
// 用來判斷「全曲目總表」是不是用目前的持有資料產生的（資料一變，指紋就不同）。

function stable(v) {
  if (Array.isArray(v)) return `[${v.map(stable).join(',')}]`;
  if (v && typeof v === 'object') return `{${Object.keys(v).sort().filter((k) => v[k] !== undefined).map((k) => `${JSON.stringify(k)}:${stable(v[k])}`).join(',')}}`;
  return JSON.stringify(v);
}

export function stateFingerprint(state) {
  const s = stable({ account: state?.account ?? {}, cards: state?.cards ?? {}, snaps: state?.snaps ?? {}, defaults: state?.defaults ?? {} });
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}
