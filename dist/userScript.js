/* Karaoke Music - modulo TizenBrew. ES5 senza innerHTML (Trusted Types) per girare anche sui vecchi Chromium delle TV. */
(function () {
  'use strict';

  // ---------- Funzioni pure (testate in test/unit.js) ----------
  function cleanTitle(t) {
    return String(t || '')
      .replace(/\s*[\(\[][^\)\]]*(official|ufficiale|video|audio|lyric|testo|visuali[sz]er|remaster|feat|ft\.|prod|karaoke|HD|4K)[^\)\]]*[\)\]]/gi, '')
      .replace(/\s+(feat\.?|ft\.?)\s.*$/i, '')
      .replace(/\s*\|.*$/, '')
      .trim();
  }
  function parseDur(s) {
    if (!/^\d+(:\d\d)+$/.test(String(s || '').trim())) return 0;
    return String(s).trim().split(':').reduce(function (a, b) { return a * 60 + (+b); }, 0);
  }
  function parseLRC(s) {
    var out = [];
    String(s || '').split('\n').forEach(function (row) {
      var re = /\[(\d+):(\d+(?:\.\d+)?)\]/g, m, times = [];
      while ((m = re.exec(row))) times.push(+m[1] * 60 + (+m[2]));
      var text = row.replace(/\[[^\]]*\]/g, '').replace(/<\d+:[\d.]+>/g, '').trim();
      times.forEach(function (t) { out.push({ t: t, text: text }); });
    });
    return out.sort(function (a, b) { return a.t - b.t; });
  }
  function yamlStr(s) {
    if (s.charAt(0) === "'") return s.replace(/^'|'\s*$/g, '').replace(/''/g, "'");
    if (s.charAt(0) === '"') { try { return JSON.parse(s.trim()); } catch (e) { return s.replace(/^"|"\s*$/g, ''); } }
    return s;
  }
  // Sottoinsieme YAML usato da LRCLIB ("lyricsfile"): righe e parole con i tempi in ms.
  function parseWordFile(src) {
    var lines = [], cur = null, word = null, inLines = false;
    var rows = String(src || '').split('\n');
    for (var i = 0; i < rows.length; i++) {
      var r = rows[i], m;
      if (/^\S/.test(r) && !/^-/.test(r)) { inLines = /^lines:/.test(r); continue; }
      if (!inLines) continue;
      if ((m = /^- text: ?(.*)$/.exec(r))) { cur = { text: yamlStr(m[1]).trim(), t: null, words: [] }; word = null; lines.push(cur); }
      else if (cur && (m = /^  - text: ?(.*)$/.exec(r))) { word = { text: yamlStr(m[1]), t: null }; cur.words.push(word); }
      else if (cur && (m = /^(\s+)start_ms: (\d+)/.exec(r))) { if (word) word.t = m[2] / 1000; else cur.t = m[2] / 1000; }
      else if (cur && (m = /^(\s+)end_ms: (\d+)/.exec(r))) { if (word) word.end = m[2] / 1000; else cur.end = m[2] / 1000; }
    }
    lines = lines.filter(function (l) { return l.t !== null; });
    lines.forEach(function (l) {
      var joined = l.words.map(function (w) { return w.text; }).join('').replace(/\s+/g, '');
      if (joined !== l.text.replace(/\s+/g, '') || l.words.some(function (w) { return w.t === null; })) l.words = [];
    });
    return lines;
  }
  // Sceglie il testo con durata piu vicina; a parita, preferisce i tempi parola per parola.
  function pickLyrics(list, dur) {
    var best = null, bs = 1e9;
    (list || []).forEach(function (x) {
      if (!x.syncedLyrics) return;
      var d = dur ? Math.abs((x.duration || 0) - dur) : 0;
      var s = d - (x.hasWordSync ? 2.5 : 0);
      if (s < bs) { bs = s; best = x; }
    });
    if (best) return best;
    return (list || []).filter(function (x) { return x.plainLyrics; })[0] || null;
  }
  function lineAt(lines, t) {
    var k = -1;
    for (var i = 0; i < lines.length; i++) { if (lines[i].t <= t) k = i; else break; }
    return k;
  }
  function runs(o) { return ((o && o.runs) || []).map(function (r) { return r.text; }).join(''); }
  function thumb(o) {
    var found = null;
    (function w(x) {
      if (found || !x || typeof x !== 'object') return;
      if (Array.isArray(x.thumbnails) && x.thumbnails.length) { found = x.thumbnails[x.thumbnails.length - 1].url; return; }
      for (var k in x) w(x[k]);
    })(o);
    return found ? found.replace(/=w\d+-h\d+/, '=w400-h400') : '';
  }
  function pageType(ep) {
    try { return ep.browseEndpoint.browseEndpointContextSupportedConfigs.browseEndpointContextMusicConfig.pageType; } catch (e) { return ''; }
  }
  function artistOf(rs) {
    var a = (rs || []).filter(function (r) { return pageType(r.navigationEndpoint) === 'MUSIC_PAGE_TYPE_ARTIST'; });
    if (a.length) return a[0].text;
    var skip = /^(brano|video|song|singolo|album|\s*•\s*)$/i;
    var f = (rs || []).filter(function (r) { return !skip.test(r.text.trim()); })[0];
    return f ? f.text : '';
  }
  function mkItem(title, subRuns, img, videoId, ep, extra) {
    var it = { title: title, sub: subRuns.map(function (r) { return r.text; }).join(''), img: img, artist: artistOf(subRuns), dur: 0 };
    subRuns.concat(extra || []).forEach(function (r) { it.dur = it.dur || parseDur(r.text); });
    if (videoId) it.id = videoId;
    else if (ep && ep.browseEndpoint && /^(VL|MPRE|UC|FE)/.test(ep.browseEndpoint.browseId || '')) { it.browse = ep.browseEndpoint.browseId; it.params = ep.browseEndpoint.params; }
    else return null;
    return it;
  }
  function parseItem(o) {
    var r, ep;
    if ((r = o.musicResponsiveListItemRenderer)) {
      var cols = (r.flexColumns || []).map(function (c) { return (c.musicResponsiveListItemFlexColumnRenderer.text || {}).runs || []; });
      var fixed = [];
      (r.fixedColumns || []).forEach(function (c) { fixed = fixed.concat((c.musicResponsiveListItemFixedColumnRenderer.text || {}).runs || []); });
      if (!cols[0] || !cols[0].length) return null;
      ep = cols[0][0].navigationEndpoint;
      var id = (r.playlistItemData && r.playlistItemData.videoId) || (ep && ep.watchEndpoint && ep.watchEndpoint.videoId);
      return mkItem(cols[0].map(function (x) { return x.text; }).join(''), cols[1] || [], thumb(r.thumbnail), id, r.navigationEndpoint || ep, fixed);
    }
    if ((r = o.musicTwoRowItemRenderer)) {
      ep = r.navigationEndpoint || {};
      return mkItem(runs(r.title), (r.subtitle || {}).runs || [], thumb(r.thumbnailRenderer), ep.watchEndpoint && ep.watchEndpoint.videoId, ep);
    }
    if ((r = o.playlistPanelVideoRenderer)) {
      return mkItem(runs(r.title), (r.longBylineText || {}).runs || [], thumb(r.thumbnail), r.videoId, null, (r.lengthText || {}).runs);
    }
    return null;
  }
  function parseShelves(json) {
    var out = [];
    (function w(o) {
      if (!o || typeof o !== 'object') return;
      if (Array.isArray(o)) { o.forEach(w); return; }
      for (var k in o) {
        if (/^(musicCarouselShelfRenderer|musicShelfRenderer|musicPlaylistShelfRenderer|gridRenderer|playlistPanelRenderer)$/.test(k)) {
          var s = o[k], h = s.header || {}, hr = h.musicCarouselShelfBasicHeaderRenderer || h.gridHeaderRenderer || {};
          var items = (s.contents || s.items || []).map(parseItem).filter(Boolean);
          if (items.length) out.push({ title: runs(hr.title || s.title), items: items, list: k !== 'musicCarouselShelfRenderer' && k !== 'gridRenderer' });
        } else w(o[k]);
      }
    })(json);
    return out;
  }
  function sized(u, n) {
    if (/=w\d+-h\d+/.test(u)) return u.replace(/=w\d+-h\d+/, '=w' + n + '-h' + n);
    var m = /^(https:\/\/i\.ytimg\.com\/vi\/[\w-]{11})\//.exec(u || '');
    return m && n < 100 ? m[1] + '/default.jpg' : (u || '');
  }
  // Toglie gli annunci dalle risposte di YouTube prima che il player li legga (stesso principio di TizenTube e uBlock Origin)
  function stripAds(r) {
    if (!r || typeof r !== 'object') return r;
    if (r.adPlacements) r.adPlacements = [];
    if (r.adSlots) r.adSlots = [];
    if (r.playerAds) r.playerAds = [];
    if (r.adBreakHeartbeatParams) delete r.adBreakHeartbeatParams;
    if (r.playerResponse && typeof r.playerResponse === 'object') stripAds(r.playerResponse);
    return r;
  }
  // Riga cantabile successiva o precedente (salta le pause strumentali)
  function stepLine(lines, i, dir) {
    if (!dir) return i;
    for (var n = i + dir; n >= 0 && n < lines.length; n += dir) if (lines[n].text) return n;
    return i;
  }
  // Passo dell'avanzamento: cresce tenendo premuto il tasto
  function seekStep(streak) { return streak < 5 ? 10 : streak < 15 ? 20 : 40; }

  var api = { cleanTitle: cleanTitle, parseDur: parseDur, parseLRC: parseLRC, parseWordFile: parseWordFile, pickLyrics: pickLyrics, lineAt: lineAt, parseShelves: parseShelves, sized: sized, seekStep: seekStep, stripAds: stripAds, stepLine: stepLine };
  if (typeof module !== 'undefined' && module.exports) { module.exports = api; return; }

  // ---------- Avvio ----------
  if (window.top !== window || !/(^|\.)youtube\.com$/.test(location.hostname) || location.pathname.indexOf('/tv') !== 0) return;
  var parse = JSON.parse;
  if (!parse.__km) {
    JSON.parse = function () { var v = parse.apply(this, arguments); try { return stripAds(v); } catch (e) { return v; } };
    JSON.parse.__km = true;
  }
  // Segnale nel DOM e non su window: vale anche tra contesti JS diversi della stessa pagina
  var rootEl = document.documentElement;
  if (!rootEl || rootEl.getAttribute('data-karaoke-music')) return;
  rootEl.setAttribute('data-karaoke-music', '1');

  var KEY = { 37: 'left', 38: 'up', 39: 'right', 40: 'down', 13: 'ok', 10009: 'back', 27: 'back', 8: 'back',
    10252: 'toggle', 179: 'toggle', 415: 'play', 19: 'pause', 413: 'stop', 417: 'fwd', 412: 'rew', 10233: 'next', 176: 'next', 10232: 'prev', 177: 'prev' };
  var ICON = {
    home: 'M12 3 3 10.5V21h6.5v-6h5v6H21V10.5z',
    search: 'M10 3a7 7 0 1 0 4.4 12.4l5.1 5.1 1.5-1.5-5.1-5.1A7 7 0 0 0 10 3zm0 2a5 5 0 1 1 0 10 5 5 0 0 1 0-10z',
    recent: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zm0 2a7 7 0 1 1 0 14 7 7 0 0 1 0-14zm-1 2v6l4.6 2.7 1-1.7-3.6-2.1V7z',
    user: 'M12 3a4.5 4.5 0 1 0 0 9 4.5 4.5 0 0 0 0-9zM3.5 21c0-4.2 3.8-7 8.500-7s8.500 2.800 8.500 7z',
    play: 'M7 4v16l13-8z', pause: 'M6 4h4.500v16H6zM13.500 4H18v16h-4.500z',
    prev: 'M5 5h2.500v14H5zM20 5v14L9 12z', next: 'M16.500 5H19v14h-2.500zM4 5v14l11-7z',
    mic: 'M12 2a3.500 3.500 0 0 0-3.500 3.500v6a3.500 3.500 0 0 0 7 0v-6A3.500 3.500 0 0 0 12 2zM5 11.500a7 7 0 0 0 6 6.900V22h2v-3.600a7 7 0 0 0 6-6.900h-2a5 5 0 0 1-10 0z',
    text: 'M4 5h16v2.200H4zM4 10.900h11v2.200H4zM4 16.800h14V19H4z'
  };
  var BAR = 1720;
  var ui = {}, S = { screen: 'home', hidden: false, queue: [], qi: -1, lyrics: null, showLyrics: true, line: -1, stack: [], query: '', reqId: 0, retries: 0, scrub: null, pick: null, streak: 0, ctl: true, keys: 0, n: 0 };
  var started = false;

  // Dopo l'accesso YouTube allega un'autorizzazione alle sue richieste: qui si guarda solo se c'e', senza leggerla
  var setHeader = XMLHttpRequest.prototype.setRequestHeader;
  XMLHttpRequest.prototype.setRequestHeader = function (n) {
    if (!S.auth && /^authorization$/i.test(n)) { S.auth = true; if (ui.tip) tip(); }
    return setHeader.apply(this, arguments);
  };

  function store(k, v) {
    try {
      if (v === undefined) return JSON.parse(localStorage.getItem('kmusic.' + k));
      localStorage.setItem('kmusic.' + k, JSON.stringify(v));
    } catch (e) { return null; }
  }
  function el(tag, cls, text, parent) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined && text !== null) e.textContent = text;
    if (parent) parent.appendChild(e);
    return e;
  }
  function clear(e) { while (e.firstChild) e.removeChild(e.firstChild); }
  // Scrivono nel DOM solo se il valore cambia: a riposo la TV non ridisegna nulla
  function put(e, t) { if (e.__t !== t) { e.__t = t; e.textContent = t; } }
  function css(e, k, v) { var c = e.__c || (e.__c = {}); if (c[k] !== v) { c[k] = v; e.style[k] = v; } }
  function vis(e, on) { css(e, 'display', on ? 'block' : 'none'); }
  function bg(e, u) { css(e, 'backgroundImage', u ? 'url("' + u + '")' : 'none'); }
  function setIcon(b, name) { if (b.__i !== name) { b.__i = name; b.__path.setAttribute('d', ICON[name]); } }
  function btn(text, parent, fn, cls, icon) {
    var b = el('div', 'km-f ' + (cls || 'km-btn'), null, parent); b.__ok = fn;
    if (icon) {
      var ns = 'http://www.w3.org/2000/svg', s = document.createElementNS(ns, 'svg');
      s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('class', 'km-ic');
      b.__path = document.createElementNS(ns, 'path'); s.appendChild(b.__path); b.appendChild(s); setIcon(b, icon);
    }
    if (text) b.__label = el('span', '', text, b);
    return b;
  }

  // Tutti gli eventi tasto passano da qui, cosi YouTube sotto non reagisce.
  function onKey(e) {
    var k = KEY[e.keyCode];
    if (S.hidden) {
      if (k === 'toggle' || k === 'play' || k === 'pause' || k === 'back') { stop(e); if (e.type === 'keydown') showApp(); }
      return;
    }
    stop(e);
    if (e.type === 'keydown' && started) {
      S.keys++;
      if (k) handle(k);
      else if (S.screen === 'search' && e.key && e.key.length === 1) type(e.key);
    }
  }
  function stop(e) { e.stopImmediatePropagation(); e.preventDefault(); }
  ['keydown', 'keyup', 'keypress'].forEach(function (t) { window.addEventListener(t, onKey, true); });

  // ---------- Rete ----------
  function yt(endpoint, body) {
    var d = new Date(), ver = '1.' + d.getFullYear() + ('0' + (d.getMonth() + 1)).slice(-2) + '01.01.00';
    body.context = { client: { clientName: 'WEB_REMIX', clientVersion: ver, hl: 'it', gl: 'IT' } };
    return fetch('/youtubei/v1/' + endpoint + '?prettyPrint=false', { method: 'POST', credentials: 'omit', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      .then(function (r) { if (!r.ok) throw new Error('YouTube ' + r.status); return r.json(); });
  }
  function fetchLyrics(item, dur) {
    var q = 'https://lrclib.net/api/search?track_name=' + encodeURIComponent(cleanTitle(item.title)) + '&artist_name=' + encodeURIComponent(item.artist);
    var get = function (u) { return fetch(u, { credentials: 'omit' }).then(function (r) { if (!r.ok) throw new Error('LRCLIB ' + r.status); return r.json(); }); };
    return get(q).then(function (l) {
      if (l.length) return l;
      return get('https://lrclib.net/api/search?q=' + encodeURIComponent(cleanTitle(item.title) + ' ' + item.artist));
    }).then(function (l) {
      var p = pickLyrics(l, dur);
      if (!p) return null;
      var lines = p.hasWordSync ? parseWordFile(p.lyricsfile) : [];
      if (!lines.length) lines = parseLRC(p.syncedLyrics);
      return lines.length ? { lines: lines } : { plain: p.plainLyrics };
    });
  }

  // ---------- Player ----------
  function mp() { return document.querySelector('.html5-video-player'); }
  function isAd() { var m = mp(); return !!m && /\bad-(showing|interrupting)\b/.test(m.className); }
  function cur() { return S.queue[S.qi] || null; }
  function call(fn) {
    var m = mp();
    try { return m && m[fn] ? m[fn].apply(m, Array.prototype.slice.call(arguments, 1)) : undefined; } catch (e) { return undefined; }
  }
  function adoptPlayer() {
    var m = mp();
    if (m && m.parentNode !== ui.video) ui.video.appendChild(m);
    return !!(m && m.loadVideoById);
  }
  function playAt(i) {
    if (i < 0 || i >= S.queue.length) return;
    S.qi = i; S.lyrics = null; S.line = -1; S.ended = false; S.badSince = 0; S.lyrFor = null; S.retries = 0; S.startedAt = Date.now(); S.moved = false; dropScrub(); S.pick = null; css(ui.hint, 'opacity', '0');
    var it = cur(), who = it.artist || it.sub;
    S.offset = (store('offsets') || {})[it.id] || 0;
    clear(ui.lines); ui.lineEls = [];
    [ui.pTitle, ui.cTitle, ui.mTitle].forEach(function (e) { put(e, it.title); });
    [ui.pArtist, ui.cArtist, ui.mArtist].forEach(function (e) { put(e, who); });
    bg(ui.mImg, sized(it.img, 120)); bg(ui.cover, sized(it.img, 544));
    // Copertina minuscola ingrandita: effetto sfocato senza filtri, quindi gratis per la TV
    bg(ui.amb, sized(it.img, 24));
    vis(ui.mini, true); ui.browse.className = "km-browse km-hasmini";
    var rec = (store('recent') || []).filter(function (x) { return x.id !== it.id; });
    rec.unshift(it.karaoke ? it.original : it); store('recent', rec.slice(0, 40));
    setMsg(it.karaoke ? '' : 'Cerco il testo\u2026');
    adoptPlayer();
    call('unMute');
    call('loadVideoById', it.id);
    ensureRadio();
    updateControls(); tick();
  }
  function ensureRadio() {
    if (S.qi < S.queue.length - 1 || !cur() || cur().karaoke) return;
    var q = S.queue, it = cur();
    yt('next', { videoId: it.id, playlistId: 'RDAMVM' + it.id, isAudioOnly: true }).then(function (j) {
      if (S.queue !== q) return;
      var have = {}; q.forEach(function (x) { have[x.id] = 1; });
      parseShelves(j).forEach(function (s) { s.items.forEach(function (x) { if (x.id && !have[x.id]) { have[x.id] = 1; q.push(x); } }); });
      updateControls();
    }).catch(function () {});
  }
  function playItem(it, list) {
    if (list) { S.queue = list.filter(function (x) { return x.id; }); playAt(S.queue.indexOf(it)); }
    else { S.queue = [it]; playAt(0); }
    show('player');
  }
  function next(auto) {
    if (S.qi < S.queue.length - 1) playAt(S.qi + 1);
    else if (!auto) toast('Coda finita');
  }
  function prev() { if (time() > 5 || S.qi < 1) call('seekTo', 0, true); else playAt(S.qi - 1); }
  function toggle() { if (!cur()) return; if (call('getPlayerState') === 1) call('pauseVideo'); else call('playVideo'); }
  function time() { return call('getCurrentTime') || 0; }

  // ---------- Avanzamento ----------
  var scrubTimer;
  function dropScrub() { clearTimeout(scrubTimer); S.scrub = null; S.sent = 0; }
  function scrub(dir) {
    var d = call('getDuration') || 0, now = Date.now();
    if (!cur() || !d || isAd()) return;
    S.streak = now - (S.lastScrub || 0) < 400 ? S.streak + 1 : 0; S.lastScrub = now;
    var from = S.scrub === null ? time() : S.scrub;
    S.scrub = Math.max(0, Math.min(d - 2, from + dir * seekStep(S.streak))); S.sent = 0;
    clearTimeout(scrubTimer); scrubTimer = setTimeout(commit, 500);
    tick();
  }
  function commit() {
    if (S.scrub === null || S.sent) return;
    clearTimeout(scrubTimer); S.sent = Date.now(); call('seekTo', S.scrub, true);
  }

  function loadLyrics() {
    var it = cur();
    if (!it || it.karaoke || S.lyrFor === it.id || isAd()) return;
    var vd = call('getVideoData') || {}, d = call('getDuration') || 0;
    if (vd.video_id !== it.id || !d) return;
    S.lyrFor = it.id;
    fetchLyrics(it, d).then(function (l) {
      if (cur() !== it) return;
      S.lyrics = l; renderLyrics();
    }).catch(function () { if (cur() === it) setMsg('Testo non raggiungibile: controlla la connessione'); });
  }
  function karaokeVersion() {
    var it = cur(); if (!it) return;
    if (it.karaoke) { S.queue[S.qi] = it.original; playAt(S.qi); return; }
    toast('Cerco la base karaoke\u2026');
    yt('search', { query: cleanTitle(it.title) + ' ' + it.artist + ' karaoke', params: 'EgWKAQIQAWoKEAkQBRAKEAMQBA==' }).then(function (j) {
      if (cur() !== it) return;
      var hit = null;
      parseShelves(j).forEach(function (s) { s.items.forEach(function (x) { if (!hit && x.id && /karaoke|instrumental|base/i.test(x.title)) hit = x; }); });
      if (!hit) { toast('Nessuna base karaoke trovata'); return; }
      hit.karaoke = true; hit.original = it;
      S.queue[S.qi] = hit; playAt(S.qi);
    }).catch(function () { toast('Ricerca non riuscita'); });
  }
  function shift(d) {
    var it = cur(); if (!it) return;
    S.offset = Math.round((S.offset + d) * 10) / 10;
    var o = store('offsets') || {}; o[it.id] = S.offset; store('offsets', o);
    toast('Testo ' + (S.offset === 0 ? 'senza correzione' : (S.offset > 0 ? 'anticipato di ' : 'ritardato di ') + String(Math.abs(S.offset)).replace('.', ',') + ' s'));
  }

  // ---------- Testo ----------
  function setMsg(t) { put(ui.msg, t || ''); }
  function renderLyrics() {
    clear(ui.lines); ui.lineEls = []; S.line = -2;
    var l = S.lyrics, has = !!(l && l.lines);
    if (!has) { setMsg(l ? 'Testo sincronizzato non disponibile. Prova \u201cBase karaoke\u201d.' : 'Testo non trovato. Prova \u201cBase karaoke\u201d: di solito \u00e8 nel video.'); return; }
    setMsg('');
    l.lines.forEach(function (x) {
      var d = el('div', 'km-line', null, ui.lines); d.__w = [];
      if (x.words && x.words.length) x.words.forEach(function (w) { d.__w.push(el('span', '', w.text, d)); });
      else d.textContent = x.text || '\u266a';
      ui.lineEls.push(d);
    });
    // Posizioni lette una volta sola: le righe non cambiano dimensione, solo scala
    ui.lineEls.forEach(function (d) { d.__y = d.offsetTop + d.offsetHeight / 2; });
  }
  function lineClass(i, k) { var d = ui.lineEls[i], c = (i === S.pick ? 'km-pick ' : '') + 'km-line' + (i === k ? (d.__w.length ? ' km-on km-w' : ' km-on') : i < k ? ' km-past' : ''); if (d.className !== c) d.className = c; }
  function tickLyrics(on, t) {
    if (!on || !S.lyrics || !S.lyrics.lines) { put(ui.count, ''); return; }
    var L = S.lyrics.lines, k, i; t += S.offset; k = lineAt(L, t);
    // Se l'app era nascosta quando il testo e' arrivato, le posizioni vanno rilette
    if (!ui.lineEls[0].__y) { ui.lineEls.forEach(function (d) { d.__y = d.offsetTop + d.offsetHeight / 2; }); S.line = -2; }
    if (k !== S.line) {
      var a = S.line < -1 ? 0 : Math.max(0, Math.min(k, S.line)), b = S.line < -1 ? L.length - 1 : Math.max(k, S.line);
      for (i = a; i <= b; i++) lineClass(i, k);
      S.line = k;
    }
    css(ui.lines, 'transform', 'translateY(' + -Math.round(ui.lineEls[S.pick === null ? Math.max(k, 0) : S.pick].__y) + 'px)');
    if (k >= 0) ui.lineEls[k].__w.forEach(function (s, n) { var c = L[k].words[n].t <= t ? 'km-sung' : ''; if (s.className !== c) s.className = c; });
    // Conto alla rovescia prima dell'attacco o dopo una pausa lunga
    var nx = L[k + 1], wait = nx ? nx.t - t : 0;
    var gapStart = k < 0 ? 0 : (L[k].end || (L[k].text ? nx && nx.t - L[k].t > 10 ? L[k].t + 6 : 1e9 : L[k].t));
    put(ui.count, S.pick === null && nx && wait > 0 && wait <= 4 && t >= gapStart && nx.t - gapStart > 4 ? new Array(Math.ceil(wait) + 1).join('\u25cf ') : '');
  }

  // Scelta di una frase con su/giu, come nell'app YT Music: OK porta il brano in quel punto
  function setPick(n) {
    var old = S.pick; S.pick = n;
    if (old !== null && ui.lineEls[old]) lineClass(old, S.line);
    if (n !== null) lineClass(n, S.line);
    css(ui.hint, 'opacity', n === null ? '0' : '1');
    tick();
  }
  function canPick() { return !!(S.lyrics && S.lyrics.lines && S.showLyrics && cur() && !cur().karaoke && !isAd()); }
  function startPick(dir) { showCtl(false); setPick(stepLine(S.lyrics.lines, Math.max(S.line, 0), S.line < 0 ? 0 : dir)); }
  function jumpToLine() {
    var t = Math.max(0, S.lyrics.lines[S.pick].t - S.offset + 0.05);
    S.pick = null; css(ui.hint, 'opacity', '0'); S.line = -2; S.scrub = t; S.sent = 0; S.jump = true; commit(); call('playVideo'); tick();
  }

  function tick() {
    if (!started || S.hidden) return;
    var it = cur(), inPlayer = S.screen === 'player';
    if (!it) { adoptPlayer(); return; }
    // Fuori dal player bastano due aggiornamenti al secondo
    if (!inPlayer && S.n++ % 5) return;
    adoptPlayer();
    var ad = isAd(), st = call('getPlayerState'), vd = call('getVideoData') || {}, now = Date.now(), d = ad ? 0 : call('getDuration') || 0, real = ad ? 0 : time();
    if (!ad && real > 1) S.moved = true;
    if (S.sent && (Math.abs(real - S.scrub) < 1.5 || now - S.sent > 2500)) dropScrub();
    var t = S.scrub === null ? real : S.scrub, playing = ad || st === 1 || st === 3;
    loadLyrics();
    if (inPlayer) {
      var stage = S.showLyrics && !it.karaoke && !ad;
      vis(ui.ad, ad); vis(ui.stage, stage); vis(ui.cInfo, !stage);
      tickLyrics(stage, t);
      if (S.pick !== null && now - S.lastKey > 6000) setPick(null);
      showCtl(S.pick === null && (!playing || !S.jump && (S.scrub !== null || now - S.lastKey < 4500)));
      if (S.ctl) {
        var x = d ? Math.round(Math.min(1, t / d) * BAR) : 0;
        css(ui.fill, 'transform', 'scaleX(' + x / BAR + ')'); css(ui.knob, 'transform', 'translateX(' + x + 'px)');
        put(ui.tNow, fmt(t)); put(ui.tEnd, fmt(d));
        put(ui.bubble, fmt(t)); css(ui.bubble, 'opacity', S.scrub === null ? '0' : '1');
      }
    } else css(ui.mFill, 'transform', 'scaleX(' + (d ? Math.min(1, t / d).toFixed(3) : 0) + ')');
    setIcon(ui.playBtn, playing ? 'pause' : 'play'); setIcon(ui.mPlay, playing ? 'pause' : 'play');
    // Fine brano
    if (!ad && st === 0 && S.moved && !S.ended) { S.ended = true; next(true); return; }
    if (st === 1) S.ended = false;
    // YouTube ha caricato altro, oppure il brano non e' riproducibile
    var wrong = !ad && vd.video_id && vd.video_id !== it.id;
    var stuck = !ad && !S.moved && (vd.errorCode || vd.isPlayable === false || now - S.startedAt > 20000);
    if (wrong || stuck) {
      if (!S.badSince) S.badSince = now;
      else if (now - S.badSince > 2000) {
        S.badSince = 0;
        if (S.retries++ < 1) { S.startedAt = now; call('loadVideoById', it.id); }
        else if (S.qi < S.queue.length - 1) { toast('Brano non riproducibile, passo al successivo'); next(true); }
        else { setMsg('Brano non riproducibile'); S.startedAt = now + 1e9; }
      }
    } else S.badSince = 0;
  }
  function showCtl(on) { S.ctl = on; css(ui.ctl, 'opacity', on ? '1' : '0'); }
  function fmt(s) { s = Math.floor(s || 0); return Math.floor(s / 60) + ':' + ('0' + s % 60).slice(-2); }

  // ---------- Schermate ----------
  function show(name) {
    if (name === 'player' && S.screen !== 'player') { S.prevScreen = S.screen; S.prevFocus = S.f; }
    S.screen = name; S.lastKey = Date.now(); S.n = 0;
    vis(ui.browse, name !== 'player'); vis(ui.player, name === 'player'); vis(ui.kb, name === 'search');
    ui.content.className = 'km-content' + (name === 'search' ? ' km-withkb' : '');
    [].forEach.call(ui.nav.children, function (n, i) { n.classList[i === ({ search: 1, recent: 2 }[name] || 0) ? 'add' : 'remove']('km-cur'); });
    if (name === 'player') focus(ui.playBtn);
    tick();
  }
  function resetList() { clear(ui.shelves); S.lastItem = null; css(ui.shelves, 'transform', 'translateY(0px)'); }
  function note(t) { resetList(); el('div', 'km-note', t, ui.shelves); }
  function shelves(list) {
    resetList();
    list.forEach(function (s) {
      var sh = el('div', 'km-shelf', null, ui.shelves);
      if (s.title) el('div', 'km-h', s.title, sh);
      var row = el('div', s.list ? 'km-list' : 'km-row', null, sh);
      row.__x = 0; row.__at = 0; row.__list = !!s.list; sh.__row = row;
      s.items.slice(0, s.list ? 100 : 20).forEach(function (it) {
        var c = btn(null, row, function () { if (it.browse) browse(it); else playItem(it, s.context ? s.items : null); }, s.list ? 'km-li' : 'km-card');
        c.__im = el('div', 'km-img' + (/^UC/.test(it.browse || '') ? ' km-round' : ''), null, c); c.__src = sized(it.img, s.list ? 120 : 226);
        el('div', 'km-t', it.title, c); el('div', 'km-s', it.sub, c);
      });
    });
    if (!list.length) note('Nessun risultato'); else lazy(ui.shelves.firstChild);
  }
  // Scarica solo le copertine vicine a dove si trova il telecomando
  function lazy(sh) {
    var all = ui.shelves.children, i = [].indexOf.call(all, sh);
    for (var n = Math.max(0, i - 1); n <= i + 2 && n < all.length; n++) {
      var r = all[n].__row; if (!r) continue;
      for (var j = Math.max(0, r.__at - 6); j < r.__at + 11 && j < r.children.length; j++) { var c = r.children[j]; if (c.__src) { bg(c.__im, c.__src); c.__src = ''; } }
    }
  }
  function firstItem() { return ui.shelves.querySelector('.km-f'); }
  function toContent() { return S.lastItem && ui.shelves.contains(S.lastItem) ? S.lastItem : firstItem(); }
  function load(promise, focusFirst, map) {
    var id = ++S.reqId; note('Carico\u2026');
    promise.then(function (r) {
      if (id !== S.reqId) return;
      S.last = map(r); shelves(S.last);
      if (focusFirst && S.screen !== 'player' && firstItem()) focus(firstItem());
    }).catch(function () { if (id === S.reqId) note('Caricamento non riuscito. Controlla la connessione e riprova dal men\u00f9.'); });
  }
  function home() {
    S.stack = []; show('home');
    var c = store('home'), p = Promise.all([yt('browse', { browseId: 'FEmusic_home' }), yt('browse', { browseId: 'FEmusic_charts' }).catch(function () { return {}; })]).then(function (r) {
      var l = parseShelves(r[0]).concat(parseShelves(r[1])).slice(0, 16).map(function (s) { s.list = false; s.items = s.items.slice(0, 20); return s; });
      if (l.length) store('home', { t: Date.now(), l: l });
      return l;
    });
    if (c && Date.now() - c.t < 864e5) {
      // Mostra subito l'ultima Home; la aggiorna solo se nessuno ha ancora toccato il telecomando
      var id = ++S.reqId, k = S.keys; S.last = c.l; shelves(c.l); focus(firstItem());
      p.then(function (l) { if (id === S.reqId && k === S.keys && l.length) { S.last = l; shelves(l); focus(firstItem()); } }).catch(function () {});
    } else load(p, true, function (l) { return l; });
  }
  function recent() {
    S.stack = []; show('recent'); S.reqId++;
    var r = store('recent') || [];
    S.last = r.length ? [{ title: 'Ascoltati di recente', items: r, list: true }] : [];
    if (r.length) { shelves(S.last); focus(firstItem()); } else note('Qui compariranno i brani che ascolti.');
  }
  function browse(it) {
    S.stack.push({ data: S.last, screen: S.screen }); show('browse');
    var b = { browseId: it.browse }; if (it.params) b.params = it.params;
    load(yt('browse', b), true, function (j) {
      var l = parseShelves(j);
      l.forEach(function (s) { s.context = /^(VL|MPRE)/.test(it.browse) && s.list; s.items.forEach(function (x) { if (!x.img) x.img = it.img; if (!x.artist && /^MPRE/.test(it.browse)) x.artist = (it.artist || ''); }); });
      if (l[0] && !l[0].title) l[0].title = it.title;
      return l;
    });
  }
  var searchTimer;
  function search() { S.stack = []; show('search'); focus(ui.kb.querySelector('.km-key')); if (S.query.length > 1) runSearch(); else { S.reqId++; note('Scrivi un titolo o un artista.'); } }
  function type(c) {
    if (c === '\u232b') S.query = S.query.slice(0, -1); else if (c === 'CANC') S.query = ''; else S.query += c;
    put(ui.q, S.query || 'Cerca\u2026');
    clearTimeout(searchTimer); searchTimer = setTimeout(runSearch, 600);
  }
  function runSearch() {
    var q = S.query.trim(); if (q.length < 2 || S.screen !== 'search') return;
    var f = function (p) { return yt('search', { query: q, params: 'EgWKAQI' + p + 'AWoKEAkQBRAKEAMQBA==' }); };
    load(Promise.all([f('I'), f('Q'), f('Y')]), false, function (r) {
      var out = [];
      ['Brani', 'Video', 'Album'].forEach(function (n, i) { parseShelves(r[i]).slice(0, 1).forEach(function (s) { out.push({ title: n, items: s.items, list: false }); }); });
      return out;
    });
  }
  // Accesso: si mostra YouTube. Il segno in sessionStorage serve perche' dopo l'accesso YouTube ricarica la pagina e puo' chiedere quale account usare
  function loginFlag(v) { try { if (v === undefined) return sessionStorage.getItem('kmusic.login'); if (v) sessionStorage.setItem('kmusic.login', '1'); else sessionStorage.removeItem('kmusic.login'); } catch (e) {} }
  function tip() { put(ui.tip, S.auth ? 'Accesso effettuato \u2022 Indietro: torna a Karaoke' : 'Accedi con il telefono \u2022 Indietro: torna a Karaoke'); vis(ui.tip, S.hidden); }
  function hideApp() {
    S.hidden = true; loginFlag(true); call('pauseVideo');
    rootEl.classList.remove('km-app'); vis(ui.root, false); vis(ui.video, false); tip();
    // Nascosto, YouTube aveva perso la selezione: gliela ridiamo
    var y = document.querySelectorAll('.zylon-focus'); if (y.length) y[y.length - 1].focus();
  }
  function showApp() {
    S.hidden = false; loginFlag(false); rootEl.classList.add('km-app'); vis(ui.root, true); vis(ui.video, true); vis(ui.tip, false);
    if (!S.last) home();
  }
  function exit() { try { tizen.application.getCurrentApplication().exit(); } catch (e) { window.close(); } }

  // ---------- Telecomando ----------
  function focus(e) {
    if (!e) return;
    if (S.f) S.f.classList.remove('km-focus');
    S.f = e; e.classList.add('km-focus');
    var row = e.parentNode, sh = row.parentNode;
    if (!sh || sh.__row !== row) return;
    S.lastItem = e; row.__at = [].indexOf.call(row.children, e);
    if (!row.__list) {
      var w = sh.clientWidth;
      row.__x = Math.max(0, Math.min(e.offsetLeft - w * 0.35, row.scrollWidth - w + 60));
      css(row, 'transform', 'translateX(' + -Math.round(row.__x) + 'px)');
    }
    var h = ui.content.clientHeight, y = row.__list ? sh.offsetTop + row.offsetTop + e.offsetTop - h * 0.4 : sh.offsetTop - 48;
    y = Math.max(0, Math.min(y, ui.shelves.offsetHeight - h));
    css(ui.shelves, 'transform', 'translateY(' + -Math.round(y) + 'px)');
    lazy(sh);
  }
  function visible(e) { return e.offsetParent !== null; }
  function nearest(dir, list) {
    var a = S.f.getBoundingClientRect(), best = null, bs = 1e9, hz = dir === 'left' || dir === 'right';
    [].forEach.call(list, function (e) {
      if (e === S.f || !visible(e)) return;
      var b = e.getBoundingClientRect();
      var main = dir === 'left' ? a.left - b.right : dir === 'right' ? b.left - a.right : dir === 'up' ? a.top - b.bottom : b.top - a.bottom;
      if (main < -4) return;
      var cross = hz ? Math.max(0, b.top - a.bottom, a.top - b.bottom) : Math.max(0, b.left - a.right, a.left - b.right);
      if (hz && cross > 0) return;
      var s = main + cross * 4 + (hz ? 0 : Math.abs(a.left + a.right - b.left - b.right) * 0.3);
      if (s < bs) { bs = s; best = e; }
    });
    return best;
  }
  function side() { return S.screen === 'search' ? ui.kb.querySelector('.km-key') : ui.nav.querySelector('.km-cur'); }
  // Negli elenchi ci si muove tra elementi vicini, senza misurare centinaia di schede
  function moveItem(dir) {
    var row = S.f.parentNode, sh = row.parentNode, back = dir === 'left' || dir === 'up', hz = dir === 'left' || dir === 'right';
    if (hz !== row.__list) { var n = back ? S.f.previousSibling : S.f.nextSibling; if (n) return n; }
    if (hz) return dir === 'left' ? side() : null;
    var to = back ? sh.previousSibling : sh.nextSibling, r = to && to.__row;
    if (!r) return !back && cur() ? ui.mOpen : null;
    if (r.__list) return back ? r.lastChild : r.firstChild;
    var x = row.__list ? 0 : S.f.offsetLeft - row.__x, best = null, bs = 1e9;
    [].forEach.call(r.children, function (e) { var d = Math.abs(e.offsetLeft - r.__x - x); if (d < bs) { bs = d; best = e; } });
    return best;
  }
  function move(dir) {
    var f = S.f, to;
    if (vis.dialog) { focus(nearest(dir, ui.dialog.querySelectorAll('.km-f'))); return; }
    if (!f || !document.contains(f) || !visible(f)) { focus(S.screen === 'player' ? ui.playBtn : firstItem() || side()); return; }
    if (S.screen === 'player') {
      if (f === ui.seek && (dir === 'left' || dir === 'right')) return scrub(dir === 'left' ? -1 : 1);
      if (dir === 'up' && f === ui.seek && canPick()) return startPick(0);
      to = dir === 'up' ? (f === ui.seek ? null : ui.seek) : dir === 'down' ? (f === ui.seek ? ui.playBtn : null) : nearest(dir, ui.ctl.querySelectorAll('.km-f'));
    } else if (f.parentNode.parentNode && f.parentNode.parentNode.__row === f.parentNode) to = moveItem(dir);
    else if (ui.mini.contains(f)) to = dir === 'up' ? toContent() || side() : nearest(dir, ui.mini.querySelectorAll('.km-f')) || (dir === 'left' ? ui.nav.querySelector('.km-cur') : null);
    else if (ui.nav.contains(f)) {
      if (dir === 'right') to = S.screen === 'search' ? side() : toContent();
      else if (dir !== 'left') to = (dir === 'up' ? f.previousSibling : f.nextSibling) || (dir === 'down' && cur() ? ui.mOpen : null);
    } else { // tastiera
      to = nearest(dir, ui.kb.querySelectorAll('.km-f'));
      if (!to) to = dir === 'left' ? ui.nav.querySelector('.km-cur') : dir === 'right' ? toContent() : dir === 'down' && cur() ? ui.mOpen : null;
    }
    focus(to);
  }
  function handle(k) {
    var wasHidden = S.screen === 'player' && !S.ctl;
    S.lastKey = Date.now(); S.jump = false;
    if (S.pick !== null) {
      if (k === 'up' || k === 'down') return setPick(stepLine(S.lyrics.lines, S.pick, k === 'up' ? -1 : 1));
      if (k === 'ok') return jumpToLine();
      setPick(null);
      if (k === 'back') { S.lastKey = 0; tick(); return; }
    } else if (wasHidden && (k === 'up' || k === 'down') && canPick()) return startPick(k === 'up' ? -1 : 1);
    if (S.screen === 'player') showCtl(true);
    if (k === 'toggle') return toggle();
    if (k === 'play') return call('playVideo');
    if (k === 'pause' || k === 'stop') return call('pauseVideo');
    if (k === 'next') return next();
    if (k === 'prev') return prev();
    if (k === 'fwd' || k === 'rew') { if (S.screen === 'player') focus(ui.seek); return scrub(k === 'fwd' ? 1 : -1); }
    if (k === 'back') return back();
    if (wasHidden) {
      // Come su YouTube: a comandi nascosti sinistra/destra spostano subito il brano
      if (k === 'left' || k === 'right') { focus(ui.seek); scrub(k === 'left' ? -1 : 1); } else focus(ui.playBtn);
      return;
    }
    if (k === 'ok') { if (S.f && S.f.__ok && document.contains(S.f)) S.f.__ok(); return; }
    move(k);
  }
  function dialog(on) { vis.dialog = on; vis(ui.dialog, on); }
  function back() {
    if (vis.dialog) { dialog(false); focus(toContent() || side()); return; }
    if (S.screen === 'player') {
      if (S.scrub !== null && !S.sent) { dropScrub(); tick(); return; }
      show(S.prevScreen || 'home'); focus(document.contains(S.prevFocus) ? S.prevFocus : firstItem() || side()); return;
    }
    if (S.stack.length) { var p = S.stack.pop(); S.reqId++; show(p.screen); S.last = p.data; shelves(p.data); focus(firstItem()); return; }
    if (S.screen !== 'home') { home(); return; }
    dialog(true); focus(ui.dialog.querySelector('.km-f'));
  }

  var toastTimer;
  function toast(t) { put(ui.toast, t); css(ui.toast, 'opacity', '1'); clearTimeout(toastTimer); toastTimer = setTimeout(function () { css(ui.toast, 'opacity', '0'); }, 2800); }
  function updateControls() {
    var it = cur(); if (!it) return;
    put(ui.karBtn.__label, it.karaoke ? 'Versione originale' : 'Base karaoke');
    [ui.lyrBtn, ui.late, ui.early].forEach(function (b) { css(b, 'display', it.karaoke ? 'none' : 'inline-block'); });
    if (!visible(S.f || ui.playBtn) && S.screen === 'player') focus(ui.playBtn);
    var n = S.queue[S.qi + 1]; put(ui.nextUp, n ? 'A seguire: ' + n.title + (n.artist ? ' \u2013 ' + n.artist : '') : '');
  }

  // Solo opacity e transform sono animati: li gestisce la GPU, senza ricalcolare la pagina
  var CSS = '.km-app body>*:not(#km):not(#km-video){display:none!important}' +
    '#km-video{position:fixed;left:0;top:0;width:100vw;height:100vh;background:#000;z-index:99990}' +
    '#km-video .html5-video-player{position:absolute!important;left:0;top:0;width:100%!important;height:100%!important;display:block!important;visibility:visible!important;opacity:1!important}' +
    '#km-video .html5-video-container{position:absolute!important;width:100%!important;height:100%!important}' +
    '#km-video video{position:absolute!important;left:0!important;top:0!important;width:100%!important;height:100%!important;object-fit:contain}' +
    '#km{position:fixed;left:0;top:0;width:1920px;height:1080px;z-index:99999;transform-origin:0 0;color:#fff;font-family:"SamsungOne","Tizen Sans",Roboto,Arial,sans-serif;font-size:28px;overflow:hidden}' +
    '#km-tip{display:none;position:fixed;top:2vh;left:25vw;width:50vw;z-index:99999;text-align:center;padding:1vw;border-radius:3vw;background:#fff;color:#030303;font:bold 1.4vw SamsungOne,Roboto,Arial,sans-serif}' +
    '#km *{box-sizing:border-box}.km-abs,.km-browse,.km-player{position:absolute;left:0;top:0;width:1920px;height:1080px}' +
    '.km-ic{width:36px;height:36px;fill:currentColor;vertical-align:middle}.km-ic+span{margin-left:16px}.km-btn span,.km-navi span{vertical-align:middle}' +
    '.km-browse{background:#030303}.km-nav{position:absolute;left:0;top:0;width:280px;height:1080px;padding:150px 20px 0;border-right:1px solid #1c1c1c}' +
    '.km-logo{position:absolute;left:40px;top:48px;font-size:32px;font-weight:bold;white-space:nowrap}.km-logo i{display:inline-block;width:18px;height:18px;border-radius:9px;background:#ff2d55;margin-right:14px}' +
    '.km-navi{padding:18px 20px;white-space:nowrap;margin-bottom:8px;border-radius:14px;color:#aaa}.km-cur{color:#fff;background:#1d1d1d}' +
    '.km-content{position:absolute;left:280px;top:0;width:1640px;height:1080px;overflow:hidden}.km-hasmini .km-content,.km-hasmini .km-nav{height:940px}.km-content.km-withkb{left:880px;width:1040px}' +
    '#km-shelves{position:relative;padding:48px 0 60px 48px;transition:transform .25s ease-out}' +
    '.km-shelf{margin-bottom:36px;position:relative}.km-h{font-size:38px;font-weight:bold;margin:0 0 14px 12px}.km-row,.km-list{position:relative}.km-row{white-space:nowrap;transition:transform .25s ease-out}' +
    '.km-card{display:inline-block;vertical-align:top;width:250px;padding:12px;margin-right:10px;border-radius:14px}.km-card .km-img{width:226px;height:226px;margin-bottom:14px}' +
    '.km-img{background:#212121 center/cover no-repeat;border-radius:8px}.km-round{border-radius:50%}.km-t,.km-s{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.km-t{font-weight:bold}.km-s{font-size:23px;color:#aaa;margin-top:4px}' +
    '.km-li{position:relative;height:100px;width:1500px;padding:16px 20px 0 116px;border-radius:14px}.km-li .km-img{position:absolute;left:14px;top:10px;width:80px;height:80px}' +
    '.km-focus{background:#fff!important;color:#030303!important}.km-focus .km-s{color:#555}.km-note{color:#aaa;font-size:32px;padding:40px 12px}' +
    '.km-kb{position:absolute;left:320px;top:48px;width:540px;display:none}.km-q{height:80px;line-height:80px;padding:0 28px;border-radius:40px;background:#212121;font-size:34px;margin-bottom:24px;overflow:hidden;white-space:nowrap}' +
    '.km-key{display:inline-block;width:80px;height:76px;line-height:76px;text-align:center;margin:0 10px 10px 0;border-radius:12px;background:#161616;font-size:32px}.km-wide{width:170px}' +
    '.km-mini{position:absolute;left:0;top:940px;width:1920px;height:140px;background:#212121;display:none}.km-mini .km-img{position:absolute;left:40px;top:22px;width:96px;height:96px}' +
    '.km-mt{position:absolute;left:164px;top:34px;width:1180px}.km-mb{position:absolute;right:40px;top:30px}' +
    '.km-btn,.km-rnd{display:inline-block;vertical-align:middle;white-space:nowrap;margin-right:14px;height:76px;line-height:76px;border-radius:38px;background:rgba(255,255,255,.12)}.km-btn{padding:0 30px}.km-rnd{width:76px;text-align:center}' +
    '.km-bar{height:6px;border-radius:3px;background:rgba(255,255,255,.22);overflow:hidden}.km-fill{height:6px;background:#ff2d55;transform:scaleX(0);transform-origin:0 0}.km-mini .km-bar{height:4px;border-radius:0}' +
    '.km-player{display:none}.km-stage{background:#030303}.km-amb{background:#111 center/100% 100% no-repeat;opacity:.3}' +
    '.km-info{position:absolute;left:100px;top:170px;width:480px}.km-cover{width:480px;height:480px;border-radius:18px;margin-bottom:32px}.km-pt{font-size:42px;line-height:1.2;font-weight:bold;max-height:100px;overflow:hidden}.km-info .km-s,.km-cinfo .km-s{font-size:30px;color:rgba(255,255,255,.7)}' +
    '.km-lyr{position:absolute;left:620px;top:0;width:1300px;height:1080px;overflow:hidden}.km-lines{position:absolute;left:60px;top:430px;width:1040px;transition:transform .4s cubic-bezier(.2,.7,.2,1)}' +
    '.km-line{position:relative;z-index:0;font-size:52px;line-height:1.25;font-weight:bold;padding:17px 0;white-space:pre-wrap;opacity:.42;transform-origin:0 50%;transition:opacity .3s,transform .3s}.km-past{opacity:.2}.km-on{opacity:1;transform:scale(1.14)}' +
    // Alone solo sulla riga cantata: si ridisegna una riga, non lo schermo
    '.km-on,.km-w .km-sung{text-shadow:0 0 16px rgba(255,255,255,.75),0 0 46px rgba(255,120,160,.8)}.km-w{text-shadow:none}' +
    '.km-pick{opacity:1;color:#030303}.km-pick:before{content:"";position:absolute;left:-26px;top:4px;right:-26px;bottom:4px;border-radius:22px;background:#fff;z-index:-1}.km-pick,.km-pick span{text-shadow:none!important;color:#030303!important}' +
    '.km-hint{position:absolute;left:680px;bottom:44px;padding:14px 28px;border-radius:30px;background:rgba(0,0,0,.75);opacity:0;transition:opacity .2s}' +
    '.km-w span{color:rgba(255,255,255,.45)}.km-w .km-sung{color:#fff}' +
    '.km-msg{position:absolute;left:60px;top:380px;width:1100px;font-size:42px;line-height:1.35;font-weight:bold;color:rgba(255,255,255,.7)}.km-count{position:absolute;left:60px;top:330px;font-size:36px;color:#ff2d55}' +
    '.km-ctl{position:absolute;left:0;bottom:0;width:1920px;padding:130px 100px 34px;background:linear-gradient(transparent,rgba(0,0,0,.95) 42%);transition:opacity .25s}.km-cinfo{margin-bottom:26px}' +
    '.km-seek{position:relative;height:34px;padding-top:14px;width:1720px}.km-seek.km-focus{background:none!important;color:#fff!important}.km-knob{position:absolute;left:-13px;top:4px;width:26px;height:26px;border-radius:13px;background:#ff2d55}' +
    '.km-seek.km-focus .km-bar{background:rgba(255,255,255,.45)}.km-seek.km-focus .km-knob{background:#fff;box-shadow:0 0 0 8px rgba(255,255,255,.25)}.km-bubble{position:absolute;left:-52px;top:-68px;width:130px;height:52px;line-height:52px;border-radius:26px;text-align:center;font-weight:bold;background:#fff;color:#030303;opacity:0}' +
    '.km-times{position:relative;height:36px;margin:2px 0 16px;font-size:24px;color:#ccc}.km-times span:last-child{position:absolute;right:0}.km-next{margin-top:16px;font-size:24px;color:#aaa;height:32px;overflow:hidden}' +
    '.km-ad{position:absolute;left:60px;top:50px;padding:14px 28px;border-radius:30px;background:rgba(0,0,0,.8);display:none}' +
    '.km-toast{position:absolute;left:560px;top:50px;width:800px;text-align:center;opacity:0;transition:opacity .25s;font-size:30px;background:#fff;color:#030303;border-radius:40px;padding:20px}' +
    '.km-dialog{display:none;background:rgba(0,0,0,.85);text-align:center;padding-top:400px;font-size:44px;font-weight:bold}.km-dialog .km-btn{margin:44px 12px;font-size:30px}';

  function build() {
    el('style', '', CSS, document.head || rootEl); rootEl.classList.add('km-app');
    ui.video = el('div', '', null, document.body); ui.video.id = 'km-video';
    var r = ui.root = el('div', '', null, document.body); r.id = 'km';
    var p = ui.player = el('div', 'km-player', null, r);
    var g = ui.stage = el('div', 'km-abs km-stage', null, p); ui.amb = el('div', 'km-abs km-amb', null, g);
    var inf = el('div', 'km-info', null, g); ui.cover = el('div', 'km-img km-cover', null, inf); ui.pTitle = el('div', 'km-pt', '', inf); ui.pArtist = el('div', 'km-s', '', inf);
    var ly = el('div', 'km-lyr', null, g); ui.lines = el('div', 'km-lines', null, ly); ui.msg = el('div', 'km-msg', null, ly); ui.count = el('div', 'km-count', null, ly);
    ui.hint = el('div', 'km-hint', 'OK: vai a questa frase \u2022 Indietro: annulla', g);
    ui.ad = el('div', 'km-ad', 'Pubblicit\u00e0: il brano parte subito dopo', p);
    var c = ui.ctl = el('div', 'km-ctl', null, p);
    ui.cInfo = el('div', 'km-cinfo', null, c); ui.cTitle = el('div', 'km-t km-pt', '', ui.cInfo); ui.cArtist = el('div', 'km-s', '', ui.cInfo);
    ui.seek = btn(null, c, function () { if (S.scrub !== null) commit(); else toggle(); }, 'km-seek');
    ui.fill = el('div', 'km-fill', null, el('div', 'km-bar', null, ui.seek)); ui.knob = el('div', 'km-knob', null, ui.seek); ui.bubble = el('div', 'km-bubble', '', ui.knob);
    var tm = el('div', 'km-times', null, c); ui.tNow = el('span', '', '0:00', tm); ui.tEnd = el('span', '', '0:00', tm);
    var b = el('div', '', null, c);
    btn(null, b, prev, 'km-rnd', 'prev'); ui.playBtn = btn(null, b, toggle, 'km-rnd', 'pause'); btn(null, b, function () { next(); }, 'km-rnd', 'next');
    ui.karBtn = btn('Base karaoke', b, karaokeVersion, 'km-btn', 'mic');
    ui.lyrBtn = btn('Mostra video', b, function () { S.showLyrics = !S.showLyrics; put(ui.lyrBtn.__label, S.showLyrics ? 'Mostra video' : 'Mostra testo'); tick(); }, 'km-btn', 'text');
    ui.late = btn('Ritarda testo', b, function () { shift(-0.5); }); ui.early = btn('Anticipa testo', b, function () { shift(0.5); });
    ui.nextUp = el('div', 'km-next', '', c);

    var w = ui.browse = el('div', 'km-browse', null, r);
    ui.nav = el('div', 'km-nav', null, w); var logo = el('div', 'km-logo', null, w); el('i', '', null, logo); el('span', '', 'Karaoke', logo);
    btn('Home', ui.nav, home, 'km-navi', 'home'); btn('Cerca', ui.nav, search, 'km-navi', 'search'); btn('Recenti', ui.nav, recent, 'km-navi', 'recent'); btn('Account', ui.nav, hideApp, 'km-navi', 'user');
    ui.content = el('div', 'km-content', null, w); ui.shelves = el('div', '', null, ui.content); ui.shelves.id = 'km-shelves';
    ui.kb = el('div', 'km-kb', null, w); ui.q = el('div', 'km-q', 'Cerca\u2026', ui.kb);
    'abcdefghijklmnopqrstuvwxyz0123456789\''.split('').forEach(function (k) { btn(k, ui.kb, function () { type(k); }, 'km-key'); });
    btn('Spazio', ui.kb, function () { type(' '); }, 'km-key km-wide'); btn('\u232b', ui.kb, function () { type('\u232b'); }, 'km-key'); btn('Svuota', ui.kb, function () { type('CANC'); }, 'km-key km-wide');
    ui.mini = el('div', 'km-mini', null, w); ui.mFill = el('div', 'km-fill', null, el('div', 'km-bar', null, ui.mini)); ui.mImg = el('div', 'km-img', null, ui.mini);
    var mt = el('div', 'km-mt', null, ui.mini); ui.mTitle = el('div', 'km-t', '', mt); ui.mArtist = el('div', 'km-s', '', mt);
    var mb = el('div', 'km-mb', null, ui.mini); ui.mPlay = btn(null, mb, toggle, 'km-rnd', 'pause'); ui.mOpen = btn('Apri testo', mb, function () { show('player'); }, 'km-btn', 'text');
    ui.toast = el('div', 'km-toast', '', r);
    ui.dialog = el('div', 'km-abs km-dialog', null, r); el('div', '', 'Vuoi uscire?', ui.dialog); btn('Esci', ui.dialog, exit); btn('Resta', ui.dialog, back);
    r.addEventListener('click', function (e) {
      var n = e.target; while (n && n !== r && !n.__ok) n = n.parentNode;
      if (!n || !n.__ok) return;
      S.lastKey = Date.now(); S.keys++; focus(n);
      if (n === ui.seek) { var q = n.getBoundingClientRect(), d = call('getDuration') || 0; if (d && !isAd()) { S.scrub = Math.max(0, Math.min(d - 2, (e.clientX - q.left) / q.width * d)); S.sent = 0; commit(); } return; }
      n.__ok();
    });
    ui.tip = el('div', '', '', document.body); ui.tip.id = 'km-tip';
    var size = function () { r.style.transform = 'scale(' + window.innerWidth / 1920 + ')'; };
    size(); window.addEventListener('resize', size);
  }
  function boot() {
    if (!document.body) { setTimeout(boot, 50); return; }
    build(); started = true; if (loginFlag()) hideApp(); else home(); setInterval(tick, 100);
  }
  boot();
})();
