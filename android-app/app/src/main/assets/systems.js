/*
 * Hermes Bot — system surfaces (routines, skills, tools, memory, automation,
 * browser, workspace, terminal, canvas, media).
 *
 * Rules kept in this module:
 *   - only endpoints verified in gateway/platforms/api_server.py are called;
 *   - every remote call shows a loading state and an explicit error with status;
 *   - nothing is fabricated: approvals need a real run id from local history,
 *     media needs a real gateway/provider URL, file access needs a user pick.
 */
(function () {
  'use strict';

  var H = window.Hermes;
  if (!H) { console.warn('systems.js: Hermes core not loaded'); return; }

  var ICONS = H.ICONS || {};
  var TOOL_PERM_KEY = 'hermes.toolPermissions.v1';
  var FILE_KEY = 'hermes.fileSession.v1';
  var timers = {};
  var pickedFiles = [];
  var pendingFileId = null;

  /* ------------------------------------------------------------ helpers */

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

  function empty(mark, title, msg) {
    var box = el('div', 'empty');
    box.appendChild(el('div', 'empty-mark', mark));
    box.appendChild(el('h3', null, title));
    box.appendChild(el('p', null, msg));
    return box;
  }

  function btn(label, cls, handler) {
    var b = el('button', 'btn ' + (cls || 'ghost'), label);
    b.type = 'button';
    if (handler) b.addEventListener('click', handler);
    return b;
  }

  function iconBtn(paths, label, handler) { return H.iconButton(paths, label, handler); }

  function badge(text, ok) { return el('span', 'badge' + (ok ? ' ok' : ''), text); }

  function statusLine(text, kind) {
    return el('div', 'test-result' + (kind ? ' ' + kind : ''), text);
  }

  function rowCard(title, desc, meta, actions) {
    var card = el('div', 'card row-card');
    var main = el('div', 'row-main');
    main.appendChild(el('div', 'row-title', title || '(untitled)'));
    if (desc) main.appendChild(el('div', 'row-desc', H.short(desc, 160)));
    card.appendChild(main);
    if (meta) card.appendChild(el('div', 'row-meta', meta));
    if (actions && actions.length) {
      var box = el('div', 'row-actions');
      actions.forEach(function (a) { if (a) box.appendChild(a); });
      card.appendChild(box);
    }
    return card;
  }

  function parseJson(res) {
    try { return JSON.parse((res && res.text) || ''); }
    catch (e) { return null; }
  }

  function listOf(json) {
    if (Array.isArray(json)) return json;
    if (json && Array.isArray(json.data)) return json.data;
    if (json && Array.isArray(json.jobs)) return json.jobs;
    if (json && Array.isArray(json.skills)) return json.skills;
    if (json && Array.isArray(json.toolsets)) return json.toolsets;
    return [];
  }

  function httpLabel(res) {
    return res && res.status ? 'HTTP ' + res.status : 'no HTTP response';
  }

  /*
   * core.api() treats paths beginning with "api/" as host-root and all other
   * paths as relative to the configured /v1 base. When the configured base URL
   * already ends in /v1, strip that prefix from verified /v1/... endpoints so
   * we never produce /v1/v1/... . Verified endpoint strings are kept intact in
   * call sites below.
   */
  function apiCall(path, options) {
    var p = String(path || '');
    var base = H.baseUrl() || '';
    if (p.indexOf('/v1/') === 0 && /\/v1\/?$/.test(base)) p = '/' + p.slice(4);
    return H.api(p, options);
  }

  function timeLabel(ts) {
    if (!ts) return '';
    try { return new Date(ts).toLocaleString(); }
    catch (e) { return ''; }
  }

  function realRunIds() {
    var ids = [];
    var seen = {};
    (H.state.toolHistory || []).forEach(function (entry) {
      if (!entry) return;
      var id = entry.runId || entry.run_id || (typeof entry.run === 'string' ? entry.run : '');
      id = typeof id === 'string' ? id.trim() : '';
      if (id && !seen[id]) { seen[id] = 1; ids.push(id); }
    });
    return ids;
  }

  function loadToolPerms() {
    var raw = H.load(TOOL_PERM_KEY, {});
    return raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  }

  function saveToolPerms(perms) { H.save(TOOL_PERM_KEY, perms); }

  function sendToChat(text) {
    if (window.HermesChat && typeof window.HermesChat.sendMessage === 'function') {
      try { window.HermesChat.sendMessage(text); return true; }
      catch (e) { H.toast('Chat send failed: ' + H.short(String(e), 80)); return false; }
    }
    return false;
  }

  function runInNewSession(name, text) {
    var session = {
      id: H.uid(),
      title: 'Routine: ' + (name || 'Untitled'),
      messages: [{ role: 'user', content: text, ts: Date.now() }],
      createdAt: Date.now(),
      updatedAt: Date.now()
    };
    H.state.sessions.unshift(session);
    H.save(H.KEYS.sessions, H.state.sessions);
    H.state.activeSessionId = session.id;
    H.save(H.KEYS.activeSession, session.id);
    H.navigate('chats');
    return session;
  }

  function completeIntoSession(session, text) {
    H.complete([{ role: 'user', content: text }]).then(function (res) {
      session.messages.push(res.ok
        ? { role: 'assistant', content: res.content || '(empty response)', ts: Date.now() }
        : { role: 'error', content: res.error || 'Request failed', ts: Date.now() });
      session.updatedAt = Date.now();
      H.save(H.KEYS.sessions, H.state.sessions);
      H.refresh();
      if (!res.ok) H.toast('Run failed: ' + H.short(res.error || 'error', 80));
    });
  }

  function runPrompt(name, text) {
    text = String(text || '').trim();
    if (!text) { H.toast('Nothing to run'); return; }
    if (sendToChat(text)) { H.toast('Sent to chat'); return; }
    var session = runInNewSession(name, text);
    completeIntoSession(session, text);
  }

  /* ------------------------------------------------------- file picking */

  var previousFileResult = null;

  var fileResultHandler = function (callbackId, fileName, base64Content, error) {
    if (callbackId !== pendingFileId) {
      if (typeof previousFileResult === 'function') {
        try { previousFileResult(callbackId, fileName, base64Content, error); } catch (e) {}
      }
      return;
    }
    pendingFileId = null;
    if (error) {
      H.toast('File read failed: ' + H.short(String(error), 100));
      H.refresh();
      return;
    }
    var raw = String(base64Content || '');
    var text = decodeBase64(raw);
    var ext = String(fileName || '').split('.').pop().toLowerCase();
    var mime = mimeFor(ext);
    pickedFiles.unshift({
      name: String(fileName || 'picked-file'),
      base64: raw.replace(/\s/g, ''),
      text: text,
      ext: ext,
      mime: mime,
      at: Date.now()
    });
    pickedFiles = pickedFiles.slice(0, 12);
    H.toast('File loaded: ' + String(fileName || ''));
    H.refresh();
  };

  function installFileResult() {
    var current = window.HermesFileResult;
    if (current === fileResultHandler) return;
    previousFileResult = current;
    window.HermesFileResult = fileResultHandler;
  }
  installFileResult();

  function pickFile() {
    installFileResult();
    var id = 'file_' + H.uid();
    pendingFileId = id;
    H.save(FILE_KEY, { lastPickAt: Date.now(), count: pickedFiles.length });
    if (!H.native('pickFile', id)) {
      pendingFileId = null;
      H.toast('File picker is unavailable in this build');
      return false;
    }
    return true;
  }

  function decodeBase64(input) {
    var s = String(input || '').replace(/^data:[^,]*,/, '').replace(/\s/g, '');
    if (typeof window.atob !== 'function') return null;
    if (!s || s.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(s)) return null;
    try {
      var binary = window.atob(s);
      var bytes = new Uint8Array(binary.length);
      var i;
      for (i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
      if (typeof window.TextDecoder === 'function') {
        try { return new window.TextDecoder('utf-8').decode(bytes); } catch (e) {}
      }
      var hex = [];
      for (i = 0; i < bytes.length; i++) hex.push('%' + ('0' + bytes[i].toString(16)).slice(-2));
      return decodeURIComponent(hex.join(''));
    } catch (e) { return null; }
  }

  function mimeFor(ext) {
    var map = {
      png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif',
      webp: 'image/webp', svg: 'image/svg+xml', txt: 'text/plain', md: 'text/plain',
      json: 'application/json', pdf: 'application/pdf'
    };
    return map[ext] || 'application/octet-stream';
  }

  function isTextFile(f) {
    return f.text !== null && (f.mime.indexOf('text/') === 0 ||
      f.ext === 'json' || f.ext === 'js' || f.ext === 'py' || f.ext === 'css' ||
      f.ext === 'html' || f.ext === 'xml' || f.ext === 'md');
  }

  /* ------------------------------------------------------------ routines */

  function routineDialog(routine) {
    H.modal({
      title: routine ? 'Edit routine' : 'New routine',
      fields: [
        { name: 'name', label: 'Name', value: routine ? routine.name : '', placeholder: 'e.g. Morning briefing' },
        {
          name: 'prompt', label: 'Prompt', multiline: true, rows: 5,
          value: routine ? routine.prompt : '', placeholder: 'A saved prompt to run in chat…'
        }
      ],
      onSubmit: function (values, errorBox) {
        if (!values.name || !values.prompt) {
          H.modalError(errorBox, 'Name and prompt are required.');
          return;
        }
        if (routine) {
          routine.name = values.name;
          routine.prompt = values.prompt;
        } else {
          H.state.routines.push({
            id: H.uid(), name: values.name, prompt: values.prompt, createdAt: Date.now()
          });
        }
        H.save(H.KEYS.routines, H.state.routines);
        H.closeModal();
        H.refresh();
        H.toast(routine ? 'Routine updated' : 'Routine saved');
      }
    });
  }

  H.registerScreen('routines', {
    title: 'Routines', icon: ICONS.bolt, tab: true, order: 30,
    subtitle: function () { return (H.state.routines || []).length + ' saved prompts'; },
    headerAction: { label: 'New routine', icon: ICONS.plus, run: function () { routineDialog(null); } },
    render: function (root) {
      root.replaceChildren();
      var wrap = page('Routines', 'Saved prompts you can run with one tap. Stored locally on this device.');
      var add = btn('＋  New routine', 'primary wide', function () { routineDialog(null); });
      wrap.appendChild(add);

      if (!(H.state.routines || []).length) {
        wrap.appendChild(empty('◷', 'No routines yet', 'Save a prompt here and run it as a chat message anytime.'));
      } else {
        var list = el('div', 'card-list');
        H.state.routines.slice().reverse().forEach(function (routine) {
          var actions = [
            iconBtn(ICONS.play, 'Run', function () { runPrompt(routine.name, routine.prompt); }),
            iconBtn(ICONS.edit, 'Edit', function () { routineDialog(routine); }),
            iconBtn(ICONS.trash, 'Delete', function () {
              H.confirm('Delete routine', 'Delete “' + routine.name + '”? This cannot be undone.', function () {
                var i = H.state.routines.indexOf(routine);
                if (i >= 0) H.state.routines.splice(i, 1);
                H.save(H.KEYS.routines, H.state.routines);
                H.refresh();
                H.toast('Routine deleted');
              });
            })
          ];
          list.appendChild(rowCard(routine.name, routine.prompt,
            H.relativeTime(routine.createdAt), actions));
        });
        wrap.appendChild(list);
      }
      root.appendChild(wrap);
    }
  });

  /* -------------------------------------------------------------- skills */

  function skillKeyOf(skill) {
    return String((skill && (skill.name || skill.id || skill.key || skill.path)) || '');
  }

  function skillPref(key) {
    var all = H.state.skills || [];
    for (var i = 0; i < all.length; i++) if (all[i] && all[i].key === key) return all[i];
    return null;
  }

  function setSkillPref(key, enabled, name) {
    var pref = skillPref(key);
    if (pref) {
      pref.enabled = !!enabled;
      pref.updatedAt = Date.now();
    } else {
      H.state.skills.push({ key: key, name: name || key, enabled: !!enabled, updatedAt: Date.now() });
    }
    H.save(H.KEYS.skills, H.state.skills);
  }

  function appendToolHistory(wrap) {
    wrap.appendChild(heading('Tool execution history (local)'));
    wrap.appendChild(hint('Recorded by this app only. Nothing here is invented or fetched from a fabricated endpoint.'));
    var history = H.state.toolHistory || [];
    if (!history.length) {
      wrap.appendChild(empty('◷', 'No tool history', 'Tool calls recorded locally will appear here.'));
      return;
    }
    var list = el('div', 'card-list');
    history.slice(0, 40).forEach(function (entry) {
      var name = entry && (entry.tool || entry.name || entry.toolName || 'tool call');
      var detail = entry && (entry.error || entry.status || entry.summary || '');
      var runId = entry && (entry.runId || entry.run_id || '');
      list.appendChild(rowCard(String(name), String(detail || ''),
        timeLabel(entry && (entry.ts || entry.timestamp)) + (runId ? ' · run ' + H.short(runId, 12) : ''), null));
    });
    wrap.appendChild(list);
    var clear = btn('Clear local tool history', 'ghost', function () {
      H.confirm('Clear tool history', 'Remove locally recorded tool history from this device?', function () {
        H.state.toolHistory = [];
        H.save(H.KEYS.toolHistory, []);
        H.refresh();
        H.toast('Tool history cleared');
      });
    });
    clear.style.marginTop = '12px';
    wrap.appendChild(clear);
  }

  H.registerScreen('skills', {
    title: 'Skills', icon: ICONS.puzzle, tab: false, order: 31,
    subtitle: function () { return 'Gateway skills · local toggles'; },
    render: function (root) {
      root.replaceChildren();
      var wrap = page('Skills', 'Installed skills as reported by GET /v1/skills.');
      var status = statusLine('Loading skills…', '');
      wrap.appendChild(status);
      var list = el('div', 'card-list');
      list.style.marginTop = '12px';
      wrap.appendChild(list);
      root.appendChild(wrap);

      apiCall('/v1/skills').then(function (res) {
        status.textContent = '';
        if (!res.ok) {
          status.className = 'test-result bad';
          status.textContent = 'Skills API not available on this gateway (' + httpLabel(res) + '). ' +
            (res.text ? H.short(res.text, 160) : 'Check the base URL and API key in Settings.');
          appendToolHistory(wrap);
          return;
        }
        var skills = listOf(parseJson(res));
        if (!skills.length) {
          list.appendChild(empty('◇', 'No skills reported', 'The skills endpoint responded but listed no skills.'));
          appendToolHistory(wrap);
          return;
        }
        skills.forEach(function (skill) {
          var key = skillKeyOf(skill);
          var pref = skillPref(key);
          var enabled = pref ? pref.enabled : true;
          var desc = skill.description || skill.summary || '';
          var actions = [
            btn(enabled ? 'Disable' : 'Enable', 'small ghost', function () {
              setSkillPref(key, !enabled, skill.name || key);
              H.refresh();
              H.toast((!enabled ? 'Enabled' : 'Disabled') + ' locally (gateway unchanged): ' + key);
            }),
            btn('Details', 'small ghost', function () {
              H.modal({
                title: 'Skill details',
                fields: [
                  { name: 'name', label: 'Name', value: skill.name || key },
                  { name: 'category', label: 'Category', value: skill.category || '—' },
                  { name: 'description', label: 'Description', multiline: true, rows: 4, value: desc },
                  { name: 'raw', label: 'Gateway record (JSON)', multiline: true, rows: 8, value: JSON.stringify(skill, null, 2) }
                ],
                submitLabel: 'Close',
                onSubmit: function () { H.closeModal(); }
              });
              var inputs = document.querySelectorAll('#modalRoot .input');
              Array.prototype.forEach.call(inputs, function (input) { input.readOnly = true; });
            })
          ];
          var meta = String(skill.category || '') + (pref ? ' · local toggle' : '');
          list.appendChild(rowCard(skill.name || key || 'skill', desc, meta.trim(), actions));
        });
        wrap.appendChild(hint('Enable/disable is a local preference only. The gateway decides which skills actually run.'));
        appendToolHistory(wrap);
      }).catch(function (e) {
        status.className = 'test-result bad';
        status.textContent = 'Skills request failed: ' + String(e);
        appendToolHistory(wrap);
      });
    }
  });

  /* --------------------------------------------------------------- tools */

  function loadApprovalEntries() {
    var out = [];
    var seen = {};
    (H.state.toolHistory || []).forEach(function (entry) {
      if (!entry) return;
      var id = entry.runId || entry.run_id || (typeof entry.run === 'string' ? entry.run : '');
      id = typeof id === 'string' ? id.trim() : '';
      if (!id || seen[id]) return;
      seen[id] = 1;
      out.push({ id: id, entry: entry });
    });
    return out;
  }

  function sendApproval(runId, choice, entry) {
    H.confirm('Send approval to gateway', 'Send choice “' + choice + '” for run ' + runId +
      '? The gateway decides whether an approval is actually pending.', function () {
      var body = { choice: choice };
      var requestId = entry && (entry.requestId || entry.request_id);
      if (typeof requestId === 'string' && requestId.trim()) body.request_id = requestId.trim();
      apiCall('/v1/runs/' + encodeURIComponent(runId) + '/approval', { method: 'POST', body: body })
        .then(function (res) {
          if (!res.ok) {
            H.toast('Approval failed (' + httpLabel(res) + ')');
            return;
          }
          if (entry) {
            entry.approvalChoice = choice;
            entry.approvalAt = Date.now();
            H.save(H.KEYS.toolHistory, H.state.toolHistory);
          }
          H.toast('Approval ' + choice + ' accepted by gateway');
          H.refresh();
        });
    });
  }

  H.registerScreen('tools', {
    title: 'Tools', icon: ICONS.gear, tab: false, order: 32,
    subtitle: function () { return 'Gateway toolsets · local permissions'; },
    render: function (root) {
      root.replaceChildren();
      var wrap = page('Tools', 'Toolsets reported by GET /v1/toolsets.');
      var status = statusLine('Loading toolsets…', '');
      wrap.appendChild(status);
      var list = el('div', 'card-list');
      list.style.marginTop = '12px';
      wrap.appendChild(list);
      wrap.appendChild(heading('Approvals'));
      var approvalBox = el('div', 'card-list');
      wrap.appendChild(approvalBox);
      root.appendChild(wrap);

      var approvals = loadApprovalEntries();
      if (!approvals.length) {
        approvalBox.appendChild(empty('✓', 'No pending approvals',
          'There is no run id in local history, so no approval can be sent. Nothing is fabricated here.'));
      } else {
        approvals.forEach(function (item) {
          var actions = [
            btn('Approve once', 'small ghost', function () { sendApproval(item.id, 'once', item.entry); }),
            btn('Deny', 'small ghost', function () { sendApproval(item.id, 'deny', item.entry); })
          ];
          approvalBox.appendChild(rowCard('Run ' + H.short(item.id, 20),
            'Approval sent only when a real run id exists in local tool history.',
            item.entry && item.entry.approvalChoice ? 'sent: ' + item.entry.approvalChoice : '', actions));
        });
      }

      apiCall('/v1/toolsets').then(function (res) {
        status.textContent = '';
        if (!res.ok) {
          status.className = 'test-result bad';
          status.textContent = 'Toolsets API not available on this gateway (' + httpLabel(res) + '). ' +
            (res.text ? H.short(res.text, 160) : 'Check the base URL and API key in Settings.');
          return;
        }
        var sets = listOf(parseJson(res));
        if (!sets.length) {
          list.appendChild(empty('◇', 'No toolsets reported', 'The toolsets endpoint responded but listed no toolsets.'));
          return;
        }
        var perms = loadToolPerms();
        sets.forEach(function (set) {
          var setName = String(set.name || set.label || 'toolset');
          var tools = Array.isArray(set.tools) ? set.tools : [];
          var allowed = perms[setName] !== false;
          var actions = [btn(allowed ? 'Locally allowed' : 'Locally blocked', 'small ghost', function () {
            perms = loadToolPerms();
            perms[setName] = perms[setName] === false;
            saveToolPerms(perms);
            H.refresh();
            H.toast('Local permission updated for ' + setName);
          })];
          var desc = set.description || (tools.length ? tools.join(', ') : 'No tools listed');
          var meta = (set.enabled ? 'gateway: on' : 'gateway: off') +
            (set.configured ? ' · configured' : '') + ' · ' + tools.length + ' tools';
          list.appendChild(rowCard(setName, desc, meta, actions));
        });
        wrap.appendChild(hint('Local permission switches do not change host-side tool configuration.'));
      }).catch(function (e) {
        status.className = 'test-result bad';
        status.textContent = 'Toolsets request failed: ' + String(e);
      });
    }
  });

  /* -------------------------------------------------------------- memory */

  function memoryDialog(memory) {
    H.modal({
      title: memory ? 'Edit memory' : 'New memory',
      fields: [
        { name: 'title', label: 'Title', value: memory ? memory.title : '', placeholder: 'Short label' },
        {
          name: 'content', label: 'Notes', multiline: true, rows: 6,
          value: memory ? memory.content : '', placeholder: 'What should be remembered…'
        },
        { name: 'tags', label: 'Tags (comma separated)', value: memory ? (memory.tags || []).join(', ') : '' }
      ],
      onSubmit: function (values, errorBox) {
        if (!values.content) { H.modalError(errorBox, 'Notes are required.'); return; }
        var tags = values.tags.split(',').map(function (t) { return t.trim(); }).filter(Boolean);
        if (memory) {
          memory.history = memory.history || [];
          memory.history.unshift({
            title: memory.title, content: memory.content,
            tags: memory.tags || [], ts: Date.now()
          });
          memory.history = memory.history.slice(0, 25);
          memory.title = values.title || memory.title;
          memory.content = values.content;
          memory.tags = tags;
          memory.updatedAt = Date.now();
        } else {
          H.state.memories.push({
            id: H.uid(), title: values.title || 'Untitled', content: values.content,
            tags: tags, createdAt: Date.now(), updatedAt: Date.now(), history: []
          });
        }
        H.save(H.KEYS.memories, H.state.memories);
        H.closeModal();
        H.refresh();
        H.toast(memory ? 'Memory updated (previous value kept in history)' : 'Memory saved');
      }
    });
  }

  function historyDialog(memory) {
    var hist = memory.history || [];
    H.modal({
      title: 'Change history: ' + (memory.title || 'Untitled'),
      fields: hist.length ? hist.slice(0, 12).map(function (h, i) {
        return {
          name: 'h' + i, label: timeLabel(h.ts), multiline: true, rows: 3,
          value: (h.title || '') + '\n' + (h.content || '')
        };
      }) : [{ name: 'none', label: 'No previous values', value: '' }],
      submitLabel: 'Close',
      onSubmit: function () { H.closeModal(); }
    });
    var inputs = document.querySelectorAll('#modalRoot .input');
    Array.prototype.forEach.call(inputs, function (input) { input.readOnly = true; });
  }

  function exportMemories(wrap) {
    var notes = (H.state.memories || []).map(function (m) {
      return '# ' + (m.title || 'Untitled') + '\n' + (m.content || '');
    }).join('\n\n');
    if (!notes.trim()) { H.toast('No memories to export'); return; }
    H.confirm('Export notes as a Hermes session',
      'This is an export, not true memory sync. The gateway has no verified memory-write endpoint: ' +
      'POST /api/sessions creates an empty session, and these notes are attached as its title / system prompt. ' +
      'No chat message is posted. Continue?', function () {
      var body = { title: 'Memory export ' + new Date().toISOString(), system_prompt: notes };
      apiCall('/api/sessions', { method: 'POST', body: body }).then(function (res) {
        var json = parseJson(res);
        if (!res.ok) {
          H.toast('Export failed (' + httpLabel(res) + ')');
          return;
        }
        var session = json && json.session ? json.session : json;
        var id = session && (session.id || session.session_id) ? (session.id || session.session_id) : '(unknown)';
        H.save('hermes.memoryExport.v1', { at: Date.now(), sessionId: id });
        H.toast('Exported to session ' + H.short(id, 18));
        H.refresh();
      });
    });
  }

  H.registerScreen('memory', {
    title: 'Memory', icon: ICONS.doc, tab: false, order: 33,
    subtitle: function () { return (H.state.memories || []).length + ' local notes'; },
    headerAction: { label: 'New memory', icon: ICONS.plus, run: function () { memoryDialog(null); } },
    render: function (root, searchValue) {
      root.replaceChildren();
      var wrap = page('Memory', 'Local notes on this device — not gateway memory.');
      wrap.appendChild(hint('Limitation: this gateway exposes no verified memory read/write endpoint. ' +
        'These notes stay on this device. “Export session” only creates a Hermes session with the notes ' +
        'as its system prompt; it does not sync memory.'));

      var searchRow = el('div', 'card');
      var search = el('input', 'input');
      search.type = 'search';
      search.placeholder = 'Search notes and tags…';
      search.setAttribute('aria-label', 'Search memories');
      if (searchValue) search.value = searchValue;
      searchRow.appendChild(search);
      wrap.appendChild(searchRow);

      var add = btn('＋  New memory', 'primary wide', function () { memoryDialog(null); });
      add.style.marginTop = '14px';
      wrap.appendChild(add);

      var list = el('div', 'card-list');
      wrap.appendChild(list);

      function draw(query) {
        list.replaceChildren();
        var q = String(query || '').trim().toLowerCase();
        var all = (H.state.memories || []).slice().reverse();
        var shown = q ? all.filter(function (m) {
          var hay = [m.title, m.content, (m.tags || []).join(' ')].join(' ').toLowerCase();
          return hay.indexOf(q) >= 0;
        }) : all;
        if (!shown.length) {
          list.appendChild(empty('▤', q ? 'No matches' : 'No memories yet',
            q ? 'Try a different search term.' : 'Save a note here, then search, edit or export it.'));
          return;
        }
        shown.forEach(function (memory) {
          var actions = [
            iconBtn(ICONS.edit, 'Edit', function () { memoryDialog(memory); }),
            btn('History', 'small ghost', function () { historyDialog(memory); }),
            iconBtn(ICONS.trash, 'Delete', function () {
              H.confirm('Delete memory', 'Delete “' + (memory.title || 'Untitled') + '”?', function () {
                var i = H.state.memories.indexOf(memory);
                if (i >= 0) H.state.memories.splice(i, 1);
                H.save(H.KEYS.memories, H.state.memories);
                H.refresh();
                H.toast('Memory deleted');
              });
            })
          ];
          list.appendChild(rowCard(memory.title || 'Untitled', memory.content,
            ((memory.tags || []).join(', ')) + ' · ' + H.relativeTime(memory.updatedAt), actions));
        });
      }

      search.addEventListener('input', function () { draw(search.value); });
      draw(search.value);

      wrap.appendChild(heading('Export'));
      var exp = btn('Export notes as a session (labelled export)', 'ghost', function () { exportMemories(wrap); });
      wrap.appendChild(exp);
      var last = H.load('hermes.memoryExport.v1', null);
      if (last && last.sessionId) {
        wrap.appendChild(hint('Last export: session ' + H.short(last.sessionId, 30) +
          ' at ' + timeLabel(last.at) + ' — export only, not memory sync.'));
      }
      root.appendChild(wrap);
    }
  });

  /* ---------------------------------------------------------- automation */

  function ensureTimers() {
    (H.state.jobs || []).forEach(function (job) {
      if (job && job.source === 'local' && job.enabled) startTimer(job);
    });
  }

  function stopTimer(id) {
    if (timers[id]) { window.clearInterval(timers[id]); delete timers[id]; }
  }

  function startTimer(job) {
    stopTimer(job.id);
    if (!job.enabled) return;
    var minutes = Number(job.intervalMinutes);
    if (!isFinite(minutes) || minutes < 1) minutes = 60;
    job.intervalMs = Math.max(60000, minutes * 60000);
    timers[job.id] = window.setInterval(function () { executeLocalJob(job); }, job.intervalMs);
  }

  function recordRun(job, status, error) {
    job.lastRunAt = Date.now();
    job.lastStatus = status;
    job.lastError = error || '';
    job.history = job.history || [];
    job.history.unshift({ ts: Date.now(), status: status, error: error || '' });
    job.history = job.history.slice(0, 50);
    H.save(H.KEYS.jobs, H.state.jobs);
    if (H.currentScreen() === 'automation') H.refresh();
  }

  function executeLocalJob(job) {
    var text = String(job.prompt || '');
    if (!text) return;
    if (sendToChat(text)) { recordRun(job, 'sent-to-chat', ''); return; }
    H.complete([{ role: 'user', content: text }]).then(function (res) {
      recordRun(job, res.ok ? 'ok' : 'error', res.ok ? '' : (res.error || 'Request failed'));
    });
  }

  function localJobDialog(job) {
    H.modal({
      title: job ? 'Edit local schedule' : 'New local schedule',
      fields: [
        { name: 'name', label: 'Name', value: job ? job.name : '', placeholder: 'e.g. Hourly inbox check' },
        { name: 'prompt', label: 'Prompt', multiline: true, rows: 4, value: job ? job.prompt : '' },
        { name: 'intervalMinutes', label: 'Interval (minutes, minimum 1)', value: job ? job.intervalMinutes : 60 }
      ],
      onSubmit: function (values, errorBox) {
        if (!values.name || !values.prompt) { H.modalError(errorBox, 'Name and prompt are required.'); return; }
        var mins = parseInt(values.intervalMinutes, 10);
        if (!isFinite(mins) || mins < 1) { H.modalError(errorBox, 'Interval must be at least 1 minute.'); return; }
        if (job) {
          job.name = values.name; job.prompt = values.prompt; job.intervalMinutes = mins;
          if (job.enabled) startTimer(job);
        } else {
          var created = {
            id: H.uid(), source: 'local', name: values.name, prompt: values.prompt,
            intervalMinutes: mins, enabled: false, createdAt: Date.now(), history: [],
            lastStatus: 'never', lastRunAt: null, lastError: ''
          };
          H.state.jobs.push(created);
        }
        H.save(H.KEYS.jobs, H.state.jobs);
        H.closeModal();
        H.refresh();
      }
    });
  }

  function gatewayJobDialog() {
    H.modal({
      title: 'New gateway job',
      fields: [
        { name: 'name', label: 'Name', placeholder: 'e.g. Daily digest' },
        { name: 'schedule', label: 'Schedule (cron expression)', placeholder: '0 9 * * *' },
        { name: 'prompt', label: 'Prompt', multiline: true, rows: 4 }
      ],
      onSubmit: function (values, errorBox) {
        if (!values.name || !values.schedule) {
          H.modalError(errorBox, 'Name and schedule are required.');
          return;
        }
        var status = document.querySelector('#screen-automation .job-status');
        if (status) status.textContent = 'Creating gateway job…';
        apiCall('/api/jobs', {
          method: 'POST',
          body: { name: values.name, schedule: values.schedule, prompt: values.prompt, deliver: 'local' }
        }).then(function (res) {
          var json = parseJson(res);
          if (!res.ok) {
            if (status) {
              status.className = 'test-result bad';
              status.textContent = 'Create failed (' + httpLabel(res) + ') ' + H.short(res.text, 160);
            }
            return;
          }
          H.state.jobs.push({
            id: json && json.job && json.job.id ? String(json.job.id) : ('gateway_' + Date.now()),
            source: 'gateway', snapshot: json && json.job ? json.job : json, createdAt: Date.now()
          });
          H.save(H.KEYS.jobs, H.state.jobs);
          H.closeModal();
          H.refresh();
          H.toast('Gateway job created');
        });
      }
    });
  }

  H.registerScreen('automation', {
    title: 'Automation', icon: ICONS.refresh, tab: true, order: 40,
    subtitle: function () { return 'Gateway jobs + local schedules'; },
    headerAction: { label: 'New local schedule', icon: ICONS.plus, run: function () { localJobDialog(null); } },
    render: function (root) {
      root.replaceChildren();
      ensureTimers();
      var wrap = page('Automation', 'Gateway cron jobs via GET/POST /api/jobs, plus local schedules.');
      var status = statusLine('Loading gateway jobs…', '');
      status.className = 'job-status test-result';
      wrap.appendChild(status);

      var gatewayList = el('div', 'card-list');
      wrap.appendChild(heading('Gateway jobs'));
      wrap.appendChild(gatewayList);
      var addGateway = btn('＋  New gateway job', 'ghost', function () { gatewayJobDialog(); });
      addGateway.style.marginTop = '12px';
      wrap.appendChild(addGateway);
      wrap.appendChild(hint('Gateway job enable/disable and manual run are host-side operations not verified for this app. ' +
        'Execution status below is the status reported by the gateway.'));

      wrap.appendChild(heading('Local schedules'));
      wrap.appendChild(hint('These timers run only while the app is open. They do not survive a restart or background suspension.'));
      var localList = el('div', 'card-list');
      wrap.appendChild(localList);
      var addLocal = btn('＋  New local schedule', 'primary', function () { localJobDialog(null); });
      addLocal.style.marginTop = '12px';
      wrap.appendChild(addLocal);

      function drawLocal() {
        localList.replaceChildren();
        var jobs = (H.state.jobs || []).filter(function (j) { return j && j.source === 'local'; });
        if (!jobs.length) {
          localList.appendChild(empty('◷', 'No local schedules', 'Add one to run a saved prompt on an interval while the app is open.'));
          return;
        }
        jobs.forEach(function (job) {
          var actions = [
            btn(job.enabled ? 'Disable' : 'Enable', 'small ghost', function () {
              job.enabled = !job.enabled;
              if (job.enabled) startTimer(job); else stopTimer(job.id);
              H.save(H.KEYS.jobs, H.state.jobs);
              H.refresh();
            }),
            iconBtn(ICONS.edit, 'Edit', function () { localJobDialog(job); }),
            iconBtn(ICONS.trash, 'Delete', function () {
              H.confirm('Delete local schedule', 'Delete “' + job.name + '”?', function () {
                stopTimer(job.id);
                var i = H.state.jobs.indexOf(job);
                if (i >= 0) H.state.jobs.splice(i, 1);
                H.save(H.KEYS.jobs, H.state.jobs);
                H.refresh();
              });
            })
          ];
          var meta = (job.enabled ? 'on' : 'off') + ' · every ' + job.intervalMinutes + ' min' +
            (job.lastStatus ? ' · last: ' + job.lastStatus : '');
          var desc = job.prompt || '';
          if (job.lastError) desc += ' — failure: ' + job.lastError;
          localList.appendChild(rowCard(job.name, desc, meta, actions));
        });
      }
      drawLocal();

      apiCall('/api/jobs').then(function (res) {
        status.textContent = '';
        if (!res.ok) {
          status.className = 'job-status test-result bad';
          status.textContent = 'Jobs API not available on this gateway (' + httpLabel(res) + '). ' +
            (res.text ? H.short(res.text, 160) : '');
          return;
        }
        var jobs = listOf(parseJson(res));
        if (!jobs.length) {
          gatewayList.appendChild(empty('◷', 'No gateway jobs', 'GET /api/jobs returned no jobs.'));
          return;
        }
        jobs.forEach(function (job) {
          var statusText = job.last_status || job.state || 'unknown';
          var failed = /error|fail|delivery_failed/i.test(statusText);
          var desc = job.schedule_display || job.schedule || '';
          if (job.last_error) desc += ' — ' + job.last_error;
          var meta = 'next: ' + (job.next_run_at || '—') + ' · last: ' + statusText;
          var card = rowCard(job.name || job.id || 'job', desc, meta, [badge(statusText, !failed)]);
          gatewayList.appendChild(card);
          if (job.last_run_at) {
            card.appendChild(el('div', 'row-desc', 'Last run: ' + timeLabel(job.last_run_at)));
          }
        });
        wrap.appendChild(hint('Execution history for local schedules is stored in Hermes.state.jobs.'));
      }).catch(function (e) {
        status.className = 'job-status test-result bad';
        status.textContent = 'Jobs request failed: ' + String(e);
      });

      root.appendChild(wrap);
    }
  });

  /* -------------------------------------------------------------- browser */

  function renderRunStatus(box, run) {
    var rows = el('div', 'card');
    Object.keys(run || {}).slice(0, 14).forEach(function (key) {
      var v = run[key];
      if (v && typeof v === 'object') v = JSON.stringify(v).slice(0, 120);
      rows.appendChild(el('div', 'row-desc', key + ': ' + String(v === undefined || v === null ? '—' : v)));
    });
    box.appendChild(rows);
  }

  function renderEvents(box, events) {
    if (!events.length) {
      box.appendChild(hint('No events returned for this run.'));
      return;
    }
    var list = el('div', 'card-list');
    events.slice(-25).reverse().forEach(function (ev) {
      var type = ev && (ev.type || ev.event || ev.kind) || 'event';
      var summary = ev && (ev.message || ev.text || ev.status || ev.name || '');
      if (!summary && ev) summary = JSON.stringify(ev).slice(0, 160);
      list.appendChild(rowCard(String(type), String(summary), timeLabel(ev && (ev.ts || ev.timestamp)), null));
      var url = findUrl(ev);
      if (url && /^https?:\/\//i.test(url)) {
        var link = el('a', 'row-desc', 'Open gateway-provided screenshot');
        link.href = url;
        link.target = '_blank';
        link.rel = 'noopener';
        list.appendChild(link);
        var img = el('img');
        img.src = url;
        img.alt = 'Gateway-provided screenshot';
        img.style.maxWidth = '100%';
        img.style.borderRadius = '12px';
        list.appendChild(img);
      }
    });
    box.appendChild(list);
  }

  function findUrl(obj) {
    if (!obj || typeof obj !== 'object') return '';
    var keys = ['screenshot', 'screenshot_url', 'screenshotUrl', 'image_url', 'imageUrl', 'url'];
    for (var i = 0; i < keys.length; i++) {
      if (typeof obj[keys[i]] === 'string') return obj[keys[i]];
    }
    return '';
  }

  function parseEvents(text) {
    var out = [];
    String(text || '').split(/\r?\n/).forEach(function (line) {
      if (!line || line.charAt(0) === ':') return;
      if (line.indexOf('data:') !== 0) return;
      var data = line.slice(5).trim();
      if (!data || data === '[DONE]') return;
      try { out.push(JSON.parse(data)); }
      catch (e) { out.push({ text: data.slice(0, 200) }); }
    });
    if (!out.length) {
      try { var j = JSON.parse(String(text || '')); out = listOf(j); }
      catch (e2) {}
    }
    return out;
  }

  H.registerScreen('browser', {
    title: 'Browser', icon: ICONS.globe, tab: false, order: 50,
    subtitle: function () { return 'Read-only run monitor'; },
    render: function (root) {
      root.replaceChildren();
      var wrap = page('Browser / task monitor', 'Read-only view of real runs.');
      wrap.appendChild(hint('This gateway has no verified GET /v1/runs list endpoint. Only run ids that already exist ' +
        'in local tool history can be inspected, using GET /v1/runs/{id} and GET /v1/runs/{id}/events.'));
      var ids = realRunIds();
      if (!ids.length) {
        wrap.appendChild(empty('◈', 'No browser tasks', 'No real run id exists in local history. Nothing is fabricated.'));
        root.appendChild(wrap);
        return;
      }
      ids.forEach(function (id) {
        var card = el('div', 'card');
        card.style.marginBottom = '12px';
        card.appendChild(el('div', 'row-title', 'Run ' + H.short(id, 24)));
        var status = statusLine('Loading run status and events…', '');
        card.appendChild(status);
        var detail = el('div');
        card.appendChild(detail);
        var actions = el('div', 'row-actions');
        actions.style.marginTop = '10px';
        var refresh = btn('Refresh', 'small ghost', function () { load(id, status, detail); });
        var approve = btn('Approve once', 'small ghost', function () {
          sendApproval(id, 'once', null);
        });
        actions.appendChild(refresh);
        actions.appendChild(approve);
        card.appendChild(actions);
        wrap.appendChild(card);
        load(id, status, detail);
      });

      function load(id, statusNode, detailNode) {
        statusNode.className = 'test-result';
        statusNode.textContent = 'Loading run ' + H.short(id, 18) + '…';
        detailNode.replaceChildren();
        Promise.all([
          apiCall('/v1/runs/' + encodeURIComponent(id)),
          apiCall('/v1/runs/' + encodeURIComponent(id) + '/events')
        ]).then(function (results) {
          var statusRes = results[0];
          var eventsRes = results[1];
          statusNode.textContent = '';
          detailNode.replaceChildren();
          if (!statusRes.ok) {
            var s = statusLine('Run status unavailable (' + httpLabel(statusRes) + ')', 'bad');
            detailNode.appendChild(s);
          } else {
            var run = parseJson(statusRes);
            renderRunStatus(detailNode, run && run.run ? run.run : run);
          }
          if (!eventsRes.ok) {
            detailNode.appendChild(statusLine('Events unavailable (' + httpLabel(eventsRes) + ')', 'bad'));
          } else {
            renderEvents(detailNode, parseEvents(eventsRes.text));
          }
        }).catch(function (e) {
          statusNode.className = 'test-result bad';
          statusNode.textContent = 'Run request failed: ' + String(e);
        });
      }
      root.appendChild(wrap);
    }
  });

  /* ------------------------------------------------------------ workspace */

  H.registerScreen('workspace', {
    title: 'Workspace', icon: ICONS.folder, tab: false, order: 51,
    subtitle: function () { return pickedFiles.length + ' picked files (session only)'; },
    render: function (root) {
      root.replaceChildren();
      var wrap = page('Workspace', 'Only files you explicitly pick are visible here.');
      wrap.appendChild(hint('This screen never scans the device filesystem. Upload/download, project switching ' +
        'and git status/diffs are not available on this gateway because no such endpoint was verified.'));
      var pick = btn('Pick a file', 'primary wide', function () {
        if (pickFile()) {
          H.toast('Waiting for the file picker…');
          H.refresh();
        }
      });
      wrap.appendChild(pick);
      if (pendingFileId) wrap.appendChild(statusLine('Reading picked file…', ''));

      if (!pickedFiles.length) {
        wrap.appendChild(empty('▧', 'No file selected', 'Pick a text file to preview it locally.'));
      } else {
        pickedFiles.forEach(function (file) {
          var card = el('div', 'card');
          card.style.marginBottom = '12px';
          card.appendChild(el('div', 'row-title', file.name));
          card.appendChild(el('div', 'row-desc',
            file.mime + ' · ' + file.base64.length + ' base64 chars · ' + timeLabel(file.at)));
          if (isTextFile(file) && file.text !== null) {
            var pre = el('pre', 'code-block');
            var code = el('code', 'language-' + H.escapeHtml(file.ext || 'text'));
            code.innerHTML = H.highlight(file.text.slice(0, 4000), file.ext || 'text');
            pre.appendChild(code);
            card.appendChild(pre);
            var md = el('div');
            md.innerHTML = H.markdown(file.text.slice(0, 4000));
            var details = el('details');
            var summary = el('summary', 'row-desc', 'Rendered preview');
            details.appendChild(summary);
            details.appendChild(md);
            card.appendChild(details);
          } else {
            card.appendChild(hint('Binary file — no text preview available.'));
          }
          wrap.appendChild(card);
        });
      }
      wrap.appendChild(heading('Not available on this gateway'));
      wrap.appendChild(empty('⇅', 'Not available on this gateway',
        'File upload/download, project switching, git status and git diffs require host endpoints that were not verified.'));
      root.appendChild(wrap);
    }
  });

  /* -------------------------------------------------------------- terminal */

  H.registerScreen('terminal', {
    title: 'Terminal', icon: ICONS.terminal, tab: false, order: 52,
    subtitle: function () { return 'Read-only run events'; },
    render: function (root) {
      root.replaceChildren();
      var wrap = page('Terminal', 'Read-only view of Hermes run events.');
      wrap.appendChild(hint('This app does not execute shell commands. Command execution is host-side through ' +
        'Hermes and requires explicit approval on the host. Only real run ids from local history can be inspected; ' +
        'interruption uses POST /v1/runs/{id}/stop.'));
      var ids = realRunIds();
      if (!ids.length) {
        wrap.appendChild(empty('⌨', 'No runs to inspect', 'No real run id exists in local tool history.'));
        root.appendChild(wrap);
        return;
      }
      ids.forEach(function (id) {
        var card = el('div', 'card');
        card.style.marginBottom = '12px';
        card.appendChild(el('div', 'row-title', 'Run ' + H.short(id, 24)));
        var status = statusLine('Loading status and events…', '');
        card.appendChild(status);
        var out = el('pre', 'code-block');
        out.textContent = '';
        card.appendChild(out);
        var stop = btn('Interrupt run (stop)', 'small danger', function () {
          H.confirm('Interrupt run', 'POST stop for run ' + H.short(id, 24) + '?', function () {
            status.textContent = 'Sending stop…';
            apiCall('/v1/runs/' + encodeURIComponent(id) + '/stop', { method: 'POST' }).then(function (res) {
              status.className = 'test-result' + (res.ok ? ' ok' : ' bad');
              status.textContent = res.ok ? 'Stop accepted by gateway' : ('Stop failed (' + httpLabel(res) + ')');
            });
          });
        });
        stop.style.marginTop = '10px';
        card.appendChild(stop);
        wrap.appendChild(card);
        load(id, status, out);
      });

      function load(id, statusNode, outNode) {
        statusNode.className = 'test-result';
        statusNode.textContent = 'Loading run…';
        Promise.all([
          apiCall('/v1/runs/' + encodeURIComponent(id)),
          apiCall('/v1/runs/' + encodeURIComponent(id) + '/events')
        ]).then(function (results) {
          var sr = results[0];
          var er = results[1];
          statusNode.textContent = '';
          outNode.textContent = '';
          if (!sr.ok) {
            statusNode.className = 'test-result bad';
            statusNode.textContent = 'Status unavailable (' + httpLabel(sr) + ')';
          } else {
            var run = parseJson(sr);
            var obj = run && run.run ? run.run : run;
            statusNode.className = 'test-result ok';
            statusNode.textContent = 'Status: ' + String((obj && (obj.status || obj.state)) || 'unknown');
            outNode.textContent += JSON.stringify(obj, null, 2).slice(0, 2000) + '\n\n';
          }
          if (!er.ok) {
            outNode.textContent += 'Events unavailable (' + httpLabel(er) + ')';
          } else {
            outNode.textContent += String(er.text || '').split(/\r?\n/).filter(function (line) {
              return line && line.charAt(0) !== ':';
            }).slice(-40).join('\n');
          }
        }).catch(function (e) {
          statusNode.className = 'test-result bad';
          statusNode.textContent = 'Request failed: ' + String(e);
        });
      }
      root.appendChild(wrap);
    }
  });

  /* --------------------------------------------------------------- canvas */

  H.registerScreen('canvas', {
    title: 'Canvas', icon: ICONS.palette, tab: false, order: 53,
    subtitle: function () { return (H.state.notes || []).length + ' local documents'; },
    headerAction: { label: 'New document', icon: ICONS.plus, run: function () { noteDialog(null); } },
    render: function (root) {
      root.replaceChildren();
      var wrap = page('Canvas', 'A local text / code document workspace. Stored on this device only.');
      wrap.appendChild(hint('No canvas rendering service endpoint was verified, so previews are rendered locally. ' +
        'Share uses the native share sheet when available.'));
      var add = btn('＋  New document', 'primary wide', function () { noteDialog(null); });
      wrap.appendChild(add);
      if (!(H.state.notes || []).length) {
        wrap.appendChild(empty('▤', 'No documents', 'Create a note to preview and share it.'));
      } else {
        var list = el('div', 'card-list');
        H.state.notes.slice().reverse().forEach(function (note) {
          var card = el('div', 'card');
          card.appendChild(rowCard(note.title || 'Untitled', note.content,
            H.relativeTime(note.updatedAt), [
              iconBtn(ICONS.edit, 'Edit', function () { noteDialog(note); }),
              btn('Share', 'small ghost', function () {
                if (!H.native('share', String(note.content || ''))) H.toast('Share unavailable in this build');
              }),
              iconBtn(ICONS.trash, 'Delete', function () {
                H.confirm('Delete document', 'Delete “' + (note.title || 'Untitled') + '”?', function () {
                  var i = H.state.notes.indexOf(note);
                  if (i >= 0) H.state.notes.splice(i, 1);
                  H.save(H.KEYS.notes, H.state.notes);
                  H.refresh();
                });
              })
            ]));
          var preview = el('div');
          preview.innerHTML = H.markdown(String(note.content || '').slice(0, 2000));
          card.appendChild(preview);
          list.appendChild(card);
        });
        wrap.appendChild(list);
      }
      root.appendChild(wrap);
    }
  });

  function noteDialog(note) {
    H.modal({
      title: note ? 'Edit document' : 'New document',
      fields: [
        { name: 'title', label: 'Title', value: note ? note.title : '', placeholder: 'Untitled' },
        { name: 'content', label: 'Text / Markdown / code', multiline: true, rows: 10, value: note ? note.content : '' }
      ],
      onSubmit: function (values, errorBox) {
        if (!values.content) { H.modalError(errorBox, 'Content is required.'); return; }
        if (note) {
          note.title = values.title || note.title;
          note.content = values.content;
          note.updatedAt = Date.now();
        } else {
          H.state.notes.push({
            id: H.uid(), title: values.title || 'Untitled', content: values.content,
            createdAt: Date.now(), updatedAt: Date.now()
          });
        }
        H.save(H.KEYS.notes, H.state.notes);
        H.closeModal();
        H.refresh();
        H.toast(note ? 'Document updated' : 'Document created');
      }
    });
  }

  /* --------------------------------------------------------------- media */

  H.registerScreen('media', {
    title: 'Media', icon: ICONS.bell, tab: false, order: 54,
    subtitle: function () { return 'Picked images · no provider'; },
    render: function (root) {
      root.replaceChildren();
      var wrap = page('Media', 'Images you pick locally; generated media only from real provider URLs.');
      var pick = btn('Pick an image', 'primary wide', function () {
        if (pickFile()) { H.toast('Waiting for the image picker…'); H.refresh(); }
      });
      wrap.appendChild(pick);

      var images = pickedFiles.filter(function (f) { return f.mime.indexOf('image/') === 0 || /png|jpe?g|gif|webp|svg/i.test(f.ext); });
      if (!images.length) {
        wrap.appendChild(empty('▣', 'No images picked', 'Pick an image to view it here (this session only).'));
      } else {
        var list = el('div', 'card-list');
        images.forEach(function (f) {
          var card = el('div', 'card');
          card.appendChild(el('div', 'row-title', f.name));
          var img = el('img');
          img.src = 'data:' + f.mime + ';base64,' + f.base64;
          img.alt = f.name;
          img.style.maxWidth = '100%';
          img.style.borderRadius = '12px';
          card.appendChild(img);
          card.appendChild(hint('Local file only — not uploaded anywhere.'));
          list.appendChild(card);
        });
        wrap.appendChild(list);
      }

      wrap.appendChild(heading('Generated media'));
      wrap.appendChild(empty('✧', 'No media provider configured',
        'No connected provider or verified generation endpoint returned a media URL, so nothing is shown here. ' +
        'This app never fakes generated media.'));
      root.appendChild(wrap);
    }
  });

  /* Start local schedules on load if the automation screen renders first. */
  H.on('boot', function () { ensureTimers(); });
})();
