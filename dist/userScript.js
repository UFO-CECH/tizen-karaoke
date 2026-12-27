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

  var api = { cleanTitle: cleanTitle, parseDur: parseDur, parseLRC: parseLRC, parseWordFile: parseWordFile, pickLyrics: pickLyrics, lineAt: lineAt, parseShelves: parseShelves };
  if (typeof module !== 'undefined' && module.exports) { module.exports = api; return; }

  // ---------- Avvio ----------
  if (window.top !== window || !/(^|\.)youtube\.com$/.test(location.hostname) || location.pathname.indexOf('/tv') !== 0) return;
  // Segnale nel DOM e non su window: vale anche tra contesti JS diversi della stessa pagina
  var rootEl = document.documentElement;
  if (!rootEl || rootEl.getAttribute('data-karaoke-music')) return;
  rootEl.setAttribute('data-karaoke-music', '1');

  var KEY = { 37: 'left', 38: 'up', 39: 'right', 40: 'down', 13: 'ok', 10009: 'back', 27: 'back', 8: 'back',
    10252: 'toggle', 179: 'toggle', 415: 'play', 19: 'pause', 413: 'stop', 417: 'fwd', 412: 'rew', 10233: 'next', 176: 'next', 10232: 'prev', 177: 'prev' };
  var ui = {}, S = { screen: 'home', hidden: false, queue: [], qi: -1, lyrics: null, showLyrics: true, line: -1, stack: [], query: '', reqId: 0, retries: 0 };
  var started = false;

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
  function btn(text, parent, fn, cls) { var b = el('div', 'km-f ' + (cls || 'km-btn'), text, parent); b.__ok = fn; return b; }

  // Tutti gli eventi tasto passano da qui, cosi YouTube sotto non reagisce.
  function onKey(e) {
    var k = KEY[e.keyCode];
    if (S.hidden) {
      if (k === 'toggle' || k === 'play' || k === 'pause') { stop(e); if (e.type === 'keydown') showApp(); }
      return;
    }
    stop(e);
    if (e.type === 'keydown' && started) {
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
    S.qi = i; S.lyrics = null; S.line = -1; S.ended = false; S.badSince = 0; S.lyrFor = null; S.retries = 0; S.startedAt = Date.now(); S.moved = false;
    var it = cur();
    S.offset = (store('offsets') || {})[it.id] || 0;
    clear(ui.lines); ui.lineEls = [];
    ui.pTitle.textContent = it.title; ui.pArtist.textContent = it.artist || it.sub;
    ui.mTitle.textContent = it.title; ui.mArtist.textContent = it.artist || it.sub;
    ui.mImg.style.backgroundImage = it.img ? 'url("' + it.img + '")' : 'none';
    ui.mini.style.display = 'block';
    var rec = (store('recent') || []).filter(function (x) { return x.id !== it.id; });
    rec.unshift(it); store('recent', rec.slice(0, 40));
    setMsg(it.karaoke ? '' : 'Cerco il testo\u2026');
    adoptPlayer();
    call('unMute');
    call('loadVideoById', it.id);
    ensureRadio();
    updateControls();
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
  function toggle() { if (!cur()) return; if (call('getPlayerState') === 1) call('pauseVideo'); else call('playVideo'); }
  function time() { return call('getCurrentTime') || 0; }
  function seek(d) { if (cur() && !isAd()) call('seekTo', Math.max(0, time() + d), true); }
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
    S.line = -2;
    toast('Testo ' + (S.offset === 0 ? 'senza correzione' : (S.offset > 0 ? 'anticipato di ' : 'ritardato di ') + Math.abs(S.offset) + ' s'));
  }

  // ---------- Testo ----------
  function setMsg(t) { ui.msg.textContent = t || ''; ui.msg.style.display = t ? 'block' : 'none'; }
  function renderLyrics() {
    clear(ui.lines); ui.lineEls = []; S.line = -2;
    var l = S.lyrics;
    ui.lines.style.transform = 'translateY(0)';
    if (!l) { setMsg('Testo non trovato. Prova \u201cBase karaoke\u201d: di solito ha il testo nel video.'); return; }
    if (!l.lines) { setMsg('Per questo brano non c\u2019\u00e8 un testo sincronizzato. Prova \u201cBase karaoke\u201d.'); return; }
    setMsg('');
    l.lines.forEach(function (x) {
      var d = el('div', 'km-line', null, ui.lines); d.__w = [];
      if (x.words && x.words.length) x.words.forEach(function (w) { d.__w.push(el('span', '', w.text, d)); });
      else d.textContent = x.text || '\u266a';
      ui.lineEls.push(d);
    });
  }
  function tickLyrics(ad) {
    var on = S.showLyrics && cur() && !cur().karaoke && !ad;
    ui.lyr.style.display = on ? 'block' : 'none';
    ui.shade.style.opacity = on ? '1' : '0';
    if (!on || !S.lyrics || !S.lyrics.lines) { ui.count.textContent = ''; return; }
    var L = S.lyrics.lines, t = time() + S.offset, k = lineAt(L, t);
    if (k !== S.line) {
      S.line = k;
      ui.lineEls.forEach(function (d, i) { d.className = 'km-line' + (i === k ? ' km-on' : i < k ? ' km-past' : ''); });
      var a = ui.lineEls[Math.max(k, 0)];
      ui.lines.style.transform = 'translateY(' + (-(a.offsetTop + a.offsetHeight / 2)) + 'px)';
    }
    if (k >= 0) ui.lineEls[k].__w.forEach(function (s, i) { var c = L[k].words[i].t <= t ? 'km-sung' : ''; if (s.className !== c) s.className = c; });
    // Conto alla rovescia prima dell'attacco o dopo una pausa lunga
    var nx = L[k + 1], wait = nx ? nx.t - t : 0;
    var gapStart = k < 0 ? 0 : (L[k].end || (L[k].text ? nx && nx.t - L[k].t > 10 ? L[k].t + 6 : 1e9 : L[k].t));
    ui.count.textContent = nx && wait > 0 && wait <= 4 && t >= gapStart && nx.t - gapStart > 4 ? new Array(Math.ceil(wait) + 1).join('\u25cf ') : '';
  }

  function tick() {
    if (!started || S.hidden) return;
    adoptPlayer();
    var it = cur(), ad = isAd();
    if (!it) return;
    ui.ad.style.display = ad ? 'block' : 'none';
    var st = call('getPlayerState'), vd = call('getVideoData') || {}, now = Date.now(), d = ad ? 0 : call('getDuration') || 0, t = ad ? 0 : time();
    if (!ad && t > 1) S.moved = true;
    loadLyrics();
    tickLyrics(ad);
    ui.fill.style.width = ui.mFill.style.width = (d ? Math.min(100, t / d * 100) : 0) + '%';
    ui.tNow.textContent = fmt(t); ui.tEnd.textContent = fmt(d);
    var playing = ad || st === 1 || st === 3;
    if (ui.playBtn.__p !== playing) { ui.playBtn.__p = playing; ui.playBtn.textContent = playing ? 'Pausa' : 'Riproduci'; }
    if (playing && S.screen === 'player' && now - S.lastKey > 5000) ui.ctl.style.opacity = '0';
    else ui.ctl.style.opacity = '1';
    // Fine brano
    if (!ad && st === 0 && S.moved && !S.ended) { S.ended = true; next(true); return; }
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
  function fmt(s) { s = Math.floor(s || 0); return Math.floor(s / 60) + ':' + ('0' + s % 60).slice(-2); }

  // ---------- Schermate ----------
  function show(name) {
    S.screen = name; S.lastKey = Date.now();
    ui.browse.style.display = name === 'player' ? 'none' : 'block';
    ui.player.style.display = name === 'player' ? 'block' : 'none';
    ui.kb.style.display = name === 'search' ? 'block' : 'none';
    ui.content.className = 'km-content' + (name === 'search' ? ' km-withkb' : '');
    if (name === 'player') focus(ui.playBtn);
  }
  function note(t) { clear(ui.shelves); el('div', 'km-note', t, ui.shelves); }
  function shelves(list) {
    clear(ui.shelves); ui.content.scrollTop = 0;
    list.forEach(function (s) {
      var sh = el('div', 'km-shelf', null, ui.shelves);
      if (s.title) el('div', 'km-h', s.title, sh);
      var row = el('div', s.list ? 'km-list' : 'km-row', null, sh);
      s.items.slice(0, 100).forEach(function (it) {
        var c = btn(null, row, function () { if (it.browse) browse(it); else playItem(it, s.context ? s.items : null); }, s.list ? 'km-li' : 'km-card');
        var im = el('div', 'km-img', null, c);
        if (it.img) im.style.backgroundImage = 'url("' + it.img + '")';
        el('div', 'km-t', it.title, c); el('div', 'km-s', it.sub, c);
      });
    });
    if (!list.length) note('Nessun risultato');
  }
  function firstItem() { return ui.shelves.querySelector('.km-f'); }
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
    load(Promise.all([yt('browse', { browseId: 'FEmusic_home' }), yt('browse', { browseId: 'FEmusic_charts' }).catch(function () { return {}; })]), true, function (r) {
      return parseShelves(r[0]).concat(parseShelves(r[1])).map(function (s) { s.list = false; return s; });
    });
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
    ui.q.textContent = S.query || 'Cerca\u2026';
    clearTimeout(searchTimer); searchTimer = setTimeout(runSearch, 600);
  }
  function runSearch() {
    var q = S.query.trim(); if (q.length < 2) return;
    var f = function (p) { return yt('search', { query: q, params: 'EgWKAQI' + p + 'AWoKEAkQBRAKEAMQBA==' }); };
    load(Promise.all([f('I'), f('Q'), f('Y')]), false, function (r) {
      var out = [];
      ['Brani', 'Video', 'Album'].forEach(function (n, i) { parseShelves(r[i]).slice(0, 1).forEach(function (s) { out.push({ title: n, items: s.items, list: false }); }); });
      return out;
    });
  }
  function hideApp() { toast('Accedi, poi premi Play/Pausa per tornare qui'); setTimeout(function () { S.hidden = true; ui.root.style.display = ui.video.style.display = 'none'; call('pauseVideo'); }, 2500); }
  function showApp() { S.hidden = false; ui.root.style.display = ui.video.style.display = 'block'; }
  function exit() { try { tizen.application.getCurrentApplication().exit(); } catch (e) { window.close(); } }

  // ---------- Telecomando ----------
  function focus(e) {
    if (!e) return;
    if (S.f) S.f.classList.remove('km-focus');
    S.f = e; e.classList.add('km-focus');
    [ui.content].concat([].slice.call(ui.shelves.querySelectorAll('.km-row'))).forEach(function (p) {
      if (!p.contains(e)) return;
      var a = e.getBoundingClientRect(), b = p.getBoundingClientRect(), z = ui.scale;
      if (p === ui.content) p.scrollTop += ((a.top + a.bottom) / 2 - (b.top + b.bottom) / 2) / z;
      else p.scrollLeft += ((a.left + a.right) / 2 - (b.left + b.right) / 2) / z;
    });
  }
  function visible(e) { return e.offsetParent !== null; }
  function move(dir) {
    if (!S.f || !document.contains(S.f) || !visible(S.f)) { focus(S.screen === 'player' ? ui.playBtn : firstItem() || ui.nav.firstChild); return; }
    var a = S.f.getBoundingClientRect(), best = null, bs = 1e9, scope = ui.dialog.style.display === 'block' ? ui.dialog : ui.root;
    [].slice.call(scope.querySelectorAll('.km-f')).forEach(function (e) {
      if (e === S.f || !visible(e)) return;
      var b = e.getBoundingClientRect(), hz = dir === 'left' || dir === 'right';
      var main = dir === 'left' ? a.left - b.right : dir === 'right' ? b.left - a.right : dir === 'up' ? a.top - b.bottom : b.top - a.bottom;
      if (main < -4) return;
      var cross = hz ? Math.max(0, b.top - a.bottom, a.top - b.bottom) : Math.max(0, b.left - a.right, a.left - b.right);
      var center = hz ? Math.abs(a.top + a.bottom - b.top - b.bottom) : Math.abs(a.left + a.right - b.left - b.right);
      // Restare nella stessa riga quando ci si muove in orizzontale
      if (hz && cross > 0 && S.f.parentNode === e.parentNode) return;
      var s = main + cross * 4 + center * 0.3;
      if (s < bs) { bs = s; best = e; }
    });
    // Entrando nel menu si parte dalla sezione attiva
    if (best && best.parentNode === ui.nav && S.f.parentNode !== ui.nav) best = ui.nav.children[{ search: 1, recent: 2 }[S.screen] || 0];
    if (best) focus(best);
  }
  function handle(k) {
    var hiddenCtl = S.screen === 'player' && ui.ctl.style.opacity === '0';
    S.lastKey = Date.now();
    if (k === 'toggle') return toggle();
    if (k === 'play') return call('playVideo');
    if (k === 'pause' || k === 'stop') return call('pauseVideo');
    if (k === 'next') return next();
    if (k === 'prev') return prev();
    if (k === 'fwd') return seek(10);
    if (k === 'rew') return seek(-10);
    if (k === 'back') return back();
    if (hiddenCtl) { ui.ctl.style.opacity = '1'; return; }
    if (k === 'ok') { if (S.f && S.f.__ok && document.contains(S.f)) S.f.__ok(); return; }
    move(k);
  }
  function prev() { if (time() > 5 || S.qi < 1) call('seekTo', 0, true); else playAt(S.qi - 1); }
  function back() {
    if (ui.dialog.style.display === 'block') { ui.dialog.style.display = 'none'; focus(firstItem() || ui.nav.firstChild); return; }
    if (S.screen === 'player') { show(S.prevScreen || 'home'); focus(document.contains(S.prevFocus) ? S.prevFocus : firstItem() || ui.nav.firstChild); return; }
    if (S.stack.length) { var p = S.stack.pop(); S.reqId++; show(p.screen); S.last = p.data; shelves(p.data); focus(firstItem()); return; }
    if (S.screen !== 'home') { home(); return; }
    ui.dialog.style.display = 'block'; focus(ui.dialog.querySelector('.km-f'));
  }
  var baseShow = show;
  show = function (n) { if (n === 'player' && S.screen !== 'player') { S.prevScreen = S.screen; S.prevFocus = S.f; } baseShow(n); };

  var toastTimer;
  function toast(t) { ui.toast.textContent = t; ui.toast.style.opacity = '1'; clearTimeout(toastTimer); toastTimer = setTimeout(function () { ui.toast.style.opacity = '0'; }, 2800); }
  function updateControls() {
    var it = cur(); if (!it) return;
    ui.karBtn.textContent = it.karaoke ? 'Versione originale' : 'Base karaoke';
    var n = S.queue[S.qi + 1]; ui.nextUp.textContent = n ? 'A seguire: ' + n.title + (n.artist ? ' \u2013 ' + n.artist : '') : '';
  }

  var CSS = '#km-video{position:fixed;left:0;top:0;width:100vw;height:100vh;background:#000;z-index:99990}' +
    '#km-video .html5-video-player{position:absolute!important;left:0;top:0;width:100%!important;height:100%!important;display:block!important;visibility:visible!important;opacity:1!important}' +
    '#km-video .html5-video-container{position:absolute!important;width:100%!important;height:100%!important}' +
    '#km-video video{position:absolute!important;left:0!important;top:0!important;width:100%!important;height:100%!important;object-fit:contain}' +
    '#km{position:fixed;left:0;top:0;width:1920px;height:1080px;z-index:99999;transform-origin:0 0;color:#fff;font-family:"SamsungOne","Tizen Sans",Roboto,Arial,sans-serif;font-size:28px;overflow:hidden}' +
    '#km *{box-sizing:border-box}.km-abs,.km-browse,.km-player{position:absolute;left:0;top:0;width:1920px;height:1080px}' +
    '.km-browse{background:#120d18}.km-nav{position:absolute;left:0;top:0;width:300px;height:1080px;padding:50px 24px;background:#0c0811}' +
    '.km-logo{font-size:36px;font-weight:bold;margin:0 0 50px 20px}.km-navi{padding:18px 20px;white-space:nowrap;margin-bottom:10px;border-radius:12px;color:#c9c0d3}' +
    '.km-content{position:absolute;left:300px;top:0;width:1620px;height:940px;overflow:hidden;padding:50px 0 60px 50px}.km-content.km-withkb{left:900px;width:1020px}' +
    '.km-shelf{margin-bottom:44px}.km-h{font-size:36px;font-weight:bold;margin-bottom:20px}.km-row{white-space:nowrap;overflow:hidden;padding:10px 0 10px 10px}' +
    '.km-card{display:inline-block;vertical-align:top;width:250px;padding:12px;margin-right:14px;border-radius:14px}.km-card .km-img{width:226px;height:226px;margin-bottom:12px}' +
    '.km-img{background:#2a2033 center/cover no-repeat;border-radius:8px}.km-t,.km-s{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.km-s{font-size:23px;color:#aca2b8;margin-top:4px}' +
    '.km-li{position:relative;height:100px;width:1480px;padding:14px 20px 0 110px;margin-left:10px;border-radius:12px}.km-withkb .km-li{width:900px}.km-li .km-img{position:absolute;left:12px;top:10px;width:80px;height:80px}' +
    '.km-focus{background:#fff!important;color:#17101f!important}.km-focus .km-s{color:#54495f}.km-note{color:#aca2b8;font-size:32px;padding:40px 10px}' +
    '.km-kb{position:absolute;left:330px;top:50px;width:540px}.km-q{height:80px;line-height:80px;padding:0 24px;border-radius:12px;background:#2a2033;font-size:34px;margin-bottom:24px;overflow:hidden;white-space:nowrap}' +
    '.km-key{display:inline-block;width:80px;height:76px;line-height:76px;text-align:center;margin:0 10px 10px 0;border-radius:10px;background:#211829;font-size:32px}.km-wide{width:170px}' +
    '.km-mini{position:absolute;left:300px;top:940px;width:1620px;height:140px;background:#1f1628;display:none}.km-mini .km-img{position:absolute;left:30px;top:22px;width:96px;height:96px}' +
    '.km-mt{position:absolute;left:150px;top:30px;width:1000px}.km-mini .km-btn{position:absolute;right:40px;top:36px}.km-btn{display:inline-block;padding:16px 28px;margin-right:14px;border-radius:36px;background:rgba(255,255,255,.14);white-space:nowrap}' +
    '.km-bar{height:6px;background:rgba(255,255,255,.25)}.km-fill{height:6px;width:0;background:#ff4f8b}.km-player{display:none}.km-shade{background:rgba(10,5,16,.78);transition:opacity .4s}' +
    '.km-lyr{overflow:hidden}.km-lines{position:absolute;left:160px;top:470px;width:1600px;text-align:center;transition:transform .35s ease-out}' +
    '.km-line{font-size:54px;line-height:1.3;font-weight:bold;padding:16px 0;color:rgba(255,255,255,.5);white-space:pre-wrap}.km-past{color:rgba(255,255,255,.25)}.km-on{font-size:72px;color:#fff}.km-on .km-sung{color:#ff6fa1}' +
    '.km-msg{position:absolute;left:260px;top:430px;width:1400px;text-align:center;font-size:40px;color:#ddd4e6}.km-count{position:absolute;left:0;top:300px;width:1920px;text-align:center;font-size:48px;color:#ff6fa1}' +
    '.km-ctl{position:absolute;left:0;bottom:0;width:1920px;padding:120px 80px 44px;background:linear-gradient(transparent,rgba(0,0,0,.92) 45%);transition:opacity .4s}.km-pt{font-size:44px;font-weight:bold;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}' +
    '.km-times{position:relative;height:40px;margin:8px 0 18px;font-size:24px;color:#c9c0d3}.km-times span:last-child{position:absolute;right:0}.km-next{margin-top:18px;font-size:24px;color:#aca2b8;height:32px;overflow:hidden}' +
    '.km-ad{position:absolute;left:60px;top:50px;padding:12px 24px;border-radius:8px;background:rgba(0,0,0,.75);display:none}' +
    '.km-toast{position:absolute;left:460px;top:60px;width:1000px;text-align:center;opacity:0;transition:opacity .3s;font-size:32px}.km-toast{background:#ff4f8b;color:#17101f;border-radius:14px;padding:16px}' +
    '.km-dialog{display:none;background:rgba(0,0,0,.8);text-align:center;padding-top:420px;font-size:40px}.km-dialog .km-btn{margin:40px 12px}';

  function build() {
    el('style', '', CSS, document.head || document.documentElement);
    ui.video = el('div', '', null, document.body); ui.video.id = 'km-video';
    var r = ui.root = el('div', '', null, document.body); r.id = 'km';
    var p = ui.player = el('div', 'km-player', null, r);
    ui.shade = el('div', 'km-abs km-shade', null, p);
    ui.lyr = el('div', 'km-abs km-lyr', null, p); ui.lines = el('div', 'km-lines', null, ui.lyr); ui.msg = el('div', 'km-msg', null, ui.lyr); ui.count = el('div', 'km-count', null, ui.lyr);
    ui.ad = el('div', 'km-ad', 'Pubblicit\u00e0: il brano parte subito dopo', p);
    var c = ui.ctl = el('div', 'km-ctl', null, p);
    ui.pTitle = el('div', 'km-pt', '', c); ui.pArtist = el('div', 'km-s', '', c);
    ui.fill = el('div', 'km-fill', null, el('div', 'km-bar', null, c));
    c.lastChild.style.marginTop = '20px';
    var tm = el('div', 'km-times', null, c); ui.tNow = el('span', '', '0:00', tm); ui.tEnd = el('span', '', '0:00', tm);
    var b = el('div', '', null, c);
    btn('Indietro', b, prev); ui.playBtn = btn('Pausa', b, toggle); btn('Avanti', b, function () { next(); });
    ui.karBtn = btn('Base karaoke', b, karaokeVersion);
    ui.lyrBtn = btn('Nascondi testo', b, function () { S.showLyrics = !S.showLyrics; ui.lyrBtn.textContent = S.showLyrics ? 'Nascondi testo' : 'Mostra testo'; });
    btn('Ritarda testo', b, function () { shift(-0.5); }); btn('Anticipa testo', b, function () { shift(0.5); });
    ui.nextUp = el('div', 'km-next', '', c);

    var w = ui.browse = el('div', 'km-browse', null, r);
    ui.nav = el('div', 'km-nav', null, w); var logo = el('div', 'km-logo', 'Karaoke Music', w); logo.style.cssText = 'position:absolute;left:24px;top:50px;margin-left:10px;font-size:34px';
    ui.nav.style.paddingTop = '140px';
    btn('Home', ui.nav, home, 'km-navi'); btn('Cerca', ui.nav, search, 'km-navi'); btn('Recenti', ui.nav, recent, 'km-navi'); btn('Account', ui.nav, hideApp, 'km-navi');
    ui.content = el('div', 'km-content', null, w); ui.shelves = el('div', '', null, ui.content);
    ui.kb = el('div', 'km-kb', null, w); ui.q = el('div', 'km-q', 'Cerca\u2026', ui.kb);
    'abcdefghijklmnopqrstuvwxyz0123456789\''.split('').forEach(function (k) { btn(k, ui.kb, function () { type(k); }, 'km-key'); });
    btn('Spazio', ui.kb, function () { type(' '); }, 'km-key km-wide'); btn('\u232b', ui.kb, function () { type('\u232b'); }, 'km-key'); btn('Svuota', ui.kb, function () { type('CANC'); }, 'km-key km-wide');
    ui.mini = el('div', 'km-mini', null, w); ui.mFill = el('div', 'km-fill', null, el('div', 'km-bar', null, ui.mini)); ui.mImg = el('div', 'km-img', null, ui.mini);
    var mt = el('div', 'km-mt', null, ui.mini); ui.mTitle = el('div', 'km-t', '', mt); ui.mArtist = el('div', 'km-s', '', mt);
    btn('Apri testo', ui.mini, function () { show('player'); });
    ui.toast = el('div', 'km-toast', '', r);
    ui.dialog = el('div', 'km-abs km-dialog', null, r); el('div', '', 'Vuoi uscire?', ui.dialog); btn('Esci', ui.dialog, exit); btn('Resta', ui.dialog, back);
    r.addEventListener('click', function (e) { var n = e.target; while (n && n !== r && !n.__ok) n = n.parentNode; if (n && n.__ok) { S.lastKey = Date.now(); focus(n); n.__ok(); } });
    var size = function () { ui.scale = window.innerWidth / 1920; r.style.transform = 'scale(' + ui.scale + ')'; };
    size(); window.addEventListener('resize', size);
  }
  function boot() {
    if (!document.body) { setTimeout(boot, 50); return; }
    build(); started = true; home(); setInterval(tick, 100);
  }
  boot();
})();
