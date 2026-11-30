/*
 * Hermes Bot — voice screen.
 *
 * Speech-to-text and text-to-speech go through the real Android bridge only.
 * No transcript is ever invented: if HermesBridge.listen is missing the UI says
 * "Voice requires Android bridge". Replies are spoken only from real assistant
 * messages found locally or delivered by chat.js events.
 */
(function () {
  'use strict';

  var Hermes = window.Hermes;
  if (!Hermes || typeof Hermes.registerScreen !== 'function') return;

  var MIC_ICON = Hermes.ICONS.mic || '<path d="M12 3a3 3 0 0 1 3 3v6a3 3 0 0 1-6 0V6a3 3 0 0 1 3-3z"/>';
  var seq = 0;
  var pending = {};      // callbackId -> { startedAt: ms }
  var listening = false;
  var speaking = false;
  var lastTranscript = '';
  var lastReply = '';
  var lastSpoken = { text: '', at: 0 };
  var pendingHistoryId = null;
  var statusText = '';
  var statusIsError = false;
  var currentRoot = null;

  /* ------------------------------------------------------------- helpers */

  function el(tag, cls, text) { return Hermes.el(tag, cls, text); }

  function clear(node) {
    while (node && node.firstChild) node.removeChild(node.firstChild);
  }

  function bridge() { return window.HermesBridge; }

  function hasNative(fn) {
    var b = bridge();
    return !!(b && typeof b[fn] === 'function');
  }

  function settings() { return Hermes.state.settings || {}; }

  function handsFree() { return !!settings().handsFree; }

  function setStatus(text, isError) {
    statusText = String(text || '');
    statusIsError = !!isError;
    var node = document.getElementById('voiceStatus');
    if (node) {
      node.textContent = statusText;
      node.className = statusIsError ? 'form-error' : 'hint';
      node.hidden = !statusText;
    }
  }

  function saveHistory() {
    Hermes.state.voiceSessions = Hermes.state.voiceSessions || [];
    Hermes.save(Hermes.KEYS.voiceSessions, Hermes.state.voiceSessions);
  }

  function redraw() {
    if (currentRoot && currentRoot.parentNode) renderVoice(currentRoot);
  }

  /* --------------------------------------------------------- recognition */

  window.HermesVoiceResult = function (callbackId, transcript, error) {
    var entry = pending[callbackId];
    if (!entry) return;
    delete pending[callbackId];
    listening = false;

    if (error) {
      setStatus('Recognition error: ' + String(error), true);
      redraw();
      return;
    }
    var text = String(transcript == null ? '' : transcript).trim();
    if (!text) {
      setStatus('No speech recognized.');
      redraw();
      return;
    }

    lastTranscript = text;
    var record = {
      id: Hermes.uid(),
      ts: Date.now(),
      transcript: text,
      replyPreview: '',
      duration: Math.max(0, Date.now() - entry.startedAt)
    };
    Hermes.state.voiceSessions = Hermes.state.voiceSessions || [];
    Hermes.state.voiceSessions.unshift(record);
    saveHistory();
    pendingHistoryId = record.id;

    setStatus('Recognized: ' + Hermes.short(text, 140));
    sendTextToChat(text);
    redraw();
  };

  function startListening() {
    if (!hasNative('listen')) {
      setStatus('Voice requires Android bridge', true);
      redraw();
      return;
    }
    if (listening) { setStatus('Already listening…'); return; }
    var id = 'voice_' + (++seq);
    pending[id] = { startedAt: Date.now() };
    listening = true;
    try {
      bridge().listen(id);
      setStatus('Listening… Android requests microphone permission on first use.');
    } catch (e) {
      delete pending[id];
      listening = false;
      setStatus('Voice error: ' + String(e), true);
    }
    redraw();
  }

  function sendTextToChat(text) {
    var chat = window.HermesChat;
    if (chat && typeof chat.sendMessage === 'function') {
      try { chat.sendMessage(text); }
      catch (e) { setStatus('Chat send failed: ' + String(e), true); }
    } else {
      setStatus('Recognized text is ready, but HermesChat.sendMessage is unavailable.', true);
    }
    // One-shot local read-back; never fabricates a transcript or a reply.
    window.setTimeout(captureReply, 8000);
  }

  /* --------------------------------------------------------------- speech */

  function lastAssistantFromSession() {
    var s = Hermes.currentSession ? Hermes.currentSession() : null;
    if (!s || !s.messages || !s.messages.length) return '';
    for (var i = s.messages.length - 1; i >= 0; i--) {
      if (s.messages[i].role === 'assistant') return String(s.messages[i].content || '');
    }
    return '';
  }

  function getLastAssistantText() {
    var chat = window.HermesChat;
    // Only trust HermesChat when it exposes a matching assistant helper;
    // lastUserMessage alone is not used to invent an assistant reply.
    if (chat && typeof chat.lastAssistantMessage === 'function') {
      try {
        var t = chat.lastAssistantMessage();
        if (t) return String(t);
      } catch (e) { /* fall through to local session */ }
    }
    return lastAssistantFromSession();
  }

  function updateHistoryReply(reply) {
    if (!pendingHistoryId) return;
    var list = Hermes.state.voiceSessions || [];
    for (var i = 0; i < list.length; i++) {
      if (list[i].id === pendingHistoryId) {
        list[i].replyPreview = Hermes.short(reply, 110);
        list[i].reply = String(reply);
        break;
      }
    }
    pendingHistoryId = null;
    saveHistory();
    redraw();
  }

  function captureReply() {
    if (!pendingHistoryId) return;
    var reply = getLastAssistantText();
    if (reply) updateHistoryReply(reply);
  }

  function speak(text) {
    text = String(text == null ? '' : text).trim();
    if (!text) { setStatus('Nothing to speak.'); return; }
    if (!Hermes.native('speak', text)) {
      setStatus('Text-to-speech requires Android bridge', true);
      redraw();
      return;
    }
    speaking = true;
    lastSpoken = { text: text, at: Date.now() };
    setStatus('Speaking…');
    redraw();
  }

  function speakOnce(text) {
    text = String(text || '').trim();
    if (!text) return;
    if (lastSpoken.text === text && Date.now() - lastSpoken.at < 3000) return;
    speak(text);
  }

  function stopSpeech() {
    if (!Hermes.native('stopSpeech')) {
      setStatus('stopSpeech is not available on this bridge.', true);
    } else {
      speaking = false;
      setStatus('Speech stopped.');
    }
    redraw();
  }

  function speakLastReply() {
    var text = getLastAssistantText();
    if (!text) {
      setStatus('No assistant reply available yet.', true);
      redraw();
      return;
    }
    lastReply = text;
    speak(text);
  }

  /* Chat modules may emit either event; subscribing is harmless if absent. */
  function extractText(payload) {
    if (typeof payload === 'string') return payload;
    if (payload && typeof payload === 'object') {
      if (typeof payload.text === 'string') return payload.text;
      if (typeof payload.content === 'string') return payload.content;
    }
    return '';
  }

  Hermes.on('assistant-message', function (payload) {
    var text = extractText(payload) || getLastAssistantText();
    if (!text) return;
    lastReply = text;
    updateHistoryReply(text);
    if (handsFree()) speakOnce(text);
  });

  Hermes.on('chat-done', function () {
    var text = getLastAssistantText();
    if (!text) return;
    lastReply = text;
    updateHistoryReply(text);
    if (handsFree()) speakOnce(text);
  });

  /* -------------------------------------------------------------- render */

  function renderVoice(root) {
    currentRoot = root;
    clear(root);
    var wrap = el('div', 'scroll');

    var head = el('div', 'page-head');
    head.appendChild(el('h1', 'page-title', 'Voice'));
    head.appendChild(el('p', 'page-sub', 'Speech-to-text and spoken replies via the Android bridge.'));
    wrap.appendChild(head);

    var status = el('div', statusIsError ? 'form-error' : 'hint', statusText);
    status.id = 'voiceStatus';
    status.hidden = !statusText;
    wrap.appendChild(status);

    if (!hasNative('listen')) {
      var note = el('div', 'empty');
      note.appendChild(el('div', 'empty-mark', '🎤'));
      note.appendChild(el('h3', null, 'Voice requires Android bridge'));
      note.appendChild(el('p', null, 'Open this page inside the Hermes Bot Android app to use the microphone.'));
      wrap.appendChild(note);
    }

    var listen = el('button', 'btn primary wide', listening ? 'Listening… tap when done' : '🎤 Start listening');
    listen.type = 'button';
    listen.disabled = listening || !hasNative('listen');
    listen.addEventListener('click', startListening);
    wrap.appendChild(listen);

    wrap.appendChild(el('div', 'hint',
      'Microphone permission is requested by Android on the first listen. Recognition is never simulated.'));

    var transcriptCard = el('div', 'card');
    transcriptCard.appendChild(el('div', 'row-title', 'Recognized text'));
    var transcript = el('div', 'row-desc', lastTranscript || '—');
    transcript.style.whiteSpace = 'pre-wrap';
    transcriptCard.appendChild(transcript);
    wrap.appendChild(transcriptCard);

    var send = el('button', 'btn ghost wide', 'Send recognized text to chat');
    send.type = 'button';
    send.disabled = !lastTranscript;
    send.addEventListener('click', function () {
      if (lastTranscript) sendTextToChat(lastTranscript);
    });
    wrap.appendChild(send);

    var tts = el('div', 'card');
    tts.style.marginTop = '14px';
    tts.appendChild(el('div', 'row-title', 'Audio playback'));
    var indicator = el('span', 'badge' + (speaking ? ' ok' : ''), speaking ? 'Speaking…' : 'Idle');
    indicator.id = 'voiceSpeaking';
    tts.appendChild(indicator);

    var controls = el('div', 'modal-actions');
    controls.style.marginTop = '10px';
    var play = el('button', 'btn small ghost', '▶ Speak last reply');
    play.type = 'button';
    play.addEventListener('click', speakLastReply);
    var stop = el('button', 'btn small danger', '■ Stop');
    stop.type = 'button';
    stop.addEventListener('click', stopSpeech);
    controls.appendChild(play);
    controls.appendChild(stop);
    tts.appendChild(controls);
    tts.appendChild(el('div', 'hint',
      'Auto-speak works when chat.js emits assistant-message or chat-done. If it does not, use “Speak last reply”. ' +
      'The indicator reflects this screen’s local state only.'));
    wrap.appendChild(tts);

    var hands = el('label', 'row-card');
    hands.style.marginTop = '14px';
    hands.style.cursor = 'pointer';
    var cb = el('input');
    cb.type = 'checkbox';
    cb.checked = handsFree();
    cb.style.marginRight = '10px';
    cb.addEventListener('change', function () {
      Hermes.saveSettings({ handsFree: !!cb.checked });
      setStatus('Hands-free ' + (cb.checked ? 'on' : 'off') + '.');
      redraw();
    });
    hands.appendChild(cb);
    hands.appendChild(el('span', null, 'Hands-free — automatically speak assistant replies'));
    wrap.appendChild(hands);

    var historyTitle = el('div', 'row-title', 'Voice history');
    historyTitle.style.marginTop = '16px';
    wrap.appendChild(historyTitle);
    var list = el('div', 'card-list');
    var records = Hermes.state.voiceSessions || [];
    if (!records.length) {
      list.appendChild(el('div', 'row-desc', 'No voice sessions yet.'));
    } else {
      records.forEach(function (rec) {
        var row = el('div', 'card');
        row.appendChild(el('div', 'row-title', Hermes.short(rec.transcript, 70)));
        row.appendChild(el('div', 'row-desc',
          'Reply: ' + (rec.replyPreview || '—') + ' · ' + (rec.duration || 0) + ' ms'));
        row.appendChild(el('div', 'row-meta', Hermes.relativeTime(rec.ts)));
        if (rec.reply) {
          var replay = el('button', 'btn small ghost', '▶ Speak reply');
          replay.type = 'button';
          replay.style.marginTop = '8px';
          replay.addEventListener('click', function () { speak(rec.reply); });
          row.appendChild(replay);
        }
        list.appendChild(row);
      });
    }
    wrap.appendChild(list);

    root.appendChild(wrap);
  }

  Hermes.registerScreen('voice', {
    title: 'Voice',
    icon: MIC_ICON,
    tab: false,
    order: 60,
    subtitle: function () { return handsFree() ? 'Hands-free on' : 'Speak and listen'; },
    render: renderVoice
  });
})();
