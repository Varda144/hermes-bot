/*
 * Hermes Bot — settings screen.
 * Uses only the public Hermes API. Connection status is based on an actual
 * harmless `ping` completion test, never a fabricated status.
 */
(function () {
  'use strict';

  var H = window.Hermes;
  if (!H) { console.warn('settings.js: Hermes core not loaded'); return; }

  var ICONS = H.ICONS || {};
  var API_KEY_KEY = 'hermes.apiKey.v1';
  var STATUS_KEY = 'hermes.connectionStatus.v1';
  var SECURE_KEY_NAME = 'hermes.apiKey';

  var connection = H.load(STATUS_KEY, null) || { state: 'unknown', text: 'Not tested yet', at: 0 };

  function el(tag, cls, text) { return H.el(tag, cls, text); }

  function page(title, sub) {
    var wrap = el('div', 'scroll');
    var head = el('div', 'page-head');
    head.appendChild(el('h1', 'page-title', title));
    head.appendChild(el('p', 'page-sub', sub));
    wrap.appendChild(head);
    return wrap;
  }

  function heading(text) {
    var h = el('h2', 'page-title', text);
    h.style.fontSize = '16px';
    h.style.marginTop = '24px';
    return h;
  }

  function hint(text) { return el('p', 'hint', text); }

  function field(labelText, input) {
    var label = el('label', 'field');
    label.appendChild(el('span', 'field-label', labelText));
    label.appendChild(input);
    return label;
  }

  function textInput(type, value, placeholder) {
    var input = el('input', 'input');
    input.type = type || 'text';
    input.value = value === undefined || value === null ? '' : String(value);
    if (placeholder) input.placeholder = placeholder;
    input.setAttribute('autocapitalize', 'off');
    input.setAttribute('autocorrect', 'off');
    input.setAttribute('spellcheck', 'false');
    return input;
  }

  function toggle(labelText, checked) {
    var label = el('label', 'field');
    label.style.display = 'flex';
    label.style.alignItems = 'center';
    label.style.gap = '10px';
    var box = el('input');
    box.type = 'checkbox';
    box.checked = !!checked;
    label.appendChild(box);
    label.appendChild(el('span', 'field-label', labelText));
    label.style.marginBottom = '0';
    return { root: label, box: box };
  }

  function btn(label, cls, handler) {
    var b = el('button', 'btn ' + (cls || 'ghost'), label);
    b.type = 'button';
    b.addEventListener('click', handler);
    return b;
  }

  function statusLine(text, kind) {
    return el('div', 'test-result' + (kind ? ' ' + kind : ''), text || '');
  }

  function updateConnection(state, text) {
    connection = { state: state, text: String(text || ''), at: Date.now() };
    H.save(STATUS_KEY, connection);
  }

  function statusBadge() {
    var online = connection.state === 'online';
    return H.el('span', 'badge' + (online ? ' ok' : ''),
      online ? 'Online' : (connection.state === 'offline' ? 'Offline' : 'Untested'));
  }

  function exportConfig(asBase64) {
    var cfg = {
      baseUrl: H.state.settings.baseUrl || '',
      model: H.state.settings.model || '',
      stream: !!H.state.settings.stream,
      theme: H.theme() || 'dark',
      notifications: H.state.settings.notifications !== false,
      handsFree: !!H.state.settings.handsFree,
      apiKey: '[redacted]',
      exportedAt: new Date().toISOString()
    };
    var json = JSON.stringify(cfg, null, 2);
    var value = asBase64 ? 'base64:' + safeBtoa(json) : json;
    H.modal({
      title: asBase64 ? 'Export configuration (base64)' : 'Export configuration (JSON)',
      fields: [{ name: 'data', label: 'Copy this text', multiline: true, rows: 14, value: value }],
      submitLabel: 'Close',
      onSubmit: function () { H.closeModal(); }
    });
    var input = document.querySelector('#modalRoot .input');
    if (input) input.readOnly = true;
  }

  function safeBtoa(text) {
    try { return window.btoa(unescape(encodeURIComponent(String(text)))); }
    catch (e) { return ''; }
  }

  function safeAtob(text) {
    var s = String(text || '').replace(/\s/g, '');
    if (typeof window.atob !== 'function') return null;
    if (!s || s.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(s)) return null;
    try {
      var binary = window.atob(s);
      var bytes = new Uint8Array(binary.length);
      for (var i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
      if (typeof window.TextDecoder === 'function') {
        try { return new window.TextDecoder('utf-8').decode(bytes); } catch (e) {}
      }
      var hex = [];
      for (i = 0; i < bytes.length; i++) hex.push('%' + ('0' + bytes[i].toString(16)).slice(-2));
      return decodeURIComponent(hex.join(''));
    } catch (e2) { return null; }
  }

  function importConfig() {
    H.modal({
      title: 'Import configuration',
      fields: [{
        name: 'data', label: 'Paste JSON or base64 configuration',
        multiline: true, rows: 14, value: '',
        placeholder: '{ "baseUrl": "...", "model": "..." }'
      }],
      submitLabel: 'Import',
      onSubmit: function (values, errorBox) {
        var raw = String(values.data || '').trim();
        var text = raw;
        if (raw.indexOf('base64:') === 0) {
          text = safeAtob(raw.slice(7));
          if (text === null) { H.modalError(errorBox, 'Could not decode base64.'); return; }
        }
        var cfg;
        try { cfg = JSON.parse(text); }
        catch (e) { H.modalError(errorBox, 'Invalid JSON: ' + String(e)); return; }
        if (!cfg || typeof cfg !== 'object' || Array.isArray(cfg)) {
          H.modalError(errorBox, 'Expected a JSON object.');
          return;
        }
        var patch = {};
        if (typeof cfg.baseUrl === 'string') patch.baseUrl = cfg.baseUrl.trim();
        if (typeof cfg.model === 'string' && cfg.model.trim()) patch.model = cfg.model.trim();
        if (typeof cfg.stream === 'boolean') patch.stream = cfg.stream;
        if (typeof cfg.notifications === 'boolean') patch.notifications = cfg.notifications;
        if (typeof cfg.handsFree === 'boolean') patch.handsFree = cfg.handsFree;
        if (cfg.theme === 'dark' || cfg.theme === 'light') patch.theme = cfg.theme;
        if (typeof cfg.apiKey === 'string' && cfg.apiKey && cfg.apiKey !== '[redacted]') {
          writeApiKey(cfg.apiKey).then(function () {
            H.closeModal();
            H.refresh();
            H.toast('Configuration imported (API key included)');
          });
        } else {
          H.saveSettings(patch);
          H.closeModal();
          H.refresh();
          H.toast('Configuration imported (API key skipped: redacted)');
        }
      }
    });
  }

  function writeApiKey(value) {
    var key = String(value || '').trim();
    if (H.secureSet(SECURE_KEY_NAME, key)) {
      H.save(API_KEY_KEY, '');
      return Promise.resolve(H.saveSettings({ apiKey: key, secureKey: true }));
    }
    H.save(API_KEY_KEY, key);
    return Promise.resolve(H.saveSettings({ apiKey: key, secureKey: false }));
  }

  function clearLocalData() {
    H.confirm('Clear local data',
      'Remove all locally stored Hermes settings, sessions, routines, memories, notes, jobs and keys from this device? ' +
      'This cannot be undone and does not delete anything on the host.', function () {
      try {
        var keys = [];
        var i;
        for (i = 0; i < window.localStorage.length; i++) {
          var k = window.localStorage.key(i);
          if (k && k.indexOf('hermes.') === 0) keys.push(k);
        }
        for (i = 0; i < keys.length; i++) window.localStorage.removeItem(keys[i]);
      } catch (e) {}

      ['sessions', 'routines', 'memories', 'skills', 'toolHistory', 'jobs', 'voiceSessions', 'notes'].forEach(function (name) {
        if (Array.isArray(H.state[name])) H.state[name].length = 0;
      });
      H.state.activeSessionId = null;
      updateConnection('unknown', 'Not tested yet');
      H.saveSettings({
        baseUrl: 'http://10.103.186.248:8642/v1',
        model: 'hermes-agent',
        stream: true,
        theme: 'dark',
        notifications: true,
        handsFree: false,
        apiKey: '',
        secureKey: false
      });
      H.save(API_KEY_KEY, '');
      H.refresh();
      H.toast('Local data cleared');
    });
  }

  H.registerScreen('settings', {
    title: 'Settings', icon: ICONS.gear, tab: true, order: 99,
    subtitle: function () {
      return (connection.state === 'online' ? 'Online' : connection.state === 'offline' ? 'Offline' : 'Untested') +
        ' · ' + (H.state.settings.model || 'hermes-agent');
    },
    render: function (root) {
      root.replaceChildren();
      var wrap = page('Settings', 'Connection, model and local data.');

      var connCard = el('div', 'card');
      connCard.appendChild(el('div', 'row-title', 'Connection status'));
      connCard.appendChild(statusBadge());
      connCard.appendChild(hint(connection.text + (connection.at ? ' · ' + new Date(connection.at).toLocaleString() : '')));
      wrap.appendChild(connCard);

      var card = el('div', 'card');
      var base = textInput('url', H.state.settings.baseUrl, 'http://host:8642/v1');
      var model = textInput('text', H.state.settings.model, 'model name');
      var key = textInput('password', H.state.settings.apiKey || '', 'API key');
      card.appendChild(field('Base URL', base));
      card.appendChild(field('Model', model));
      card.appendChild(field('API key', key));
      card.appendChild(hint('When secure storage is available the key is also written there; the Android bridge ' +
        'still reads it from app settings to attach it to requests. Cleared by “Clear local data”.'));

      var stream = toggle('Stream responses', H.state.settings.stream !== false);
      var notifications = toggle('Notifications', H.state.settings.notifications !== false);
      card.appendChild(stream.root);
      card.appendChild(notifications.root);

      var theme = el('select', 'input');
      ['dark', 'light'].forEach(function (t) {
        var opt = el('option', null, t === 'dark' ? 'Dark' : 'Light');
        opt.value = t;
        theme.appendChild(opt);
      });
      theme.value = H.theme() === 'light' ? 'light' : 'dark';
      card.appendChild(field('Theme', theme));
      wrap.appendChild(card);

      H.secureGet(SECURE_KEY_NAME).then(function (secureValue) {
        var stored = secureValue || H.load(API_KEY_KEY, '') || H.state.settings.apiKey || '';
        if (!key.value) key.value = typeof stored === 'string' ? stored : '';
      });

      var actions = el('div', 'settings-actions');
      actions.appendChild(btn('Save', 'primary', function () {
        H.saveSettings({
          baseUrl: base.value.trim(),
          model: model.value.trim() || 'hermes-agent',
          stream: !!stream.box.checked,
          notifications: !!notifications.box.checked
        });
        H.setTheme(theme.value);
        writeApiKey(key.value).then(function () {
          H.refresh();
          H.toast('Settings saved');
        });
      }));
      var testStatus = statusLine('', '');
      actions.appendChild(btn('Test connection', 'ghost', function () {
        testConnection(testStatus);
      }));
      wrap.appendChild(actions);
      wrap.appendChild(testStatus);

      wrap.appendChild(heading('Provider / model'));
      var provider = el('div', 'card');
      provider.appendChild(el('div', 'row-title', 'Current model: ' + (H.state.settings.model || 'hermes-agent')));
      provider.appendChild(hint('The model string above is sent with every completion request. Providers themselves ' +
        'are configured host-side in Hermes; no provider endpoints are configured or invented in this app.'));
      wrap.appendChild(provider);

      wrap.appendChild(heading('MCP configuration'));
      var mcp = el('div', 'card');
      mcp.appendChild(el('div', 'row-title', 'Configured on the host'));
      mcp.appendChild(hint('MCP servers are defined in the host Hermes configuration (for example the Hermes config ' +
        'file on the host machine or via the host CLI). Edit them there, then restart the gateway. ' +
        'This app exposes no verified MCP endpoint and provides no fake editor.'));
      wrap.appendChild(mcp);

      wrap.appendChild(heading('Configuration'));
      var cfgActions = el('div', 'settings-actions');
      cfgActions.appendChild(btn('Export JSON', 'ghost', function () { exportConfig(false); }));
      cfgActions.appendChild(btn('Export base64', 'ghost', function () { exportConfig(true); }));
      cfgActions.appendChild(btn('Import', 'ghost', importConfig));
      wrap.appendChild(cfgActions);
      wrap.appendChild(hint('Exports redact the API key. Import accepts JSON or a base64: prefixed string.'));

      wrap.appendChild(heading('Privacy'));
      wrap.appendChild(hint('Chat, routines, memories, notes and preferences live in this app’s local storage. ' +
        'The API key is sent only to the configured gateway. Nothing is uploaded by this screen. ' +
        'Use “Clear local data” to remove everything stored here.'));

      var clear = btn('Clear local data', 'danger wide', clearLocalData);
      clear.style.marginTop = '20px';
      wrap.appendChild(clear);

      root.appendChild(wrap);
    }
  });

  function testConnection(node) {
    node.className = 'test-result';
    node.textContent = 'Testing connection with a harmless “ping”…';
    H.complete([{ role: 'user', content: 'ping' }]).then(function (res) {
      if (res.ok) {
        updateConnection('online', 'Online — ping succeeded: ' + H.short(res.content || '(empty)', 80));
        node.className = 'test-result ok';
        node.textContent = connection.text;
      } else {
        updateConnection('offline', 'Offline — ' + (res.error || ('request failed' + (res.status ? ' (HTTP ' + res.status + ')' : ''))));
        node.className = 'test-result bad';
        node.textContent = connection.text;
      }
      H.emit('connection', connection);
    }).catch(function (e) {
      updateConnection('offline', 'Offline — ' + String(e));
      node.className = 'test-result bad';
      node.textContent = connection.text;
    });
  }
})();
