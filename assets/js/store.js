(function () {
  'use strict';

  const CFG = window.PM_CONFIG || {};
  const CHAT_KEY = CFG.remoteKey + '-chat';
  const CHUNK_SIZE = CFG.chunkSize || 150000;
  const TIMEOUT = CFG.timeout || 12000;
  const MAX_CHAT_CHARS = 140000;

  const ANSWERS = [
    { id: 'yes', label: 'Да, интересен', short: 'Да' },
    { id: 'rather', label: 'Скорее да', short: 'Скорее да' },
    { id: 'no', label: 'Нет, не интересен', short: 'Нет' },
    { id: 'unknown', label: 'Затрудняюсь ответить', short: 'Затрудняюсь' }
  ];

  const NEEDS = [
    { id: 'menu', label: 'Меню и цены' },
    { id: 'booking', label: 'Бронь столика' },
    { id: 'delivery', label: 'Доставка' },
    { id: 'promo', label: 'Акции и скидки' },
    { id: 'banquet', label: 'Банкеты и праздники' },
    { id: 'photos', label: 'Фото и атмосфера' },
    { id: 'other', label: 'Другое' }
  ];

  function clone(value) {
    return JSON.parse(JSON.stringify(value));
  }

  function isContent(value) {
    return !!value && typeof value === 'object' &&
      !!value.site && typeof value.site === 'object' &&
      !!value.survey && typeof value.survey === 'object' &&
      Array.isArray(value.menu);
  }

  async function fetchWithTimeout(url, options, timeoutMs) {
    const controller = new AbortController();
    const timer = setTimeout(function () { controller.abort(); }, timeoutMs || TIMEOUT);
    try {
      return await fetch(url, Object.assign({}, options || {}, { signal: controller.signal }));
    } finally {
      clearTimeout(timer);
    }
  }

  function apiUrl(key) {
    return CFG.remoteBase + encodeURIComponent(key);
  }

  // --- TextDB (textdb.online) ---
  async function readRecord(key) {
    let lastError = null;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        const url = apiUrl(key) + '?t=' + Date.now() + '-' + attempt;
        const res = await fetchWithTimeout(url, { cache: 'no-store' }, TIMEOUT);
        if (!res.ok) throw new Error('Хранилище ответило ошибкой ' + res.status);
        return await res.text();
      } catch (error) {
        lastError = error;
        if (attempt === 0) await new Promise(function (r) { setTimeout(r, 400); });
      }
    }
    throw lastError || new Error('Хранилище недоступно');
  }

  async function postRecord(key, value) {
    const url = CFG.remoteBase + 'update/?key=' + encodeURIComponent(key);
    let lastError = null;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        const res = await fetchWithTimeout(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: 'value=' + encodeURIComponent(value)
        }, 25000);
        let data = null;
        try { data = await res.json(); } catch (error) { data = null; }
        if (!res.ok || !data || data.status !== 1) {
          throw new Error('Хранилище не приняло данные. Попробуйте ещё раз.');
        }
        return;
      } catch (error) {
        lastError = error;
        if (attempt === 0) await new Promise(function (r) { setTimeout(r, 500); });
      }
    }
    throw lastError || new Error('Не удалось сохранить данные');
  }

  // --- Content: bundled + remote generations ---
  async function loadBundledContent() {
    const res = await fetchWithTimeout('data/content.json?t=' + Date.now(), { cache: 'no-store' }, 8000);
    if (!res.ok) throw new Error('Не удалось загрузить data/content.json');
    const data = await res.json();
    if (!isContent(data)) throw new Error('Файл data/content.json повреждён');
    return data;
  }

  async function loadRemoteContent() {
    if (!CFG.remoteKey) throw new Error('Не задан ключ публикации');
    const metaText = await readRecord(CFG.remoteKey);
    if (!metaText || !metaText.trim()) throw new Error('Публикация ещё не создана');
    const meta = JSON.parse(metaText);

    if (meta && meta.gen && meta.chunks) {
      const count = Math.max(1, Math.min(60, Number(meta.chunks) || 1));
      const parts = await Promise.all(Array.from({ length: count }, function (_, index) {
        return readRecord(CFG.remoteKey + '-' + meta.gen + '-' + (index + 1));
      }));
      const content = JSON.parse(parts.join(''));
      if (!isContent(content)) throw new Error('Опубликованный контент повреждён');
      return { content: content, meta: meta };
    }

    if (isContent(meta)) return { content: meta, meta: { updatedAt: meta.updatedAt || null, legacy: true } };
    throw new Error('Некорректный формат публикации');
  }

  async function loadContent() {
    let remoteError = null;
    try {
      const remote = await loadRemoteContent();
      return { content: remote.content, source: 'remote', meta: remote.meta || {}, error: null };
    } catch (error) {
      remoteError = error.message || String(error);
    }
    const bundled = await loadBundledContent();
    return { content: bundled, source: 'bundled', meta: {}, error: remoteError };
  }

  function validateContent(content) {
    if (!isContent(content)) return 'Контент повреждён';
    if (!content.site.brand || !String(content.site.brand).trim()) return 'Укажите название кафе';
    if (!content.site.hero || !String(content.site.hero.title || '').trim()) return 'Заполните заголовок главного экрана';
    for (let i = 0; i < content.menu.length; i += 1) {
      const cat = content.menu[i];
      if (!cat || !String(cat.title || '').trim()) return 'У категории меню №' + (i + 1) + ' нет названия';
      if (!Array.isArray(cat.items)) return 'Категория «' + cat.title + '» повреждена';
      for (let j = 0; j < cat.items.length; j += 1) {
        if (!String(cat.items[j].name || '').trim()) return 'В категории «' + cat.title + '» есть блюдо без названия';
      }
    }
    return null;
  }

  async function publishContent(content) {
    const invalid = validateContent(content);
    if (invalid) throw new Error(invalid);
    const json = JSON.stringify(content);
    const gen = Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    const chunks = [];
    for (let i = 0; i < json.length; i += CHUNK_SIZE) chunks.push(json.slice(i, i + CHUNK_SIZE));
    if (chunks.length > 60) throw new Error('Слишком большой объём контента');
    for (let i = 0; i < chunks.length; i += 1) {
      await postRecord(CFG.remoteKey + '-' + gen + '-' + (i + 1), chunks[i]);
    }
    const meta = { v: 1, gen: gen, chunks: chunks.length, updatedAt: new Date().toISOString(), size: json.length };
    await postRecord(CFG.remoteKey, JSON.stringify(meta));
    return meta;
  }

  // --- Chat / survey storage ---
  function defaultChat() {
    return {
      v: 1,
      updatedAt: new Date().toISOString(),
      settings: { chatOpen: true, pollOpen: true, passHash: null },
      messages: []
    };
  }

  function normalizeChat(raw) {
    const base = defaultChat();
    if (!raw || typeof raw !== 'object') return base;
    const settings = raw.settings && typeof raw.settings === 'object' ? raw.settings : {};
    const chat = {
      v: 1,
      updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : base.updatedAt,
      settings: {
        chatOpen: settings.chatOpen !== false,
        pollOpen: settings.pollOpen !== false,
        passHash: typeof settings.passHash === 'string' && /^[a-f0-9]{64}$/i.test(settings.passHash) ? settings.passHash.toLowerCase() : null
      },
      messages: []
    };
    if (Array.isArray(raw.messages)) {
      const validAnswers = ANSWERS.map(function (a) { return a.id; });
      const validNeeds = NEEDS.map(function (n) { return n.id; });
      chat.messages = raw.messages.filter(function (m) {
        return m && typeof m === 'object' && typeof m.id === 'string' && typeof m.text === 'string';
      }).map(function (m) {
        return {
          id: String(m.id),
          createdAt: typeof m.createdAt === 'string' ? m.createdAt : new Date().toISOString(),
          name: String(m.name || 'Гость').slice(0, 60),
          text: String(m.text).slice(0, 1000),
          contact: String(m.contact || '').slice(0, 120),
          answer: validAnswers.indexOf(m.answer) >= 0 ? m.answer : null,
          needs: Array.isArray(m.needs) ? m.needs.filter(function (n, i, arr) { return validNeeds.indexOf(n) >= 0 && arr.indexOf(n) === i; }) : [],
          hidden: m.hidden === true,
          handled: m.handled === true,
          reply: m.reply && typeof m.reply === 'object' && typeof m.reply.text === 'string' && m.reply.text.trim()
            ? { text: String(m.reply.text).slice(0, 1200), at: typeof m.reply.at === 'string' ? m.reply.at : new Date().toISOString() }
            : null
        };
      });
    }
    return chat;
  }

  async function loadChat() {
    if (!CFG.remoteKey) throw new Error('Не задан ключ публикации');
    const text = await readRecord(CHAT_KEY);
    if (!text || !text.trim()) return { chat: defaultChat(), exists: false };
    let parsed;
    try { parsed = JSON.parse(text); } catch (error) { throw new Error('Данные сообщений повреждены'); }
    return { chat: normalizeChat(parsed), exists: true };
  }

  function fitChat(chat) {
    let trimmed = false;
    while (JSON.stringify(chat).length > MAX_CHAT_CHARS && chat.messages.length > 0) {
      let index = -1;
      for (let i = 0; i < chat.messages.length; i += 1) {
        const m = chat.messages[i];
        if (m.hidden || m.handled || m.reply) { index = i; break; }
      }
      if (index < 0) index = 0;
      chat.messages.splice(index, 1);
      trimmed = true;
    }
    return trimmed;
  }

  async function mutateChat(mutator, verify, options) {
    const attempts = (options && options.attempts) || 3;
    let lastError = null;
    for (let attempt = 0; attempt < attempts; attempt += 1) {
      try {
        const loaded = await loadChat();
        const draft = clone(loaded.chat);
        mutator(draft);
        fitChat(draft);
        draft.updatedAt = new Date().toISOString();
        await postRecord(CHAT_KEY, JSON.stringify(draft));
        if (typeof verify !== 'function') return { chat: draft };
        const check = await loadChat();
        if (verify(check.chat, draft)) return { chat: check.chat };
        lastError = new Error('Сохранение не подтвердилось, пробуем ещё раз');
      } catch (error) {
        if (error && error.fatal) throw error;
        lastError = error;
      }
      if (attempt < attempts - 1) await new Promise(function (r) { setTimeout(r, 600 + Math.random() * 600); });
    }
    throw lastError || new Error('Не удалось сохранить изменения');
  }

  function newMessageId() {
    const rand = Math.random().toString(36).slice(2, 7);
    return 'm_' + Date.now().toString(36) + '_' + rand;
  }

  async function addMessage(payload) {
    const id = newMessageId();
    const message = {
      id: id,
      createdAt: new Date().toISOString(),
      name: String((payload && payload.name) || 'Гость').trim().slice(0, 40) || 'Гость',
      text: String((payload && payload.text) || '').trim().slice(0, 600),
      contact: String((payload && payload.contact) || '').trim().slice(0, 80),
      answer: payload && payload.answer ? String(payload.answer) : null,
      needs: Array.isArray(payload && payload.needs) ? payload.needs.slice(0, 10) : [],
      hidden: false,
      handled: false,
      reply: null
    };
    if (message.text.length < 2) {
      const error = new Error('Сообщение слишком короткое');
      error.fatal = true;
      throw error;
    }
    const result = await mutateChat(function (chat) {
      if (chat.settings.chatOpen === false) {
        const error = new Error('Приём сообщений временно приостановлен');
        error.fatal = true;
        throw error;
      }
      if (message.answer && chat.settings.pollOpen === false) message.answer = null;
      if (!chat.messages.some(function (m) { return m.id === id; })) chat.messages.push(message);
    }, function (after) {
      return after.messages.some(function (m) { return m.id === id; });
    });
    return { chat: result.chat, message: message };
  }

  window.PMStore = {
    config: CFG,
    answers: ANSWERS,
    needs: NEEDS,
    clone: clone,
    isContent: isContent,
    loadBundledContent: loadBundledContent,
    loadRemoteContent: loadRemoteContent,
    loadContent: loadContent,
    validateContent: validateContent,
    publishContent: publishContent,
    loadChat: loadChat,
    mutateChat: mutateChat,
    addMessage: addMessage,
    defaultChat: defaultChat,
    normalizeChat: normalizeChat,
    MAX_CHAT_CHARS: MAX_CHAT_CHARS
  };
})();
