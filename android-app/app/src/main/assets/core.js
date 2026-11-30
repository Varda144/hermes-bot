/*
 * Hermes Bot core — state, bridge, HTTP/SSE, navigation, UI primitives.
 *
 * MODULE CONTRACT (read before writing a feature module):
 *   window.Hermes.registerScreen(name, {
 *     title: 'Chat', icon: '<path .../>', tab: true, order: 10,
 *     subtitle: function(){ return '...' },
 *     headerAction: { label:'New', icon:'<path/>', run: fn } | null,
 *     render: function(root){ ... fill root ... }
 *   });
 * Modules must only use the public API below and must not edit other modules' DOM.
 * Load order in index.html: core.js, then feature modules, then Hermes.boot().
 */
(function () {
  'use strict';

  var VERSION = '2.0.0';
  var KEYS = {
    settings: 'hermes.settings.v1',
    sessions: 'hermes.sessions.v1',
    activeSession: 'hermes.activeSession.v1',
    bots: 'hermes.bots.v1',
    activeBot: 'hermes.activeBot.v1',
    routines: 'hermes.routines.v1',
    memories: 'hermes.memories.v1',
    skills: 'hermes.skills.v2',
    toolHistory: 'hermes.toolHistory.v2',
    jobs: 'hermes.jobs.v2',
    voiceSessions: 'hermes.voiceSessions.v2',
    notes: 'hermes.notes.v2',
    theme: 'hermes.theme.v2',
    drawer: 'hermes.drawer.v2'
  };

  var DEFAULTS = {
    baseUrl: 'http://10.103.186.248:8642/v1',
    model: 'hermes-agent',
    stream: true,
    theme: 'dark',
    notifications: true,
    handsFree: false,
    secureKey: false
  };

  var memoryStore = {};
  function load(key, fallback) {
    try {
      var raw = window.localStorage.getItem(key);
      if (raw !== null && raw !== undefined) return JSON.parse(raw);
    } catch (e) {
      if (Object.prototype.hasOwnProperty.call(memoryStore, key)) return memoryStore[key];
    }
    return fallback;
  }
  function save(key, value) {
    try { window.localStorage.setItem(key, JSON.stringify(value)); }
    catch (e) { memoryStore[key] = value; }
    return value;
  }

  var settings = Object.assign({}, DEFAULTS, load(KEYS.settings, {}) || {});
  var state = {
    settings: settings,
    sessions: load(KEYS.sessions, []) || [],
    bots: load(KEYS.bots, null),
    routines: load(KEYS.routines, []) || [],
    memories: load(KEYS.memories, []) || [],
    skills: load(KEYS.skills, []) || [],
    toolHistory: load(KEYS.toolHistory, []) || [],
    jobs: load(KEYS.jobs, []) || [],
    voiceSessions: load(KEYS.voiceSessions, []) || [],
    notes: load(KEYS.notes, []) || [],
    activeSessionId: load(KEYS.activeSession, null),
    activeBotId: load(KEYS.activeBot, 'default') || 'default'
  };

  if (!Array.isArray(state.bots)) {
    state.bots = [{ id: 'default', name: 'Hermes', systemPrompt: '', createdAt: Date.now() }];
    save(KEYS.bots, state.bots);
  }
  if (!state.bots.some(function (b) { return b.id === state.activeBotId; })) {
    state.activeBotId = state.bots.length ? state.bots[0].id : '';
  }

  /* ------------------------------------------------------------- helpers */

  function el(tag, cls, text) {
    var node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }
  function uid() { return 'id_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 8); }
  function short(text, n) {
    var s = String(text == null ? '' : text).replace(/\s+/g, ' ').trim();
    var len = n || 90;
    return s.length > len ? s.slice(0, len) + '…' : s;
  }
  function timeLabel(ts) {
    if (!ts) return '';
    try { return new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }); }
    catch (e) { return ''; }
  }
  function relativeTime(ts) {
    var diff = Date.now() - (ts || Date.now());
    var mins = Math.floor(diff / 60000);
    if (mins < 1) return 'now';
    if (mins < 60) return mins + 'm';
    var hours = Math.floor(mins / 60);
    if (hours < 24) return hours + 'h';
    var days = Math.floor(hours / 24);
    if (days < 7) return days + 'd';
    return new Date(ts).toLocaleDateString();
  }
  function escapeHtml(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  var ICONS = {
    menu: '<path d="M4 6h16M4 12h16M4 18h16"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    trash: '<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/>',
    edit: '<path d="M4 20h4L19 9a2.1 2.1 0 0 0-3-3L5 17v3z"/>',
    play: '<path d="M8 5l11 7-11 7V5z"/>',
    stop: '<rect x="6" y="6" width="12" height="12" rx="2"/>',
    send: '<path d="M4 12l16-8-6 16-3-7-7-1z"/>',
    copy: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M4 16V4h12"/>',
    share: '<path d="M12 16V3M7 8l5-5 5 5M5 14v6h14v-6"/>',
    search: '<circle cx="10" cy="10" r="6"/><path d="M15 15l5 5"/>',
    mic: '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/>',
    branch: '<circle cx="6" cy="5" r="2"/><circle cx="6" cy="19" r="2"/><circle cx="18" cy="12" r="2"/><path d="M6 7v10M8 5h5a5 5 0 0 1 5 5"/>',
    refresh: '<path d="M20 12a8 8 0 1 1-3-6M20 4v5h-5"/>',
    doc: '<path d="M6 3h8l4 4v14H6z"/><path d="M14 3v5h4"/>',
    gear: '<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M4.2 4.2l2.1 2.1M17.7 17.7l2.1 2.1M2 12h3M19 12h3M4.2 19.8l2.1-2.1M17.7 6.3l2.1-2.1"/>',
    bolt: '<path d="M13 2L4 14h7l-1 8 9-12h-7z"/>',
    puzzle: '<path d="M9 4h6v3a2 2 0 1 0 4 0h1v6h-3a2 2 0 1 0 0 4h3v4H9v-3a2 2 0 1 0-4 0H4V9h3a2 2 0 1 0 2-5z"/>',
    terminal: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M7 9l3 3-3 3M13 15h4"/>',
    folder: '<path d="M3 6h6l2 2h10v10H3z"/>',
    globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a15 15 0 0 1 0 18M12 3a15 15 0 0 0 0 18"/>',
    bell: '<path d="M6 16V10a6 6 0 0 1 12 0v6l2 2H4zM10 20h4"/>',
    palette: '<circle cx="12" cy="12" r="9"/><circle cx="8" cy="9" r="1"/><circle cx="12" cy="7" r="1"/><circle cx="16" cy="9" r="1"/>'
  };

  function svg(paths) {
    var span = el('span', 'ico');
    span.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true">' + (paths || '') + '</svg>';
    return span;
  }
  function iconButton(paths, label, handler, extraClass) {
    var b = el('button', 'btn small ghost icon-only' + (extraClass ? ' ' + extraClass : ''));
    b.type = 'button';
    b.setAttribute('aria-label', label);
    b.appendChild(svg(paths));
    b.addEventListener('click', function (e) { e.stopPropagation(); handler(e); });
    return b;
  }

  /* --------------------------------------------------------------- events */

  var listeners = {};
  function on(evt, fn) { (listeners[evt] = listeners[evt] || []).push(fn); }
  function emit(evt, data) {
    (listeners[evt] || []).forEach(function (fn) {
      try { fn(data); } catch (e) { console.warn('listener error', evt, e); }
    });
  }

  /* --------------------------------------------------------------- toast/modal */

  function toast(message) {
    var root = document.getElementById('toastRoot');
    if (!root) return;
    var node = el('div', 'toast', message);
    root.appendChild(node);
    window.setTimeout(function () {
      node.style.opacity = '0';
      window.setTimeout(function () { if (node.parentNode) node.parentNode.removeChild(node); }, 260);
    }, 2400);
  }

  function modal(options) {
    var root = document.getElementById('modalRoot');
    root.replaceChildren();
    var card = el('div', 'modal-card');
    card.appendChild(el('h2', 'modal-title', options.title || ''));
    var form = el('form', 'modal-form');
    var inputs = {};
    (options.fields || []).forEach(function (field) {
      var label = el('label', 'field');
      label.appendChild(el('span', 'field-label', field.label));
      var input;
      if (field.multiline) { input = el('textarea', 'input'); input.rows = field.rows || 5; }
      else { input = el('input', 'input'); input.type = field.type || 'text'; }
      input.value = field.value === undefined || field.value === null ? '' : String(field.value);
      if (field.placeholder) input.placeholder = field.placeholder;
      if (field.type === 'password') input.autocomplete = 'off';
      if (field.type === 'url' || field.type === 'text') {
        input.setAttribute('autocapitalize', 'off');
        input.setAttribute('autocorrect', 'off');
        input.setAttribute('spellcheck', 'false');
      }
      label.appendChild(input);
      form.appendChild(label);
      inputs[field.name] = input;
    });
    var errorBox = el('div', 'form-error');
    errorBox.hidden = true;
    form.appendChild(errorBox);
    var actions = el('div', 'modal-actions');
    var cancel = el('button', 'btn ghost', options.cancelLabel || 'Cancel');
    cancel.type = 'button';
    cancel.addEventListener('click', closeModal);
    var submit = el('button', 'btn primary' + (options.danger ? ' danger' : ''), options.submitLabel || 'Save');
    submit.type = 'submit';
    actions.appendChild(cancel);
    actions.appendChild(submit);
    form.appendChild(actions);
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      var values = {};
      (options.fields || []).forEach(function (f) { values[f.name] = inputs[f.name].value.trim(); });
      try { options.onSubmit(values, errorBox); }
      catch (err) { errorBox.textContent = String(err && err.message || err); errorBox.hidden = false; }
    });
    card.appendChild(form);
    root.appendChild(card);
    root.hidden = false;
    updateDepth();
    window.setTimeout(function () { var first = form.querySelector('.input'); if (first) first.focus(); }, 60);
  }
  function modalError(box, message) { box.textContent = message; box.hidden = false; }
  function closeModal() {
    var root = document.getElementById('modalRoot');
    root.hidden = true;
    root.replaceChildren();
    updateDepth();
  }
  function confirm(title, message, onConfirm) {
    modal({
      title: title, fields: [], submitLabel: 'Confirm', danger: true,
      onSubmit: function () { closeModal(); onConfirm(); }
    });
    var form = document.querySelector('#modalRoot .modal-form');
    if (form) form.insertBefore(el('p', 'modal-text', message), form.firstChild);
  }

  /* ------------------------------------------------------------ bridge/HTTP */

  var seq = 0;
  var pending = {};
  var pendingStreams = {};

  window.HermesCallback = function (id, ok, text, status) {
    var resolve = pending[id];
    if (!resolve) return;
    delete pending[id];
    resolve({ ok: !!ok, text: text == null ? '' : String(text), status: Number(status) || 0 });
  };

  function bridge() { return window.HermesBridge; }

  function request(method, url, headers, body) {
    return new Promise(function (resolve) {
      var b = bridge();
      if (!b || typeof b.request !== 'function') {
        resolve({ ok: false, text: 'Android bridge unavailable', status: 0 });
        return;
      }
      var id = 'cb_' + (++seq);
      pending[id] = resolve;
      try { b.request(method, url, JSON.stringify(headers || {}), body || '', id); }
      catch (e) { delete pending[id]; resolve({ ok: false, text: String(e), status: 0 }); }
    });
  }

  function baseUrl() { return String(settings.baseUrl || '').trim().replace(/\/+$/, ''); }
  function completionUrl() {
    var u = baseUrl();
    if (!u) return '';
    return /\/chat\/completions$/.test(u) ? u : u + '/chat/completions';
  }
  function authHeaders() {
    var h = { 'Content-Type': 'application/json' };
    if (settings.apiKey && String(settings.apiKey).trim()) h.Authorization = 'Bearer ' + String(settings.apiKey).trim();
    return h;
  }
  function parseError(text) {
    try {
      var j = JSON.parse(text);
      if (j && j.error) return typeof j.error === 'string' ? j.error : (j.error.message || '');
      return (j && j.message) || '';
    } catch (e) { return ''; }
  }
  function friendlyError(status, text) {
    var detail = parseError(text);
    if (status === 401 || status === 403) return 'Authentication failed. Check the API key in Settings.' + (detail ? ' ' + detail : '');
    if (status === 404) return 'Endpoint not found. Check the Base URL (it should end with /v1).';
    if (status === 0) return 'Network error. Check host IP, port, LAN and that Hermes is running.' + (detail ? ' ' + detail : '');
    if (status >= 500) return 'Hermes server error (' + status + ').' + (detail ? ' ' + detail : '');
    return 'Request failed (' + status + ').' + (detail ? ' ' + detail : (text ? ' ' + short(text, 140) : ''));
  }

  function api(path, options) {
    var u = baseUrl();
    if (!u) return Promise.resolve({ ok: false, text: 'Base URL is empty', status: 0 });
    var opts = options || {};
    var pathPart = String(path || '').replace(/^\/+/, '');
    // /v1 endpoints are relative to the /v1 base; /api endpoints are host-root.
    var url = pathPart.indexOf('api/') === 0
      ? u.replace(/\/v1$/, '') + '/' + pathPart
      : u + '/' + pathPart;
    return request(opts.method || 'GET', url, authHeaders(), opts.body ? JSON.stringify(opts.body) : '');
  }

  function buildMessages(messages) {
    var out = [];
    var bot = null;
    for (var i = 0; i < state.bots.length; i++) if (state.bots[i].id === state.activeBotId) bot = state.bots[i];
    if (bot && bot.systemPrompt && String(bot.systemPrompt).trim()) out.push({ role: 'system', content: String(bot.systemPrompt).trim() });
    (messages || []).forEach(function (m) { out.push({ role: m.role, content: m.content }); });
    return out;
  }

  function complete(messages) {
    var url = completionUrl();
    if (!url) return Promise.resolve({ ok: false, error: 'Base URL is empty. Set it in Settings.' });
    var payload = { model: String(settings.model || 'hermes-agent'), messages: buildMessages(messages), stream: false };
    return request('POST', url, authHeaders(), JSON.stringify(payload)).then(function (res) {
      if (!res.ok) return { ok: false, error: friendlyError(res.status, res.text), status: res.status };
      var json;
      try { json = JSON.parse(res.text); } catch (e) { return { ok: false, error: 'Invalid JSON from server', status: res.status }; }
      var choice = json && json.choices && json.choices[0];
      var content = choice && choice.message && choice.message.content;
      if (typeof content !== 'string') {
        if (json && json.error) return { ok: false, error: friendlyError(res.status, res.text), status: res.status };
        return { ok: false, error: 'Unexpected response: missing assistant message', status: res.status };
      }
      return { ok: true, content: content, status: res.status };
    }).catch(function (e) { return { ok: false, error: String(e), status: 0 }; });
  }

  function parseSseLine(line, handlers, acc) {
    if (!line) return;
    if (line.charAt(0) === ':') return;
    if (line.indexOf('event:') === 0) {
      var event = line.slice(6).trim();
      if (handlers.onEvent) handlers.onEvent(event, acc);
      return;
    }
    if (line.indexOf('data:') !== 0) return;
    var data = line.slice(5).trim();
    if (data === '[DONE]') { acc.done = true; return; }
    var json;
    try { json = JSON.parse(data); } catch (e) { return; }
    var choice = json && json.choices && json.choices[0];
    if (choice && choice.delta && typeof choice.delta.content === 'string') {
      acc.text += choice.delta.content;
      if (handlers.onDelta) handlers.onDelta(choice.delta.content, acc.text);
    }
    if (choice && choice.finish_reason === 'error') { acc.error = 'Generation error from Hermes'; }
    if (json && json.error) acc.error = typeof json.error === 'string' ? json.error : (json.error.message || 'stream error');
  }

  window.HermesStreamChunk = function (id, line, done, error, status) {
    var entry = pendingStreams[id];
    if (!entry) return;
    if (line) {
      var parts = String(line).split(/\r?\n/);
      for (var i = 0; i < parts.length; i++) {
        parseSseLine(parts[i], entry.handlers, entry.acc);
        if (entry.acc.done || entry.acc.error) break;
      }
    }
    if (done || status >= 400 || error) {
      delete pendingStreams[id];
      var h = entry.handlers;
      if (h.onStatus && status) h.onStatus(status);
      if (entry.acc.error || error || status >= 400) {
        if (h.onError) h.onError(entry.acc.error || error || friendlyError(Number(status) || 0, ''), entry.acc.text);
      } else if (h.onDone) h.onDone(entry.acc.text);
    }
  };

  function stream(messages, handlers) {
    handlers = handlers || {};
    var url = completionUrl();
    var id = 'st_' + (++seq);
    var acc = { text: '', done: false, error: '' };
    pendingStreams[id] = { handlers: handlers, acc: acc };
    var payload = { model: String(settings.model || 'hermes-agent'), messages: buildMessages(messages), stream: true };
    var b = bridge();

    if (!url) {
      window.setTimeout(function () { if (handlers.onError) handlers.onError('Base URL is empty', ''); }, 0);
      delete pendingStreams[id];
      return { cancel: function () {} };
    }
    if (!b || typeof b.stream !== 'function') {
      // Graceful fallback: non-streaming response delivered as one delta.
      complete(messages).then(function (res) {
        delete pendingStreams[id];
        if (!res.ok) { if (handlers.onError) handlers.onError(res.error, ''); return; }
        if (handlers.onDelta) handlers.onDelta(res.content, res.content);
        if (handlers.onDone) handlers.onDone(res.content);
      });
      return { cancel: function () {} };
    }
    try { b.stream(id, 'POST', url, JSON.stringify(authHeaders()), JSON.stringify(payload)); }
    catch (e) {
      delete pendingStreams[id];
      window.setTimeout(function () { if (handlers.onError) handlers.onError(String(e), ''); }, 0);
    }
    return {
      cancel: function () {
        try { if (b && b.cancelStream) b.cancelStream(id); } catch (e) {}
        delete pendingStreams[id];
        if (handlers.onCancel) handlers.onCancel();
      }
    };
  }

  /* ------------------------------------------------------------- markdown */

  function highlight(code, lang) {
    var escaped = escapeHtml(code);
    var keywords = /\b(def|class|return|import|from|if|else|elif|for|while|new|let|const|var|function|async|await|public|private|static|void|int|string|true|false|null|None|try|catch|except|this|self)\b/g;
    var strings = /("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*')/g;
    escaped = escaped.replace(strings, '<span class="tok-str">$1</span>');
    escaped = escaped.replace(keywords, '<span class="tok-kw">$1</span>');
    escaped = escaped.replace(/(^|\s)(\/\/|#)([^\n]*)/gm, '$1<span class="tok-com">$2$3</span>');
    return escaped;
  }

  function markdown(text) {
    var src = String(text == null ? '' : text);
    var blocks = [];
    src = src.replace(/```([\w+-]*)\n?([\s\S]*?)```/g, function (_, lang, code) {
      var idx = blocks.push('<pre class="code-block"><div class="code-lang">' + escapeHtml(lang || 'code') +
        '</div><code class="language-' + escapeHtml(lang || 'text') + '">' + highlight(code.replace(/\n$/, ''), lang) + '</code></pre>') - 1;
      return '\u0000CODE' + idx + '\u0000';
    });
    var html = escapeHtml(src)
      .replace(/`([^`\n]+)`/g, '<code class="inline-code">$1</code>')
      .replace(/^###\s+(.*)$/gm, '<h3>$1</h3>')
      .replace(/^##\s+(.*)$/gm, '<h2>$1</h2>')
      .replace(/^#\s+(.*)$/gm, '<h1>$1</h1>')
      .replace(/^\s*[-*]\s+(.*)$/gm, '<li>$1</li>')
      .replace(/^\s*\d+\.\s+(.*)$/gm, '<li class="num">$1</li>')
      .replace(/^&gt;\s+(.*)$/gm, '<blockquote>$1</blockquote>')
      .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
      .replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<em>$2</em>')
      .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>')
      .replace(/\n/g, '<br/>');
    html = html.replace(/(<li>[\s\S]*?<\/li>)(?:<br\/>|<br\/>)+/g, '$1');
    html = html.replace(/(?:<li>[\s\S]*?<\/li>){2,}/g, function (m) { return '<ul>' + m + '</ul>'; });
    html = html.replace(/\u0000CODE(\d+)\u0000/g, function (_, i) { return blocks[Number(i)] || ''; });
    return html;
  }

  /* ----------------------------------------------------------- navigation */

  var screens = {};
  var order = [];
  var stack = [];
  var current = '';
  var drawerOpen = false;

  function registerScreen(name, descriptor) {
    screens[name] = descriptor;
    order.push(name);
  }
  function descriptor(name) { return screens[name] || screens.chats || null; }
  function updateDepth() {
    var b = bridge();
    try { if (b && b.setStackDepth) b.setStackDepth(stack.length + (document.getElementById('modalRoot').hidden ? 0 : 1)); }
    catch (e) {}
  }
  function navigate(name) {
    if (!screens[name]) return;
    if (current !== name) { stack.push(name); current = name; }
    drawerOpen = false;
    updateDepth();
    render();
  }
  function goTab(name) { stack = [name]; current = name; drawerOpen = false; updateDepth(); render(); }
  function goBack() {
    if (!document.getElementById('modalRoot').hidden) { closeModal(); return; }
    if (stack.length > 1) { stack.pop(); current = stack[stack.length - 1]; updateDepth(); render(); }
  }
  window.HermesBack = goBack;

  function currentSession() {
    for (var i = 0; i < state.sessions.length; i++) if (state.sessions[i].id === state.activeSessionId) return state.sessions[i];
    return null;
  }
  function activeBot() {
    for (var i = 0; i < state.bots.length; i++) if (state.bots[i].id === state.activeBotId) return state.bots[i];
    return null;
  }

  function buildShell() {
    var root = document.getElementById('screenRoot');
    order.forEach(function (name) {
      var section = el('section', 'screen');
      section.id = 'screen-' + name;
      section.setAttribute('aria-label', screens[name].title || name);
      root.appendChild(section);
    });
    var tabs = document.getElementById('tabbar');
    order.filter(function (n) { return screens[n].tab; })
      .sort(function (a, b) { return (screens[a].order || 50) - (screens[b].order || 50); })
      .forEach(function (name) {
        var d = screens[name];
        var btn = el('button', 'tab');
        btn.type = 'button';
        btn.dataset.tab = name;
        btn.appendChild(svg(d.icon || ICONS.doc));
        btn.appendChild(el('span', null, d.title));
        btn.addEventListener('click', function () { goTab(name); });
        tabs.appendChild(btn);
      });
    var drawer = document.getElementById('drawerItems');
    order.forEach(function (name) {
      var d = screens[name];
      var btn = el('button', 'drawer-item');
      btn.type = 'button';
      btn.appendChild(svg(d.icon || ICONS.doc));
      btn.appendChild(el('span', null, d.title));
      btn.addEventListener('click', function () { goTab(name); });
      drawer.appendChild(btn);
    });
  }

  function render() {
    order.forEach(function (name) {
      var node = document.getElementById('screen-' + name);
      if (node) node.classList.toggle('active', name === current);
    });
    var d = descriptor(current);
    document.getElementById('topTitle').textContent = d ? (d.title || 'Hermes') : 'Hermes';
    document.getElementById('topSubtitle').textContent = d && d.subtitle ? d.subtitle() : 'Local agent';
    var back = document.getElementById('backBtn');
    back.hidden = stack.length <= 1;
    var actionBtn = document.getElementById('headerAction');
    if (d && d.headerAction) {
      actionBtn.hidden = false;
      actionBtn.replaceChildren(svg(d.headerAction.icon));
      actionBtn.setAttribute('aria-label', d.headerAction.label || 'Action');
      actionBtn.onclick = d.headerAction.run;
    } else { actionBtn.hidden = true; actionBtn.onclick = null; }
    document.querySelectorAll('#tabbar .tab').forEach(function (tab) {
      var active = tab.dataset.tab === current || (current === 'chat' && tab.dataset.tab === 'chats');
      tab.classList.toggle('active', active);
    });
    var root = document.getElementById('screen-' + current);
    if (root && d && d.render) {
      try { d.render(root); }
      catch (e) { root.replaceChildren(el('div', 'empty', 'Screen error: ' + String(e))); }
    }
    setDrawer(drawerOpen);
  }

  function setDrawer(open) {
    drawerOpen = !!open;
    document.getElementById('drawer').classList.toggle('open', drawerOpen);
    document.getElementById('scrim').hidden = !drawerOpen;
  }

  function applyTheme() {
    var theme = settings.theme || 'dark';
    document.body.setAttribute('data-theme', theme);
    var meta = document.querySelector('meta[name="color-scheme"]');
    if (meta) meta.setAttribute('content', theme);
  }

  /* ------------------------------------------------------- native extras */

  function secureSet(key, value) {
    var b = bridge();
    if (b && b.secureSet) { try { b.secureSet(key, value); return true; } catch (e) {} }
    return false;
  }
  function secureGet(key) {
    return new Promise(function (resolve) {
      var b = bridge();
      if (!b || !b.secureGet) { resolve(''); return; }
      var id = 'sec_' + (++seq);
      window.HermesSecureCallback = function (cbId, value) { if (cbId === id) resolve(value || ''); };
      try { b.secureGet(key, id); } catch (e) { resolve(''); }
    });
  }
  function native(name, arg1, arg2) {
    var b = bridge();
    if (!b || typeof b[name] !== 'function') return false;
    try { b[name](arg1, arg2); return true; } catch (e) { return false; }
  }

  /* ------------------------------------------------------------- public API */

  var Hermes = {
    VERSION: VERSION,
    KEYS: KEYS,
    ICONS: ICONS,
    state: state,
    el: el, svg: svg, iconButton: iconButton, uid: uid, short: short,
    timeLabel: timeLabel, relativeTime: relativeTime, escapeHtml: escapeHtml,
    toast: toast, modal: modal, modalError: modalError, closeModal: closeModal, confirm: confirm,
    on: on, emit: emit,
    request: request, api: api, complete: complete, stream: stream,
    baseUrl: baseUrl, completionUrl: completionUrl, authHeaders: authHeaders,
    friendlyError: friendlyError, buildMessages: buildMessages,
    markdown: markdown, highlight: highlight,
    registerScreen: registerScreen, navigate: navigate, goTab: goTab, goBack: goBack,
    refresh: render, currentScreen: function () { return current; },
    currentSession: currentSession, activeBot: activeBot,
    load: load, save: save,
    saveSettings: function (patch) { Object.assign(settings, patch || {}); save(KEYS.settings, settings); applyTheme(); emit('settings', settings); },
    setTheme: function (t) { Hermes.saveSettings({ theme: t }); },
    theme: function () { return settings.theme || 'dark'; },
    setDrawer: setDrawer, toggleDrawer: function () { setDrawer(!drawerOpen); },
    secureSet: secureSet, secureGet: secureGet, native: native,
    boot: function () {
      buildShell();
      applyTheme();
      document.getElementById('menuBtn').addEventListener('click', function () { setDrawer(true); });
      document.getElementById('scrim').addEventListener('click', function () { setDrawer(false); });
      document.getElementById('themeBtn').addEventListener('click', function () {
        Hermes.setTheme(Hermes.theme() === 'dark' ? 'light' : 'dark');
        toast('Theme: ' + Hermes.theme());
      });
      var start = Object.keys(screens).indexOf('chats');
      current = start >= 0 ? 'chats' : order[0] || '';
      stack = current ? [current] : [];
      updateDepth();
      render();
      emit('boot', null);
    }
  };
  window.Hermes = Hermes;
})();
