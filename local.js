(() => {
  const DATA = "cinetrain-data", EXTRA = "cinetrain-extra", IMAGES = "cinetrain-images";
  const LS = "cinetrain:offline:";
  const TMDB = "https://api.themoviedb.org/3", IMG = "https://image.tmdb.org/t/p/";
  const STARTERS_URL = "https://www.cinenerdle.app/api/battle-data/daily-starters";
  const UNCREDITED = /\buncredited\b/i;
  const load = (k, d) => { try { return JSON.parse(localStorage.getItem(LS + k)) ?? d; } catch { return d; } };
  const save = (k, v) => { try { localStorage.setItem(LS + k, JSON.stringify(v)); } catch {} };
  const esc = s => String(s ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const mb = b => (b / 1e6).toFixed(b < 1e7 ? 1 : 0) + " MB";
  const fold = s => (s || "").normalize("NFKD").replace(/\p{Mn}/gu, "").toLowerCase()
    .replace(/['\u2019]/g, "").replace(/[^\p{L}\p{N}_]+/gu, " ").trim();
  async function each(items, n, fn) {
    let i = 0;
    await Promise.all(Array.from({ length: n }, async () => { while (i < items.length) await fn(items[i++]); }));
  }
  let man, core;
  const MANIFEST = "manifest-in-use";
  const keyOf = url => new URL(url, document.baseURI).href;
  async function unpack(res) {
    const buf = await res.arrayBuffer(), b = new Uint8Array(buf);
    if (b[0] !== 0x1f || b[1] !== 0x8b) return JSON.parse(new TextDecoder().decode(buf));
    return new Response(new Blob([buf]).stream().pipeThrough(new DecompressionStream("gzip"))).json();
  }
  async function getFile(name) {
    const [url] = man.files[name];
    const c = await caches.open(DATA);
    let r = await c.match(keyOf(url));
    if (!r) {
      r = await fetch(url);
      if (!r.ok) throw new Error("Some offline data is missing. Connect once to fetch it again");
      await c.put(keyOf(url), r.clone());
    }
    return unpack(r);
  }
  async function download(m, onProgress) {
    const c = await caches.open(DATA);
    const have = new Set((await c.keys()).map(r => r.url));
    const files = Object.values(m.files), total = files.reduce((n, [, b]) => n + b, 0);
    const need = files.filter(([url]) => !have.has(keyOf(url)));
    let got = total - need.reduce((n, [, b]) => n + b, 0);
    onProgress(got, total);
    await each(need, 6, async ([url, bytes]) => {
      const r = await fetch(url);
      if (!r.ok) throw new Error(`${url}: ${r.status}`);
      await c.put(keyOf(url), r);
      onProgress(got += bytes, total);
    });
    await c.put(keyOf(MANIFEST), new Response(JSON.stringify(m)));
  }
  async function tidy() {
    const c = await caches.open(DATA);
    const keep = new Set([...Object.values(man.files).map(([u]) => keyOf(u)), keyOf(MANIFEST)]);
    for (const r of await c.keys()) if (!keep.has(r.url)) await c.delete(r);
  }
  const newest = async () => { const r = await fetch("data.json", { cache: "no-store" }); if (!r.ok) throw new Error("data.json: " + r.status); return r.json(); };
  const isNew = m => JSON.stringify(m.files) !== JSON.stringify(man.files);
  async function start() {
    if (!window.caches || !window.DecompressionStream) throw new Error("This browser can't run the offline version. It needs https and iOS 16.4 or later");
    navigator.serviceWorker?.register("sw.js").catch(() => {});
    const c = await caches.open(DATA);
    const saved = await c.match(keyOf(MANIFEST));
    if (saved) {
      man = await saved.json();
      setTimeout(() => checkForUpdate().catch(() => {}), 4000);
    } else {
      navigator.storage?.persist?.();
      const main = document.getElementById("main");
      main.innerHTML = `<div class="empty"><div>Downloading cinetrain to this device…</div><div class="bar" style="margin:14px auto;max-width:260px"><span id="dlbar" style="width:0"></span></div><div class="sub" id="dltext"></div></div>`;
      const m = await newest();
      await download(m, (got, total) => {
        document.getElementById("dlbar").style.width = 100 * got / total + "%";
        document.getElementById("dltext").textContent = `${mb(got)} of ${mb(total)}`;
      });
      man = m;
    }
    core = await getFile("core");
    core.byTmdb = new Map(core.library.films.map((f, i) => [f.tmdb, i]).filter(([t]) => t));
    core.removedSet = new Set(core.removed.map(r => r.join("|")));
  }
  let ready = null;
  const begin = () => ready ||= start().catch(e => { ready = null; throw e; });
  let updateReady = false;
  async function checkForUpdate() {
    if (updateReady) return "ready";
    const m = await newest();
    if (!isNew(m)) { await tidy(); return "current"; }
    await download(m, () => {});
    updateReady = true;
    return "ready";
  }
  const shards = new Map();
  function shard(kind, id) {
    const name = kind + (id % core.shards);
    let s = shards.get(name);
    if (s) shards.delete(name); else { s = getFile(name); s.catch(() => shards.delete(name)); }
    shards.set(name, s);
    if (shards.size > 24) shards.delete(shards.keys().next().value);
    return s;
  }
  const canAsk = () => !!load("key", "") && navigator.onLine;
  async function tmdb(path, params = {}) {
    const key = load("key", ""), bearer = key.startsWith("eyJ");
    const q = new URLSearchParams(bearer ? params : { ...params, api_key: key });
    const r = await fetch(`${TMDB}${path}?${q}`, bearer ? { headers: { Authorization: "Bearer " + key } } : {});
    if (r.status === 404) return null;
    if (r.status === 401) throw new Error("TMDB didn't accept your key. Check it in Offline settings");
    if (!r.ok) throw new Error("TMDB: " + r.status);
    return r.json();
  }
  const extraKey = name => keyOf("extra/" + name);
  async function getExtra(name) { const r = await (await caches.open(EXTRA)).match(extraKey(name)); return r ? r.json() : null; }
  async function putExtra(name, obj) { try { await (await caches.open(EXTRA)).put(extraKey(name), new Response(JSON.stringify(obj))); } catch {} }
  const round2 = x => Math.round((x || 0) * 100) / 100;
  function classify(p, isCast) {
    if (isCast) return ["actor", p.character || ""];
    const job = p.job || "";
    if (core.jobs.director.includes(job)) return ["director", job !== "Director" ? job : ""];
    if (core.jobs.dop.includes(job)) return ["dop", ""];
    if (core.jobs.composer.includes(job)) return ["composer", job === "Original Music Composer" ? "" : job];
    if (core.jobs.writer.includes(job)) return ["writer", job];
    return null;
  }
  async function creditsForMovie(id) {
    const m = await tmdb("/movie/" + id, { append_to_response: "credits" });
    if (!m) return null;
    const credits = [], seen = new Map();
    for (const [isCast, rows] of [[true, m.credits?.cast || []], [false, m.credits?.crew || []]]) for (const p of rows) {
      const kd = classify(p, isCast);
      if (!kd) continue;
      const [k, d] = kd, at = p.id + k, dup = seen.get(at);
      if (dup) { if (d && !dup.d.includes(d)) dup.d = dup.d ? `${dup.d}, ${d}` : d; continue; }
      const c = { id: p.id, name: p.name, k, d, pop: round2(p.popularity), o: isCast ? p.order ?? 999 : null, img: p.profile_path || null };
      seen.set(at, c); credits.push(c);
    }
    return { id: m.id, title: m.title || m.original_title, original_title: m.original_title, year: (m.release_date || "").slice(0, 4),
             poster: m.poster_path, votes: m.vote_count || 0, runtime: m.runtime || 0,
             credits: credits.filter(c => !core.removedSet.has(m.id + "|" + c.id)) };
  }
  async function loadMovie(id) {
    const s = await shard("f", id), f = s.films[id];
    if (f) {
      const [title, original_title, year, poster, votes, runtime, cr] = f;
      return { id, title, original_title, year, poster, votes, runtime,
               credits: cr.map(([p, k, d, o]) => { const [pid, name, img, pop] = s.people[p]; return { id: pid, name, img, pop, k, d, o }; }) };
    }
    const kept = await getExtra("movie-" + id);
    if (kept) return kept;
    if (!canAsk()) return null;
    const m = await creditsForMovie(id);
    if (m) await putExtra("movie-" + id, m);
    return m;
  }
  const SELF_ROLES = new Set(["self", "himself", "herself", "themselves", "narrator"]);
  const BEHIND_SCENES = /\b(making of|the making|behind the scenes|featurette|in conversation)\b/i;
  async function filmography(id) {
    const s = await shard("p", id), p = s.people[id];
    if (p) {
      const [name, img, pop, dept, films, skipped] = p;
      return { id, name, img, pop, dept, skipped,
               films: films.map(([f, roles]) => { const [fid, title, year, poster, votes] = s.films[f];
                 return { id: fid, title, year, poster, votes, roles: roles.map(r => r.length > 2 ? { k: r[0], d: r[1], o: r[2] } : { k: r[0], d: r[1] }) }; }) };
    }
    const kept = await getExtra("person-" + id);
    if (kept) return kept;
    if (!canAsk()) return null;
    const shorts = (async () => {
      const ids = new Set();
      for (let page = 1; page <= 10; page++) {
        const r = await tmdb("/discover/movie", { with_people: id, "with_runtime.gte": 1, "with_runtime.lte": 40, page });
        for (const x of r?.results || []) ids.add(x.id);
        if (page >= (r?.total_pages || 1)) break;
      }
      return ids;
    })();
    const [m, short] = await Promise.all([tmdb("/person/" + id, { append_to_response: "movie_credits" }), shorts]);
    if (!m) return null;
    const films = new Map();
    for (const [isCast, rows] of [[true, m.movie_credits?.cast || []], [false, m.movie_credits?.crew || []]]) for (const r of rows) {
      const kd = classify(r, isCast);
      if (!kd) continue;
      if (!films.has(r.id)) films.set(r.id, { id: r.id, title: r.title || r.original_title, year: (r.release_date || "").slice(0, 4), poster: r.poster_path, votes: r.vote_count || 0, roles: [], g: r.genre_ids || [] });
      const f = films.get(r.id);
      if (!f.roles.some(x => x.k === kd[0])) f.roles.push(isCast ? { k: kd[0], d: kd[1], o: r.order ?? 999 } : { k: kd[0], d: kd[1] });
    }
    const keep = [], skipped = [];
    for (const { g, ...f } of films.values()) {
      const bad = g.includes(99) || g.includes(10770) || short.has(f.id) || BEHIND_SCENES.test(f.title || "")
        || (!g.length && f.roles.every(x => SELF_ROLES.has((x.d || "").trim().toLowerCase())));
      if (bad) skipped.push(f.id); else keep.push(f);
    }
    const out = { id, name: m.name, img: m.profile_path, pop: round2(m.popularity), dept: m.known_for_department, films: keep, skipped };
    await putExtra("person-" + id, out);
    return out;
  }
  function trapFame(pid, entry) {
    if (core.fame[pid] != null) return core.fame[pid];
    let seen = 0;
    for (const [i, k, d, o] of entry.c)
      if (k === "actor" && !UNCREDITED.test(d || "")) seen += (core.library.films[i].votes || 0) / (1 + ((o ?? 99) / 4) ** 1.5);
    return round2(Math.log10(1 + seen) + Math.log10(1 + (entry.pop || 0)));
  }
  async function connections(id, fame) {
    const movie = await loadMovie(id);
    if (!movie) return null;
    const selfIdx = core.byTmdb.get(id) ?? null, people = new Map();
    for (const c of movie.credits) {
      if (!people.has(c.id)) people.set(c.id, { id: c.id, name: c.name, img: c.img, pop: c.pop, roles: [], hits: [] });
      people.get(c.id).roles.push({ k: c.k, d: c.d, o: c.o });
    }
    for (const p of people.values()) {
      const entry = core.people[p.id];
      if (!entry) continue;
      const by = new Map();
      for (const [idx, k, d, o] of entry.c) {
        if (idx === selfIdx) continue;
        if (!by.has(idx)) by.set(idx, []);
        by.get(idx).push({ k, d, o });
      }
      p.hits = [...by].map(([f, roles]) => ({ f, roles }));
      if (fame && p.hits.length && p.roles.some(r => r.k === "actor")) p.fame = trapFame(p.id, entry);
    }
    const billing = p => Math.min(500, ...p.roles.filter(r => r.k === "actor" && r.o != null).map(r => r.o));
    const { credits, ...info } = movie;
    return { movie: info, libIndex: selfIdx, people: [...people.values()].map(p => [p, billing(p)])
      .sort(([a, x], [b, y]) => b.hits.length - a.hits.length || x - y).map(([p]) => p) };
  }
  let names = null;
  const DEPT = { Acting: "actor", Directing: "director", Writing: "writer", Camera: "dop", Sound: "composer" };
  async function searchPeople(q, all) {
    const words = fold(q).split(" ").filter(Boolean);
    if (!words.length) return [];
    names ||= Object.entries(core.people).map(([pid, e]) => [fold(e.n).split(" "), pid]);
    const has = parts => words.every(w => parts.some(p => p.startsWith(w)));
    const hits = names.filter(([parts]) => has(parts)).map(([, pid]) => {
      const e = core.people[pid];
      return { n: new Set(e.c.map(c => c[0])).size, pid, e };
    }).sort((a, b) => b.n - a.n || (b.e.pop || 0) - (a.e.pop || 0));
    const out = hits.slice(0, 12).map(({ n, pid, e }) => {
      const kinds = {};
      for (const [, k] of e.c) kinds[k] = (kinds[k] || 0) + 1;
      return { id: +pid, name: e.n, img: e.img ?? null, films: n, kinds: Object.keys(kinds).sort((a, b) => kinds[b] - kinds[a]) };
    });
    if (!all || out.length >= 12 || q.length < 2) return out;
    const got = new Set();
    const add = (id, name, img, dept) => { if (!core.people[id] && !got.has(id)) { got.add(id); out.push({ id, name, img, films: 0, kinds: DEPT[dept] ? [DEPT[dept]] : [] }); } };
    core.others.filter(o => has(fold(o[1]).split(" "))).sort((a, b) => b[3] - a[3]).forEach(o => add(o[0], o[1], o[2], o[4]));
    if (out.length < 12 && canAsk()) {
      const r = await tmdb("/search/person", { query: q, include_adult: "false" }).catch(() => null);
      for (const x of r?.results || []) if (DEPT[x.known_for_department]) add(x.id, x.name, x.profile_path, x.known_for_department);
    }
    return out.slice(0, 12);
  }
  let titles = null;
  async function search(q) {
    const m = q.match(/^(.*?)\s*\((\d{4})\)\s*$/), text = m ? m[1] : q, want = fold(text);
    const rank = (t, o) => { const ts = [fold(t), fold(o)]; return ts.includes(want) ? 0 : ts.some(x => x.startsWith(want)) ? 1 : 2; };
    if (canAsk()) try {
      const r = await tmdb("/search/movie", { query: text, include_adult: "false", ...(m ? { year: m[2] } : {}) });
      return (r?.results || []).map(x => [rank(x.title, x.original_title), x])
        .sort(([a, x], [b, y]) => a - b || (y.popularity || 0) - (x.popularity || 0)).slice(0, 12)
        .map(([, x]) => ({ id: x.id, title: x.title, original_title: x.original_title, year: (x.release_date || "").slice(0, 4), poster: x.poster_path, inLibrary: core.byTmdb.has(x.id) }));
    } catch {}
    if (!want) return [];
    titles ||= core.index.map(f => ({ f, t: fold(f[1]), o: f[2] ? fold(f[2]) : "" }));
    const words = want.split(" "), hits = [];
    for (const x of titles) {
      if (m && x.f[3] !== m[2]) continue;
      let r = -1;
      for (const t of x.o ? [x.t, x.o] : [x.t]) {
        const s = t === want ? 0 : t.startsWith(want) ? 1 : words.every(w => (" " + t).includes(" " + w)) ? 2 : -1;
        if (s >= 0 && (r < 0 || s < r)) r = s;
      }
      if (r >= 0) hits.push([r, x.f]);
    }
    return hits.sort(([a, x], [b, y]) => a - b || y[5] - x[5]).slice(0, 12)
      .map(([, f]) => ({ id: f[0], title: f[1], original_title: f[2] || f[1], year: f[3], poster: f[4], inLibrary: core.byTmdb.has(f[0]) }));
  }
  let counts = null;
  async function familiar(ids, exclude) {
    counts ||= new Map(Object.entries(core.people).map(([pid, e]) =>
      [+pid, new Set(e.c.filter(([, k, d]) => !(k === "actor" && UNCREDITED.test(d || ""))).map(c => c[0])).size]));
    const out = {};
    await each(ids.slice(0, 80).sort((a, b) => a % core.shards - b % core.shards), 4, async id => {
      const m = await loadMovie(id).catch(() => null);
      if (!m) return;
      const best = new Map();
      for (const c of m.credits) {
        if (c.id === exclude || (c.k !== "actor" && c.k !== "director")) continue;
        if (c.k === "actor" && ((c.o ?? 999) >= 10 || UNCREDITED.test(c.d || ""))) continue;
        const n = counts.get(c.id) || 0;
        if (n) best.set(c.id, { name: c.name, n });
      }
      const top = [...best.values()].sort((a, b) => b.n - a.n || (a.name < b.name ? 1 : -1)).slice(0, 3);
      out[id] = { score: top.reduce((s, x) => s + x.n, 0), via: top.slice(0, 2) };
    });
    return out;
  }
  function board(name, edit) {
    const b = load("board:" + name, { add: [], remove: [] });
    if (edit?.add) {
      const a = { tmdb: +edit.add.tmdb, title: edit.add.title || "", year: String(edit.add.year || ""), poster: edit.add.poster ?? null };
      b.remove = b.remove.filter(id => id !== a.tmdb);
      b.add = [...b.add.filter(x => x.tmdb !== a.tmdb), a];
    }
    if (edit?.remove) { b.add = b.add.filter(x => x.tmdb !== +edit.remove); b.remove = [...new Set([...b.remove, +edit.remove])]; }
    if (edit) save("board:" + name, b);
    const items = (core.boards[name]?.items || []).filter(x => !b.remove.includes(x.tmdb));
    return { items: [...items, ...b.add.filter(a => !items.some(x => x.tmdb === a.tmdb))] };
  }
  async function starters() {
    const old = load("starters", null);
    if (old && Date.now() - old.at < 3600e3) return old.items;
    try {
      const raw = (await (await fetch(STARTERS_URL)).json()).data || [], items = [];
      for (const x of raw) {
        const m = (x.title || "").match(/^(.*?)\s*\((\d{4})\)\s*$/), title = m ? m[1] : x.title || "", year = m ? m[2] : "";
        let id = core.starters[`${title}|${year}`];
        if (!id) {
          const hit = (await search(m ? `${title} (${year})` : title))[0];
          if (hit && [hit.title, hit.original_title].some(t => fold(t) === fold(title))) id = hit.id;
        }
        if (id) items.push({ tmdb: id, title, year, poster: x.posterUrl });
      }
      if (items.length) { save("starters", { at: Date.now(), items }); return items; }
    } catch {}
    if (old) return old.items;
    throw new Error("Today's starters need a connection the first time");
  }
  function mergeHistory(a, b) {
    const norm = h => ({ cleared: +h.cleared || 0, recent: h.recent || [], rounds: (h.rounds || []).filter(r => r?.id && r.at), best: h.best || {}, named: h.named || {} });
    const [x, y] = [norm(a), norm(b)], cleared = Math.max(x.cleared, y.cleared);
    const rounds = new Map(), best = {}, named = {}, recent = [];
    for (const h of [x, y]) {
      for (const r of h.rounds) if (r.at > cleared && !rounds.has(r.id + "|" + r.at)) rounds.set(r.id + "|" + r.at, r);
      if (h.cleared < cleared) continue;
      for (const [k, v] of Object.entries(h.best)) best[k] = Math.max(v, best[k] ?? v);
      for (const [k, v] of Object.entries(h.named)) named[k] = [...new Set([...(named[k] || []), ...v])];
      recent.push(...h.recent);
    }
    for (const r of rounds.values()) best[r.id] = Math.max(r.score, best[r.id] ?? r.score);
    return { cleared, recent: [...new Set(recent)].slice(0, 60), rounds: [...rounds.values()].sort((p, q) => q.at - p.at).slice(0, 1000), best, named };
  }
  const reply = (obj, status = 200) => ({ ok: status < 400, status, statusText: "", json: async () => obj });
  const missing = what => reply({ error: !navigator.onLine ? `This ${what} isn't stored offline`
    : load("key", "") ? `Couldn't find this ${what}` : `This ${what} isn't stored offline. Add your TMDB key in Offline settings to look it up` }, 404);
  window.cinetrainLocal = async (path, opts) => {
    const url = new URL(path, "http://x"), q = url.searchParams, body = opts?.body ? JSON.parse(opts.body) : null;
    if (url.pathname === "/api/history") return reply(body);
    try {
      await begin();
      let m;
      if (url.pathname === "/api/library") return reply(structuredClone(core.library));
      if (url.pathname === "/api/search") return reply(await search((q.get("q") || "").trim()));
      if (url.pathname === "/api/people") return reply(await searchPeople((q.get("q") || "").trim(), q.has("all")));
      if (url.pathname === "/api/pool/popularity") return reply(structuredClone(core.pools[q.get("level")] || core.pools.easy));
      if (url.pathname === "/api/familiar") return reply(await familiar((q.get("ids") || "").split(",").filter(Boolean).map(Number), +q.get("exclude") || 0));
      if (url.pathname === "/api/starters") return reply(await starters());
      if (m = url.pathname.match(/^\/api\/board\/(\w+)$/)) return reply(structuredClone(board(m[1], body)));
      if (m = url.pathname.match(/^\/api\/movie\/(\d+)$/)) { const d = await connections(+m[1], q.has("fame")); return d ? reply(d) : missing("film"); }
      if (m = url.pathname.match(/^\/api\/person\/(\d+)\/films$/)) { const d = await filmography(+m[1]); return d ? reply(d) : missing("person"); }
      if (m = url.pathname.match(/^\/api\/person\/(\d+)$/)) return reply(structuredClone(core.people[m[1]] || { n: "", c: [] }));
      return reply({ error: "not found" }, 404);
    } catch (e) {
      return reply({ error: !ready && !navigator.onLine ? "Connect to the internet once so cinetrain can download" : e.message }, 500);
    }
  };
  async function pictures() {
    const want = new Set();
    const add = (img, size) => img && want.add(IMG + size + img);
    core.library.films.forEach(f => add(f.poster, "w154"));
    board("popular").items.forEach(f => add(f.poster, "w185"));
    for (const lv of Object.values(core.pools)) lv.forEach(p => add(p.img, "w185"));
    for (const it of board("popular").items) for (const p of (await connections(it.tmdb, false))?.people || []) if (p.hits.length) add(p.img, "w185");
    const have = new Set((await (await caches.open(IMAGES)).keys()).map(r => r.url));
    return { all: want.size, need: [...want].filter(u => !have.has(u)) };
  }
  async function fetchImage(u) {
    const cors = { mode: "cors", credentials: "omit" };
    try { return await fetch(u, cors); } catch { return fetch(u + "?cors=1", cors); }
  }
  let picturesJob = null;
  async function getPictures(paint) {
    const c = await caches.open(IMAGES), { need } = await pictures();
    picturesJob = { done: 0, failed: 0, of: need.length };
    try {
      await each(need, 8, async u => {
        try { const r = await fetchImage(u); if (r.ok) await c.put(u, r); else picturesJob.failed++; }
        catch { picturesJob.failed++; }
        picturesJob.done++;
        if (picturesJob.done % 20 === 0) paint();
      });
    } finally { picturesJob = null; }
  }
  async function saveBackup() {
    const file = new File([localStorage.getItem("cinetrain:filmography") || "{}"], `cinetrain-history-${new Date().toISOString().slice(0, 10)}.json`, { type: "application/json" });
    if (navigator.canShare?.({ files: [file] })) return navigator.share({ files: [file] }).catch(() => {});
    const a = Object.assign(document.createElement("a"), { href: URL.createObjectURL(file), download: file.name });
    a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  }
  function openSettings() {
    document.getElementById("offset")?.remove();
    const el = document.createElement("div");
    el.id = "offset";
    el.innerHTML = `<div class="offpanel"><div class="offhead"><h2>Offline settings</h2><button class="btn" data-off="close" aria-label="Close">✕</button></div>
      <section><h3>On this device</h3><p>${man.films.toLocaleString()} films and ${man.careers.toLocaleString()} filmographies, built ${esc(man.built)}.</p>
        <button class="btn" data-off="update">Check for an update</button><p class="sub" id="offupd">${updateReady ? "An update is ready. Close and reopen the app to use it." : ""}</p></section>
      <section><h3>Pictures</h3><p class="sub" id="offpic">Checking…</p><button class="btn" data-off="pictures" hidden>Download pictures</button></section>
      <section><h3>Test history</h3><p>Kept on this device. Save a backup now and then.</p>
        <button class="btn" data-off="backup">Save a backup</button> <label class="btn">Add a backup<input type="file" accept=".json,application/json" hidden></label><p class="sub" id="offhist"></p></section>
      <section><h3>TMDB key (optional)</h3><p>Looks up films and people that aren't stored, when you have a connection. It stays on this device.</p>
        <input id="offkey" type="password" autocomplete="off" placeholder="${load("key", "") ? "Saved. Paste a new one to replace it" : "Paste your key"}"> <button class="btn" data-off="key">Save</button>${load("key", "") ? ` <button class="btn" data-off="nokey">Remove</button>` : ""}<p class="sub" id="offkeynote"></p></section></div>`;
    document.body.appendChild(el);
    const $ = s => el.querySelector(s), note = (id, t) => { const n = document.getElementById(id); if (n) n.textContent = t; };
    const paintPics = async () => {
      const btn = document.querySelector('#offset [data-off="pictures"]');
      if (!btn) return;
      if (picturesJob) { btn.hidden = true; return note("offpic", `Downloading ${picturesJob.done.toLocaleString()} of ${picturesJob.of.toLocaleString()}. Keep the app open.`); }
      const { all, need } = await pictures();
      if (picturesJob) return paintPics();
      btn.hidden = !need.length;
      note("offpic", need.length ? `${(all - need.length).toLocaleString()} of ${all.toLocaleString()} posters and faces stored. The rest is about ${mb(need.length * 9000)}, so use Wi-Fi.` : `All ${all.toLocaleString()} posters and faces are stored.`);
    };
    paintPics();
    const act = {
      close: () => el.remove(),
      update: async () => {
        note("offupd", "Checking…");
        navigator.serviceWorker?.getRegistration().then(r => r?.update()).catch(() => {});
        try { note("offupd", await checkForUpdate() === "ready" ? "An update is ready. Close and reopen the app to use it." : "You have the latest film data."); }
        catch { note("offupd", "Couldn't check. Are you connected?"); }
      },
      pictures: async () => { const job = getPictures(paintPics); setTimeout(paintPics, 300); await job; paintPics(); },
      backup: saveBackup,
      key: async () => {
        const v = $("#offkey").value.trim();
        if (!v) return;
        const old = load("key", "");
        save("key", v); note("offkeynote", "Checking…");
        try { await tmdb("/configuration"); openSettings(); note("offkeynote", "Saved."); }
        catch (e) { if (/accept/.test(e.message)) { save("key", old); note("offkeynote", "TMDB didn't accept that key."); } else note("offkeynote", "Saved, but not checked: no connection."); }
      },
      nokey: () => { save("key", ""); openSettings(); },
    };
    el.onclick = e => { if (e.target === el) return el.remove(); act[e.target.closest("[data-off]")?.dataset.off]?.(); };
    $("input[type=file]").onchange = async e => {
      try {
        const h = JSON.parse(await e.target.files[0].text());
        if (!h || !Array.isArray(h.rounds)) throw 0;
        const mine = JSON.parse(localStorage.getItem("cinetrain:filmography") || "{}");
        localStorage.setItem("cinetrain:filmography", JSON.stringify({ ...mine, ...mergeHistory(mine, h) }));
        note("offhist", "Added. Reloading…");
        setTimeout(() => location.reload(), 700);
      } catch { note("offhist", "That file isn't a cinetrain backup."); }
    };
  }
  const css = document.createElement("style");
  css.textContent = `header { display:flex; align-items:center; justify-content:space-between; }
    #offbtn { background:none; border:0; color:var(--muted); font:inherit; font-size:13px; padding:8px 0; cursor:pointer; }
    #offset { position:fixed; inset:0; z-index:60; background:rgba(0,0,0,.6); overflow:auto; padding:calc(16px + env(safe-area-inset-top)) 16px 32px; }
    .offpanel { max-width:460px; margin:0 auto; background:var(--panel, #242424); border:1px solid var(--line); border-radius:12px; padding:14px 16px; }
    .offhead { display:flex; justify-content:space-between; align-items:center; } .offpanel h2 { margin:0; font-size:20px; }
    .offpanel section { border-top:1px solid var(--line); margin-top:14px; padding-top:12px; } .offpanel h3 { margin:0 0 4px; font-size:14px; }
    .offpanel p { margin:4px 0 8px; font-size:13.5px; } .offpanel label.btn { display:inline-block; cursor:pointer; }
    .offpanel [hidden] { display:none; }
    #offkey { font:inherit; font-size:16px; width:100%; box-sizing:border-box; margin-bottom:8px; padding:8px 10px; border-radius:8px; border:1px solid var(--line); background:var(--bg); color:var(--text); }`;
  document.head.appendChild(css);
  const btn = Object.assign(document.createElement("button"), { id: "offbtn", textContent: "Offline settings" });
  btn.onclick = () => begin().then(openSettings).catch(() => {});
  document.querySelector("header").appendChild(btn);
  window.cinetrainOffline = { mergeHistory };
})();
