/*
 * Hermes Chat module — conversations, streaming, message actions, search,
 * attachments and a small queue. Depends only on window.Hermes from core.js.
 * ES5 compatible, no imports and no dependencies on other feature modules.
 */
(function () {
  'use strict';

  var H = window.Hermes;
  if (!H) {
    if (window.console) console.warn('chat.js: core.js must be loaded first');
    return;
  }

  var ICONS = H.ICONS;
  var KEYS = H.KEYS;
  var MAX_ATTACHMENT_CHARS = 6000;
  var MAX_DECODED_BYTES = 200 * 1024; // ~200 KB of decoded attachment text
  var REACTIONS = ['👍', '👎', '❤️', '🎉'];

  /* ------------------------------------------------------------- state */

  var ui = { chatsQuery: '', chatQuery: '', chatSearch: false };

  var gen = {
    active: false,
    finished: false,
    session: null,
    sessionId: null,
    handle: null,
    text: '',
    item: null,
    bubble: null,
    status: '',
    cancelRequested: false,
    queue: []
  };

  var attachment = null;
  var lastUserText = '';
  var fileWaiters = {};
  var fileSeq = 0;
  var toastTimes = {};
  var partialScheduled = false;

  /* ------------------------------------------------------------ helpers */

  function clear(node) {
    if (!node) return;
    while (node.firstChild) node.removeChild(node.firstChild);
  }

  function persistSessions() { H.save(KEYS.sessions, H.state.sessions); }

  function persistActive(id) {
    H.state.activeSessionId = id;
    H.save(KEYS.activeSession, id);
  }

  function sortedSessions() {
    return H.state.sessions.slice().sort(function (a, b) {
      return (Number(b.updatedAt) || 0) - (Number(a.updatedAt) || 0);
    });
  }

  function lastMessage(session) {
    if (!session || !session.messages || !session.messages.length) return null;
    return session.messages[session.messages.length - 1];
  }

  function sessionSearchText(session) {
    var parts = [session.title || ''];
    (session.messages || []).forEach(function (m) { parts.push(String(m.content || '')); });
    return parts.join('\n').toLowerCase();
  }

  function makeTitle(text) {
    var line = String(text == null ? '' : text).split('\n')[0].trim();
    return H.short(line, 42) || 'New chat';
  }

  function apiMessages(list) {
    var out = [];
    (list || []).forEach(function (m) {
      if (!m) return;
      var role = String(m.role || '');
      if (role !== 'user' && role !== 'assistant' && role !== 'system') return;
      var content = String(m.content == null ? '' : m.content);
      if (!content.trim()) return;
      out.push({ role: role, content: content });
    });
    return out;
  }

  /* core.js builds the request payload synchronously from state.settings.model,
   * so a short-lived override around the call is enough for per-agent models. */
  function activeModelOverride() {
    var bot = H.activeBot();
    if (!bot) return '';
    return String(bot.model == null ? '' : bot.model).trim();
  }

  function withModel(model, fn) {
    if (!model) return fn();
    var settings = H.state.settings;
    var previous = settings.model;
    settings.model = model;
    try { return fn(); }
    finally { settings.model = previous; }
  }

  function toastOnce(key, message, windowMs) {
    var now = Date.now();
    if (toastTimes[key] && now - toastTimes[key] < (windowMs || 4000)) return;
    toastTimes[key] = now;
    H.toast(message);
  }

  function scrollMessages() {
    var list = document.getElementById('messages');
    if (list) list.scrollTop = list.scrollHeight;
  }

  function refreshChatIfVisible() {
    if (H.currentScreen() !== 'chat') return;
    var root = document.getElementById('screen-chat');
    if (root) renderChat(root);
  }

  /* ------------------------------------------------------- native shims */

  /*
   * pickFile(callback) — native bridge contract:
   *   HermesBridge.pickFile(callbackId)
   *   window.HermesFileResult(callbackId, fileName, base64Content, error)
   * (error is an empty string on success). HermesSecureCallback and
   * HermesVoiceResult belong to core.js / voice.js and are not touched here.
   * When the bridge is missing, a text attachment dialog is used instead.
   */
  function pickFile(callback) {
    var id = 'file_' + (++fileSeq);
    var waiter = { cb: callback, timer: null };
    fileWaiters[id] = waiter;
    waiter.timer = window.setTimeout(function () {
      if (!fileWaiters[id]) return;
      delete fileWaiters[id];
      H.toast('File picker timed out');
      callback(null, 'File picker timed out');
    }, 90000);

    var sent = H.native('pickFile', id);
    if (!sent) {
      delete fileWaiters[id];
      window.clearTimeout(waiter.timer);
      fallbackFileDialog(callback);
    }
  }

  /* atob yields a binary (latin-1) string; decode UTF-8 bytes by hand so the
   * module stays ES5 and does not depend on TextDecoder being present. */
  function utf8FromBinary(binary) {
    var out = '';
    var i = 0;
    var c, c1, c2, c3, cp;
    var len = binary.length;
    while (i < len) {
      c = binary.charCodeAt(i) & 0xFF;
      if (c < 0x80) {
        out += String.fromCharCode(c);
        i += 1;
      } else if ((c & 0xE0) === 0xC0) {
        if (i + 1 >= len) { out += '\uFFFD'; break; }
        c1 = binary.charCodeAt(i + 1) & 0x3F;
        out += String.fromCharCode(((c & 0x1F) << 6) | c1);
        i += 2;
      } else if ((c & 0xF0) === 0xE0) {
        if (i + 2 >= len) { out += '\uFFFD'; break; }
        c1 = binary.charCodeAt(i + 1) & 0x3F;
        c2 = binary.charCodeAt(i + 2) & 0x3F;
        out += String.fromCharCode(((c & 0x0F) << 12) | (c1 << 6) | c2);
        i += 3;
      } else if ((c & 0xF8) === 0xF0) {
        if (i + 3 >= len) { out += '\uFFFD'; break; }
        c1 = binary.charCodeAt(i + 1) & 0x3F;
        c2 = binary.charCodeAt(i + 2) & 0x3F;
        c3 = binary.charCodeAt(i + 3) & 0x3F;
        cp = (((c & 0x07) << 18) | (c1 << 12) | (c2 << 6) | c3) - 0x10000;
        out += String.fromCharCode(0xD800 + (cp >> 10), 0xDC00 + (cp & 0x3FF));
        i += 4;
      } else {
        out += '\uFFFD';
        i += 1;
      }
    }
    return out;
  }

  function decodeAttachmentBase64(value) {
    var raw = String(value == null ? '' : value).trim();
    if (!raw) return '';
    if (raw.indexOf('data:') === 0) {
      var comma = raw.indexOf(',');
      if (comma >= 0) raw = raw.slice(comma + 1);
    }
    // Only decode what we may actually include, so huge files stay cheap.
    var maxInput = Math.ceil(MAX_DECODED_BYTES / 3) * 4;
    if (raw.length > maxInput) raw = raw.slice(0, maxInput);
    while (raw.length % 4) raw += '=';
    var binary = '';
    try {
      binary = window.atob ? window.atob(raw) : '';
    } catch (e) {
      try { binary = window.atob ? window.atob(String(value).replace(/\s/g, '')) : ''; }
      catch (e2) { return ''; }
    }
    return utf8FromBinary(binary.slice(0, MAX_DECODED_BYTES));
  }

  window.HermesFileResult = function (callbackId, fileName, base64Content, error) {
    var waiter = fileWaiters[callbackId];
    if (!waiter) return;
    delete fileWaiters[callbackId];
    window.clearTimeout(waiter.timer);

    var problem = String(error == null ? '' : error).trim();
    if (problem) {
      waiter.cb(null, problem);
      return;
    }
    if (fileName == null && base64Content == null) {
      waiter.cb(null, '');
      return;
    }

    var content = decodeAttachmentBase64(base64Content);
    var name = String(fileName || 'attachment');
    if (!content && String(base64Content || '').trim()) {
      waiter.cb(null, 'Could not decode ' + name);
      return;
    }
    waiter.cb({ name: name, content: content });
  };

  function fallbackFileDialog(callback) {
    H.modal({
      title: 'Add attachment',
      fields: [
        { name: 'name', label: 'File name', value: '', placeholder: 'notes.txt' },
        {
          name: 'content', label: 'Text content', multiline: true, rows: 8,
          value: '', placeholder: 'Paste the file contents here…'
        }
      ],
      submitLabel: 'Attach',
      onSubmit: function (values, errorBox) {
        if (!values.name && !values.content) {
          H.modalError(errorBox, 'Enter a file name and some text content.');
          return;
        }
        H.closeModal();
        callback({
          name: values.name || 'pasted.txt',
          content: values.content || ''
        });
      }
    });
  }

  function copyText(text) {
    var value = String(text == null ? '' : text);
    var done = false;
    try { done = !!H.native('copy', value); } catch (e) { done = false; }

    if (!done) {
      try {
        var ta = document.createElement('textarea');
        ta.value = value;
        ta.style.cssText = 'position:fixed;left:-9999px;top:0;';
        document.body.appendChild(ta);
        ta.select();
        done = document.execCommand && document.execCommand('copy') ? true : false;
        document.body.removeChild(ta);
      } catch (e2) { done = false; }
    }

    if (done) { H.toast('Copied to clipboard'); return; }

    H.modal({
      title: 'Copy text',
      fields: [{ name: 'text', label: 'Select the text below to copy', multiline: true, rows: 8, value: value }],
      submitLabel: 'Done',
      cancelLabel: 'Close',
      onSubmit: function () { H.closeModal(); }
    });
  }

  function shareText(text) {
    var value = String(text == null ? '' : text);
    var done = false;
    try { done = !!H.native('share', value); } catch (e) { done = false; }
    if (done) { H.toast('Shared'); return; }

    H.toast('Native sharing is not available here');
    H.modal({
      title: 'Share text',
      fields: [{ name: 'text', label: 'Select and share manually', multiline: true, rows: 8, value: value }],
      submitLabel: 'Done',
      cancelLabel: 'Close',
      onSubmit: function () { H.closeModal(); }
    });
  }

  /* ------------------------------------------------------- attachments */

  function attachmentText(att) {
    if (!att) return '';
    var content = String(att.content == null ? '' : att.content);
    var suffix = '';
    if (content.length > MAX_ATTACHMENT_CHARS) {
      var dropped = content.length - MAX_ATTACHMENT_CHARS;
      content = content.slice(0, MAX_ATTACHMENT_CHARS);
      suffix = '\n… [truncated ' + dropped + ' characters]';
    }
    return '[attachment: ' + String(att.name || 'attachment') + ']\n' + content + suffix;
  }

  function composeUserText(text, att) {
    var base = String(text == null ? '' : text).trim();
    var extra = attachmentText(att);
    if (!extra) return base;
    return base ? base + '\n\n' + extra : extra;
  }

  function renderChip() {
    var row = document.getElementById('attachmentChip');
    if (!row) return;
    clear(row);
    if (!attachment) { row.hidden = true; return; }
    row.hidden = false;

    var chip = H.el('span');
    chip.style.cssText = 'display:inline-flex;align-items:center;gap:8px;max-width:100%;padding:6px 10px;' +
      'border:1px solid var(--line-strong);border-radius:999px;background:var(--surface-2);' +
      'font-size:12px;color:var(--text);';
    var label = H.el('span', null, '📎 ' + H.short(attachment.name || 'attachment', 40));
    label.style.cssText = 'overflow:hidden;text-overflow:ellipsis;white-space:nowrap;';
    chip.appendChild(label);

    var remove = H.el('button', 'btn small ghost icon-only', '×');
    remove.type = 'button';
    remove.setAttribute('aria-label', 'Remove attachment');
    remove.style.cssText = 'min-height:28px;min-width:28px;padding:0;border-radius:50%;';
    remove.addEventListener('click', function () {
      attachment = null;
      renderChip();
      updateSendState();
      H.toast('Attachment removed');
    });
    chip.appendChild(remove);
    row.appendChild(chip);
  }

  /* ------------------------------------------------------------- search */

  function highlightText(node, query) {
    if (!query) return;
    var walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT, null, false);
    var texts = [];
    while (walker.nextNode()) texts.push(walker.currentNode);
    texts.forEach(function (n) {
      var parent = n.parentNode;
      if (!parent || parent.nodeName === 'SCRIPT' || parent.nodeName === 'STYLE') return;
      var value = n.nodeValue || '';
      var lower = value.toLowerCase();
      var idx = lower.indexOf(query);
      if (idx < 0) return;
      var frag = document.createDocumentFragment();
      var pos = 0;
      while (idx >= 0) {
        frag.appendChild(document.createTextNode(value.slice(pos, idx)));
        var mark = H.el('mark');
        mark.textContent = value.slice(idx, idx + query.length);
        mark.style.cssText = 'background:rgba(139,108,255,.42);color:inherit;border-radius:3px;';
        frag.appendChild(mark);
        pos = idx + query.length;
        idx = lower.indexOf(query, pos);
      }
      frag.appendChild(document.createTextNode(value.slice(pos)));
      parent.replaceChild(frag, n);
    });
  }

  function applyChatSearch() {
    var list = document.getElementById('messages');
    if (!list) return;
    var session = H.currentSession();
    var query = ui.chatQuery.trim().toLowerCase();
    var items = list.querySelectorAll('.msg[data-msg-index]');

    for (var i = 0; i < items.length; i++) {
      var item = items[i];
      var index = Number(item.getAttribute('data-msg-index'));
      var msg = session && session.messages && session.messages[index];
      if (!msg) continue;
      var bubble = item.querySelector('.bubble');
      item.hidden = !!query && String(item.getAttribute('data-search-text') || '').indexOf(query) < 0;
      if (!bubble) continue;
      bubble.innerHTML = H.markdown(msg.content);
      if (query && !item.hidden) highlightText(bubble, query);
    }

    if (gen.item && gen.bubble) {
      gen.item.hidden = !!query && gen.text.toLowerCase().indexOf(query) < 0;
      gen.bubble.innerHTML = H.markdown(gen.text) + '<span class="caret"></span>';
      if (query && !gen.item.hidden) highlightText(gen.bubble, query);
    }
  }

  function toggleChatSearch() {
    ui.chatSearch = !ui.chatSearch;
    if (!ui.chatSearch) ui.chatQuery = '';
    refreshChatIfVisible();
    if (ui.chatSearch) {
      var input = document.getElementById('chatSearchInput');
      if (input) input.focus();
    }
  }

  /* ------------------------------------------------------- chats screen */

  function createSession(title) {
    var session = {
      id: H.uid(),
      title: title || 'New chat',
      botId: H.state.activeBotId || null,
      messages: [],
      createdAt: Date.now(),
      updatedAt: Date.now()
    };
    H.state.sessions.unshift(session);
    persistSessions();
    persistActive(session.id);
    return session;
  }

  function newChat() {
    createSession('New chat');
    H.navigate('chat');
    H.toast('New chat');
  }

  function openSession(session) {
    if (!session) return;
    persistActive(session.id);
    H.navigate('chat');
  }

  function confirmDelete(session) {
    if (!session) return;
    H.confirm('Delete chat?', 'Delete “' + (session.title || 'this chat') + '”? This cannot be undone.', function () {
      if (gen.active && gen.session === session) stopGeneration();
      H.state.sessions = H.state.sessions.filter(function (s) { return s.id !== session.id; });
      if (H.state.activeSessionId === session.id) {
        var next = sortedSessions()[0];
        persistActive(next ? next.id : null);
      }
      persistSessions();
      H.refresh();
      H.toast('Chat deleted');
    });
  }

  function renderChatsList(list) {
    clear(list);
    var query = ui.chatsQuery.trim().toLowerCase();
    var sessions = sortedSessions().filter(function (s) {
      return !query || sessionSearchText(s).indexOf(query) >= 0;
    });

    if (!sessions.length) {
      var empty = H.el('div', 'empty');
      empty.appendChild(H.el('div', 'empty-mark', '✦'));
      empty.appendChild(H.el('h3', null, query ? 'No matches' : 'No chats yet'));
      empty.appendChild(H.el('p', null, query
        ? 'No conversation title or message matches “' + ui.chatsQuery + '”.'
        : 'Start a new chat to talk to your Hermes agent.'));
      var start = H.el('button', 'btn primary', 'New chat');
      start.addEventListener('click', newChat);
      empty.appendChild(start);
      list.appendChild(empty);
      return;
    }

    sessions.forEach(function (session) {
      var row = H.el('div', 'row-card');
      row.setAttribute('role', 'button');
      row.tabIndex = 0;

      var main = H.el('div', 'row-main');
      var head = H.el('div', 'card-head');
      head.appendChild(H.el('div', 'row-title', session.title || 'New chat'));
      if (session.id === H.state.activeSessionId) head.appendChild(H.el('span', 'badge', 'Active'));
      main.appendChild(head);

      var last = lastMessage(session);
      var desc = last ? H.short(last.content, 100) : 'Empty conversation';
      main.appendChild(H.el('div', 'row-desc', desc));
      row.appendChild(main);

      row.appendChild(H.el('div', 'row-meta', H.relativeTime(session.updatedAt)));

      var actions = H.el('div', 'row-actions');
      var del = H.iconButton(ICONS.trash, 'Delete chat', function () { confirmDelete(session); });
      del.style.cssText = 'min-height:36px;min-width:36px;padding:0 10px;';
      actions.appendChild(del);
      row.appendChild(actions);

      row.addEventListener('click', function () { openSession(session); });
      row.addEventListener('keydown', function (e) {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          openSession(session);
        }
      });
      list.appendChild(row);
    });
  }

  function renderChats(root) {
    clear(root);
    var wrap = H.el('div', 'scroll');

    var head = H.el('div', 'page-head');
    head.appendChild(H.el('h1', 'page-title', 'Chats'));
    head.appendChild(H.el('p', 'page-sub', 'Conversations with your Hermes agent, newest first.'));
    wrap.appendChild(head);

    var searchRow = H.el('div');
    searchRow.style.cssText = 'display:flex;gap:8px;margin-bottom:14px;';
    var search = H.el('input', 'input');
    search.type = 'search';
    search.placeholder = 'Search chats and messages…';
    search.value = ui.chatsQuery;
    search.setAttribute('aria-label', 'Search chats');
    search.style.cssText = 'flex:1;min-width:0;min-height:44px;';
    var add = H.el('button', 'btn primary', 'New chat');
    add.addEventListener('click', newChat);
    searchRow.appendChild(search);
    searchRow.appendChild(add);
    wrap.appendChild(searchRow);

    var list = H.el('div', 'card-list');
    wrap.appendChild(list);
    root.appendChild(wrap);

    search.addEventListener('input', function () {
      ui.chatsQuery = search.value;
      renderChatsList(list);
    });
    renderChatsList(list);
  }

  /* ------------------------------------------------------- chat screen */

  function appendMessageItem(list, session, index) {
    var msg = session.messages[index];
    var cls = 'msg ' + (msg.role === 'user' ? 'user' : (msg.role === 'error' ? 'error' : 'assistant'));
    var item = H.el('div', cls);
    item.setAttribute('data-msg-index', String(index));
    item.setAttribute('data-search-text', String(msg.content || '').toLowerCase());

    var bubble = H.el('div', 'bubble');
    bubble.innerHTML = H.markdown(msg.content);
    item.appendChild(bubble);

    if (msg.ts || msg.reaction) {
      var meta = H.el('div', 'msg-meta');
      if (msg.ts) meta.appendChild(document.createTextNode(H.timeLabel(msg.ts)));
      if (msg.reaction) {
        var reaction = H.el('span', null, msg.reaction);
        reaction.style.cssText = 'margin-left:8px;font-size:13px;';
        meta.appendChild(reaction);
      }
      item.appendChild(meta);
    }
    item.appendChild(messageActions(session, index, msg));
    list.appendChild(item);
  }

  function messageActions(session, index, msg) {
    var row = H.el('div');
    row.style.cssText = 'display:flex;flex-wrap:wrap;gap:4px;margin-top:6px;';

    function add(paths, label, handler, extraClass) {
      var button = H.iconButton(paths, label, handler);
      button.style.cssText = 'min-height:32px;min-width:32px;padding:0 8px;border-radius:10px;';
      if (extraClass) button.className += ' ' + extraClass;
      row.appendChild(button);
    }

    add(ICONS.copy, 'Copy message', function () { copyText(msg.content); });
    add(ICONS.share, 'Share message', function () { shareText(msg.content); });
    add(ICONS.edit, 'Edit message', function () { editMessage(session, index); });
    if (msg.role === 'user' || msg.role === 'assistant') {
      add(ICONS.refresh, 'Regenerate reply', function () { regenerate(session, index); });
    }
    add(ICONS.branch, 'Branch from here', function () { branch(session, index); });

    var react = H.el('button', 'btn small ghost', msg.reaction ? ('React ' + msg.reaction) : 'React');
    react.type = 'button';
    react.setAttribute('aria-label', 'Cycle reaction');
    react.style.cssText = 'min-height:32px;min-width:32px;padding:0 8px;border-radius:10px;font-size:12px;';
    react.addEventListener('click', function () { cycleReaction(session, index); });
    row.appendChild(react);

    if (msg.role === 'error') {
      add(ICONS.refresh, 'Retry', function () { retryError(session, index); }, 'danger');
    }
    return row;
  }

  function renderChat(root) {
    clear(root);
    var session = H.currentSession();

    // The live bubble is re-bound on every render so navigation / events do not
    // lose a stream that is still running.
    gen.item = null;
    gen.bubble = null;

    var wrap = H.el('div', 'chat-wrap');

    var toolbar = H.el('div');
    toolbar.style.cssText = 'flex:0 0 auto;display:flex;align-items:center;gap:8px;padding:8px 12px;border-bottom:1px solid var(--line);';
    var searchToggle = H.iconButton(ICONS.search, 'Search in chat', toggleChatSearch);
    toolbar.appendChild(searchToggle);
    var searchInput = H.el('input', 'input');
    searchInput.id = 'chatSearchInput';
    searchInput.type = 'search';
    searchInput.placeholder = 'Find in conversation…';
    searchInput.value = ui.chatQuery;
    searchInput.hidden = !ui.chatSearch;
    searchInput.style.cssText = 'flex:1;min-width:0;min-height:38px;padding:8px 12px;';
    searchInput.addEventListener('input', function () {
      ui.chatQuery = searchInput.value;
      applyChatSearch();
    });
    toolbar.appendChild(searchInput);
    if (ui.chatSearch) {
      var closeSearch = H.el('button', 'btn small ghost', 'Close');
      closeSearch.type = 'button';
      closeSearch.addEventListener('click', toggleChatSearch);
      toolbar.appendChild(closeSearch);
    }
    wrap.appendChild(toolbar);

    var list = H.el('div', 'messages');
    list.id = 'messages';
    if (session && session.messages.length) {
      session.messages.forEach(function (m, i) { appendMessageItem(list, session, i); });
    } else {
      var empty = H.el('div', 'empty');
      empty.appendChild(H.el('div', 'empty-mark', '✦'));
      empty.appendChild(H.el('h3', null, 'No messages yet'));
      empty.appendChild(H.el('p', null, 'Send a message below. Streaming, attachments and message actions are available.'));
      list.appendChild(empty);
    }
    if (gen.active && gen.session && (!session || gen.session.id === session.id)) {
      var item = H.el('div', 'msg assistant');
      var bubble = H.el('div', 'bubble');
      bubble.innerHTML = H.markdown(gen.text) + '<span class="caret"></span>';
      item.appendChild(bubble);
      list.appendChild(item);
      gen.item = item;
      gen.bubble = bubble;
    }
    wrap.appendChild(list);

    var statusBar = H.el('div');
    statusBar.id = 'chatStatus';
    statusBar.style.cssText = 'flex:0 0 auto;display:flex;align-items:center;gap:10px;min-height:34px;padding:6px 12px;border-top:1px solid var(--line);color:var(--muted);font-size:12px;';
    var statusText = H.el('span', 'status-text', 'Ready');
    var stop = H.el('button', 'btn small danger stop-btn', 'Stop');
    stop.type = 'button';
    stop.hidden = true;
    stop.addEventListener('click', stopGeneration);
    statusBar.appendChild(statusText);
    statusBar.appendChild(stop);
    wrap.appendChild(statusBar);

    var chipRow = H.el('div');
    chipRow.id = 'attachmentChip';
    chipRow.hidden = true;
    chipRow.style.cssText = 'flex:0 0 auto;padding:0 12px 4px;';
    wrap.appendChild(chipRow);

    var form = H.el('form', 'composer');
    var attach = H.iconButton(ICONS.folder, 'Attach file', onAttach);
    attach.style.cssText = 'width:46px;height:46px;flex:0 0 46px;border-radius:15px;';
    var input = H.el('textarea', 'composer-input');
    input.id = 'composerInput';
    input.rows = 1;
    input.placeholder = 'Message Hermes…';
    input.setAttribute('aria-label', 'Message');
    var send = H.el('button', 'send-btn');
    send.id = 'sendBtn';
    send.type = 'submit';
    send.setAttribute('aria-label', 'Send message');
    send.appendChild(H.svg(ICONS.send));
    form.appendChild(attach);
    form.appendChild(input);
    form.appendChild(send);
    wrap.appendChild(form);

    root.appendChild(wrap);

    form.addEventListener('submit', function (e) {
      e.preventDefault();
      var text = input.value;
      input.value = '';
      input.style.height = 'auto';
      var att = attachment;
      attachment = null;
      renderChip();
      updateSendState();
      sendMessage(text, att);
    });
    input.addEventListener('input', function () {
      input.style.height = 'auto';
      input.style.height = Math.min(input.scrollHeight, 130) + 'px';
      updateSendState();
    });

    renderChip();
    updateSendState();
    applyChatSearch();
    updateStatus();
    scrollMessages();
  }

  function onAttach() {
    pickFile(function (result, errorText) {
      if (!result) {
        H.toast(errorText ? ('Attachment failed: ' + H.short(errorText, 100)) : 'No file selected');
        return;
      }
      attachment = result;
      renderChip();
      updateSendState();
      H.toast('Attached: ' + result.name + (result.content ? '' : ' (empty file)'));
    });
  }

  function updateSendState() {
    var input = document.getElementById('composerInput');
    var send = document.getElementById('sendBtn');
    if (!input || !send) return;
    // Sends are intentionally still allowed while generating — they queue.
    send.disabled = !(String(input.value || '').trim() || attachment);
  }

  function updateStatus() {
    var bar = document.getElementById('chatStatus');
    if (!bar) return;
    var textEl = bar.querySelector('.status-text');
    var stop = bar.querySelector('.stop-btn');
    var text = gen.active
      ? ('Generating…' + (gen.status ? ' · ' + gen.status : ''))
      : 'Ready';
    if (gen.queue.length) text += ' · Queued: ' + gen.queue.length;
    if (textEl) textEl.textContent = text;
    if (stop) stop.hidden = !gen.active;
  }

  /* ------------------------------------------------------ message edits */

  function recompressHistory(session, fromIndex) {
    var kept = session.messages.slice(0, fromIndex + 1);
    while (kept.length && (kept[kept.length - 1].role === 'error' ||
      !String(kept[kept.length - 1].content || '').trim())) {
      kept.pop();
    }
    session.messages = kept;
    session.updatedAt = Date.now();
    persistSessions();
  }

  function editMessage(session, index) {
    var msg = session.messages[index];
    if (!msg) return;
    var list = document.getElementById('messages');
    var item = list && list.querySelector('.msg[data-msg-index="' + index + '"]');
    var bubble = item && item.querySelector('.bubble');
    if (!bubble) { H.toast('Open this chat to edit the message'); return; }

    var original = bubble.innerHTML;
    clear(bubble);
    var area = H.el('textarea', 'input');
    area.rows = 5;
    area.value = String(msg.content || '');
    var actions = H.el('div', 'modal-actions');
    actions.style.marginTop = '8px';
    var save = H.el('button', 'btn small primary', 'Save');
    save.type = 'button';
    var cancel = H.el('button', 'btn small ghost', 'Cancel');
    cancel.type = 'button';
    actions.appendChild(save);
    actions.appendChild(cancel);
    bubble.appendChild(area);
    bubble.appendChild(actions);
    area.focus();

    cancel.addEventListener('click', function () { bubble.innerHTML = original; });
    save.addEventListener('click', function () {
      var value = area.value.trim();
      if (!value) { H.toast('Message cannot be empty'); return; }
      msg.content = value;
      recompressHistory(session, index);
      H.toast('Message saved; later messages were removed');
      refreshChatIfVisible();
    });
  }

  function regenerate(session, index) {
    var msg = session.messages[index];
    if (!msg) return;
    if (gen.active) { H.toast('Wait for the current reply to finish'); return; }
    var keepCount = msg.role === 'user' ? index + 1 : index;
    var kept = session.messages.slice(0, keepCount);
    while (kept.length && kept[kept.length - 1].role !== 'user') kept.pop();
    if (!kept.length) { H.toast('Nothing to regenerate from'); return; }
    session.messages = kept;
    session.updatedAt = Date.now();
    persistSessions();
    enqueue({ session: session, getMessages: function () { return kept.slice(); } });
    H.toast('Regenerating reply…');
  }

  function branch(session, index) {
    if (!session) return;
    var prefix = session.messages.slice(0, index + 1).map(function (m) {
      var copy = { role: m.role, content: String(m.content || ''), ts: m.ts || Date.now() };
      if (m.reaction) copy.reaction = m.reaction;
      return copy;
    });
    var branched = {
      id: H.uid(),
      title: (session.title || 'New chat') + ' (branch)',
      botId: session.botId || H.state.activeBotId || null,
      messages: prefix,
      createdAt: Date.now(),
      updatedAt: Date.now()
    };
    H.state.sessions.unshift(branched);
    persistSessions();
    persistActive(branched.id);
    H.navigate('chat');
    H.toast('Branch created with ' + prefix.length + ' message(s)');
  }

  function cycleReaction(session, index) {
    var msg = session.messages[index];
    if (!msg) return;
    var current = REACTIONS.indexOf(msg.reaction || '');
    var next = REACTIONS[(current + 1) % REACTIONS.length];
    if (next) msg.reaction = next;
    else delete msg.reaction;
    session.updatedAt = Date.now();
    persistSessions();
    refreshChatIfVisible();
  }

  function retryError(session, index) {
    var err = session.messages[index];
    if (!err) return;
    session.messages = session.messages.slice(0, index);
    session.updatedAt = Date.now();
    persistSessions();
    var messages = apiMessages(session.messages);
    if (!messages.length) { H.toast('Nothing to retry'); return; }
    enqueue({ session: session, getMessages: function () { return messages.slice(); } });
    H.toast('Retrying…');
  }

  /* ------------------------------------------------------------ sending */

  function appendUserBubble(session, content) {
    if (H.currentScreen() !== 'chat' || H.state.activeSessionId !== session.id) return;
    var list = document.getElementById('messages');
    if (!list) return;
    // Remove the empty-state placeholder if present.
    var empty = list.querySelector('.empty');
    if (empty) empty.parentNode.removeChild(empty);
    appendMessageItem(list, session, session.messages.length - 1);
    scrollMessages();
  }

  function sendMessage(rawText, att) {
    try {
      var text = composeUserText(rawText, att || null);
      if (!text.trim()) { H.toast('Type a message or attach a file first'); return false; }

      var session = H.currentSession() || createSession('New chat');
      if (!session.messages.length) session.title = makeTitle(text);
      session.messages.push({ role: 'user', content: text, ts: Date.now() });
      session.updatedAt = Date.now();
      persistSessions();
      lastUserText = text;

      if (H.currentScreen() !== 'chat') H.navigate('chat');
      appendUserBubble(session, text);

      enqueue({ session: session, getMessages: function () { return session.messages.slice(); } });
      return true;
    } catch (e) {
      H.toast('Could not send message: ' + String(e && e.message || e));
      return false;
    }
  }

  function enqueue(task) {
    if (!task.session) task.session = H.currentSession();
    gen.queue.push(task);
    updateStatus();
    if (!gen.active) runNext();
  }

  function handleEvent(event) {
    var name = String(event || '');
    gen.status = name;
    if (name === 'approval.request') H.toast('Hermes is requesting approval');
    else if (name.indexOf('tool') >= 0) toastOnce('event:' + name, 'Tool event: ' + name, 5000);
    updateStatus();
  }

  function schedulePartial() {
    if (partialScheduled) return;
    partialScheduled = true;
    window.requestAnimationFrame(function () {
      partialScheduled = false;
      renderPartial();
    });
  }

  function renderPartial() {
    if (!gen.bubble || !gen.bubble.parentNode) return;
    gen.bubble.innerHTML = H.markdown(gen.text) + '<span class="caret"></span>';
    var query = ui.chatQuery.trim().toLowerCase();
    if (query) highlightText(gen.bubble, query);
    scrollMessages();
  }

  function runNext() {
    if (gen.active) return;
    var task = gen.queue.shift();
    if (!task) { updateStatus(); return; }

    var session = task.session;
    var messages = apiMessages(typeof task.getMessages === 'function' ? task.getMessages() : task.messages);
    if (!session || !messages.length) {
      H.toast('Nothing to send');
      updateStatus();
      runNext();
      return;
    }

    gen.active = true;
    gen.finished = false;
    gen.session = session;
    gen.sessionId = session.id;
    gen.text = '';
    gen.status = '';
    gen.cancelRequested = false;
    gen.item = null;
    gen.bubble = null;

    if (H.currentScreen() === 'chat' && (!H.currentSession() || H.currentSession().id === session.id)) {
      var list = document.getElementById('messages');
      if (list) {
        var item = H.el('div', 'msg assistant');
        var bubble = H.el('div', 'bubble');
        bubble.innerHTML = '<span class="caret"></span>';
        item.appendChild(bubble);
        list.appendChild(item);
        gen.item = item;
        gen.bubble = bubble;
      }
    }
    updateStatus();
    scrollMessages();

    var handlers = {
      onDelta: function (delta, full) {
        if (gen.finished || gen.cancelRequested) return;
        gen.text = typeof full === 'string' ? full : gen.text + String(delta || '');
        schedulePartial();
        updateStatus();
      },
      onDone: function (text) {
        finishGeneration({ content: typeof text === 'string' ? text : gen.text });
      },
      onError: function (err, partial) {
        if (typeof partial === 'string' && partial && !gen.text) gen.text = partial;
        finishGeneration({ error: err || 'Generation failed' });
      },
      onCancel: function () { finishGeneration({ canceled: true }); },
      onEvent: handleEvent,
      onStatus: function (status) {
        var code = Number(status) || 0;
        if (code >= 400) {
          finishGeneration({ error: H.friendlyError(code, '') });
        } else if (code) {
          gen.status = 'HTTP ' + code;
          updateStatus();
        }
      }
    };

    var model = activeModelOverride();
    try {
      if (H.state.settings.stream !== false) {
        // core builds the payload synchronously, so the override only needs
        // to live for this call.
        gen.handle = withModel(model, function () { return H.stream(messages, handlers); });
      } else {
        gen.handle = {
          cancel: function () {
            gen.cancelRequested = true;
            finishGeneration({ canceled: true });
          }
        };
        withModel(model, function () { return H.complete(messages); }).then(function (res) {
          if (gen.finished || gen.cancelRequested) return;
          if (!res || !res.ok) {
            finishGeneration({ error: (res && res.error) || 'Request failed' });
            return;
          }
          gen.text = String(res.content || '');
          schedulePartial();
          finishGeneration({ content: gen.text });
        }).catch(function (e) {
          finishGeneration({ error: String(e && e.message || e) });
        });
      }
    } catch (e) {
      finishGeneration({ error: String(e && e.message || e) });
    }
  }

  function finishGeneration(result) {
    if (!gen.active || gen.finished) return;
    gen.finished = true;
    gen.active = false;
    result = result || {};

    var session = gen.session;
    var content = result.canceled ? gen.text
      : (typeof result.content === 'string' ? result.content : gen.text);

    var completed = !result.error && !result.canceled && !!content && !!content.trim();
    if (session && content && content.trim()) {
      session.messages.push({ role: 'assistant', content: content, ts: Date.now() });
      session.updatedAt = Date.now();
      persistSessions();
    }

    // Voice and other modules listen for these to auto-speak finished replies.
    if (session && completed) {
      try {
        H.emit('assistant-message', content);
        H.emit('chat-done', { session: session, content: content });
      } catch (e) { /* listener failures must not break chat */ }
    }

    if (result.error) {
      var message = String(result.error).trim() || 'Generation failed';
      if (session) {
        session.messages.push({ role: 'error', content: message, ts: Date.now() });
        session.updatedAt = Date.now();
        persistSessions();
      }
      H.toast('Error: ' + H.short(message, 120));
    } else if (result.canceled) {
      H.toast('Generation stopped');
    } else if (!content || !content.trim()) {
      if (session) {
        session.messages.push({ role: 'error', content: 'Hermes returned an empty response.', ts: Date.now() });
        session.updatedAt = Date.now();
        persistSessions();
      }
      H.toast('Hermes returned an empty response');
    }

    gen.handle = null;
    gen.session = null;
    gen.sessionId = null;
    gen.item = null;
    gen.bubble = null;
    gen.text = '';
    gen.status = '';

    refreshChatIfVisible();
    updateStatus();
    runNext();
  }

  function stopGeneration() {
    if (!gen.active) { H.toast('Nothing is generating'); return; }
    if (gen.handle && typeof gen.handle.cancel === 'function') {
      try { gen.handle.cancel(); } catch (e) { /* finalize locally below */ }
    }
    gen.cancelRequested = true;
    finishGeneration({ canceled: true });
  }

  /* -------------------------------------------------- voice-facing API */

  function lastUserMessage() {
    var session = H.currentSession();
    if (session && session.messages) {
      for (var i = session.messages.length - 1; i >= 0; i--) {
        if (session.messages[i].role === 'user') return String(session.messages[i].content || '');
      }
    }
    return lastUserText || '';
  }

  function lastAssistantMessage() {
    var session = H.currentSession();
    if (session && session.messages) {
      for (var i = session.messages.length - 1; i >= 0; i--) {
        if (session.messages[i].role === 'assistant') return String(session.messages[i].content || '');
      }
    }
    return '';
  }

  window.HermesChat = {
    sendMessage: sendMessage,
    lastUserMessage: lastUserMessage,
    lastAssistantMessage: lastAssistantMessage,
    isGenerating: function () { return !!gen.active || gen.queue.length > 0; },
    stop: stopGeneration
  };

  /* ------------------------------------------------------------- events */

  H.on('settings', function () {
    updateStatus();
    refreshChatIfVisible();
  });

  H.on('agent-changed', function () {
    H.refresh();
  });

  /* ------------------------------------------------------------ screens */

  H.registerScreen('chats', {
    title: 'Chats',
    icon: ICONS.send,
    tab: true,
    order: 10,
    subtitle: function () {
      var n = H.state.sessions.length;
      return n + (n === 1 ? ' conversation' : ' conversations');
    },
    headerAction: { label: 'New chat', icon: ICONS.plus, run: newChat },
    render: renderChats
  });

  H.registerScreen('chat', {
    title: 'Chat',
    icon: ICONS.send,
    tab: false,
    order: 11,
    subtitle: function () {
      var bot = H.activeBot();
      return bot ? bot.name : 'Local agent';
    },
    headerAction: null,
    render: renderChat
  });
})();
