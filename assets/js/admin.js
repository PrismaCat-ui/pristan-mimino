(function () {
  'use strict';

  const S = window.PMStore;
  const CONFIG = window.PM_CONFIG || {};
  if (!S) return;

  const ANSWERS = S.answers;
  const NEEDS = S.needs;
  const clone = S.clone;

  const $ = function (sel, root) { return (root || document).querySelector(sel); };
  const $$ = function (sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); };

  const TAB_TITLES = {
    overview: 'Обзор',
    messages: 'Сообщения',
    menu: 'Меню',
    content: 'Контент',
    survey: 'Опрос',
    settings: 'Настройки'
  };

  const state = {
    content: null,
    savedContent: null,
    contentSource: null,
    contentMeta: null,
    contentError: null,
    chat: null,
    chatError: null,
    dirty: false,
    saving: false,
    chatBusy: false,
    tab: 'overview',
    menuCatId: null,
    msgFilter: 'all',
    msgSearch: '',
    loaded: false
  };

  const els = {};
  let toastTimer = null;
  let pendingConfirm = null;

  function esc(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function getPath(obj, path) {
    return String(path).split('.').reduce(function (acc, key) {
      return acc == null ? undefined : acc[key];
    }, obj);
  }

  function setPath(obj, path, value) {
    const keys = String(path).split('.');
    let current = obj;
    for (let i = 0; i < keys.length - 1; i += 1) {
      const key = keys[i];
      if (current[key] == null || typeof current[key] !== 'object') {
        current[key] = /^\d+$/.test(keys[i + 1]) ? [] : {};
      }
      current = current[key];
    }
    current[keys[keys.length - 1]] = value;
  }

  function answerLabel(id) {
    const found = ANSWERS.find(function (a) { return a.id === id; });
    return found ? found.label : '';
  }

  function needLabel(id) {
    const found = NEEDS.find(function (n) { return n.id === id; });
    return found ? found.label : '';
  }

  function formatDate(iso) {
    const date = new Date(iso);
    if (isNaN(date.getTime())) return '—';
    const now = new Date();
    const sameYear = date.getFullYear() === now.getFullYear();
    const opts = { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' };
    if (!sameYear) opts.year = 'numeric';
    return date.toLocaleString('ru-RU', opts);
  }

  function formatFull(iso) {
    const date = new Date(iso);
    if (isNaN(date.getTime())) return '—';
    return date.toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  }

  function plural(n, one, few, many) {
    const abs = Math.abs(n) % 100;
    const last = abs % 10;
    if (abs > 10 && abs < 20) return many;
    if (last > 1 && last < 5) return few;
    if (last === 1) return one;
    return many;
  }

  async function sha256(text) {
    const data = new TextEncoder().encode(String(text));
    const buffer = await window.crypto.subtle.digest('SHA-256', data);
    return Array.prototype.map.call(new Uint8Array(buffer), function (b) { return b.toString(16).padStart(2, '0'); }).join('');
  }

  function toast(message, kind) {
    if (!els.atoast) return;
    els.atoast.textContent = message;
    els.atoast.className = 'atoast is-visible' + (kind ? ' is-' + kind : '');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { els.atoast.classList.remove('is-visible'); }, 3600);
  }

  function askConfirm(text, okLabel) {
    return new Promise(function (resolve) {
      if (!els.confirmDialog || typeof els.confirmDialog.showModal !== 'function') {
        resolve(window.confirm(text));
        return;
      }
      pendingConfirm = resolve;
      els.confirmText.textContent = text;
      els.confirmOk.textContent = okLabel || 'Подтвердить';
      if (!els.confirmDialog.open) els.confirmDialog.showModal();
    });
  }

  function closeConfirm(result) {
    if (els.confirmDialog && els.confirmDialog.open) els.confirmDialog.close();
    if (pendingConfirm) {
      const resolve = pendingConfirm;
      pendingConfirm = null;
      resolve(result);
    }
  }

  // ================== Вход и сессия ==================
  function showLogin() {
    els.adminView.hidden = true;
    els.loginView.hidden = false;
    els.loginPass.value = '';
    els.loginError.textContent = '';
    els.loginSubmit.disabled = false;
    els.loginSubmit.textContent = 'Войти в панель';
    setTimeout(function () { try { els.loginPass.focus(); } catch (error) { /* ignore */ } }, 40);
  }

  async function handleLoginSubmit(event) {
    event.preventDefault();
    const pass = els.loginPass.value;
    if (!pass) {
      els.loginError.textContent = 'Введите пароль администратора.';
      els.loginPass.focus();
      return;
    }
    if (!window.crypto || !window.crypto.subtle) {
      els.loginError.textContent = 'Для входа откройте сайт по HTTPS или через localhost.';
      return;
    }
    els.loginSubmit.disabled = true;
    els.loginSubmit.textContent = 'Проверяем…';
    els.loginError.textContent = '';

    let target = String(CONFIG.adminPassHash || '').toLowerCase();
    try {
      const loaded = await S.loadChat();
      state.chat = loaded.chat;
      state.chatError = null;
      if (loaded.chat.settings.passHash) target = loaded.chat.settings.passHash;
    } catch (error) {
      state.chatError = error.message || 'Хранилище недоступно';
    }

    let hash = '';
    try { hash = await sha256(pass); } catch (error) { hash = ''; }
    els.loginSubmit.disabled = false;
    els.loginSubmit.textContent = 'Войти в панель';

    if (hash && hash === target) {
      try { sessionStorage.setItem('pm_admin_session', '1'); } catch (error) { /* ignore */ }
      els.loginPass.value = '';
      els.loginView.hidden = true;
      els.adminView.hidden = false;
      updateSaveUI();
      state.tab = 'overview';
      switchTab('overview');
      await loadAll();
    } else {
      els.loginError.textContent = 'Неверный пароль. Попробуйте ещё раз.';
      els.loginPass.select();
    }
  }

  function logout() {
    try { sessionStorage.removeItem('pm_admin_session'); } catch (error) { /* ignore */ }
    state.content = null;
    state.savedContent = null;
    state.chat = null;
    state.chatError = null;
    state.contentError = null;
    state.dirty = false;
    state.loaded = false;
    state.tab = 'overview';
    state.msgFilter = 'all';
    state.msgSearch = '';
    showLogin();
  }

  // ================== Загрузка ==================
  async function loadAll() {
    state.loaded = false;
    if (els.saveState) {
      els.saveState.textContent = 'Загрузка…';
      els.saveState.className = 'save-state';
    }
    const results = await Promise.allSettled([S.loadContent(), S.loadChat()]);

    if (results[0].status === 'fulfilled') {
      const value = results[0].value;
      state.content = clone(value.content);
      state.savedContent = clone(value.content);
      state.contentSource = value.source;
      state.contentMeta = value.meta || {};
      state.contentError = value.error || null;
      state.dirty = false;
      if (!state.menuCatId || !state.content.menu.some(function (c) { return c.id === state.menuCatId; })) {
        state.menuCatId = state.content.menu.length ? state.content.menu[0].id : null;
      }
    } else {
      state.contentError = (results[0].reason && results[0].reason.message) || 'Не удалось загрузить контент';
    }

    if (results[1].status === 'fulfilled') {
      state.chat = results[1].value.chat;
      state.chatError = null;
    } else {
      state.chatError = (results[1].reason && results[1].reason.message) || 'Не удалось загрузить сообщения';
    }

    state.loaded = true;
    updateChrome();
    renderTab();
  }

  async function reloadAll() {
    if (state.dirty) {
      const ok = await askConfirm('Несохранённые изменения контента и меню будут потеряны. Обновить данные из хранилища?', 'Обновить');
      if (!ok) return;
    }
    await loadAll();
    if (state.contentError && !state.content) toast('Не удалось загрузить сайт: ' + state.contentError, 'error');
    else if (state.contentSource === 'bundled' && state.contentError) toast('Опубликованный контент не найден — показан исходный из репозитория.', '');
    else toast('Данные обновлены', 'ok');
  }

  function updateSaveUI() {
    const dirty = state.dirty;
    els.saveBar.hidden = !dirty;
    els.saveBarText.textContent = state.saving ? 'Публикуем изменения…' : 'Есть несохранённые изменения';
    els.saveContentBtn.disabled = state.saving || !state.content;
    els.discardBtn.disabled = state.saving;

    els.saveState.classList.remove('is-dirty', 'is-saving', 'is-ok');
    if (state.saving) {
      els.saveState.textContent = 'Сохраняем…';
      els.saveState.classList.add('is-saving');
    } else if (dirty) {
      els.saveState.textContent = 'Есть несохранённые изменения';
      els.saveState.classList.add('is-dirty');
    } else if (state.contentSource === 'remote') {
      els.saveState.textContent = 'Изменения опубликованы';
      els.saveState.classList.add('is-ok');
    } else if (state.contentSource === 'bundled') {
      els.saveState.textContent = 'Исходный контент из репозитория';
    } else {
      els.saveState.textContent = 'Нет связи с хранилищем';
    }

    const waiting = state.chat ? state.chat.messages.filter(function (m) { return !m.hidden && !m.reply && !m.handled; }).length : 0;
    els.badgeMessages.hidden = waiting === 0;
    els.badgeMessages.textContent = String(waiting);
  }

  function updateChrome() {
    updateSaveUI();
    const title = TAB_TITLES[state.tab] || 'Обзор';
    els.tabTitle.textContent = title;
    $$('#sideNav .side-link').forEach(function (btn) {
      btn.classList.toggle('is-active', btn.getAttribute('data-tab') === state.tab);
    });
  }

  function markDirty() {
    if (!state.dirty) {
      state.dirty = true;
      updateSaveUI();
    }
  }

  function switchTab(tab) {
    if (!TAB_TITLES[tab]) tab = 'overview';
    state.tab = tab;
    $$('#sideNav .side-link').forEach(function (btn) {
      btn.classList.toggle('is-active', btn.getAttribute('data-tab') === tab);
    });
    $$('.tab-panel').forEach(function (panel) {
      panel.hidden = panel.getAttribute('data-panel') !== tab;
    });
    els.tabTitle.textContent = TAB_TITLES[tab];
    els.adminView.classList.remove('sidebar-open');
    renderTab();
    window.scrollTo(0, 0);
  }

  function renderTab() {
    if (state.tab === 'overview') renderOverview();
    else if (state.tab === 'messages') renderMessagesPanel();
    else if (state.tab === 'menu') renderMenuPanel();
    else if (state.tab === 'content') renderContentPanel();
    else if (state.tab === 'survey') renderSurveyPanel();
    else if (state.tab === 'settings') renderSettingsPanel();
  }

  function loadingMarkup() {
    return '<div class="empty-state"><strong>Загружаем данные…</strong>Это займёт пару секунд.</div>';
  }

  function errorMarkup(text) {
    return '<div class="empty-state"><strong>Не удалось загрузить данные</strong>' + esc(text || 'Хранилище недоступно') +
      '<br><button type="button" class="abtn abtn-ghost abtn-sm" data-action="reload">Повторить</button></div>';
  }

  // ================== Обзор ==================
  function computeStats() {
    const messages = state.chat ? state.chat.messages : [];
    const visible = messages.filter(function (m) { return !m.hidden; });
    const answered = visible.filter(function (m) { return m.answer; });
    const positive = answered.filter(function (m) { return m.answer === 'yes' || m.answer === 'rather'; });
    const waiting = messages.filter(function (m) { return !m.hidden && !m.reply && !m.handled; });
    const replied = messages.filter(function (m) { return !!m.reply; });
    const handled = messages.filter(function (m) { return m.handled || m.reply; });
    const hidden = messages.filter(function (m) { return m.hidden; });
    return {
      messages: messages, visible: visible, answered: answered, positive: positive, waiting: waiting,
      replied: replied, handled: handled, hidden: hidden,
      positivePct: answered.length ? Math.round((positive.length / answered.length) * 100) : 0
    };
  }

  function pollBarsMarkup(visible) {
    const counts = {};
    ANSWERS.forEach(function (a) { counts[a.id] = 0; });
    let total = 0;
    visible.forEach(function (m) {
      if (m.answer && Object.prototype.hasOwnProperty.call(counts, m.answer)) { counts[m.answer] += 1; total += 1; }
    });
    if (!total) return { html: '<p class="abar-empty">Пока никто не ответил на вопрос. Когда появятся ответы, здесь будет диаграмма.</p>', total: 0 };
    const html = '<div class="abars">' + ANSWERS.map(function (a) {
      const count = counts[a.id];
      const pct = Math.round((count / total) * 100);
      return '<div class="abar"><div class="abar-head"><span class="abar-label">' + esc(a.label) + '</span><span>' + count + ' · ' + pct + '%</span></div>' +
        '<div class="abar-track"><div class="abar-fill" style="width:' + pct + '%"></div></div></div>';
    }).join('') + '</div>';
    return { html: html, total: total };
  }

  function needsBarsMarkup(visible) {
    const counts = {};
    NEEDS.forEach(function (n) { counts[n.id] = 0; });
    let responses = 0;
    visible.forEach(function (m) {
      if (!Array.isArray(m.needs) || !m.needs.length) return;
      let any = false;
      m.needs.forEach(function (id) { if (Object.prototype.hasOwnProperty.call(counts, id)) { counts[id] += 1; any = true; } });
      if (any) responses += 1;
    });
    if (!responses) return { html: '<p class="abar-empty">Пока никто не отметил, что ему нужно от сайта.</p>', responses: 0 };
    const rows = NEEDS.map(function (n) { return { label: n.label, count: counts[n.id] }; })
      .filter(function (r) { return r.count > 0; })
      .sort(function (a, b) { return b.count - a.count; });
    const html = '<div class="abars">' + rows.map(function (r) {
      const pct = Math.round((r.count / responses) * 100);
      return '<div class="abar"><div class="abar-head"><span class="abar-label">' + esc(r.label) + '</span><span>' + r.count + ' · ' + pct + '%</span></div>' +
        '<div class="abar-track"><div class="abar-fill abar-fill-gold" style="width:' + pct + '%"></div></div></div>';
    }).join('') + '</div>';
    return { html: html, responses: responses };
  }

  function renderOverview() {
    const panel = els.panelOverview;
    if (!state.loaded) { panel.innerHTML = loadingMarkup(); return; }
    if (!state.content) { panel.innerHTML = errorMarkup(state.contentError); return; }
    const stats = computeStats();
    const site = state.content.site;
    const survey = state.content.survey || {};
    const poll = pollBarsMarkup(stats.visible);
    const needs = needsBarsMarkup(stats.visible);

    const latest = stats.messages.slice().sort(function (a, b) { return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(); }).slice(0, 5);
    const latestHtml = latest.length ? latest.map(function (m) {
      const name = String(m.name || 'Гость');
      return '<div class="ov-msg"><span class="ov-avatar" aria-hidden="true">' + esc(name.trim().charAt(0).toUpperCase() || 'Г') + '</span>' +
        '<div class="ov-body"><div class="ov-top"><span class="ov-name">' + esc(name) + '</span><span class="ov-date">' + esc(formatDate(m.createdAt)) + '</span>' +
        (m.answer ? '<span class="abadge abadge-' + esc(m.answer) + '">' + esc(answerLabel(m.answer)) + '</span>' : '') +
        (m.hidden ? '<span class="abadge abadge-muted">Скрыто</span>' : '') +
        (m.reply ? '<span class="abadge abadge-ok">Отвечено</span>' : '') + '</div>' +
        '<div class="ov-text">' + esc(m.text) + '</div></div></div>';
    }).join('') : '<p class="abar-empty">Пока никто не написал. Когда появятся первые сообщения, они будут здесь.</p>';

    const meta = state.contentMeta || {};
    const chatSize = state.chat ? Math.round(JSON.stringify(state.chat).length / 1024) : 0;
    const sourceText = state.contentSource === 'remote' ? 'Опубликованный контент (textdb.online)' : 'Исходный data/content.json (ещё не публиковался)';

    const chatWarn = !state.chat ? '<div class="acard acard-warn"><h3>Сообщения недоступны</h3><p>' + esc(state.chatError || 'Нет связи с хранилищем.') + '</p><button type="button" class="abtn abtn-ghost abtn-sm" data-action="reload">Повторить загрузку</button></div>' : '';

    panel.innerHTML =
      '<div class="panel-head"><div><h2>Обзор</h2><p>Что сейчас происходит на сайте кафе: ответы гостей, новые сообщения и состояние публикации.</p></div>' +
      '<button type="button" class="abtn abtn-ghost abtn-sm" data-action="reload">Обновить данные</button></div>' +
      chatWarn +
      '<div class="stat-grid">' +
        '<div class="stat-box stat-box-accent"><span class="stat-label">Считают сайт интересным</span><strong class="stat-value">' + (stats.answered.length ? stats.positivePct + '%' : '—') + '</strong><span class="stat-desc">' + (stats.answered.length ? stats.positive.length + ' из ' + stats.answered.length + ' ответивших выбрали «Да» или «Скорее да»' : 'Пока нет ответов на опрос') + '</span></div>' +
        '<div class="stat-box"><span class="stat-label">Сообщений</span><strong class="stat-value">' + stats.messages.length + '</strong><span class="stat-desc">скрыто: ' + stats.hidden.length + ' · размер данных: ' + chatSize + ' КБ</span></div>' +
        '<div class="stat-box"><span class="stat-label">Ждут ответа</span><strong class="stat-value">' + stats.waiting.length + '</strong><span class="stat-desc">отвечено: ' + stats.replied.length + ' · обработано: ' + stats.handled.length + '</span></div>' +
        '<div class="stat-box"><span class="stat-label">Ответов на опрос</span><strong class="stat-value">' + stats.answered.length + '</strong><span class="stat-desc">' + (stats.answered.length ? 'интересных ответов: ' + stats.positive.length : 'опрос ещё не набрал ответов') + '</span></div>' +
      '</div>' +
      '<div class="two-col">' +
        '<div class="acard"><h3>Интересен ли сайт гостям</h3><p class="acard-sub">Вопрос: «' + esc(survey.question || '') + '». Учитываются только опубликованные сообщения.</p>' + poll.html +
          (poll.total ? '<p class="stat-desc" style="margin-top:12px">Всего ответили: ' + poll.total + ' ' + plural(poll.total, 'гость', 'гостя', 'гостей') + '</p>' : '') + '</div>' +
        '<div class="stack">' +
          '<div class="acard"><h3>Что гостям нужно от сайта</h3><p class="acard-sub">Что отметили гости в форме обратной связи.</p>' + needs.html +
            (needs.responses ? '<p class="stat-desc" style="margin-top:12px">Отметились: ' + needs.responses + ' ' + plural(needs.responses, 'гость', 'гостя', 'гостей') + '</p>' : '') + '</div>' +
          '<div class="acard"><h3>Последние сообщения</h3><div class="overview-msgs" style="margin-top:12px">' + latestHtml + '</div>' +
            '<div class="storage-actions"><button type="button" class="abtn abtn-ghost abtn-sm" data-goto-tab="messages">Открыть все сообщения</button></div></div>' +
        '</div>' +
      '</div>' +
      '<div class="two-col two-col-gap">' +
        '<div class="acard"><h3>Хранилище и публикация</h3><p class="acard-sub">Сайт статический (GitHub Pages), данные хранятся в публичном сервисе textdb.online.</p>' +
          '<div class="storage-rows">' +
            '<div class="storage-row"><span>Источник контента</span><strong>' + esc(sourceText) + '</strong></div>' +
            '<div class="storage-row"><span>Контент обновлён</span><strong>' + esc(meta.updatedAt ? formatFull(meta.updatedAt) : '—') + '</strong></div>' +
            '<div class="storage-row"><span>Сообщения обновлены</span><strong>' + esc(state.chat ? formatFull(state.chat.updatedAt) : '—') + '</strong></div>' +
            '<div class="storage-row"><span>Сайт</span><strong>Кафе «' + esc(site.brand || 'Пристань Мимино') + '», Глазов</strong></div>' +
          '</div>' +
          '<div class="storage-actions"><button type="button" class="abtn abtn-ghost abtn-sm" data-export="backup">Скачать резервную копию</button>' +
          '<button type="button" class="abtn abtn-ghost abtn-sm" data-goto-tab="settings">Настройки и справка</button></div></div>' +
        '<div class="acard acard-warn"><h3>Коротко о том, как это работает</h3><ul>' +
          '<li>Контент публикуется в textdb.online под случайным ключом — изменения видны всем посетителям сразу после публикации.</li>' +
          '<li>Сообщения и ответы на опрос хранятся в той же записи <code>-chat</code>; форма на сайте обновляет ленту автоматически.</li>' +
          '<li>Админ-панель — клиентская: пароль проверяется в браузере. Это подходит для демонстрации и небольшого кафе, но не заменяет полноценную авторизацию.</li>' +
          '<li>Сервис бесплатный: записи, к которым не обращались 30 дней, могут быть очищены. Периодически скачивайте резервную копию.</li>' +
        '</ul></div>' +
      '</div>';
  }

  // ================== Сообщения ==================
  function filteredMessages() {
    if (!state.chat) return [];
    let list = state.chat.messages.slice().sort(function (a, b) {
      return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
    });
    const f = state.msgFilter;
    if (f === 'new') list = list.filter(function (m) { return !m.hidden && !m.reply && !m.handled; });
    else if (f === 'replied') list = list.filter(function (m) { return !!m.reply; });
    else if (f === 'hidden') list = list.filter(function (m) { return m.hidden; });
    const q = String(state.msgSearch || '').trim().toLowerCase().replace(/ё/g, 'е');
    if (q) {
      list = list.filter(function (m) {
        const hay = [m.name, m.text, m.contact, m.reply && m.reply.text, answerLabel(m.answer), (m.needs || []).map(needLabel).join(' ')].join(' ').toLowerCase().replace(/ё/g, 'е');
        return hay.indexOf(q) >= 0;
      });
    }
    return list;
  }

  function messageCardHtml(m, brand) {
    const name = String(m.name || 'Гость');
    const initial = name.trim().charAt(0).toUpperCase() || 'Г';
    const needs = Array.isArray(m.needs) ? m.needs : [];
    let statusBadge = '';
    if (m.reply) statusBadge = '<span class="abadge abadge-ok">Отвечено</span>';
    else if (m.handled) statusBadge = '<span class="abadge abadge-ok">Обработано</span>';
    else statusBadge = '<span class="abadge abadge-warn">Ждёт ответа</span>';

    return '<article class="amsg' + (m.hidden ? ' is-hidden' : '') + '" data-msg-id="' + esc(m.id) + '">' +
      '<div class="amsg-head">' +
        '<span class="amsg-avatar" aria-hidden="true">' + esc(initial) + '</span>' +
        '<div class="amsg-who"><strong>' + esc(name) + '</strong><span>' + esc(formatFull(m.createdAt)) + '</span></div>' +
        '<div class="amsg-badges">' +
          (m.answer ? '<span class="abadge abadge-' + esc(m.answer) + '">' + esc(answerLabel(m.answer)) + '</span>' : '') +
          (m.hidden ? '<span class="abadge abadge-muted">Скрыто</span>' : '') + statusBadge +
        '</div>' +
      '</div>' +
      (m.contact ? '<div class="amsg-contact"><span>Контакт для ответа:</span><strong>' + esc(m.contact) + '</strong></div>' : '') +
      (needs.length ? '<div class="amsg-needs">' + needs.map(function (id) { return '<span class="atag">' + esc(needLabel(id)) + '</span>'; }).join('') + '</div>' : '') +
      '<p class="amsg-text">' + esc(m.text) + '</p>' +
      (m.reply ? '<div class="amsg-reply"><div><strong>Ответ кафе «' + esc(brand) + '»</strong><span>' + esc(formatFull(m.reply.at)) + '</span></div><p>' + esc(m.reply.text) + '</p></div>' : '') +
      '<div class="amsg-reply-box" hidden>' +
        '<textarea class="afield-input" data-reply-input maxlength="1000" rows="3" placeholder="Напишите ответ гостю — он появится на сайте под этим сообщением.">' + (m.reply ? esc(m.reply.text) : '') + '</textarea>' +
        '<div class="amsg-reply-actions">' +
          '<button type="button" class="abtn abtn-primary abtn-sm" data-msg-action="send-reply">Опубликовать ответ</button>' +
          '<button type="button" class="abtn abtn-ghost abtn-sm" data-msg-action="cancel-reply">Отмена</button>' +
        '</div>' +
      '</div>' +
      '<div class="amsg-actions">' +
        '<button type="button" class="abtn abtn-ghost abtn-sm" data-msg-action="open-reply">' + (m.reply ? 'Изменить ответ' : 'Ответить') + '</button>' +
        (m.reply ? '<button type="button" class="abtn abtn-ghost abtn-sm" data-msg-action="delete-reply">Удалить ответ</button>' : '') +
        (m.reply ? '' : '<button type="button" class="abtn abtn-ghost abtn-sm" data-msg-action="toggle-handled">' + (m.handled ? 'Вернуть в новые' : 'Обработано') + '</button>') +
        '<button type="button" class="abtn abtn-ghost abtn-sm" data-msg-action="toggle-hidden">' + (m.hidden ? 'Опубликовать' : 'Скрыть') + '</button>' +
        '<button type="button" class="abtn abtn-danger abtn-sm" data-msg-action="delete">Удалить</button>' +
      '</div>' +
    '</article>';
  }

  function renderMsgList() {
    if (!state.chat) return;
    const listEl = $('#msgList');
    if (!listEl) return;
    const list = filteredMessages();
    const total = state.chat.messages.length;
    const countEl = $('#msgCountLabel');
    if (countEl) countEl.textContent = 'Показано: ' + list.length + ' из ' + total + ' ' + plural(total, 'сообщения', 'сообщений', 'сообщений');
    const brand = (state.content && state.content.site && state.content.site.brand) || 'Пристань Мимино';
    if (!list.length) {
      const hasAny = total > 0;
      listEl.innerHTML = '<div class="empty-state"><strong>' + (hasAny ? 'Ничего не найдено' : 'Сообщений пока нет') + '</strong>' +
        (hasAny ? 'Попробуйте изменить фильтр или поисковый запрос.' : 'Как только гость отправит сообщение или ответит на опрос, оно появится здесь.') + '</div>';
      return;
    }
    listEl.innerHTML = list.map(function (m) { return messageCardHtml(m, brand); }).join('');
  }

  function renderMessagesPanel() {
    const panel = els.panelMessages;
    if (!state.loaded) { panel.innerHTML = loadingMarkup(); return; }
    if (!state.chat) {
      panel.innerHTML = '<div class="panel-head"><div><h2>Сообщения гостей</h2><p>Здесь собираются сообщения из формы на сайте, ответы на опрос и контакты для связи.</p></div></div>' +
        errorMarkup(state.chatError);
      return;
    }
    const all = state.chat.messages;
    const counts = {
      all: all.length,
      new: all.filter(function (m) { return !m.hidden && !m.reply && !m.handled; }).length,
      replied: all.filter(function (m) { return !!m.reply; }).length,
      hidden: all.filter(function (m) { return m.hidden; }).length
    };
    const filters = [
      { id: 'all', label: 'Все' },
      { id: 'new', label: 'Ждут ответа' },
      { id: 'replied', label: 'Отвеченные' },
      { id: 'hidden', label: 'Скрытые' }
    ];
    if (!filters.some(function (f) { return f.id === state.msgFilter; })) state.msgFilter = 'all';
    const chips = filters.map(function (f) {
      return '<button type="button" class="fchip' + (state.msgFilter === f.id ? ' is-active' : '') + '" data-msg-filter="' + f.id + '">' +
        esc(f.label) + ' <small>' + counts[f.id] + '</small></button>';
    }).join('');

    panel.innerHTML =
      '<div class="panel-head"><div><h2>Сообщения гостей</h2><p>Здесь собираются сообщения из формы на сайте, ответы на опрос и контакты для связи. Ответы публикуются под сообщением на сайте.</p></div></div>' +
      '<div class="msg-toolbar">' +
        '<div class="fchips">' + chips + '</div>' +
        '<div class="msg-search-wrap"><input type="search" id="msgSearchInput" placeholder="Поиск по имени, тексту, контакту…" aria-label="Поиск по сообщениям" value="' + esc(state.msgSearch) + '"></div>' +
        '<button type="button" class="abtn abtn-ghost abtn-sm" data-msg-toolbar="refresh">Обновить</button>' +
      '</div>' +
      '<div class="msg-meta"><span id="msgCountLabel"></span><span>Лента обновляется автоматически</span></div>' +
      '<div class="msg-admin-list" id="msgList"></div>';
    renderMsgList();
  }

  async function mutateChatUI(mutator, verify, successMessage) {
    if (state.chatBusy) return null;
    state.chatBusy = true;
    try {
      const result = await S.mutateChat(mutator, verify);
      state.chat = result.chat;
      state.chatError = null;
      updateSaveUI();
      if (successMessage) toast(successMessage, 'ok');
      return result.chat;
    } catch (error) {
      toast('Не удалось сохранить: ' + ((error && error.message) || 'ошибка соединения'), 'error');
      return null;
    } finally {
      state.chatBusy = false;
    }
  }

  async function handleMsgAction(action, trigger) {
    const card = trigger.closest('[data-msg-id]');
    if (!card || !state.chat) return;
    const id = card.getAttribute('data-msg-id');
    const message = state.chat.messages.find(function (m) { return m.id === id; });
    if (!message) return;
    const box = $('.amsg-reply-box', card);
    const textarea = box ? $('[data-reply-input]', box) : null;

    if (action === 'open-reply') {
      if (!box) return;
      box.hidden = false;
      if (textarea) {
        textarea.focus();
        textarea.setSelectionRange(textarea.value.length, textarea.value.length);
      }
      if (box.scrollIntoView) box.scrollIntoView({ block: 'nearest' });
      return;
    }
    if (action === 'cancel-reply') {
      if (box) box.hidden = true;
      if (textarea) textarea.value = message.reply ? message.reply.text : '';
      return;
    }
    if (action === 'send-reply') {
      const text = textarea ? textarea.value.trim() : '';
      if (text.length < 2) {
        toast('Напишите текст ответа — хотя бы пару слов.', 'error');
        if (textarea) textarea.focus();
        return;
      }
      trigger.disabled = true;
      const ok = await mutateChatUI(function (draft) {
        const target = draft.messages.find(function (m) { return m.id === id; });
        if (target) {
          const at = new Date().toISOString();
          target.reply = { text: text, at: at };
          target.handled = true;
        }
      }, function (after) {
        const target = after.messages.find(function (m) { return m.id === id; });
        return !!(target && target.reply && target.reply.text === text);
      }, 'Ответ опубликован на сайте');
      trigger.disabled = false;
      if (ok) renderMessagesPanel();
      return;
    }
    if (action === 'delete-reply') {
      const okConfirm = await askConfirm('Удалить ответ на это сообщение? Сообщение снова станет без ответа.', 'Удалить ответ');
      if (!okConfirm) return;
      const updated = await mutateChatUI(function (draft) {
        const target = draft.messages.find(function (m) { return m.id === id; });
        if (target) target.reply = null;
      }, function (after) {
        const target = after.messages.find(function (m) { return m.id === id; });
        return !!target && target.reply === null;
      }, 'Ответ удалён');
      if (updated) renderMessagesPanel();
      return;
    }
    if (action === 'toggle-handled') {
      const nextValue = !message.handled;
      const updated = await mutateChatUI(function (draft) {
        const target = draft.messages.find(function (m) { return m.id === id; });
        if (target) target.handled = nextValue;
      }, function (after) {
        const target = after.messages.find(function (m) { return m.id === id; });
        return !!target && target.handled === nextValue;
      }, nextValue ? 'Отмечено как обработанное' : 'Возвращено в новые');
      if (updated) renderMessagesPanel();
      return;
    }
    if (action === 'toggle-hidden') {
      const nextValue = !message.hidden;
      const updated = await mutateChatUI(function (draft) {
        const target = draft.messages.find(function (m) { return m.id === id; });
        if (target) target.hidden = nextValue;
      }, function (after) {
        const target = after.messages.find(function (m) { return m.id === id; });
        return !!target && target.hidden === nextValue;
      }, nextValue ? 'Сообщение скрыто с сайта' : 'Сообщение опубликовано');
      if (updated) renderMessagesPanel();
      return;
    }
    if (action === 'delete') {
      const okConfirm = await askConfirm('Удалить сообщение «' + String(message.name || 'Гость') + '» без возможности восстановления?', 'Удалить');
      if (!okConfirm) return;
      const updated = await mutateChatUI(function (draft) {
        draft.messages = draft.messages.filter(function (m) { return m.id !== id; });
      }, function (after) {
        return !after.messages.some(function (m) { return m.id === id; });
      }, 'Сообщение удалено');
      if (updated) renderMessagesPanel();
    }
  }

  async function refreshMessages(silent) {
    if (state.chatBusy) return;
    try {
      const loaded = await S.loadChat();
      state.chat = loaded.chat;
      state.chatError = null;
      updateSaveUI();
      if (state.tab === 'messages') {
        const openBox = els.adminContent.querySelector('.amsg-reply-box:not([hidden])');
        const active = document.activeElement;
        if (!openBox && !(active && active.id === 'msgSearchInput')) renderMessagesPanel();
      } else if (state.tab === 'overview') {
        renderOverview();
      }
      if (!silent) toast('Сообщения обновлены', 'ok');
    } catch (error) {
      if (!silent) toast('Не удалось обновить: ' + ((error && error.message) || 'ошибка соединения'), 'error');
    }
  }

  // ================== Меню ==================
  function currentMenuCat() {
    if (!state.content) return null;
    return state.content.menu.find(function (c) { return c.id === state.menuCatId; }) || null;
  }

  function imageIsData(value) {
    return /^data:image\//i.test(String(value || ''));
  }

  function safeImagePreview(value) {
    const text = String(value || '').trim();
    if (!text) return '';
    if (/^data:image\/(png|jpe?g|webp|gif);base64,[a-z0-9+/=\s]+$/i.test(text)) return text;
    if (/^https?:\/\//i.test(text)) {
      try {
        const url = new URL(text);
        if (url.protocol === 'http:' || url.protocol === 'https:') return url.href;
      } catch (error) { return ''; }
      return '';
    }
    if (/^(assets|data)\/[^?#]+$/.test(text) && text.indexOf('..') < 0) return text;
    return '';
  }

  function photoInfoText(item) {
    const image = String((item && item.image) || '').trim();
    if (!image) return 'Фото не прикреплено. Файл сжимается до 800 px и встраивается в контент, либо укажите ссылку или путь.';
    if (imageIsData(image)) {
      const kb = Math.max(1, Math.round((image.length * 0.75) / 1024));
      return 'Загруженный файл встроен в контент · ~' + kb + ' КБ · виден на карточке блюда.';
    }
    return 'Указан путь или ссылка на фото — проверьте, что картинка открывается на сайте.';
  }

  function photoBlockHtml(item, index) {
    const image = String((item && item.image) || '').trim();
    const safe = safeImagePreview(image);
    const urlValue = image && !imageIsData(image) ? image : '';
    return '<div class="aitem-photo">' +
      '<div class="aitem-photo-preview" data-photo-preview>' +
        (safe ? '<img src="' + esc(safe) + '" alt="Фото блюда">' : '<span>Нет фото</span>') +
      '</div>' +
      '<div class="aitem-photo-side">' +
        '<span class="aitem-photo-title">Фото блюда</span>' +
        '<input type="text" class="afield-input" data-item-field="image" data-item-index="' + index + '" maxlength="1000" value="' + esc(urlValue) + '" placeholder="Ссылка или путь: assets/img/photo.webp">' +
        '<div class="aitem-photo-actions">' +
          '<label class="abtn abtn-ghost abtn-sm aitem-upload">Загрузить файл<input type="file" accept="image/*" data-item-photo-input data-item-index="' + index + '" hidden></label>' +
          '<button type="button" class="abtn abtn-ghost abtn-sm" data-item-action="clear-photo" data-item-index="' + index + '" data-photo-clear' + (image ? '' : ' hidden') + '>Убрать фото</button>' +
        '</div>' +
        '<span class="ahint" data-photo-info>' + esc(photoInfoText(item)) + '</span>' +
      '</div>' +
    '</div>';
  }

  function updateItemPhotoUI(card, item) {
    if (!card) return;
    const image = String((item && item.image) || '').trim();
    const safe = safeImagePreview(image);
    const preview = $('[data-photo-preview]', card);
    if (preview) preview.innerHTML = safe ? '<img src="' + esc(safe) + '" alt="Фото блюда">' : '<span>Нет фото</span>';
    const clear = $('[data-photo-clear]', card);
    if (clear) clear.hidden = !image;
    const info = $('[data-photo-info]', card);
    if (info) info.textContent = photoInfoText(item);
    const urlInput = $('[data-item-field="image"]', card);
    if (urlInput && imageIsData(image)) urlInput.value = '';
  }

  function updateItemPhotoCard(index) {
    const cat = currentMenuCat();
    if (!cat || !cat.items[index]) return;
    const card = els.panelMenu.querySelector('.aitem[data-item-index="' + index + '"]');
    if (card) updateItemPhotoUI(card, cat.items[index]);
  }

  function compressImageFile(file) {
    return new Promise(function (resolve, reject) {
      if (!file || !/^image\//i.test(file.type)) {
        reject(new Error('Выберите файл изображения: JPG, PNG или WebP'));
        return;
      }
      if (file.size > 25 * 1024 * 1024) {
        reject(new Error('Файл больше 25 МБ — выберите изображение поменьше'));
        return;
      }
      const objectUrl = URL.createObjectURL(file);
      const img = new Image();
      img.onload = function () {
        try {
          const maxSide = 800;
          const scale = Math.min(1, maxSide / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
          const width = Math.max(1, Math.round(img.naturalWidth * scale));
          const height = Math.max(1, Math.round(img.naturalHeight * scale));
          const canvas = document.createElement('canvas');
          canvas.width = width;
          canvas.height = height;
          const ctx = canvas.getContext('2d');
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, width, height);
          ctx.imageSmoothingEnabled = true;
          ctx.imageSmoothingQuality = 'high';
          ctx.drawImage(img, 0, 0, width, height);
          URL.revokeObjectURL(objectUrl);
          let mime = 'image/webp';
          let quality = 0.72;
          let data = canvas.toDataURL(mime, quality);
          if (data.indexOf('data:image/webp') !== 0) {
            mime = 'image/jpeg';
            quality = 0.78;
            data = canvas.toDataURL(mime, quality);
          }
          while (data.length > 160000 && quality > 0.4) {
            quality -= 0.1;
            data = canvas.toDataURL(mime, quality);
          }
          if (data.length > 190000) {
            reject(new Error('Фото слишком тяжёлое даже после сжатия — выберите другое изображение'));
            return;
          }
          resolve({ dataUrl: data, width: width, height: height, kb: Math.max(1, Math.round((data.length * 0.75) / 1024)) });
        } catch (error) {
          try { URL.revokeObjectURL(objectUrl); } catch (e) { /* ignore */ }
          reject(new Error('Не удалось обработать изображение'));
        }
      };
      img.onerror = function () {
        try { URL.revokeObjectURL(objectUrl); } catch (e) { /* ignore */ }
        reject(new Error('Не удалось открыть файл изображения'));
      };
      img.src = objectUrl;
    });
  }

  async function handleItemPhotoFile(input) {
    const file = input.files && input.files[0];
    input.value = '';
    if (!file) return;
    const index = Number(input.getAttribute('data-item-index'));
    const cat = currentMenuCat();
    const item = cat && cat.items[index];
    if (!item) return;
    const card = input.closest('.aitem');
    const info = card && $('[data-photo-info]', card);
    if (info) info.textContent = 'Сжимаем и обрабатываем фото…';
    try {
      const result = await compressImageFile(file);
      const freshCat = currentMenuCat();
      const freshItem = freshCat && freshCat.items[index];
      if (!freshItem) return;
      freshItem.image = result.dataUrl;
      markDirty();
      updateItemPhotoCard(index);
      toast('Фото прикреплено: ' + result.width + '×' + result.height + ', ~' + result.kb + ' КБ', 'ok');
    } catch (error) {
      if (info) info.textContent = photoInfoText(item);
      toast((error && error.message) || 'Не удалось загрузить фото', 'error');
    }
  }

  function renderMenuPanel() {
    const panel = els.panelMenu;
    if (!state.loaded) { panel.innerHTML = loadingMarkup(); return; }
    if (!state.content) { panel.innerHTML = errorMarkup(state.contentError); return; }
    const menu = state.content.menu;
    if (!state.menuCatId || !menu.some(function (c) { return c.id === state.menuCatId; })) {
      state.menuCatId = menu.length ? menu[0].id : null;
    }
    const cat = currentMenuCat();
    const catIndex = cat ? menu.indexOf(cat) : -1;

    const catList = menu.map(function (c) {
      return '<button type="button" class="cat-item' + (c.id === state.menuCatId ? ' is-active' : '') + '" data-cat-select="' + esc(c.id) + '">' +
        '<span class="cat-name">' + esc(c.title) + '</span><span class="cat-count">' + (Array.isArray(c.items) ? c.items.length : 0) + '</span></button>';
    }).join('');

    let editor = '';
    if (!cat) {
      editor = '<div class="empty-state"><strong>В меню пока нет категорий</strong>Добавьте первую категорию в панели слева, затем наполните её блюдами.</div>';
    } else {
      const items = Array.isArray(cat.items) ? cat.items : [];
      const itemsHtml = items.map(function (item, index) {
        return '<div class="aitem" data-item-index="' + index + '">' +
          '<div class="aitem-head"><span class="aitem-num">' + (index + 1) + '</span>' +
            '<div class="aitem-actions">' +
              '<button type="button" class="icon-btn" data-item-action="up" data-item-index="' + index + '" title="Поднять выше"' + (index === 0 ? ' disabled' : '') + '>↑</button>' +
              '<button type="button" class="icon-btn" data-item-action="down" data-item-index="' + index + '" title="Опустить ниже"' + (index === items.length - 1 ? ' disabled' : '') + '>↓</button>' +
              '<button type="button" class="icon-btn icon-btn-danger" data-item-action="delete" data-item-index="' + index + '" title="Удалить блюдо">✕</button>' +
            '</div>' +
          '</div>' +
          photoBlockHtml(item, index) +
          '<div class="aitem-grid">' +
            '<label class="afield"><span>Название блюда</span><input type="text" data-item-field="name" data-item-index="' + index + '" maxlength="120" value="' + esc(item.name || '') + '"></label>' +
            '<label class="afield"><span>Цена</span><input type="text" data-item-field="price" data-item-index="' + index + '" maxlength="60" value="' + esc(item.price || '') + '" placeholder="520 ₽"></label>' +
            '<label class="afield"><span>Выход / вес</span><input type="text" data-item-field="weight" data-item-index="' + index + '" maxlength="60" value="' + esc(item.weight || '') + '" placeholder="400 г"></label>' +
            '<label class="afield afield-desc"><span>Описание</span><textarea data-item-field="desc" data-item-index="' + index + '" rows="2" maxlength="500">' + esc(item.desc || '') + '</textarea></label>' +
          '</div>' +
        '</div>';
      }).join('');

      editor =
        '<div class="items-head">' +
          '<div class="items-head-row">' +
            '<label class="afield"><span>Название категории</span><input type="text" data-cat-title maxlength="80" value="' + esc(cat.title) + '"></label>' +
            '<button type="button" class="icon-btn" data-cat-action="up" title="Поднять категорию выше"' + (catIndex <= 0 ? ' disabled' : '') + '>↑</button>' +
            '<button type="button" class="icon-btn" data-cat-action="down" title="Опустить категорию ниже"' + (catIndex >= menu.length - 1 ? ' disabled' : '') + '>↓</button>' +
            '<button type="button" class="icon-btn icon-btn-danger" data-cat-action="delete" title="Удалить категорию">✕</button>' +
          '</div>' +
          '<p class="items-head-meta">Блюд в категории: ' + items.length + '. Название категории и порядок отображаются на сайте в таком же виде.</p>' +
        '</div>' +
        itemsHtml +
        (items.length ? '' : '<div class="empty-state" style="margin-bottom:10px"><strong>В категории пока нет блюд</strong>Нажмите «Добавить блюдо», чтобы создать первое.</div>') +
        '<button type="button" class="abtn abtn-ghost item-btn-add" data-item-action="add">+ Добавить блюдо</button>';
    }

    panel.innerHTML =
      '<div class="panel-head"><div><h2>Меню</h2><p>Категории, блюда, цены, описания и фото. Всего позиций: ' + menu.reduce(function (sum, c) { return sum + (Array.isArray(c.items) ? c.items.length : 0); }, 0) + '. Фото прикрепляются к позициям кнопкой «Загрузить файл» и попадают на карточки блюд после публикации.</p></div>' +
      '<button type="button" class="abtn abtn-primary abtn-sm" data-save-content>Сохранить и опубликовать</button></div>' +
      '<div class="menu-editor">' +
        '<aside class="cat-panel"><h3>Категории</h3><p class="cat-panel-sub">Выберите категорию для редактирования</p>' +
          '<div class="cat-list">' + (catList || '<p class="abar-empty">Категорий пока нет.</p>') + '</div>' +
          '<form class="cat-add" id="catAddForm"><input type="text" id="newCatTitle" maxlength="60" placeholder="Новая категория" aria-label="Название новой категории"><button class="abtn abtn-primary abtn-sm" type="submit" title="Добавить категорию">+</button></form>' +
        '</aside>' +
        '<div class="items-editor" id="itemsEditor">' + editor + '</div>' +
      '</div>';
  }

  async function handleCatAction(action) {
    const menu = state.content.menu;
    let idx = menu.findIndex(function (c) { return c.id === state.menuCatId; });
    if (idx < 0) return;
    if (action === 'up' && idx > 0) {
      const tmp = menu[idx - 1]; menu[idx - 1] = menu[idx]; menu[idx] = tmp;
      markDirty(); renderMenuPanel();
    } else if (action === 'down' && idx < menu.length - 1) {
      const tmp = menu[idx + 1]; menu[idx + 1] = menu[idx]; menu[idx] = tmp;
      markDirty(); renderMenuPanel();
    } else if (action === 'delete') {
      const cat = menu[idx];
      const ok = await askConfirm('Удалить категорию «' + cat.title + '» и все её блюда (' + cat.items.length + ')? Действие нельзя отменить после публикации.', 'Удалить категорию');
      if (!ok) return;
      idx = menu.findIndex(function (c) { return c.id === state.menuCatId; });
      if (idx < 0) return;
      menu.splice(idx, 1);
      state.menuCatId = menu.length ? menu[Math.min(idx, menu.length - 1)].id : null;
      markDirty(); renderMenuPanel();
    }
  }

  async function handleItemAction(action, index) {
    const cat = currentMenuCat();
    if (!cat) return;
    if (!Array.isArray(cat.items)) cat.items = [];
    if (action === 'add') {
      cat.items.push({ name: 'Новое блюдо', price: '', weight: '', desc: '' });
      markDirty(); renderMenuPanel();
      setTimeout(function () {
        const inputs = $$('[data-item-field="name"]', els.panelMenu);
        const last = inputs[inputs.length - 1];
        if (last) {
          last.focus();
          last.select();
          if (last.scrollIntoView) last.scrollIntoView({ block: 'center' });
        }
      }, 40);
    } else if (action === 'up' && index > 0) {
      const tmp = cat.items[index - 1]; cat.items[index - 1] = cat.items[index]; cat.items[index] = tmp;
      markDirty(); renderMenuPanel();
    } else if (action === 'down' && index < cat.items.length - 1) {
      const tmp = cat.items[index + 1]; cat.items[index + 1] = cat.items[index]; cat.items[index] = tmp;
      markDirty(); renderMenuPanel();
    } else if (action === 'clear-photo') {
      const item = cat.items[index];
      if (!item) return;
      item.image = '';
      markDirty();
      const card = els.panelMenu.querySelector('.aitem[data-item-index="' + index + '"]');
      if (card) {
        const urlInput = $('[data-item-field="image"]', card);
        if (urlInput) urlInput.value = '';
        updateItemPhotoUI(card, item);
      }
    } else if (action === 'delete') {
      const item = cat.items[index];
      if (!item) return;
      const ok = await askConfirm('Удалить блюдо «' + (item.name || 'без названия') + '» из категории «' + cat.title + '»?', 'Удалить блюдо');
      if (!ok) return;
      const freshCat = currentMenuCat();
      if (freshCat && freshCat.items[index]) {
        freshCat.items.splice(index, 1);
        markDirty(); renderMenuPanel();
      }
    }
  }

  async function handleAddCategory() {
    const input = $('#newCatTitle');
    if (!input) return;
    const title = input.value.trim();
    if (!title) {
      toast('Введите название новой категории', 'error');
      input.focus();
      return;
    }
    const id = 'c_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
    state.content.menu.push({ id: id, title: title, items: [] });
    state.menuCatId = id;
    markDirty();
    renderMenuPanel();
    setTimeout(function () {
      const titleInput = $('[data-cat-title]', els.panelMenu);
      if (titleInput) { titleInput.focus(); titleInput.select(); }
    }, 40);
  }

  // ================== Контент ==================
  function field(label, path, options) {
    const opts = options || {};
    const value = getPath(state.content, path);
    const val = value == null ? (opts.fallback || '') : value;
    const cls = 'afield' + (opts.wide ? ' afield-wide' : '');
    const hint = opts.hint ? '<span class="ahint">' + esc(opts.hint) + '</span>' : '';
    const attrs = 'data-path="' + esc(path) + '"';
    if (opts.textarea) {
      return '<label class="' + cls + '"><span>' + label + '</span><textarea ' + attrs + ' rows="' + (opts.rows || 2) + '"' + (opts.maxlength ? ' maxlength="' + opts.maxlength + '"' : '') + '>' + esc(val) + '</textarea>' + hint + '</label>';
    }
    if (opts.time) {
      return '<label class="' + cls + '"><span>' + label + '</span><input type="time" ' + attrs + ' value="' + esc(val) + '">' + hint + '</label>';
    }
    return '<label class="' + cls + '"><span>' + label + '</span><input type="' + (opts.type || 'text') + '" ' + attrs + ' value="' + esc(val) + '"' +
      (opts.maxlength ? ' maxlength="' + opts.maxlength + '"' : '') +
      (opts.placeholder ? ' placeholder="' + esc(opts.placeholder) + '"' : '') + '>' + hint + '</label>';
  }

  function galleryEditorHtml() {
    const items = (state.content && state.content.site.gallery) || [];
    if (!items.length) {
      return '<p class="abar-empty">Фотографий пока нет. Нажмите «Добавить фото», чтобы создать первую запись.</p>' +
        '<button type="button" class="abtn abtn-ghost abtn-sm gal-add" data-gallery-action="add">+ Добавить фото</button>';
    }
    return items.map(function (g, i) {
      return '<div class="gal-item">' +
        '<label class="afield"><span>Путь или URL фото ' + (i + 1) + '</span><input type="text" data-gallery-field="src" data-gallery-index="' + i + '" maxlength="500" value="' + esc(g.src || '') + '" placeholder="assets/img/gallery-1.webp"></label>' +
        '<label class="afield"><span>Подпись</span><input type="text" data-gallery-field="caption" data-gallery-index="' + i + '" maxlength="120" value="' + esc(g.caption || '') + '"></label>' +
        '<div class="gal-actions">' +
          '<button type="button" class="icon-btn" data-gallery-action="up" data-gallery-index="' + i + '" title="Выше"' + (i === 0 ? ' disabled' : '') + '>↑</button>' +
          '<button type="button" class="icon-btn" data-gallery-action="down" data-gallery-index="' + i + '" title="Ниже"' + (i === items.length - 1 ? ' disabled' : '') + '>↓</button>' +
          '<button type="button" class="icon-btn icon-btn-danger" data-gallery-action="delete" data-gallery-index="' + i + '" title="Удалить фото">✕</button>' +
        '</div>' +
      '</div>';
    }).join('') + '<button type="button" class="abtn abtn-ghost abtn-sm gal-add" data-gallery-action="add">+ Добавить фото</button>';
  }

  function renderGalleryEditor() {
    const holder = $('#galleryEditor');
    if (holder) holder.innerHTML = galleryEditorHtml();
  }

  function renderContentPanel() {
    const panel = els.panelContent;
    if (!state.loaded) { panel.innerHTML = loadingMarkup(); return; }
    if (!state.content) { panel.innerHTML = errorMarkup(state.contentError); return; }

    const features = (state.content.site.about && state.content.site.about.features) || [];
    let featuresHtml = '';
    for (let i = 0; i < 4; i += 1) {
      const title = features[i] && features[i].title ? features[i].title : '';
      const text = features[i] && features[i].text ? features[i].text : '';
      featuresHtml += '<div class="afeature"><div class="afeature-label">Преимущество ' + (i + 1) + '</div><div class="agrid">' +
        '<label class="afield"><span>Заголовок</span><input type="text" data-path="site.about.features.' + i + '.title" maxlength="60" value="' + esc(title) + '"></label>' +
        '<label class="afield"><span>Текст</span><textarea data-path="site.about.features.' + i + '.text" rows="2" maxlength="200">' + esc(text) + '</textarea></label>' +
        '</div></div>';
    }

    const schedule = state.content.site.schedule || [];
    const scheduleHtml = schedule.map(function (row, i) {
      return '<div class="agrid agrid-3" style="margin-bottom:12px">' +
        field('Подпись', 'site.schedule.' + i + '.label', { maxlength: 30 }) +
        field('Открытие', 'site.schedule.' + i + '.open', { time: true }) +
        field('Закрытие', 'site.schedule.' + i + '.close', { time: true }) +
        '</div>';
    }).join('');

    const saveBtn = '<button type="button" class="abtn abtn-primary abtn-sm" data-save-content>Сохранить и опубликовать</button>';

    panel.innerHTML =
      '<div class="panel-head"><div><h2>Контент</h2><p>Тексты главной страницы, контакты, график и галерея. После сохранения изменения сразу появятся на сайте.</p></div>' + saveBtn + '</div>' +
      '<div class="acard"><h3>Объявление над шапкой</h3><p class="acard-sub">Короткая строка в самом верху сайта: акции, праздничный график или важное объявление. Оставьте поле пустым, чтобы скрыть полосу.</p>' +
        '<div class="agrid">' + field('Текст объявления', 'site.announcement', { textarea: true, rows: 2, wide: true, maxlength: 260 }) + '</div></div>' +

      '<div class="acard"><h3>Главный экран</h3><p class="acard-sub">Первое, что видит гость. Название кафе также выводится в шапке, подвале и на странице входа.</p>' +
        '<div class="agrid">' +
          field('Название кафе', 'site.brand', { maxlength: 60 }) +
          field('Надпись над заголовком', 'site.hero.eyebrow', { maxlength: 80 }) +
          field('Заголовок (H1)', 'site.hero.title', { maxlength: 60 }) +
          field('Подзаголовок', 'site.hero.subtitle', { maxlength: 100 }) +
          field('Текст под заголовком', 'site.hero.text', { textarea: true, rows: 4, wide: true, maxlength: 500 }) +
          field('Путь к главному фото', 'site.hero.image', { maxlength: 300, hint: 'Например: assets/img/hero.webp или https://…' }) +
          field('Подпись к главному фото', 'site.hero.imageCaption', { maxlength: 120 }) +
        '</div></div>' +

      '<div class="acard"><h3>О кафе</h3><p class="acard-sub">Блок с рассказом о кафе и четырьмя преимуществами.</p>' +
        '<div class="agrid">' +
          field('Надпись над заголовком', 'site.about.eyebrow', { maxlength: 40 }) +
          field('Заголовок раздела', 'site.about.title', { maxlength: 100 }) +
          field('Текст о кафе', 'site.about.text', { textarea: true, rows: 4, wide: true, maxlength: 900 }) +
          field('Путь к фото о кафе', 'site.about.image', { maxlength: 300 }) +
        '</div>' +
        '<div style="margin-top:14px">' + featuresHtml + '</div></div>' +

      '<div class="acard"><h3>Акции, банкеты и доставка</h3><p class="acard-sub">Красная карточка акции, карточка банкетов и строка доставки.</p>' +
        '<div class="agrid">' +
          field('Заголовок акции', 'site.promo.title', { maxlength: 100 }) +
          field('Ссылка на правила', 'site.promo.rulesLink', { maxlength: 300 }) +
          field('Текст акции', 'site.promo.text', { textarea: true, rows: 3, wide: true, maxlength: 500 }) +
          field('Заголовок банкетов', 'site.promo.banquetTitle', { maxlength: 100 }) +
          field('Ссылка на альбом меню', 'site.contacts.vkAlbum', { maxlength: 300, hint: 'Используется в кнопках «Полное меню в альбоме ВКонтакте»' }) +
          field('Текст о банкетах', 'site.promo.banquetText', { textarea: true, rows: 3, wide: true, maxlength: 600 }) +
          field('Строка доставки', 'site.delivery', { textarea: true, rows: 2, wide: true, maxlength: 300 }) +
        '</div></div>' +

      '<div class="acard"><h3>Контакты и ссылки</h3><p class="acard-sub">Телефон, адрес, социальные сети и карта. Телефон используется во всех кнопках «Позвонить».</p>' +
        '<div class="agrid">' +
          field('Телефон (как показывать)', 'site.contacts.phone', { maxlength: 40 }) +
          field('Телефон для ссылки tel:', 'site.contacts.phoneHref', { maxlength: 30, hint: 'Только цифры и плюс, например +79090582353' }) +
          field('Адрес', 'site.contacts.address', { maxlength: 120 }) +
          field('Ориентир', 'site.contacts.landmark', { maxlength: 80 }) +
          field('Ссылка на ВКонтакте', 'site.contacts.vk', { maxlength: 300 }) +
          field('Подпись ссылки ВК', 'site.contacts.vkLabel', { maxlength: 80 }) +
          field('Рейтинг на Яндекс Картах', 'site.contacts.rating', { maxlength: 10 }) +
          field('Подписчиков ВКонтакте', 'site.contacts.subscribers', { maxlength: 20 }) +
          field('Ссылка «Открыть на Яндекс Картах»', 'site.contacts.mapLink', { maxlength: 500, wide: true }) +
          field('Ссылка для встроенной карты (iframe)', 'site.contacts.mapEmbed', { textarea: true, rows: 2, wide: true, maxlength: 700, hint: 'Оставьте пустым, чтобы скрыть карту. Нужен только адрес https://… для iframe.' }) +
        '</div></div>' +

      '<div class="acard"><h3>График работы</h3><p class="acard-sub">Статус «Открыто / Закрыто» на сайте считается автоматически по времени Глазова (UTC+4).</p>' +
        scheduleHtml +
        '<div class="agrid">' + field('Примечание к графику', 'site.scheduleNote', { textarea: true, rows: 2, wide: true, maxlength: 300 }) +
        field('Примечание к меню', 'site.menuNote', { textarea: true, rows: 2, wide: true, maxlength: 300 }) + '</div></div>' +

      '<div class="acard"><h3>Галерея</h3><p class="acard-sub">Фото из сообщества ВКонтакте и подписи к ним. Можно указать локальный путь или прямую ссылку https://.</p>' +
        '<div id="galleryEditor">' + galleryEditorHtml() + '</div></div>';
    renderGalleryEditor();
  }

  async function handleGalleryAction(action, index) {
    if (!state.content || !state.content.site) return;
    if (!Array.isArray(state.content.site.gallery)) state.content.site.gallery = [];
    const gallery = state.content.site.gallery;
    if (action === 'add') {
      gallery.push({ src: '', caption: '' });
      markDirty(); renderGalleryEditor();
      setTimeout(function () {
        const inputs = $$('[data-gallery-field="src"]', els.panelContent);
        const last = inputs[inputs.length - 1];
        if (last) last.focus();
      }, 30);
    } else if (action === 'up' && index > 0) {
      const tmp = gallery[index - 1]; gallery[index - 1] = gallery[index]; gallery[index] = tmp;
      markDirty(); renderGalleryEditor();
    } else if (action === 'down' && index < gallery.length - 1) {
      const tmp = gallery[index + 1]; gallery[index + 1] = gallery[index]; gallery[index] = tmp;
      markDirty(); renderGalleryEditor();
    } else if (action === 'delete') {
      const ok = await askConfirm('Удалить фото №' + (index + 1) + ' из галереи? Изменение попадёт на сайт после публикации.', 'Удалить фото');
      if (!ok) return;
      const fresh = state.content.site.gallery;
      if (fresh && fresh[index]) {
        fresh.splice(index, 1);
        markDirty(); renderGalleryEditor();
      }
    }
  }

  // ================== Опрос ==================
  function renderSurveyPanel() {
    const panel = els.panelSurvey;
    if (!state.loaded) { panel.innerHTML = loadingMarkup(); return; }
    if (!state.content) { panel.innerHTML = errorMarkup(state.contentError); return; }
    const survey = state.content.survey || {};
    panel.innerHTML =
      '<div class="panel-head"><div><h2>Опрос</h2><p>Тексты блока обратной связи на сайте. Вопрос и варианты ответов показываются в форме и на карточке результатов.</p></div>' +
      '<button type="button" class="abtn abtn-primary abtn-sm" data-save-content>Сохранить и опубликовать</button></div>' +
      '<div class="acard"><h3>Тексты опроса</h3>' +
        '<div class="agrid">' +
          field('Заголовок раздела', 'survey.title', { maxlength: 100, wide: true }) +
          field('Вступительный текст', 'survey.text', { textarea: true, rows: 3, maxlength: 500, wide: true }) +
          field('Вопрос', 'survey.question', { maxlength: 140, wide: true }) +
        '</div>' +
      '</div>' +
      '<div class="acard"><h3>Варианты ответа и потребности</h3><p class="acard-sub">Эти варианты зашиты в код сайта, чтобы статистика не ломалась при изменении формулировок. Ниже — текущие списки.</p>' +
        '<p class="afield" style="margin-bottom:8px"><span>Ответы на вопрос «Интересен ли вам сайт?»</span></p>' +
        '<div class="amsg-needs" style="margin-bottom:16px">' + ANSWERS.map(function (a) { return '<span class="atag">' + esc(a.label) + '</span>'; }).join('') + '</div>' +
        '<p class="afield" style="margin-bottom:8px"><span>Что можно отметить в блоке «Что вам было бы полезно на сайте?»</span></p>' +
        '<div class="amsg-needs">' + NEEDS.map(function (n) { return '<span class="atag">' + esc(n.label) + '</span>'; }).join('') + '</div>' +
      '</div>';
  }

  // ================== Настройки ==================
  function renderSettingsPanel() {
    const panel = els.panelSettings;
    if (!state.loaded) { panel.innerHTML = loadingMarkup(); return; }

    let chatCards = '';
    if (!state.chat) {
      chatCards = '<div class="acard acard-warn"><h3>Нет связи с хранилищем сообщений</h3><p>' + esc(state.chatError || 'Хранилище недоступно.') + '</p>' +
        '<button type="button" class="abtn abtn-ghost abtn-sm" data-action="reload">Повторить загрузку</button></div>';
    } else {
      chatCards =
        '<div class="acard"><h3>Приём сообщений и опрос</h3><p class="acard-sub">Можно временно отключить форму или опрос — статистика и уже оставленные сообщения сохранятся.</p>' +
          '<label class="check-row"><input type="checkbox" data-setting-toggle="chatOpen"' + (state.chat.settings.chatOpen !== false ? ' checked' : '') + '>' +
          '<span><strong>Приём сообщений открыт</strong><small>Если выключить, форма на сайте скроется, а гости увидят сообщение о временной паузе.</small></span></label>' +
          '<label class="check-row"><input type="checkbox" data-setting-toggle="pollOpen"' + (state.chat.settings.pollOpen !== false ? ' checked' : '') + '>' +
          '<span><strong>Опрос открыт</strong><small>Если выключить, поля опроса исчезнут из формы, а сообщения можно будет оставлять без ответов на вопросы.</small></span></label>' +
        '</div>' +
        '<div class="acard"><h3>Смена пароля администратора</h3><p class="acard-sub">Пароль хранится в виде SHA-256 хеша. Используйте надёжный пароль: панель клиентская, и хеш доступен в исходном коде страницы.</p>' +
          '<form id="passForm" class="pw-form" novalidate autocomplete="off">' +
            '<label class="afield"><span>Текущий пароль</span><input type="password" name="current" autocomplete="current-password" required></label>' +
            '<label class="afield"><span>Новый пароль</span><input type="password" name="next" autocomplete="new-password" minlength="6" required></label>' +
            '<label class="afield"><span>Повторите новый</span><input type="password" name="repeat" autocomplete="new-password" minlength="6" required></label>' +
            '<button type="submit" class="abtn abtn-primary">Сменить пароль</button>' +
          '</form>' +
          '<p class="form-msg" id="passMsg" role="status"></p>' +
        '</div>';
    }

    panel.innerHTML =
      '<div class="panel-head"><div><h2>Настройки</h2><p>Приём сообщений, пароль администратора, резервная копия и краткая справка о хранении данных.</p></div></div>' +
      chatCards +
      '<div class="acard"><h3>Резервная копия</h3><p class="acard-sub">Скачайте JSON с контентом, меню, настройками и всеми сообщениями (включая контакты гостей). В копию попадёт текущий черновик контента, если он ещё не опубликован. Файл можно сохранить как резервную копию или основу для переноса на другой хостинг.</p>' +
        '<div class="export-row"><button type="button" class="abtn abtn-ghost" data-export="backup">Скачать резервную копию</button>' +
        '<span class="ahint">Данные содержат персональные контакты гостей — храните файл аккуратно.</span></div>' +
      '</div>' +
      '<div class="acard acard-warn"><h3>Как это работает и что важно знать</h3><ul>' +
        '<li><strong>Хранилище:</strong> textdb.online, случайный ключ <code>' + esc(String(CONFIG.remoteKey || '').slice(0, 12)) + '…</code>. Запись публичная: любой, кто знает ключ (он есть в коде сайта), может прочитать данные.</li>' +
        '<li><strong>Срок жизни:</strong> сервис бесплатный и может удалить записи, к которым не обращались 30 дней. Пока сайт открывают, запись продлевается. Регулярно делайте резервную копию.</li>' +
        '<li><strong>Пароль:</strong> проверяется в браузере, поэтому это защита от случайных посетителей, а не полноценная авторизация. Для боевого сайта нужен собственный бэкенд с серверной проверкой прав.</li>' +
        '<li><strong>Контакты гостей:</strong> поле «Контакт для ответа» не показывается в публичной ленте, но хранится в той же публичной записи — не стоит указывать там что-то кроме телефона или ника.</li>' +
        '<li><strong>Лимит:</strong> одна запись чата — до ' + Math.round(S.MAX_CHAT_CHARS / 1000) + ' тысяч символов; самые старые обработанные сообщения могут автоматически вытесняться.</li>' +
      '</ul></div>';
  }

  async function toggleChatSetting(key, checked, input) {
    if (!state.chat || (key !== 'chatOpen' && key !== 'pollOpen')) {
      if (input) input.checked = !checked;
      return;
    }
    if (state.chatBusy) {
      if (input) input.checked = !checked;
      return;
    }
    if (input) input.disabled = true;
    const updated = await mutateChatUI(function (draft) {
      draft.settings[key] = checked;
    }, function (after) {
      return after.settings[key] === checked;
    }, checked ? 'Настройка включена' : 'Настройка выключена');
    if (input) {
      input.disabled = false;
      if (!updated) input.checked = !checked;
    }
  }

  async function handlePassForm(form) {
    const msgEl = $('#passMsg');
    const setMsg = function (text, kind) {
      if (!msgEl) return;
      msgEl.textContent = text;
      msgEl.className = 'form-msg' + (kind ? ' is-' + kind : '');
    };
    const current = form.elements.current.value;
    const next = form.elements.next.value;
    const repeat = form.elements.repeat.value;
    if (!current || !next || !repeat) { setMsg('Заполните все три поля.', 'error'); return; }
    if (next.length < 6) { setMsg('Новый пароль должен быть не короче 6 символов.', 'error'); return; }
    if (next !== repeat) { setMsg('Новые пароли не совпадают.', 'error'); return; }
    if (!state.chat) { setMsg('Нет связи с хранилищем сообщений.', 'error'); return; }
    if (!window.crypto || !window.crypto.subtle) { setMsg('Смена пароля доступна только по HTTPS или на localhost.', 'error'); return; }

    const currentHash = state.chat.settings.passHash || String(CONFIG.adminPassHash || '').toLowerCase();
    let currentEntered = '';
    try { currentEntered = await sha256(current); } catch (error) { currentEntered = ''; }
    if (currentEntered !== currentHash) { setMsg('Текущий пароль указан неверно.', 'error'); return; }
    let newHash = '';
    try { newHash = await sha256(next); } catch (error) { newHash = ''; }
    if (!newHash) { setMsg('Не удалось вычислить хеш пароля.', 'error'); return; }
    if (newHash === currentHash) { setMsg('Новый пароль совпадает с текущим.', 'error'); return; }

    const btn = form.querySelector('button[type="submit"]');
    if (btn) btn.disabled = true;
    setMsg('Сохраняем новый пароль…', '');
    const updated = await mutateChatUI(function (draft) {
      draft.settings.passHash = newHash;
    }, function (after) {
      return after.settings.passHash === newHash;
    });
    if (btn) btn.disabled = false;
    if (updated) {
      form.reset();
      setMsg('Пароль изменён. При следующем входе используйте новый пароль.', 'ok');
      toast('Пароль изменён', 'ok');
      // Обновляем подсказку в карточке не требуется; состояние чата уже новое.
    } else {
      setMsg('Не удалось сменить пароль. Попробуйте ещё раз.', 'error');
    }
  }

  function exportBackup() {
    if (!state.content) {
      toast('Нет данных для экспорта', 'error');
      return;
    }
    const now = new Date();
    const payload = {
      exportedAt: now.toISOString(),
      service: 'Пристань Мимино — сайт и админ-панель',
      notice: 'Резервная копия: content — контент и меню (текущий черновик, если он не опубликован), chat — сообщения и настройки.',
      content: state.dirty || !state.savedContent ? state.content : state.savedContent,
      chat: state.chat || null
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const stamp = now.getFullYear() + '-' + String(now.getMonth() + 1).padStart(2, '0') + '-' + String(now.getDate()).padStart(2, '0');
    a.href = url;
    a.download = 'pristan-mimino-backup-' + stamp + '.json';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 4000);
    toast('Резервная копия скачана', 'ok');
  }

  // ================== Сохранение контента ==================
  async function saveContent() {
    if (state.saving) return;
    if (!state.content) {
      toast('Контент не загружен — обновите данные.', 'error');
      return;
    }
    const invalid = S.validateContent(state.content);
    if (invalid) {
      toast(invalid, 'error');
      return;
    }
    state.saving = true;
    updateSaveUI();
    try {
      const meta = await S.publishContent(state.content);
      state.savedContent = clone(state.content);
      state.contentSource = 'remote';
      state.contentMeta = meta || {};
      state.contentError = null;
      state.dirty = false;
      toast('Опубликовано! Изменения уже видны на сайте.', 'ok');
    } catch (error) {
      toast('Не удалось опубликовать: ' + ((error && error.message) || 'ошибка соединения'), 'error');
    } finally {
      state.saving = false;
      updateSaveUI();
    }
  }

  async function discardChanges() {
    if (!state.savedContent) return;
    const ok = await askConfirm('Отменить все несохранённые изменения контента, меню и опроса?', 'Сбросить изменения');
    if (!ok) return;
    state.content = clone(state.savedContent);
    state.dirty = false;
    updateSaveUI();
    renderTab();
    toast('Несохранённые изменения отменены');
  }

  // ================== Обработчики ==================
  function onContentClick(event) {
    const target = event.target;
    if (!(target instanceof Element)) return;

    const saveBtn = target.closest('[data-save-content]');
    if (saveBtn) { saveContent(); return; }

    const reloadBtn = target.closest('[data-action="reload"]');
    if (reloadBtn) { reloadAll(); return; }

    const gotoTab = target.closest('[data-goto-tab]');
    if (gotoTab) { switchTab(gotoTab.getAttribute('data-goto-tab')); return; }

    const exportBtn = target.closest('[data-export]');
    if (exportBtn) { exportBackup(); return; }

    if (target.closest('[data-msg-toolbar="refresh"]')) { refreshMessages(false); return; }

    const filterBtn = target.closest('[data-msg-filter]');
    if (filterBtn) { state.msgFilter = filterBtn.getAttribute('data-msg-filter') || 'all'; renderMessagesPanel(); return; }

    const msgAction = target.closest('[data-msg-action]');
    if (msgAction) { handleMsgAction(msgAction.getAttribute('data-msg-action'), msgAction); return; }

    const catSelect = target.closest('[data-cat-select]');
    if (catSelect) { state.menuCatId = catSelect.getAttribute('data-cat-select'); renderMenuPanel(); return; }

    const catAction = target.closest('[data-cat-action]');
    if (catAction) { handleCatAction(catAction.getAttribute('data-cat-action')); return; }

    const itemAction = target.closest('[data-item-action]');
    if (itemAction) { handleItemAction(itemAction.getAttribute('data-item-action'), Number(itemAction.getAttribute('data-item-index'))); return; }

    const galleryAction = target.closest('[data-gallery-action]');
    if (galleryAction) { handleGalleryAction(galleryAction.getAttribute('data-gallery-action'), Number(galleryAction.getAttribute('data-gallery-index'))); return; }
  }

  function onContentInput(event) {
    const target = event.target;
    if (!(target instanceof Element)) return;

    if (target.id === 'msgSearchInput') {
      state.msgSearch = target.value || '';
      renderMsgList();
      return;
    }
    if (target.hasAttribute('data-path')) {
      if (!state.content) return;
      setPath(state.content, target.getAttribute('data-path'), target.value);
      markDirty();
      return;
    }
    if (target.hasAttribute('data-cat-title')) {
      const cat = currentMenuCat();
      if (cat) {
        cat.title = target.value;
        $$('.cat-item', els.panelMenu).forEach(function (el) {
          if (el.getAttribute('data-cat-select') === state.menuCatId) {
            const nameEl = $('.cat-name', el);
            if (nameEl) nameEl.textContent = target.value || 'Без названия';
          }
        });
        markDirty();
      }
      return;
    }
    if (target.hasAttribute('data-item-field')) {
      const cat = currentMenuCat();
      const index = Number(target.getAttribute('data-item-index'));
      const fieldName = target.getAttribute('data-item-field');
      if (cat && cat.items[index] && ['name', 'price', 'weight', 'desc', 'image'].indexOf(fieldName) >= 0) {
        cat.items[index][fieldName] = fieldName === 'image' ? target.value.trim() : target.value;
        markDirty();
        if (fieldName === 'image') updateItemPhotoCard(index);
      }
      return;
    }
    if (target.hasAttribute('data-gallery-field')) {
      if (!state.content) return;
      const gallery = state.content.site.gallery;
      const index = Number(target.getAttribute('data-gallery-index'));
      const fieldName = target.getAttribute('data-gallery-field');
      if (gallery && gallery[index] && (fieldName === 'src' || fieldName === 'caption')) {
        gallery[index][fieldName] = target.value;
        markDirty();
      }
    }
  }

  function onContentChange(event) {
    const target = event.target;
    if (!(target instanceof Element)) return;
    if (target.matches && target.matches('[data-item-photo-input]')) {
      handleItemPhotoFile(target);
      return;
    }
    if (target.matches && target.matches('[data-setting-toggle]')) {
      toggleChatSetting(target.getAttribute('data-setting-toggle'), target.checked, target);
    }
  }

  function onContentSubmit(event) {
    const form = event.target;
    if (!(form instanceof HTMLFormElement)) return;
    if (form.id === 'catAddForm') {
      event.preventDefault();
      handleAddCategory();
    } else if (form.id === 'passForm') {
      event.preventDefault();
      handlePassForm(form);
    }
  }

  function bindEvents() {
    els.loginForm.addEventListener('submit', handleLoginSubmit);
    els.loginToggle.addEventListener('click', function () {
      const show = els.loginPass.type === 'password';
      els.loginPass.type = show ? 'text' : 'password';
      els.loginToggle.textContent = show ? 'Скрыть' : 'Показать';
      els.loginToggle.setAttribute('aria-label', show ? 'Скрыть пароль' : 'Показать пароль');
      els.loginPass.focus();
    });

    els.logoutBtn.addEventListener('click', logout);
    els.sideNav.addEventListener('click', function (event) {
      const btn = event.target.closest('[data-tab]');
      if (btn) switchTab(btn.getAttribute('data-tab'));
    });
    els.sideToggle.addEventListener('click', function () {
      els.adminView.classList.toggle('sidebar-open');
    });
    els.sideBackdrop.addEventListener('click', function () {
      els.adminView.classList.remove('sidebar-open');
    });
    els.reloadBtn.addEventListener('click', reloadAll);
    els.saveContentBtn.addEventListener('click', saveContent);
    els.discardBtn.addEventListener('click', discardChanges);

    els.adminContent.addEventListener('click', onContentClick);
    els.adminContent.addEventListener('input', onContentInput);
    els.adminContent.addEventListener('change', onContentChange);
    els.adminContent.addEventListener('submit', onContentSubmit);
    els.adminContent.addEventListener('error', function (event) {
      const img = event.target;
      if (img && img.tagName === 'IMG' && img.closest && img.closest('[data-photo-preview]')) {
        img.closest('[data-photo-preview]').innerHTML = '<span>Не удалось загрузить</span>';
      }
    }, true);

    els.confirmOk.addEventListener('click', function () { closeConfirm(true); });
    els.confirmCancel.addEventListener('click', function () { closeConfirm(false); });
    els.confirmDialog.addEventListener('cancel', function (event) {
      event.preventDefault();
      closeConfirm(false);
    });
    els.confirmDialog.addEventListener('click', function (event) {
      if (event.target === els.confirmDialog) closeConfirm(false);
    });

    window.addEventListener('beforeunload', function (event) {
      if (state.dirty) {
        event.preventDefault();
        event.returnValue = '';
      }
    });

    setInterval(async function () {
      if (els.adminView.hidden || document.visibilityState !== 'visible' || state.chatBusy) return;
      if (state.tab !== 'messages' && state.tab !== 'overview') return;
      try {
        const loaded = await S.loadChat();
        state.chat = loaded.chat;
        state.chatError = null;
        updateSaveUI();
        if (state.tab === 'overview') {
          renderOverview();
        } else if (state.tab === 'messages') {
          const openBox = els.adminContent.querySelector('.amsg-reply-box:not([hidden])');
          const active = document.activeElement;
          const inReply = active && active.closest && active.closest('.amsg-reply-box');
          if (!openBox && !inReply && !(active && active.id === 'msgSearchInput')) renderMessagesPanel();
        }
      } catch (error) { /* тихо игнорируем фоновое обновление */ }
    }, 15000);
  }

  function init() {
    els.loginView = $('#loginView');
    els.loginForm = $('#loginForm');
    els.loginPass = $('#loginPass');
    els.loginToggle = $('#loginToggle');
    els.loginError = $('#loginError');
    els.loginSubmit = $('#loginSubmit');
    els.adminView = $('#adminView');
    els.sidebar = $('#sidebar');
    els.sideBackdrop = $('#sideBackdrop');
    els.sideNav = $('#sideNav');
    els.sideToggle = $('#sideToggle');
    els.logoutBtn = $('#logoutBtn');
    els.badgeMessages = $('#badgeMessages');
    els.tabTitle = $('#tabTitle');
    els.saveState = $('#saveState');
    els.reloadBtn = $('#reloadBtn');
    els.adminContent = $('#adminContent');
    els.panelOverview = $('#panel-overview');
    els.panelMessages = $('#panel-messages');
    els.panelMenu = $('#panel-menu');
    els.panelContent = $('#panel-content');
    els.panelSurvey = $('#panel-survey');
    els.panelSettings = $('#panel-settings');
    els.saveBar = $('#saveBar');
    els.saveBarText = $('#saveBarText');
    els.saveContentBtn = $('#saveContentBtn');
    els.discardBtn = $('#discardBtn');
    els.atoast = $('#atoast');
    els.confirmDialog = $('#confirmDialog');
    els.confirmText = $('#confirmText');
    els.confirmOk = $('#confirmOk');
    els.confirmCancel = $('#confirmCancel');

    bindEvents();

    let logged = false;
    try { logged = sessionStorage.getItem('pm_admin_session') === '1'; } catch (error) { logged = false; }
    if (logged) {
      els.loginView.hidden = true;
      els.adminView.hidden = false;
      updateSaveUI();
      state.tab = 'overview';
      switchTab('overview');
      loadAll();
    } else {
      showLogin();
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
