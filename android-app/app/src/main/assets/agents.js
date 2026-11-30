/*
 * Hermes Bot — agents (bots) and local group simulation.
 *
 * Uses only the public Hermes API from core.js. Groups are a LOCAL simulation:
 * one Hermes model plays every participant. There is no multi-agent backend and
 * no agent-status polling anywhere in this module.
 */
(function () {
  'use strict';

  var Hermes = window.Hermes;
  if (!Hermes || typeof Hermes.registerScreen !== 'function') return;

  var STATUSES = ['active', 'idle', 'paused'];
  var ROBOT_ICON = '<rect x="4" y="8" width="16" height="12" rx="3"/>' +
    '<path d="M12 4v4M8 4h8M8 14h.01M16 14h.01M9 17h6"/>';

  // Groups-screen local UI state (not persisted on its own; the sessions are).
  var selectedAgents = {};
  var lastGroupSessionId = null;
  var groupSessionCleared = false;
  var groupError = '';

  /* ------------------------------------------------------------- helpers */

  function clear(node) {
    while (node && node.firstChild) node.removeChild(node.firstChild);
  }

  function el(tag, cls, text) { return Hermes.el(tag, cls, text); }

  function findAgent(id) {
    var bots = Hermes.state.bots || [];
    for (var i = 0; i < bots.length; i++) if (bots[i].id === id) return bots[i];
    return null;
  }

  function statusOf(agent) {
    var s = String((agent && agent.status) || 'active').toLowerCase();
    return STATUSES.indexOf(s) >= 0 ? s : 'active';
  }

  function saveBots() { Hermes.save(Hermes.KEYS.bots, Hermes.state.bots || []); }
  function saveSessions() { Hermes.save(Hermes.KEYS.sessions, Hermes.state.sessions || []); }

  function activate(id) {
    var agent = findAgent(id);
    if (!agent || Hermes.state.activeBotId === id) return;
    Hermes.state.activeBotId = id;
    Hermes.save(Hermes.KEYS.activeBot, id);
    Hermes.emit('agent-changed', id);
    Hermes.refresh();
    Hermes.toast('Active for new chats: ' + agent.name);
  }

  /* Activity is derived from locally stored session data only. */
  function activity(agent) {
    var result = { sessions: 0, messages: 0, last: 0 };
    var sessions = Hermes.state.sessions || [];
    for (var i = 0; i < sessions.length; i++) {
      var s = sessions[i];
      var used = (agent.id && s.botId === agent.id) ||
        (s.groupAgentIds && s.groupAgentIds.indexOf(agent.id) >= 0);
      if (!used) continue;
      result.sessions++;
      var msgs = s.messages || [];
      result.messages += msgs.length;
      for (var j = 0; j < msgs.length; j++) {
        if (msgs[j].ts > result.last) result.last = msgs[j].ts;
      }
      if ((s.updatedAt || 0) > result.last) result.last = s.updatedAt || 0;
    }
    return result;
  }

  /* -------------------------------------------------------------- dialog */

  function agentDialog(bot, clone) {
    var isClone = !!clone;
    var editing = !!bot && !isClone;
    var fields = [
      {
        name: 'name', label: 'Name',
        value: bot ? (isClone ? String(bot.name || '') + ' (copy)' : bot.name || '') : '',
        placeholder: 'e.g. Research assistant'
      },
      {
        name: 'systemPrompt', label: 'System prompt', multiline: true, rows: 5,
        value: bot ? (bot.systemPrompt || '') : '',
        placeholder: 'You are a concise, helpful assistant…'
      },
      {
        name: 'model', label: 'Model override (optional)',
        value: bot ? (bot.model || '') : '',
        placeholder: 'leave empty to use the global model'
      },
      {
        name: 'status', label: 'Status — active / idle / paused',
        value: bot ? statusOf(bot) : 'active',
        placeholder: 'active'
      }
    ];

    Hermes.modal({
      title: isClone ? 'Clone agent' : (editing ? 'Edit agent' : 'New agent'),
      fields: fields,
      onSubmit: function (values, errorBox) {
        var name = String(values.name || '').trim();
        var status = String(values.status || '').trim().toLowerCase();
        var model = String(values.model || '').trim();

        if (!name) { Hermes.modalError(errorBox, 'Please enter a name.'); return; }
        if (STATUSES.indexOf(status) < 0) {
          Hermes.modalError(errorBox, 'Status must be active, idle or paused.');
          return;
        }

        var bots = Hermes.state.bots || [];
        if (editing) {
          bot.name = name;
          bot.systemPrompt = String(values.systemPrompt || '').trim();
          if (model) bot.model = model; else delete bot.model;
          bot.status = status;
        } else {
          var created = {
            id: Hermes.uid(),
            name: name,
            systemPrompt: String(values.systemPrompt || '').trim(),
            status: status,
            createdAt: Date.now()
          };
          if (model) created.model = model;
          bots.push(created);
          Hermes.state.bots = bots;
        }
        saveBots();
        Hermes.closeModal();
        Hermes.refresh();
        Hermes.toast(editing ? 'Agent updated' : (isClone ? 'Agent cloned' : 'Agent created'));
      }
    });
  }

  /* --------------------------------------------------------------- bots */

  function renderBots(root) {
    clear(root);
    var wrap = el('div', 'scroll');

    var head = el('div', 'page-head');
    head.appendChild(el('h1', 'page-title', 'Bots & Agents'));
    head.appendChild(el('p', 'page-sub',
      'Each agent has its own system prompt and optional model override. Switching only affects NEW chats.'));
    wrap.appendChild(head);

    var add = el('button', 'btn primary wide', '＋  New agent');
    add.type = 'button';
    add.addEventListener('click', function () { agentDialog(null, false); });
    wrap.appendChild(add);

    var active = findAgent(Hermes.state.activeBotId);
    wrap.appendChild(el('div', 'hint',
      'Active for new chats: ' + (active ? active.name : 'none') +
      '. Status (active / idle / paused) is a local label only — no backend polling is performed.'));

    var bots = Hermes.state.bots || [];
    if (!bots.length) {
      var empty = el('div', 'empty');
      empty.appendChild(el('div', 'empty-mark', '🤖'));
      empty.appendChild(el('h3', null, 'No agents yet'));
      empty.appendChild(el('p', null, 'Create an agent with a system prompt, then make it active.'));
      wrap.appendChild(empty);
      root.appendChild(wrap);
      return;
    }

    var list = el('div', 'card-list');
    bots.forEach(function (bot) {
      var stat = activity(bot);
      var isActive = bot.id === Hermes.state.activeBotId;
      var card = el('div', 'card');

      var cardHead = el('div', 'card-head');
      cardHead.appendChild(el('div', 'row-title', bot.name || 'Unnamed agent'));
      if (isActive) cardHead.appendChild(el('span', 'badge ok', 'Active for new chats'));
      if (statusOf(bot) !== 'active') {
        cardHead.appendChild(el('span', 'badge', statusOf(bot)));
      }
      card.appendChild(cardHead);

      card.appendChild(el('div', 'row-desc',
        bot.systemPrompt ? Hermes.short(bot.systemPrompt, 130) : 'No system prompt yet'));

      var meta = el('div', 'row-desc',
        'Model: ' + (bot.model ? bot.model : 'global') +
        ' · ' + stat.sessions + ' session' + (stat.sessions === 1 ? '' : 's') +
        ' · ' + stat.messages + ' message' + (stat.messages === 1 ? '' : 's') +
        ' · last used ' + (stat.last ? Hermes.relativeTime(stat.last) : 'never'));
      meta.style.marginTop = '6px';
      card.appendChild(meta);

      var actions = el('div', 'modal-actions');
      actions.style.marginTop = '12px';

      var use = el('button', 'btn small ghost', isActive ? 'Active' : 'Use');
      use.type = 'button';
      use.disabled = isActive;
      use.addEventListener('click', function () { activate(bot.id); });

      var edit = el('button', 'btn small ghost', 'Edit');
      edit.type = 'button';
      edit.addEventListener('click', function () { agentDialog(bot, false); });

      var clone = el('button', 'btn small ghost', 'Clone');
      clone.type = 'button';
      clone.addEventListener('click', function () { agentDialog(bot, true); });

      var del = el('button', 'btn small danger', 'Delete');
      del.type = 'button';
      del.addEventListener('click', function () {
        Hermes.confirm('Delete agent?', 'Delete “' + (bot.name || 'this agent') + '”?', function () {
          var wasActive = bot.id === Hermes.state.activeBotId;
          Hermes.state.bots = (Hermes.state.bots || []).filter(function (b) { return b.id !== bot.id; });
          saveBots();
          if (wasActive) {
            var next = Hermes.state.bots.length ? Hermes.state.bots[0].id : '';
            Hermes.state.activeBotId = next;
            Hermes.save(Hermes.KEYS.activeBot, next);
            Hermes.emit('agent-changed', next);
          }
          Hermes.refresh();
          Hermes.toast('Agent deleted');
        });
      });

      actions.appendChild(use);
      actions.appendChild(edit);
      actions.appendChild(clone);
      actions.appendChild(del);
      card.appendChild(actions);
      list.appendChild(card);
    });
    wrap.appendChild(list);
    root.appendChild(wrap);
  }

  /* ------------------------------------------------------------- groups */

  function selectedIds() {
    return Object.keys(selectedAgents).filter(function (id) { return !!selectedAgents[id]; });
  }

  function agentsForIds(ids) {
    return ids.map(function (id) { return findAgent(id); }).filter(function (a) { return !!a; });
  }

  function groupSession() {
    var sessions = Hermes.state.sessions || [];
    for (var i = 0; i < sessions.length; i++) {
      var s = sessions[i];
      if (s.id === lastGroupSessionId && s.groupAgentIds && s.groupAgentIds.length) return s;
    }
    return null;
  }

  function ensureGroupSession() {
    if (groupSession()) return groupSession();
    if (groupSessionCleared) return null;
    var sessions = (Hermes.state.sessions || []).filter(function (s) {
      return s.groupAgentIds && s.groupAgentIds.length;
    }).sort(function (a, b) { return (b.updatedAt || 0) - (a.updatedAt || 0); });
    if (sessions.length) lastGroupSessionId = sessions[0].id;
    return groupSession();
  }

  function sameIds(a, b) {
    if (!a || !b || a.length !== b.length) return false;
    return a.every(function (id, i) { return id === b[i]; });
  }

  function groupSystemText(agents) {
    var lines = [
      'LOCAL GROUP SIMULATION VIA ONE HERMES MODEL. You are a single assistant playing every participant below.',
      'Prefix each participant reply with [AgentName]. Do not claim a multi-agent backend.',
      'Participants:'
    ];
    agents.forEach(function (a) {
      lines.push('[' + (a.name || 'Agent') + ']' + (a.systemPrompt ? ': ' + a.systemPrompt : ''));
    });
    return lines.join('\n');
  }

  function effectiveModel(agent) {
    var globalModel = (Hermes.state.settings && Hermes.state.settings.model) || 'hermes-agent';
    return (agent && agent.model && String(agent.model).trim()) || String(globalModel);
  }

  function showGroupError(message) {
    groupError = message || '';
    var node = document.getElementById('groupError');
    if (node) {
      node.textContent = groupError;
      node.hidden = !groupError;
    }
  }

  function appendGroupBubble(list, message) {
    var cls = message.role === 'user' ? 'user' : 'assistant';
    var item = el('div', 'msg ' + cls);
    var bubble = el('div', 'bubble', message.content || '');
    if (message.role === 'system') {
      bubble.className = 'bubble row-desc';
      bubble.style.whiteSpace = 'pre-wrap';
    }
    item.appendChild(bubble);
    item.appendChild(el('div', 'msg-meta', (message.role === 'system' ? 'group instructions' : message.role) +
      (message.ts ? ' · ' + Hermes.timeLabel(message.ts) : '')));
    list.appendChild(item);
  }

  function sendGroupMessage(text, speaker) {
    var ids = selectedIds();
    var agents = agentsForIds(ids);
    if (agents.length < 2) {
      showGroupError('Select at least two agents to simulate a group.');
      return;
    }
    text = String(text || '').trim();
    if (!text) { showGroupError('Type a message first.'); return; }

    showGroupError('');
    var activeAgent = Hermes.activeBot();
    var session = ensureGroupSession();

    if (!session || !sameIds(session.groupAgentIds, ids)) {
      var names = agents.map(function (a) { return a.name || 'Agent'; });
      session = {
        id: Hermes.uid(),
        title: 'Group: ' + Hermes.short(names.join(' + '), 42),
        botId: Hermes.state.activeBotId || null,
        groupAgentIds: ids.slice(),
        messages: [{ role: 'system', content: groupSystemText(agents), ts: Date.now() }],
        createdAt: Date.now(),
        updatedAt: Date.now()
      };
      (Hermes.state.sessions || (Hermes.state.sessions = [])).unshift(session);
      lastGroupSessionId = session.id;
      groupSessionCleared = false;
      saveSessions();
    }

    session.messages.push({
      role: 'user',
      content: '[' + (speaker || 'You') + '] ' + text,
      speaker: speaker || 'You',
      ts: Date.now()
    });
    session.updatedAt = Date.now();
    saveSessions();
    Hermes.refresh();

    var url = Hermes.completionUrl();
    if (!url) {
      showGroupError('Base URL is empty. Set it in Settings.');
      return;
    }
    var messages = (session.messages || []).map(function (m) {
      return { role: m.role, content: m.content };
    });
    var payload = { model: effectiveModel(activeAgent), messages: messages, stream: false };

    Hermes.request('POST', url, Hermes.authHeaders(), JSON.stringify(payload)).then(function (res) {
      if (!res.ok) {
        showGroupError('Request failed: ' + Hermes.friendlyError(res.status, res.text));
        return;
      }
      var json;
      try { json = JSON.parse(res.text); }
      catch (e) { showGroupError('Invalid JSON from server.'); return; }
      var choice = json && json.choices && json.choices[0];
      var content = choice && choice.message && choice.message.content;
      if (typeof content !== 'string') { showGroupError('Unexpected response: missing assistant message.'); return; }

      session.messages.push({ role: 'assistant', content: content, ts: Date.now() });
      session.updatedAt = Date.now();
      saveSessions();
      Hermes.refresh();
      Hermes.emit('assistant-message', { text: content, source: 'group', sessionId: session.id });
      Hermes.emit('chat-done', { sessionId: session.id });
    });
  }

  function renderGroups(root) {
    clear(root);
    var wrap = el('div', 'scroll');
    var head = el('div', 'page-head');
    head.appendChild(el('h1', 'page-title', 'Groups'));
    head.appendChild(el('p', 'page-sub', 'Local group simulation via one Hermes model'));
    wrap.appendChild(head);

    var notice = el('div', 'hint',
      'Pick two or more agents below. Messages are sent to the active model with [AgentName] prefixes; ' +
      'this is NOT a multi-agent backend and no agent status is polled.');
    wrap.appendChild(notice);

    var session = ensureGroupSession();
    var existing = (Hermes.state.sessions || []).filter(function (s) {
      return s.groupAgentIds && s.groupAgentIds.length;
    }).sort(function (a, b) { return (b.updatedAt || 0) - (a.updatedAt || 0); });

    if (existing.length) {
      var listWrap = el('div', 'card-list');
      existing.forEach(function (s) {
        var row = el('div', 'row-card');
        row.style.cursor = 'pointer';
        var main = el('div', 'row-main');
        main.appendChild(el('div', 'row-title', s.title || 'Group'));
        main.appendChild(el('div', 'row-desc', (s.groupAgentIds.length) + ' agents · ' +
          ((s.messages || []).length) + ' messages'));
        row.appendChild(main);
        row.appendChild(el('div', 'row-meta', Hermes.relativeTime(s.updatedAt)));
        row.addEventListener('click', function () {
          lastGroupSessionId = s.id;
          groupSessionCleared = false;
          showGroupError('');
          Hermes.refresh();
        });
        listWrap.appendChild(row);
      });
      wrap.appendChild(listWrap);
    }

    var pick = el('div', 'card');
    pick.style.marginTop = '14px';
    pick.appendChild(el('div', 'row-title', 'Participants'));
    var bots = Hermes.state.bots || [];
    if (bots.length < 2) {
      pick.appendChild(el('div', 'row-desc', 'Create at least two agents in Bots first.'));
    } else {
      bots.forEach(function (bot) {
        var label = el('label', 'row-card');
        label.style.cursor = 'pointer';
        var cb = el('input');
        cb.type = 'checkbox';
        cb.checked = !!selectedAgents[bot.id];
        cb.style.marginRight = '10px';
        cb.addEventListener('change', function () {
          selectedAgents[bot.id] = cb.checked;
          if (!cb.checked) delete selectedAgents[bot.id];
        });
        label.appendChild(cb);
        var title = el('span', null, bot.name || 'Unnamed agent');
        if (bot.model) title.textContent += ' (model: ' + bot.model + ')';
        label.appendChild(title);
        pick.appendChild(label);
      });
    }
    wrap.appendChild(pick);

    var speakerField = el('div', 'field');
    speakerField.style.marginTop = '14px';
    speakerField.appendChild(el('span', 'field-label', 'Message prefix'));
    var select = el('select', 'input');
    var you = el('option', null, 'You');
    you.value = '';
    select.appendChild(you);
    agentsForIds(selectedIds()).forEach(function (a) {
      var opt = el('option', null, 'As ' + (a.name || 'Agent'));
      opt.value = a.name || 'Agent';
      select.appendChild(opt);
    });
    speakerField.appendChild(select);
    wrap.appendChild(speakerField);

    var errorBox = el('div', 'form-error', groupError);
    errorBox.id = 'groupError';
    errorBox.hidden = !groupError;
    wrap.appendChild(errorBox);

    var form = el('form', 'card');
    form.style.marginTop = '10px';
    var input = el('textarea', 'input');
    input.rows = 3;
    input.placeholder = 'Message the local group…';
    input.setAttribute('aria-label', 'Group message');
    form.appendChild(input);
    var send = el('button', 'btn primary wide', 'Send to model');
    send.type = 'submit';
    send.style.marginTop = '10px';
    form.appendChild(send);
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      var text = input.value;
      input.value = '';
      sendGroupMessage(text, select.value || 'You');
    });
    wrap.appendChild(form);

    var thread = el('div', 'card-list');
    thread.style.marginTop = '14px';
    if (session && session.messages && session.messages.length) {
      session.messages.forEach(function (m) { appendGroupBubble(thread, m); });
    } else {
      thread.appendChild(el('div', 'row-desc', 'No messages in this group yet.'));
    }
    wrap.appendChild(thread);

    root.appendChild(wrap);
  }

  /* ---------------------------------------------------------- registration */

  Hermes.registerScreen('bots', {
    title: 'Bots',
    icon: ROBOT_ICON,
    tab: true,
    order: 20,
    subtitle: function () {
      var n = (Hermes.state.bots || []).length;
      var a = findAgent(Hermes.state.activeBotId);
      return n + (n === 1 ? ' agent' : ' agents') + (a ? ' · Active: ' + a.name : '');
    },
    headerAction: {
      label: 'New', icon: Hermes.ICONS.plus,
      run: function () { agentDialog(null, false); }
    },
    render: renderBots
  });

  Hermes.registerScreen('groups', {
    title: 'Groups',
    icon: Hermes.ICONS.branch,
    tab: false,
    order: 21,
    subtitle: function () { return 'Local group simulation via one Hermes model'; },
    headerAction: {
      label: 'New group', icon: Hermes.ICONS.plus,
      run: function () {
        selectedAgents = {};
        lastGroupSessionId = null;
        groupSessionCleared = true;
        groupError = '';
        Hermes.refresh();
      }
    },
    render: renderGroups
  });
})();
