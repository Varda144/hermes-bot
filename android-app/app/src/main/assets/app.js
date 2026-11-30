/*
 * Hermes Bot -- all UI logic. No libraries, no network fetch (HTTP goes through
 * the native HermesBridge), all persistent state in localStorage.
 */
(function () {
  'use strict';

  /* ------------------------------------------------------------------ data */

  var K = {
    sessions: 'hermes.sessions.v1',
    activeSession: 'hermes.activeSession.v1',
    bots: 'hermes.bots.v1',
    activeBot: 'hermes.activeBot.v1',
    routines: 'hermes.routines.v1',
    memories: 'hermes.memories.v1',
    settings: 'hermes.settings.v1'
  };

  var DEFAULT_SETTINGS = {
    baseUrl: 'http://10.103.186.248:8642/v1',
    apiKey: '',
    model: 'hermes-agent'
  };

  // In-memory fallback in case a WebView disallows localStorage on file:// URLs.
  var memoryStore = {};
  function read(key, fallback) {
    try {
      var raw = window.localStorage.getItem(key);
      if (raw !== null && raw !== undefined) return JSON.parse(raw);
    } catch (e) {
      if (Object.prototype.hasOwnProperty.call(memoryStore, key)) return memoryStore[key];
    }
    return fallback;
  }
  function write(key, value) {
    try {
      window.localStorage.setItem(key, JSON.stringify(value));
    } catch (e) {
      memoryStore[key] = value;
    }
  }

  var settings = Object.assign({}, DEFAULT_SETTINGS, read(K.settings, {}) || {});
  // One-time migration from the legacy WebView setting into Android Keystore.
  var legacyApiKey = String(settings.apiKey || '');
  delete settings.apiKey;
  if (legacyApiKey && window.HermesBridge && window.HermesBridge.saveApiKey) {
    try {
      if (window.HermesBridge.saveApiKey(legacyApiKey)) write(K.settings, settings);
    } catch (e) { /* keep the app usable; user can re-enter the key in Settings */ }
  }
  var sessions = read(K.sessions, []) || [];
  var bots = read(K.bots, null);
  var routines = read(K.routines, []) || [];
  var memories = read(K.memories, []) || [];
  var activeSessionId = read(K.activeSession, null);
  var activeBotId = read(K.activeBot, 'default') || '';

  if (!Array.isArray(bots)) {
    bots = [{ id: 'default', name: 'Hermes', systemPrompt: '', createdAt: Date.now() }];
    write(K.bots, bots);
  }
  if (!bots.some(function (b) { return b.id === activeBotId; })) {
    activeBotId = bots.length ? bots[0].id : '';
  }

  /* --------------------------------------------------------------- helpers */

  function $(id) { return document.getElementById(id); }

  function el(tag, cls, text) {
    var node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  var ICONS = {
    plus: '<path d="M12 5v14M5 12h14"/>',
    trash: '<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/>',
    edit: '<path d="M4 20h4L19 9a2.1 2.1 0 0 0-3-3L5 17v3z"/>',
    play: '<path d="M8 5l11 7-11 7V5z"/>',
    send: '<path d="M4 12l16-8-6 16-3-7-7-1z"/>'
  };

  function svgIcon(paths) {
    var wrap = el('span', 'ico');
    wrap.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true">' + paths + '</svg>';
    return wrap;
  }

  function iconButton(paths, label, handler) {
    var b = el('button', 'btn small ghost icon-only');
    b.type = 'button';
    b.setAttribute('aria-label', label);
    b.appendChild(svgIcon(paths));
    b.addEventListener('click', function (e) { e.stopPropagation(); handler(); });
    return b;
  }

  function uid() {
    return 'id_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 8);
  }

  function short(text, n) {
    var s = String(text == null ? '' : text).replace(/\s+/g, ' ').trim();
    return s.length > (n || 90) ? s.slice(0, n || 90) + '…' : s;
  }

  function timeLabel(ts) {
    if (!ts) return '';
    try {
      return new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    } catch (e) { return ''; }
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

  function currentSession() {
    for (var i = 0; i < sessions.length; i++) {
      if (sessions[i].id === activeSessionId) return sessions[i];
    }
    return null;
  }

  function activeBot() {
    for (var i = 0; i < bots.length; i++) {
      if (bots[i].id === activeBotId) return bots[i];
    }
    return null;
  }

  function toast(message) {
    var root = $('toastRoot');
    var node = el('div', 'toast', message);
    root.appendChild(node);
    window.setTimeout(function () {
      node.style.transition = 'opacity .25s';
      node.style.opacity = '0';
      window.setTimeout(function () { if (node.parentNode) node.parentNode.removeChild(node); }, 260);
    }, 2300);
  }

  /* --------------------------------------------------------------- bridge */

  var callbackSeq = 0;
  var pending = {};

  window.HermesCallback = function (callbackId, ok, responseText, statusCode) {
    var resolve = pending[callbackId];
    if (!resolve) return;
    delete pending[callbackId];
    try {
      resolve({
        ok: !!ok,
        text: responseText === null || responseText === undefined ? '' : String(responseText),
        status: Number(statusCode) || 0
      });
    } catch (e) { /* ignore consumer errors */ }
  };

  function bridgeRequest(method, url, headers, body) {
    return new Promise(function (resolve) {
      if (!window.HermesBridge || typeof window.HermesBridge.request !== 'function') {
        resolve({ ok: false, text: 'Android bridge unavailable. Open this page inside the Hermes Bot app.', status: 0 });
        return;
      }
      var id = 'cb_' + (++callbackSeq);
      pending[id] = resolve;
      try {
        window.HermesBridge.request(method, url, headers, body || '', id);
      } catch (e) {
        delete pending[id];
        resolve({ ok: false, text: String(e), status: 0 });
      }
    });
  }

  function completionUrl() {
    var base = String(settings.baseUrl || '').trim().replace(/\/+$/, '');
    if (!base) return '';
    if (/\/chat\/completions$/.test(base)) return base;
    return base + '/chat/completions';
  }

  function serverDetail(text) {
    try {
      var json = JSON.parse(text);
      if (json && json.error) {
        return typeof json.error === 'string' ? json.error : (json.error.message || '');
      }
      return (json && json.message) || '';
    } catch (e) { return ''; }
  }

  function friendlyError(status, text) {
    var detail = serverDetail(text);
    if (status === 401 || status === 403) {
      return 'Authentication failed. Check the API key in Settings.' + (detail ? ' Server said: ' + detail : '');
    }
    if (status === 404) {
      return 'Endpoint not found. Check the Base URL in Settings (it should end with /v1).';
    }
    if (status === 0) {
      return 'Network error. Check the host IP, port, Wi-Fi/LAN and that Hermes is running.' +
        (detail ? ' ' + detail : (text ? ' ' + short(text, 140) : ''));
    }
    if (status >= 500) {
      return 'Hermes server error (' + status + ').' + (detail ? ' Server said: ' + detail : '');
    }
    return 'Request failed (' + status + ').' +
      (detail ? ' Server said: ' + detail : (text ? ' ' + short(text, 140) : ''));
  }

  function buildPayload(messages) {
    var out = [];
    var bot = activeBot();
    if (bot && bot.systemPrompt && String(bot.systemPrompt).trim()) {
      out.push({ role: 'system', content: String(bot.systemPrompt).trim() });
    }
    messages.forEach(function (m) {
      out.push({ role: m.role, content: m.content });
    });
    return {
      model: String(settings.model || 'hermes-agent').trim() || 'hermes-agent',
      messages: out,
      stream: false
    };
  }

  function callCompletion(payload) {
    var url = completionUrl();
    if (!url) {
      return Promise.resolve({ ok: false, error: 'Base URL is empty. Set it in Settings.' });
    }
    var headers = { 'Content-Type': 'application/json' };
    // The native bridge attaches the encrypted-at-rest bearer token.
    return bridgeRequest('POST', url, JSON.stringify(headers), JSON.stringify(payload))
      .then(function (res) {
        if (!res.ok) {
          return { ok: false, error: friendlyError(res.status, res.text), status: res.status };
        }
        var json;
        try { json = JSON.parse(res.text); }
        catch (e) {
          return { ok: false, error: 'Server returned invalid JSON: ' + short(res.text, 140), status: res.status };
        }
        var choice = json && json.choices && json.choices[0];
        var content = choice && choice.message && choice.message.content;
        if (typeof content !== 'string') {
          return {
            ok: false,
            error: 'Unexpected response: missing choices[0].message.content.',
            status: res.status
          };
        }
        return { ok: true, content: content, status: res.status };
      })
      .catch(function (e) {
        return { ok: false, error: 'Request error: ' + String(e), status: 0 };
      });
  }

  /* ------------------------------------------------------------ navigation */

  var screens = {
    chats: $('screen-chats'),
    chat: $('screen-chat'),
    bots: $('screen-bots'),
    routines: $('screen-routines'),
    memories: $('screen-memories'),
    settings: $('screen-settings')
  };

  var stack = ['chats'];
  var current = 'chats';

  function updateDepth() {
    var depth = stack.length + ($('modalRoot').hidden ? 0 : 1);
    try {
      if (window.HermesBridge && window.HermesBridge.setStackDepth) {
        window.HermesBridge.setStackDepth(depth);
      }
    } catch (e) { /* no-op */ }
  }

  function navigate(name) {
    if (current !== name) {
      stack.push(name);
      current = name;
    }
    updateDepth();
    render();
  }

  function goTab(name) {
    stack = [name];
    current = name;
    updateDepth();
    render();
  }

  function goBack() {
    if (!$('modalRoot').hidden) { closeModal(); return; }
    if (stack.length > 1) {
      stack.pop();
      current = stack[stack.length - 1];
      updateDepth();
      render();
    }
  }
  window.HermesBack = goBack;

  /* --------------------------------------------------------------- modal */

  function closeModal() {
    var root = $('modalRoot');
    root.hidden = true;
    root.replaceChildren();
    updateDepth();
  }

  function modalError(message) {
    var root = $('modalRoot');
    var box = root.querySelector('.form-error');
    if (box) { box.textContent = message; box.hidden = false; }
  }

  function openModal(options) {
    var root = $('modalRoot');
    root.replaceChildren();

    var card = el('div', 'modal-card');
    card.appendChild(el('h2', 'modal-title', options.title));

    var form = el('form', 'modal-form');
    var inputs = {};
    (options.fields || []).forEach(function (field) {
      var label = el('label', 'field');
      label.appendChild(el('span', 'field-label', field.label));
      var input;
      if (field.multiline) {
        input = el('textarea', 'input');
        input.rows = field.rows || 5;
      } else {
        input = el('input', 'input');
        input.type = field.type || 'text';
      }
      input.id = 'field_' + field.name;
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
    var cancel = el('button', 'btn ghost', 'Cancel');
    cancel.type = 'button';
    cancel.addEventListener('click', closeModal);
    var submit = el('button', 'btn primary', options.submitLabel || 'Save');
    submit.type = 'submit';
    if (options.danger) submit.classList.add('danger');
    actions.appendChild(cancel);
    actions.appendChild(submit);
    form.appendChild(actions);

    form.addEventListener('submit', function (e) {
      e.preventDefault();
      var values = {};
      (options.fields || []).forEach(function (field) {
        values[field.name] = inputs[field.name].value.trim();
      });
      options.onSubmit(values);
    });

    card.appendChild(form);
    root.appendChild(card);
    root.hidden = false;
    updateDepth();
    window.setTimeout(function () {
      var first = form.querySelector('.input');
      if (first) first.focus();
    }, 60);
  }

  function confirmDialog(title, message, onConfirm) {
    openModal({
      title: title,
      fields: [],
      submitLabel: 'Confirm',
      danger: true,
      onSubmit: function () { closeModal(); onConfirm(); }
    });
    var form = $('modalRoot').querySelector('.modal-form');
    var text = el('p', 'modal-text', message);
    form.insertBefore(text, form.firstChild);
  }

  /* --------------------------------------------------------------- render */

  function appendPageHead(wrap, title, subtitle) {
    var head = el('div', 'page-head');
    head.appendChild(el('h1', 'page-title', title));
    head.appendChild(el('p', 'page-sub', subtitle));
    wrap.appendChild(head);
  }

  function emptyState(mark, title, text, buttonLabel, handler) {
    var box = el('div', 'empty');
    box.appendChild(el('div', 'empty-mark', mark));
    box.appendChild(el('h3', null, title));
    box.appendChild(el('p', null, text));
    if (buttonLabel) {
      var btn = el('button', 'btn primary', buttonLabel);
      btn.addEventListener('click', handler);
      box.appendChild(btn);
    }
    return box;
  }

  function subtitle() {
    switch (current) {
      case 'chats':
        return sessions.length + (sessions.length === 1 ? ' conversation' : ' conversations');
      case 'chat': {
        var session = currentSession();
        var bot = activeBot();
        if (session && session.botId) {
          for (var i = 0; i < bots.length; i++) {
            if (bots[i].id === session.botId) bot = bots[i];
          }
        }
        return bot ? 'Bot: ' + bot.name : 'Hermes agent';
      }
      case 'bots': return bots.length + (bots.length === 1 ? ' bot' : ' bots');
      case 'routines': return routines.length + (routines.length === 1 ? ' routine' : ' routines');
      case 'memories': return memories.length + (memories.length === 1 ? ' note' : ' notes');
      default: return 'Connection settings';
    }
  }

  function updateHeaderAction() {
    var btn = $('headerAction');
    var action = {
      chats: { icon: ICONS.plus, label: 'New chat', run: newChat },
      chat: { icon: ICONS.trash, label: 'Clear chat', run: clearChatConfirm },
      bots: { icon: ICONS.plus, label: 'New bot', run: function () { botDialog(null); } },
      routines: { icon: ICONS.plus, label: 'New routine', run: function () { routineDialog(null); } },
      memories: { icon: ICONS.plus, label: 'New note', run: function () { memoryDialog(null); } }
    }[current];

    if (!action) { btn.hidden = true; return; }
    btn.hidden = false;
    btn.replaceChildren(svgIcon(action.icon));
    btn.setAttribute('aria-label', action.label);
    btn.onclick = action.run;
  }

  function render() {
    Object.keys(screens).forEach(function (name) {
      screens[name].classList.toggle('active', name === current);
    });
    $('backBtn').hidden = stack.length <= 1;
    $('topSubtitle').textContent = subtitle();

    document.querySelectorAll('#tabbar .tab').forEach(function (tab) {
      var active = tab.dataset.tab === current || (current === 'chat' && tab.dataset.tab === 'chats');
      tab.classList.toggle('active', active);
    });

    updateHeaderAction();

    var renderers = {
      chats: renderChats,
      chat: renderChat,
      bots: renderBots,
      routines: renderRoutines,
      memories: renderMemories,
      settings: renderSettings
    };
    (renderers[current] || renderChats)();
  }

  /* ------------------------------------------------------------ chat list */

  function renderChats() {
    var screen = screens.chats;
    screen.replaceChildren();
    var wrap = el('div', 'scroll');
    appendPageHead(wrap, 'Chats', 'Conversations with your local Hermes agent');

    var add = el('button', 'btn primary wide', '＋  New chat');
    add.addEventListener('click', newChat);
    wrap.appendChild(add);

    if (!sessions.length) {
      wrap.appendChild(emptyState('✦', 'No chats yet', 'Start a conversation with your Hermes agent.', null, null));
    } else {
      var list = el('div', 'card-list');
      sessions.slice().sort(function (a, b) { return (b.updatedAt || 0) - (a.updatedAt || 0); })
        .forEach(function (session) {
          var row = el('div', 'row-card');
          var main = el('div', 'row-main');
          main.appendChild(el('div', 'row-title', session.title || 'Untitled chat'));
          var last = session.messages[session.messages.length - 1];
          var preview = last
            ? (last.role === 'user' ? 'You: ' : 'Hermes: ') + short(last.content, 90)
            : 'Empty chat';
          main.appendChild(el('div', 'row-desc', preview));
          row.appendChild(main);
          row.appendChild(el('div', 'row-meta', relativeTime(session.updatedAt)));
          row.appendChild(iconButton(ICONS.trash, 'Delete chat', function () {
            confirmDialog('Delete chat?', 'Delete “' + (session.title || 'this chat') + '”? This cannot be undone.', function () {
              sessions = sessions.filter(function (s) { return s.id !== session.id; });
              if (activeSessionId === session.id) activeSessionId = sessions.length ? sessions[0].id : null;
              write(K.sessions, sessions);
              write(K.activeSession, activeSessionId);
              render();
              toast('Chat deleted');
            });
          }));
          row.addEventListener('click', function () {
            activeSessionId = session.id;
            write(K.activeSession, activeSessionId);
            navigate('chat');
          });
          list.appendChild(row);
        });
      wrap.appendChild(list);
    }
    screen.appendChild(wrap);
  }

  /* ----------------------------------------------------------- chat thread */

  var typingToken = 0;
  var sending = false;

  function newSession(title) {
    var session = {
      id: uid(),
      title: title || 'New chat',
      botId: activeBotId || null,
      messages: [],
      createdAt: Date.now(),
      updatedAt: Date.now()
    };
    sessions.unshift(session);
    activeSessionId = session.id;
    write(K.sessions, sessions);
    write(K.activeSession, activeSessionId);
    return session;
  }

  function newChat() {
    newSession('New chat');
    navigate('chat');
  }

  function makeTitle(text) {
    var line = String(text).split('\n')[0].trim();
    return short(line, 42) || 'New chat';
  }

  function scrollMessages() {
    var list = $('messages');
    if (list) list.scrollTop = list.scrollHeight;
  }

  function appendBubble(role, content, meta) {
    var list = $('messages');
    if (!list) return null;
    var cls = role === 'user' ? 'user' : (role === 'error' ? 'error' : 'assistant');
    var item = el('div', 'msg ' + cls);
    var bubble = el('div', 'bubble', content || '');
    item.appendChild(bubble);
    if (meta) item.appendChild(el('div', 'msg-meta', meta));
    list.appendChild(item);
    scrollMessages();
    return item;
  }

  function appendTyping() {
    var item = el('div', 'msg assistant');
    var bubble = el('div', 'bubble typing');
    bubble.innerHTML = '<span></span><span></span><span></span>';
    item.appendChild(bubble);
    var list = $('messages');
    if (list) { list.appendChild(item); scrollMessages(); }
    return item;
  }

  function typeText(node, text) {
    var token = ++typingToken;
    var index = 0;
    var total = text.length;
    var chunk = Math.max(1, Math.ceil(total / 150));

    function step() {
      if (token !== typingToken) { node.textContent = text; return; }
      if (index >= total) { node.textContent = text; scrollMessages(); return; }
      index = Math.min(total, index + chunk);
      node.textContent = text.slice(0, index);
      scrollMessages();
      window.requestAnimationFrame(step);
    }
    window.requestAnimationFrame(step);
  }

  function updateSendState() {
    var input = $('composerInput');
    var button = $('sendBtn');
    if (!input || !button) return;
    button.disabled = sending || !input.value.trim();
  }

  function renderChat() {
    var screen = screens.chat;
    screen.replaceChildren();

    var wrap = el('div', 'chat-wrap');
    var messages = el('div', 'messages');
    messages.id = 'messages';
    wrap.appendChild(messages);

    var form = el('form', 'composer');
    var input = el('textarea', 'composer-input');
    input.id = 'composerInput';
    input.rows = 1;
    input.placeholder = 'Message Hermes…';
    input.setAttribute('aria-label', 'Message');
    var send = el('button', 'send-btn');
    send.id = 'sendBtn';
    send.type = 'submit';
    send.disabled = true;
    send.setAttribute('aria-label', 'Send message');
    send.appendChild(svgIcon(ICONS.send));
    form.appendChild(input);
    form.appendChild(send);
    wrap.appendChild(form);
    screen.appendChild(wrap);

    form.addEventListener('submit', function (e) {
      e.preventDefault();
      var text = input.value;
      input.value = '';
      input.style.height = 'auto';
      updateSendState();
      sendMessage(text);
    });
    input.addEventListener('input', function () {
      input.style.height = 'auto';
      input.style.height = Math.min(input.scrollHeight, 130) + 'px';
      updateSendState();
    });

    typingToken++;
    var session = currentSession();
    if (session) {
      session.messages.forEach(function (m) {
        appendBubble(m.role, m.content, timeLabel(m.ts));
      });
    }
    scrollMessages();
    updateSendState();
  }

  function sendMessage(rawText) {
    var text = String(rawText == null ? '' : rawText).trim();
    if (!text || sending) return;

    var session = currentSession() || newSession();
    if (!session.messages.length) session.title = makeTitle(text);

    session.messages.push({ role: 'user', content: text, ts: Date.now() });
    session.updatedAt = Date.now();
    write(K.sessions, sessions);

    if (current !== 'chat') navigate('chat');
    appendBubble('user', text, timeLabel(Date.now()));
    var indicator = appendTyping();

    sending = true;
    updateSendState();

    callCompletion(buildPayload(session.messages)).then(function (res) {
      sending = false;
      updateSendState();
      if (indicator.parentNode) indicator.parentNode.removeChild(indicator);

      if (res.ok) {
        var content = res.content || '(empty response)';
        var item = appendBubble('assistant', '', timeLabel(Date.now()));
        session.messages.push({ role: 'assistant', content: content, ts: Date.now() });
        session.updatedAt = Date.now();
        write(K.sessions, sessions);
        if (item) typeText(item.querySelector('.bubble'), content);
      } else {
        appendBubble('error', res.error || 'Unknown error', 'Error');
        toast('Could not reach Hermes');
      }
    });
  }

  function clearChatConfirm() {
    var session = currentSession();
    if (!session || !session.messages.length) { toast('Chat is already empty'); return; }
    confirmDialog('Clear chat?', 'Remove all messages in “' + (session.title || 'this chat') + '”?', function () {
      session.messages = [];
      session.updatedAt = Date.now();
      write(K.sessions, sessions);
      renderChat();
      toast('Chat cleared');
    });
  }

  /* ----------------------------------------------------------------- bots */

  function botDialog(bot) {
    openModal({
      title: bot ? 'Edit bot' : 'New bot',
      fields: [
        { name: 'name', label: 'Name', value: bot ? bot.name : '', placeholder: 'e.g. Research assistant' },
        {
          name: 'systemPrompt', label: 'System prompt', multiline: true, rows: 6,
          value: bot ? bot.systemPrompt : '',
          placeholder: 'You are a concise, helpful research assistant…'
        }
      ],
      onSubmit: function (values) {
        if (!values.name) { modalError('Please enter a name.'); return; }
        if (bot) {
          bot.name = values.name;
          bot.systemPrompt = values.systemPrompt;
        } else {
          bots.push({
            id: uid(), name: values.name, systemPrompt: values.systemPrompt, createdAt: Date.now()
          });
        }
        write(K.bots, bots);
        closeModal();
        render();
        toast(bot ? 'Bot updated' : 'Bot created');
      }
    });
  }

  function renderBots() {
    var screen = screens.bots;
    screen.replaceChildren();
    var wrap = el('div', 'scroll');
    appendPageHead(wrap, 'Bots & Agents', 'Give Hermes a different personality with a system prompt.');

    var add = el('button', 'btn primary wide', '＋  New bot');
    add.addEventListener('click', function () { botDialog(null); });
    wrap.appendChild(add);

    if (!bots.length) {
      wrap.appendChild(emptyState('🤖', 'No bots yet', 'Create a bot with a system prompt, then make it active.', null, null));
    } else {
      var list = el('div', 'card-list');
      bots.forEach(function (bot) {
        var card = el('div', 'card');
        var head = el('div', 'card-head');
        head.appendChild(el('div', 'row-title', bot.name));
        if (bot.id === activeBotId) head.appendChild(el('span', 'badge', 'Active'));
        card.appendChild(head);
        card.appendChild(el('div', 'row-desc', bot.systemPrompt ? short(bot.systemPrompt, 130) : 'No system prompt yet'));

        var actions = el('div', 'modal-actions');
        actions.style.marginTop = '12px';

        var use = el('button', 'btn small ghost', 'Use');
        use.disabled = bot.id === activeBotId;
        use.addEventListener('click', function () {
          activeBotId = bot.id;
          write(K.activeBot, activeBotId);
          render();
          toast('Active bot: ' + bot.name);
        });

        var edit = el('button', 'btn small ghost', 'Edit');
        edit.addEventListener('click', function () { botDialog(bot); });

        var del = el('button', 'btn small danger', 'Delete');
        del.addEventListener('click', function () {
          confirmDialog('Delete bot?', 'Delete “' + bot.name + '”?', function () {
            bots = bots.filter(function (b) { return b.id !== bot.id; });
            if (activeBotId === bot.id) activeBotId = bots.length ? bots[0].id : '';
            write(K.bots, bots);
            write(K.activeBot, activeBotId);
            render();
            toast('Bot deleted');
          });
        });

        actions.appendChild(use);
        actions.appendChild(edit);
        actions.appendChild(del);
        card.appendChild(actions);
        list.appendChild(card);
      });
      wrap.appendChild(list);
    }
    screen.appendChild(wrap);
  }

  /* ------------------------------------------------------------- routines */

  function routineDialog(routine) {
    openModal({
      title: routine ? 'Edit routine' : 'New routine',
      fields: [
        { name: 'name', label: 'Name', value: routine ? routine.name : '', placeholder: 'e.g. Morning briefing' },
        {
          name: 'prompt', label: 'Prompt', multiline: true, rows: 5,
          value: routine ? routine.prompt : '',
          placeholder: 'Summarise my calendar and todos for today…'
        }
      ],
      onSubmit: function (values) {
        if (!values.name || !values.prompt) { modalError('Name and prompt are required.'); return; }
        if (routine) {
          routine.name = values.name;
          routine.prompt = values.prompt;
        } else {
          routines.push({ id: uid(), name: values.name, prompt: values.prompt, createdAt: Date.now() });
        }
        write(K.routines, routines);
        closeModal();
        render();
        toast(routine ? 'Routine updated' : 'Routine created');
      }
    });
  }

  function runRoutine(routine) {
    newSession('Routine: ' + routine.name);
    navigate('chat');
    sendMessage(routine.prompt);
  }

  function renderRoutines() {
    var screen = screens.routines;
    screen.replaceChildren();
    var wrap = el('div', 'scroll');
    appendPageHead(wrap, 'Routines', 'Saved prompts you can run in one tap.');

    var add = el('button', 'btn primary wide', '＋  New routine');
    add.addEventListener('click', function () { routineDialog(null); });
    wrap.appendChild(add);

    if (!routines.length) {
      wrap.appendChild(emptyState('◷', 'No routines yet', 'Save a prompt here and run it as a chat message anytime.', null, null));
    } else {
      var list = el('div', 'card-list');
      routines.forEach(function (routine) {
        var card = el('div', 'card');
        var head = el('div', 'card-head');
        head.appendChild(el('div', 'row-title', routine.name));
        card.appendChild(head);
        card.appendChild(el('div', 'row-desc', short(routine.prompt, 140)));

        var actions = el('div', 'modal-actions');
        actions.style.marginTop = '12px';

        var run = el('button', 'btn small primary', 'Run');
        run.appendChild(svgIcon(ICONS.play));
        run.addEventListener('click', function () { runRoutine(routine); });

        var edit = el('button', 'btn small ghost', 'Edit');
        edit.addEventListener('click', function () { routineDialog(routine); });

        var del = el('button', 'btn small danger', 'Delete');
        del.addEventListener('click', function () {
          confirmDialog('Delete routine?', 'Delete “' + routine.name + '”?', function () {
            routines = routines.filter(function (r) { return r.id !== routine.id; });
            write(K.routines, routines);
            render();
            toast('Routine deleted');
          });
        });

        actions.appendChild(run);
        actions.appendChild(edit);
        actions.appendChild(del);
        card.appendChild(actions);
        list.appendChild(card);
      });
      wrap.appendChild(list);
    }
    screen.appendChild(wrap);
  }

  /* ------------------------------------------------------------ memories */

  function memoryDialog(note) {
    openModal({
      title: note ? 'Edit note' : 'New note',
      fields: [
        { name: 'key', label: 'Key', value: note ? note.key : '', placeholder: 'e.g. Preferred name' },
        {
          name: 'value', label: 'Value', multiline: true, rows: 5,
          value: note ? note.value : '', placeholder: 'Something Hermes should remember…'
        }
      ],
      onSubmit: function (values) {
        if (!values.key || !values.value) { modalError('Key and value are required.'); return; }
        if (note) {
          note.key = values.key;
          note.value = values.value;
        } else {
          memories.push({ id: uid(), key: values.key, value: values.value, createdAt: Date.now() });
        }
        write(K.memories, memories);
        closeModal();
        render();
        toast(note ? 'Note updated' : 'Note saved');
      }
    });
  }

  function renderMemories() {
    var screen = screens.memories;
    screen.replaceChildren();
    var wrap = el('div', 'scroll');
    appendPageHead(wrap, 'Memories', 'Local notes. They are stored on this phone only.');

    var add = el('button', 'btn primary wide', '＋  New note');
    add.addEventListener('click', function () { memoryDialog(null); });
    wrap.appendChild(add);

    if (!memories.length) {
      wrap.appendChild(emptyState('✎', 'No notes yet', 'Keep key/value notes here for quick reference.', null, null));
    } else {
      var list = el('div', 'card-list');
      memories.forEach(function (note) {
        var card = el('div', 'card');
        card.appendChild(el('div', 'row-title', note.key));
        var value = el('div', 'row-desc', note.value);
        value.style.whiteSpace = 'pre-wrap';
        value.style.maxHeight = '140px';
        value.style.overflowY = 'auto';
        card.appendChild(value);

        var actions = el('div', 'modal-actions');
        actions.style.marginTop = '12px';
        var edit = el('button', 'btn small ghost', 'Edit');
        edit.addEventListener('click', function () { memoryDialog(note); });
        var del = el('button', 'btn small danger', 'Delete');
        del.addEventListener('click', function () {
          confirmDialog('Delete note?', 'Delete “' + note.key + '”?', function () {
            memories = memories.filter(function (n) { return n.id !== note.id; });
            write(K.memories, memories);
            render();
            toast('Note deleted');
          });
        });
        actions.appendChild(edit);
        actions.appendChild(del);
        card.appendChild(actions);
        list.appendChild(card);
      });
      wrap.appendChild(list);
    }
    screen.appendChild(wrap);
  }

  /* ------------------------------------------------------------ settings */

  function syncSettingsFromForm() {
    var base = $('setBaseUrl');
    var key = $('setApiKey');
    var model = $('setModel');
    if (base && key && model) {
      var enteredKey = key.value.trim();
      if (enteredKey && window.HermesBridge && window.HermesBridge.saveApiKey) {
        if (!window.HermesBridge.saveApiKey(enteredKey)) {
          toast('Could not save API key securely');
          return settings;
        }
      }
      settings = {
        baseUrl: base.value.trim(),
        model: model.value.trim() || 'hermes-agent'
      };
      write(K.settings, settings);
    }
    return settings;
  }

  function testConnection() {
    syncSettingsFromForm();
    var button = $('testBtn');
    var result = $('testResult');
    button.disabled = true;
    button.textContent = 'Testing…';
    result.hidden = true;

    var started = Date.now();
    callCompletion({
      model: settings.model || 'hermes-agent',
      messages: [{ role: 'user', content: 'ping' }],
      stream: false
    }).then(function (res) {
      button.disabled = false;
      button.textContent = 'Test connection';
      result.hidden = false;
      if (res.ok) {
        result.className = 'test-result ok';
        result.textContent = 'Connected in ' + (Date.now() - started) + ' ms. Endpoint: ' + completionUrl();
      } else {
        result.className = 'test-result bad';
        result.textContent = res.error;
      }
      toast(res.ok ? 'Connection successful' : 'Connection failed');
    });
  }

  function renderSettings() {
    var screen = screens.settings;
    screen.replaceChildren();
    var wrap = el('div', 'scroll');
    appendPageHead(wrap, 'Settings', 'Point the app at your local Hermes agent.');

    var form = el('form', 'card');

    var baseLabel = el('label', 'field');
    baseLabel.appendChild(el('span', 'field-label', 'Base URL'));
    var base = el('input', 'input');
    base.id = 'setBaseUrl';
    base.type = 'url';
    base.value = settings.baseUrl || '';
    base.placeholder = 'http://10.103.186.248:8642/v1';
    base.setAttribute('autocapitalize', 'off');
    base.setAttribute('autocorrect', 'off');
    base.setAttribute('spellcheck', 'false');
    baseLabel.appendChild(base);
    form.appendChild(baseLabel);

    var keyLabel = el('label', 'field');
    keyLabel.appendChild(el('span', 'field-label', 'API key (Bearer token)'));
    var key = el('input', 'input');
    key.id = 'setApiKey';
    key.type = 'password';
    key.value = '';
    key.placeholder = 'Enter a new key to replace the saved key';
    key.autocomplete = 'new-password';
    key.autocomplete = 'off';
    keyLabel.appendChild(key);
    form.appendChild(keyLabel);

    var modelLabel = el('label', 'field');
    modelLabel.appendChild(el('span', 'field-label', 'Model'));
    var model = el('input', 'input');
    model.id = 'setModel';
    model.type = 'text';
    model.value = settings.model || 'hermes-agent';
    model.placeholder = 'hermes-agent';
    model.setAttribute('autocapitalize', 'off');
    model.setAttribute('autocorrect', 'off');
    model.setAttribute('spellcheck', 'false');
    modelLabel.appendChild(model);
    form.appendChild(modelLabel);

    var actions = el('div', 'settings-actions');
    var save = el('button', 'btn primary', 'Save');
    save.type = 'submit';
    var test = el('button', 'btn ghost', 'Test connection');
    test.type = 'button';
    test.id = 'testBtn';
    test.addEventListener('click', testConnection);
    actions.appendChild(save);
    actions.appendChild(test);
    form.appendChild(actions);

    var keyStatus = el('p', 'hint',
      window.HermesBridge && window.HermesBridge.hasApiKey && window.HermesBridge.hasApiKey()
        ? 'An API key is saved in Android Keystore. Leave this field blank to keep it.'
        : 'No API key saved. Enter one above if your Hermes server requires it.');
    form.appendChild(keyStatus);

    var clearKey = el('button', 'btn small danger', 'Clear saved API key');
    clearKey.type = 'button';
    clearKey.addEventListener('click', function () {
      if (window.HermesBridge && window.HermesBridge.clearApiKey) {
        window.HermesBridge.clearApiKey();
        toast('Saved API key cleared');
        renderSettings();
      }
    });
    form.appendChild(clearKey);

    form.appendChild(el('p', 'hint',
      'Requests will be sent to ' + completionUrl() +
      '. The bearer token is stored encrypted by Android Keystore and attached by the native network bridge.'));

    var result = el('div', 'test-result');
    result.id = 'testResult';
    result.hidden = true;
    form.appendChild(result);

    form.addEventListener('submit', function (e) {
      e.preventDefault();
      syncSettingsFromForm();
      toast('Settings saved');
      renderSettings();
    });

    wrap.appendChild(form);
    screen.appendChild(wrap);
  }

  /* ------------------------------------------------------------------ init */

  document.querySelectorAll('#tabbar .tab').forEach(function (tab) {
    tab.addEventListener('click', function () { goTab(tab.dataset.tab); });
  });
  $('backBtn').addEventListener('click', goBack);
  $('modalRoot').addEventListener('click', function (e) {
    if (e.target === $('modalRoot')) closeModal();
  });

  render();
})();
