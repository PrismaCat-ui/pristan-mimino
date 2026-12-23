(function () {
  'use strict';

  const S = window.PMStore;
  if (!S) return;

  const $ = function (sel, root) { return (root || document).querySelector(sel); };
  const $$ = function (sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); };

  function esc(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function safeHttpUrl(value, fallback) {
    const text = String(value == null ? '' : value).trim();
    if (!text) return fallback || '#';
    try {
      const url = new URL(text, location.href);
      if (url.protocol === 'http:' || url.protocol === 'https:') return url.href;
    } catch (error) { /* ignore */ }
    return fallback || '#';
  }

  function safeImageUrl(value, fallback) {
    const text = String(value == null ? '' : value).trim();
    const fb = fallback || '';
    if (!text) return fb;
    if (/^https?:\/\//i.test(text)) {
      try {
        const url = new URL(text);
        if (url.protocol === 'http:' || url.protocol === 'https:') return url.href;
      } catch (error) { return fb; }
      return fb;
    }
    if (/^data:image\/(png|jpe?g|webp|gif);base64,[a-z0-9+/=\s]+$/i.test(text)) return text;
    if (/^(assets|data)\/[^?#]+$/.test(text) && text.indexOf('..') < 0) return text;
    return fb;
  }

  function normalizePhoneHref(value, fallback) {
    const digits = String(value == null ? '' : value).replace(/[^\d+]/g, '');
    if (digits.replace(/\D/g, '').length >= 10) return 'tel:' + digits;
    return fallback || 'tel:+79090582353';
  }

  function plural(n, one, few, many) {
    const abs = Math.abs(n) % 100;
    const last = abs % 10;
    if (abs > 10 && abs < 20) return many;
    if (last > 1 && last < 5) return few;
    if (last === 1) return one;
    return many;
  }

  function normalizeText(value) {
    return String(value || '').toLowerCase().replace(/ё/g, 'е');
  }

  const answerLabel = function (id) {
    const item = S.answers.find(function (a) { return a.id === id; });
    return item ? item.label : '';
  };
  const needLabel = function (id) {
    const item = S.needs.find(function (n) { return n.id === id; });
    return item ? item.label : '';
  };

  const state = {
    content: null,
    source: null,
    activeCat: null,
    search: '',
    chat: null,
    chatError: null,
    chatLoaded: false,
    chatLoading: false,
    sending: false
  };

  const els = {};

  function cacheEls() {
    els.header = $('#siteHeader');
    els.nav = $('#siteNav');
    els.burger = $('#burger');
    els.announceBar = $('#announceBar');
    els.menuChips = $('#menuChips');
    els.menuGrid = $('#menuGrid');
    els.menuResult = $('#menuResult');
    els.menuSearch = $('#menuSearch');
    els.galleryGrid = $('#galleryGrid');
    els.lightbox = $('#lightbox');
    els.lightboxImg = $('#lightboxImg');
    els.lightboxCaption = $('#lightboxCaption');
    els.lightboxClose = $('#lightboxClose');
    els.pollBars = $('#pollBars');
    els.pollTotal = $('#pollTotal');
    els.needsBars = $('#needsBars');
    els.needsTotal = $('#needsTotal');
    els.feed = $('#feed');
    els.feedCount = $('#feedCount');
    els.feedRefresh = $('#feedRefresh');
    els.chatForm = $('#chatForm');
    els.chatFormStatus = $('#chatFormStatus');
    els.chatClosed = $('#chatClosed');
    els.chatSubmit = $('#chatSubmit');
    els.chatText = $('#chatText');
    els.chatCount = $('#chatCount');
    els.pollFieldset = $('#pollFieldset');
    els.needsFieldset = $('#needsFieldset');
    els.answerOptions = $('#answerOptions');
    els.needOptions = $('#needOptions');
    els.toast = $('#toast');
    els.scheduleTable = $('#scheduleTable');
    els.mapFrame = $('#mapFrame');
    els.mapWrap = $('.map-wrap');
  }

  // ================== Тост ==================
  let toastTimer = null;
  function showToast(text, isError) {
    if (!els.toast) return;
    els.toast.textContent = text;
    els.toast.classList.toggle('is-error', !!isError);
    els.toast.classList.add('is-visible');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { els.toast.classList.remove('is-visible'); }, 3600);
  }

  // ================== Дата и график ==================
  function formatDate(iso) {
    const date = new Date(iso);
    if (isNaN(date.getTime())) return '';
    const now = new Date();
    const same = function (a, b) { return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate(); };
    const time = date.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
    if (same(date, now)) return 'сегодня, ' + time;
    const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
    if (same(date, yesterday)) return 'вчера, ' + time;
    const opts = { day: 'numeric', month: 'short' };
    if (date.getFullYear() !== now.getFullYear()) opts.year = 'numeric';
    return date.toLocaleDateString('ru-RU', opts) + ', ' + time;
  }

  function getGlazovNow() {
    try {
      const parts = new Intl.DateTimeFormat('en-GB', {
        timeZone: 'Europe/Samara', weekday: 'short', hour: '2-digit', minute: '2-digit', hour12: false
      }).formatToParts(new Date());
      const get = function (type) {
        const found = parts.find(function (p) { return p.type === type; });
        return found ? found.value : '';
      };
      const map = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
      let day = map[get('weekday')];
      if (day === undefined) day = new Date().getDay();
      let hour = parseInt(get('hour'), 10);
      if (isNaN(hour)) hour = new Date().getHours();
      if (hour === 24) hour = 0;
      let minute = parseInt(get('minute'), 10);
      if (isNaN(minute)) minute = 0;
      return { day: day, minutes: hour * 60 + minute };
    } catch (error) {
      const now = new Date();
      return { day: now.getDay(), minutes: now.getHours() * 60 + now.getMinutes() };
    }
  }

  function toMinutes(value) {
    const match = /^(\d{1,2}):(\d{2})$/.exec(String(value || '').trim());
    if (!match) return null;
    const h = parseInt(match[1], 10);
    const m = parseInt(match[2], 10);
    if (h > 23 || m > 59) return null;
    return h * 60 + m;
  }

  function scheduleRow(site, day) {
    const rows = Array.isArray(site.schedule) ? site.schedule : [];
    return rows.find(function (row) { return row && Array.isArray(row.days) && row.days.indexOf(day) >= 0; }) || null;
  }

  function computeOpenState() {
    const site = state.content && state.content.site;
    if (!site) return { status: 'unknown', pill: 'График уточняется', fact: 'уточняйте по телефону', todayText: 'по графику' };
    const now = getGlazovNow();
    const today = scheduleRow(site, now.day);
    const open = today ? toMinutes(today.open) : null;
    const close = today ? toMinutes(today.close) : null;
    if (open === null || close === null) {
      return { status: 'unknown', pill: 'График уточняется', fact: 'уточняйте по телефону', todayText: 'по графику' };
    }
    const todayText = today.open + ' — ' + today.close;
    if (now.minutes >= open && now.minutes < close) {
      return { status: 'open', pill: 'Открыто до ' + today.close, fact: 'работаем до ' + today.close, todayText: todayText };
    }
    if (now.minutes < open) {
      return { status: 'closed', pill: 'Закрыто · откроемся в ' + today.open, fact: 'откроемся в ' + today.open, todayText: todayText };
    }
    for (let i = 1; i <= 7; i += 1) {
      const row = scheduleRow(site, (now.day + i) % 7);
      if (row && toMinutes(row.open) !== null) {
        const word = i === 1 ? 'завтра' : '';
        return {
          status: 'closed',
          pill: 'Закрыто · откроемся ' + (word ? word + ' в ' : 'в ') + row.open,
          fact: word ? 'завтра с ' + row.open : 'откроемся в ' + row.open,
          todayText: todayText
        };
      }
    }
    return { status: 'closed', pill: 'Закрыто', fact: 'уточняйте график по телефону', todayText: todayText };
  }

  function updateOpenStatus() {
    if (!state.content) return;
    const info = computeOpenState();
    $$('[data-open-status]').forEach(function (el) {
      el.classList.remove('is-open', 'is-closed', 'is-unknown');
      el.classList.add('is-' + info.status);
      const text = $('.status-text', el);
      if (text) text.textContent = info.pill;
    });
    const factStatus = $('[data-open-status-text]');
    if (factStatus) factStatus.textContent = info.fact;
    const factToday = $('[data-fact-today]');
    if (factToday) factToday.textContent = info.todayText;
    $$('#scheduleTable tr').forEach(function (row) {
      row.classList.toggle('is-today', Number(row.getAttribute('data-day')) === getGlazovNow().day);
    });
  }

  function renderSchedule(site) {
    const rows = Array.isArray(site.schedule) ? site.schedule : [];
    const today = getGlazovNow().day;
    els.scheduleTable.innerHTML = rows.map(function (row) {
      const isToday = Array.isArray(row.days) && row.days.indexOf(today) >= 0;
      return '<tr' + (isToday ? ' class="is-today" data-day="' + today + '"' : '') + '><td>' + esc(row.label || '') + '</td><td>' + esc((row.open || '') + ' — ' + (row.close || '')) + '</td></tr>';
    }).join('');
    const footerHours = $('[data-footer-hours]');
    if (footerHours) {
      footerHours.textContent = rows.map(function (row) { return (row.label || '') + ' ' + (row.open || '') + '–' + (row.close || ''); }).join(' · ');
    }
  }

  // ================== Применение контента ==================
  function applyContent(content, source) {
    if (!content || !content.site) return;
    state.content = content;
    state.source = source;
    const site = content.site;

    document.title = (site.brand || 'Пристань Мимино') + ' — кафе грузинской кухни в Глазове';

    $$('[data-brand]').forEach(function (el) { el.textContent = site.brand || 'Пристань Мимино'; });

    const announcement = String(site.announcement || '').trim();
    if (els.announceBar) {
      els.announceBar.hidden = !announcement;
      const announceText = $('#announceText');
      if (announceText) announceText.textContent = announcement;
    }

    const hero = site.hero || {};
    $('[data-hero-eyebrow]').textContent = hero.eyebrow || '';
    $('[data-hero-title]').textContent = hero.title || site.brand || '';
    $('[data-hero-subtitle]').textContent = hero.subtitle || '';
    $('[data-hero-text]').textContent = hero.text || '';
    $('[data-hero-caption]').textContent = hero.imageCaption || '';
    const heroImg = $('#heroImg');
    if (heroImg) heroImg.src = safeImageUrl(hero.image, 'assets/img/hero.webp');

    const about = site.about || {};
    $('[data-about-eyebrow]').textContent = about.eyebrow || 'О кафе';
    $('[data-about-title]').textContent = about.title || '';
    $('[data-about-text]').textContent = about.text || '';
    const aboutImg = $('#aboutImg');
    if (aboutImg) aboutImg.src = safeImageUrl(about.image, 'assets/img/about.webp');
    const featuresEl = $('#aboutFeatures');
    const features = Array.isArray(about.features) ? about.features : [];
    featuresEl.innerHTML = features.map(function (f) {
      return '<div class="feature"><h3 class="feature-title">' + esc(f.title || '') + '</h3><p class="feature-text">' + esc(f.text || '') + '</p></div>';
    }).join('');
    featuresEl.hidden = features.length === 0;

    const promo = site.promo || {};
    $('[data-promo-title]').textContent = promo.title || '';
    $('[data-promo-text]').textContent = promo.text || '';
    $('[data-banquet-title]').textContent = promo.banquetTitle || '';
    $('[data-banquet-text]').textContent = promo.banquetText || '';
    const rulesLink = $('#rulesLink');
    if (rulesLink) {
      const url = safeHttpUrl(promo.rulesLink, '');
      rulesLink.hidden = !url;
      if (url) rulesLink.href = url;
    }
    $('[data-delivery-text]').textContent = site.delivery || '';

    const contacts = site.contacts || {};
    const phoneHref = normalizePhoneHref(contacts.phoneHref || contacts.phone, 'tel:+79090582353');
    $$('[data-phone]').forEach(function (el) { el.textContent = contacts.phone || '+7 (909) 058-23-53'; });
    $$('[data-phone-link]').forEach(function (el) { el.href = phoneHref; });
    $$('[data-contact-address]').forEach(function (el) { el.textContent = contacts.address || ''; });
    $$('[data-contact-landmark]').forEach(function (el) { el.textContent = contacts.landmark || ''; });
    $('[data-fact-address]').textContent = contacts.address || '';
    $('[data-fact-landmark]').textContent = contacts.landmark || '';
    const deliveryTime = (function () {
      const m = /с\s+(\d{1,2}:\d{2})\s+до\s+(\d{1,2}:\d{2})/.exec(site.delivery || '');
      return m ? 'ежедневно с ' + m[1] + ' до ' + m[2] : 'по телефону';
    })();
    $('[data-fact-delivery]').textContent = deliveryTime;
    const vkUrl = safeHttpUrl(contacts.vk, 'https://vk.ru/pristanmimino');
    $$('[data-vk-link]').forEach(function (el) { el.href = vkUrl; });
    const albumUrl = safeHttpUrl(contacts.vkAlbum, '');
    ['#vkAlbumLink', '#menuAlbumLink'].forEach(function (sel) {
      const el = $(sel);
      if (!el) return;
      el.hidden = !albumUrl;
      if (albumUrl) el.href = albumUrl;
    });
    const ratingWrap = $('[data-rating-wrap]');
    if (ratingWrap) {
      const rating = String(contacts.rating || '').trim();
      ratingWrap.hidden = !rating;
      $('[data-rating]').textContent = rating;
    }
    $('[data-subscribers]').textContent = contacts.subscribers || '—';

    const mapLink = $('#mapLink');
    if (mapLink) mapLink.href = safeHttpUrl(contacts.mapLink, 'https://yandex.ru/maps/');
    const mapEmbed = safeHttpUrl(contacts.mapEmbed, '');
    if (els.mapFrame) {
      if (mapEmbed && mapEmbed !== '#') els.mapFrame.src = mapEmbed;
      if (els.mapWrap) els.mapWrap.hidden = !mapEmbed || mapEmbed === '#';
    }

    renderSchedule(site);
    $('[data-schedule-note]').textContent = site.scheduleNote || '';
    $('[data-menu-note]').textContent = site.menuNote || '';

    const survey = content.survey || {};
    $$('[data-survey-title]').forEach(function (el) { el.textContent = survey.title || ''; });
    $$('[data-survey-text]').forEach(function (el) { el.textContent = survey.text || ''; });
    $$('[data-survey-question]').forEach(function (el) { el.textContent = survey.question || ''; });

    renderGallery(site);

    const menu = Array.isArray(content.menu) ? content.menu : [];
    if (!state.activeCat || !menu.some(function (c) { return c.id === state.activeCat; })) {
      state.activeCat = menu.length ? menu[0].id : null;
    }
    renderMenu();

    updateOpenStatus();
  }

  // ================== Меню ==================
  function renderMenu() {
    const content = state.content;
    if (!content) return;
    const menu = Array.isArray(content.menu) ? content.menu : [];
    const query = normalizeText(state.search).trim();

    els.menuChips.innerHTML = menu.map(function (cat) {
      const active = !query && cat.id === state.activeCat;
      return '<button type="button" role="tab" aria-selected="' + (active ? 'true' : 'false') + '" class="menu-chip' + (active ? ' is-active' : '') + '" data-cat-id="' + esc(cat.id) + '">' +
        esc(cat.title) + ' <span>' + (Array.isArray(cat.items) ? cat.items.length : 0) + '</span></button>';
    }).join('');

    let items = [];
    let label = '';
    if (query) {
      menu.forEach(function (cat) {
        (cat.items || []).forEach(function (item) {
          const haystack = normalizeText((item.name || '') + ' ' + (item.desc || '') + ' ' + (item.weight || '') + ' ' + (item.price || ''));
          if (haystack.indexOf(query) >= 0) items.push({ item: item, cat: cat });
        });
      });
      label = items.length ? 'Найдено ' + items.length + ' ' + plural(items.length, 'блюдо', 'блюда', 'блюд') + ' по запросу «' + state.search.trim() + '»' : 'По запросу «' + state.search.trim() + '» ничего не найдено';
    } else {
      const current = menu.find(function (cat) { return cat.id === state.activeCat; }) || menu[0];
      if (current) {
        items = (current.items || []).map(function (item) { return { item: item, cat: current }; });
        label = current.title + ' · ' + items.length + ' ' + plural(items.length, 'позиция', 'позиции', 'позиций');
      }
    }
    els.menuResult.textContent = label;

    if (!items.length) {
      els.menuGrid.innerHTML = '<div class="menu-empty">' + (query ? 'Попробуйте изменить запрос или посмотрите другую категорию.' : 'В этой категории пока нет блюд.') + '</div>';
      return;
    }

    els.menuGrid.innerHTML = items.map(function (entry) {
      const item = entry.item;
      const image = safeImageUrl(item.image, '');
      return '<article class="menu-item' + (image ? ' has-image' : '') + '">' +
        (image ? '<img class="menu-item-img" src="' + esc(image) + '" alt="' + esc(item.name || 'Блюдо') + '" loading="lazy">' : '') +
        (query ? '<span class="menu-item-cat">' + esc(entry.cat.title) + '</span>' : '') +
        '<div class="menu-item-head"><h3 class="menu-item-name">' + esc(item.name || '') + '</h3>' +
        (item.price ? '<span class="menu-item-price">' + esc(item.price) + '</span>' : '') + '</div>' +
        (item.weight ? '<span class="menu-item-weight">' + esc(item.weight) + '</span>' : '') +
        (item.desc ? '<p class="menu-item-desc">' + esc(item.desc) + '</p>' : '') +
        '</article>';
    }).join('');
  }

  // ================== Галерея ==================
  function renderGallery(site) {
    const items = (Array.isArray(site.gallery) ? site.gallery : []).map(function (g) {
      return { src: safeImageUrl(g.src, ''), caption: String(g.caption || '').trim() };
    }).filter(function (g) { return g.src; });
    els.galleryGrid.innerHTML = items.map(function (g, index) {
      return '<button type="button" class="gallery-item" data-gallery-index="' + index + '" aria-label="' + esc((g.caption || 'Фото кафе') + ' — открыть') + '">' +
        '<img src="' + esc(g.src) + '" alt="' + esc(g.caption || 'Фото кафе «Пристань Мимино»') + '" loading="lazy">' +
        (g.caption ? '<span class="gallery-caption">' + esc(g.caption) + '</span>' : '') + '</button>';
    }).join('');
    els.galleryGrid.hidden = items.length === 0;
    els.galleryItems = items;
  }

  function openLightbox(index) {
    const items = els.galleryItems || [];
    const item = items[index];
    if (!item || !els.lightbox) return;
    els.lightboxImg.src = item.src;
    els.lightboxImg.alt = item.caption || 'Фото кафе';
    els.lightboxCaption.textContent = item.caption || '';
    if (typeof els.lightbox.showModal === 'function') {
      if (!els.lightbox.open) els.lightbox.showModal();
    } else {
      els.lightbox.setAttribute('open', '');
    }
  }

  // ================== Опрос и общение ==================
  function renderStaticOptions() {
    els.answerOptions.innerHTML = S.answers.map(function (a) {
      return '<label class="radio-option"><input type="radio" name="answer" value="' + esc(a.id) + '"><span>' + esc(a.label) + '</span></label>';
    }).join('');
    els.needOptions.innerHTML = S.needs.map(function (n) {
      return '<label class="check-option"><input type="checkbox" name="needs" value="' + esc(n.id) + '"><span>' + esc(n.label) + '</span></label>';
    }).join('');
  }

  function renderPollBars(visible) {
    const counts = {};
    S.answers.forEach(function (a) { counts[a.id] = 0; });
    let total = 0;
    visible.forEach(function (m) {
      if (m.answer && counts.hasOwnProperty(m.answer)) { counts[m.answer] += 1; total += 1; }
    });
    if (!total) {
      els.pollBars.innerHTML = '<p class="stat-empty">' + (state.chat ? 'Пока нет ответов. Ответьте на вопрос в форме — результат появится здесь сразу.' : 'Загружаем результаты…') + '</p>';
      els.pollTotal.textContent = '';
      return;
    }
    els.pollBars.innerHTML = S.answers.map(function (a) {
      const count = counts[a.id];
      const pct = Math.round((count / total) * 100);
      return '<div class="poll-row"><div class="poll-row-head"><span class="poll-row-label">' + esc(a.label) + '</span><span>' + pct + '%</span></div>' +
        '<div class="poll-track"><div class="poll-fill" style="width:' + pct + '%"></div></div></div>';
    }).join('');
    els.pollTotal.textContent = 'Ответили ' + total + ' ' + plural(total, 'гость', 'гостя', 'гостей');
  }

  function renderNeedsBars(visible) {
    const counts = {};
    S.needs.forEach(function (n) { counts[n.id] = 0; });
    let responses = 0;
    visible.forEach(function (m) {
      if (!Array.isArray(m.needs) || !m.needs.length) return;
      let any = false;
      m.needs.forEach(function (id) {
        if (counts.hasOwnProperty(id)) { counts[id] += 1; any = true; }
      });
      if (any) responses += 1;
    });
    if (!responses) {
      els.needsBars.innerHTML = '<p class="stat-empty">' + (state.chat ? 'Пока никто не отметил, что ему нужно от сайта.' : 'Загружаем…') + '</p>';
      els.needsTotal.textContent = '';
      return;
    }
    const rows = S.needs.map(function (n) { return { label: n.label, count: counts[n.id] }; })
      .filter(function (r) { return r.count > 0; })
      .sort(function (a, b) { return b.count - a.count; });
    els.needsBars.innerHTML = rows.map(function (r) {
      const pct = Math.round((r.count / responses) * 100);
      return '<div class="poll-row"><div class="poll-row-head"><span class="poll-row-label">' + esc(r.label) + '</span><span>' + r.count + '</span></div>' +
        '<div class="poll-track"><div class="poll-fill" style="width:' + pct + '%"></div></div></div>';
    }).join('');
    els.needsTotal.textContent = 'Отметили ' + responses + ' ' + plural(responses, 'гость', 'гостя', 'гостей');
  }

  function renderFeed(visible) {
    if (!state.chat) {
      if (state.chatError) {
        els.feed.innerHTML = '<div class="feed-empty">Не удалось загрузить сообщения. Проверьте соединение и попробуйте ещё раз. ' +
          '<button type="button" class="btn btn-ghost btn-sm" data-feed-retry>Повторить</button></div>';
      } else {
        els.feed.innerHTML = '<div class="feed-empty">Загружаем сообщения…</div>';
      }
      els.feedCount.textContent = '0';
      return;
    }
    const sorted = visible.slice().sort(function (a, b) {
      return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
    });
    els.feedCount.textContent = String(sorted.length);
    if (!sorted.length) {
      els.feed.innerHTML = '<div class="feed-empty">' + (state.chat.settings.chatOpen ? 'Пока сообщений нет. Оставьте первое — расскажите, что вам нужно от сайта кафе.' : 'Сообщений пока нет.') + '</div>';
      return;
    }
    const brand = (state.content && state.content.site && state.content.site.brand) || 'Пристань Мимино';
    els.feed.innerHTML = sorted.map(function (m) {
      const name = String(m.name || 'Гость');
      const initial = name.trim().charAt(0).toUpperCase() || 'Г';
      const needs = Array.isArray(m.needs) ? m.needs : [];
      return '<article class="msg" data-msg-id="' + esc(m.id) + '">' +
        '<div class="msg-head">' +
          '<span class="msg-avatar" aria-hidden="true">' + esc(initial) + '</span>' +
          '<div class="msg-author"><span class="msg-name">' + esc(name) + '</span><span class="msg-date">' + esc(formatDate(m.createdAt)) + '</span></div>' +
          (m.answer ? '<span class="badge badge-' + esc(m.answer) + '">' + esc(answerLabel(m.answer)) + '</span>' : '') +
        '</div>' +
        (m.text ? '<p class="msg-text">' + esc(m.text) + '</p>' : '') +
        (needs.length ? '<div class="msg-needs">' + needs.map(function (id) { return '<span class="need-tag">' + esc(needLabel(id)) + '</span>'; }).join('') + '</div>' : '') +
        (m.reply ? '<div class="msg-reply"><div class="msg-reply-head"><strong>Ответ кафе «' + esc(brand) + '»</strong><span>' + esc(formatDate(m.reply.at)) + '</span></div><p>' + esc(m.reply.text) + '</p></div>' : '') +
        '</article>';
    }).join('');
  }

  function applyChatFormState() {
    const chat = state.chat;
    if (!els.chatForm) return;
    const open = !chat || chat.settings.chatOpen !== false;
    const pollOpen = !chat || chat.settings.pollOpen !== false;
    els.chatForm.hidden = !open;
    els.chatClosed.hidden = open;
    els.pollFieldset.hidden = !pollOpen;
    els.needsFieldset.hidden = !pollOpen;
  }

  function renderChat() {
    const chat = state.chat;
    const visible = chat ? chat.messages.filter(function (m) { return !m.hidden; }) : [];
    renderPollBars(visible);
    renderNeedsBars(visible);
    renderFeed(visible);
    applyChatFormState();
  }

  async function refreshChat(silent) {
    if (state.chatLoading) return;
    state.chatLoading = true;
    try {
      const loaded = await S.loadChat();
      state.chat = loaded.chat;
      state.chatError = null;
      state.chatLoaded = true;
      renderChat();
    } catch (error) {
      if (!state.chat) {
        state.chatError = error.message || 'Ошибка соединения';
        renderChat();
      } else if (!silent) {
        showToast('Не удалось обновить ленту: ' + (error.message || 'ошибка соединения'), true);
      }
    } finally {
      state.chatLoading = false;
    }
  }

  function setFormStatus(text, kind) {
    if (!els.chatFormStatus) return;
    els.chatFormStatus.textContent = text || '';
    els.chatFormStatus.className = 'form-status' + (kind ? ' is-' + kind : '');
  }

  function updateCharCount() {
    if (!els.chatCount || !els.chatText) return;
    els.chatCount.textContent = String(els.chatText.value.length);
  }

  async function handleChatSubmit(event) {
    event.preventDefault();
    if (state.sending || !els.chatForm) return;
    const form = els.chatForm;
    const data = new FormData(form);

    if (String(data.get('website') || '').trim()) {
      form.reset();
      updateCharCount();
      setFormStatus('Спасибо! Сообщение отправлено.', 'ok');
      return;
    }

    const text = String(data.get('text') || '').trim();
    const name = String(data.get('name') || '').trim();
    const contact = String(data.get('contact') || '').trim();

    if (text.length < 2) {
      setFormStatus('Напишите сообщение — хотя бы пару слов.', 'error');
      els.chatText.focus();
      return;
    }
    if (!state.chat) {
      setFormStatus(state.chatError ? 'Связь с хранилищем сообщений потеряна. Попробуйте обновить ленту.' : 'Сообщения ещё загружаются — попробуйте через пару секунд.', 'error');
      return;
    }
    if (state.chat.settings.chatOpen === false) {
      applyChatFormState();
      setFormStatus('Приём сообщений временно приостановлен.', 'error');
      return;
    }
    let lastSent = 0;
    try { lastSent = Number(localStorage.getItem('pm_last_sent') || 0); } catch (error) { lastSent = 0; }
    if (Date.now() - lastSent < 15000) {
      const wait = Math.max(1, Math.ceil((15000 - (Date.now() - lastSent)) / 1000));
      setFormStatus('Сообщение уже отправлено. Новое можно отправить через ' + wait + ' с.', 'error');
      return;
    }

    const pollOpen = state.chat.settings.pollOpen !== false;
    const answer = pollOpen ? (data.get('answer') ? String(data.get('answer')) : null) : null;
    const needs = pollOpen ? data.getAll('needs').map(String) : [];

    state.sending = true;
    els.chatSubmit.disabled = true;
    const initialLabel = els.chatSubmit.textContent;
    els.chatSubmit.textContent = 'Отправляем…';
    setFormStatus('Публикуем сообщение…', 'info');

    try {
      const result = await S.addMessage({ name: name || 'Гость', contact: contact, text: text, answer: answer, needs: needs });
      state.chat = result.chat;
      state.chatError = null;
      try { localStorage.setItem('pm_last_sent', String(Date.now())); } catch (error) { /* ignore */ }
      const nameInput = form.elements.namedItem('name');
      const savedName = nameInput ? nameInput.value : '';
      form.reset();
      if (nameInput) nameInput.value = savedName;
      updateCharCount();
      renderChat();
      setFormStatus('Спасибо! Сообщение опубликовано — ответ кафе появится прямо здесь.', 'ok');
    } catch (error) {
      renderChat();
      setFormStatus(error && error.message ? error.message : 'Не удалось отправить сообщение. Попробуйте ещё раз.', 'error');
    } finally {
      state.sending = false;
      els.chatSubmit.disabled = false;
      els.chatSubmit.textContent = initialLabel;
    }
  }

  // ================== Прочие обработчики ==================
  function closeNav() {
    if (!els.header) return;
    els.header.classList.remove('nav-open');
    document.body.classList.remove('nav-open');
    if (els.burger) els.burger.setAttribute('aria-expanded', 'false');
  }

  function setupReveal() {
    const nodes = $$('[data-reveal]');
    if (!('IntersectionObserver' in window) || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      nodes.forEach(function (n) { n.classList.add('is-visible'); });
      return;
    }
    const observer = new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        if (entry.isIntersecting) {
          entry.target.classList.add('is-visible');
          observer.unobserve(entry.target);
        }
      });
    }, { rootMargin: '0px 0px -8% 0px', threshold: 0.08 });
    nodes.forEach(function (n) { observer.observe(n); });
  }

  function bindEvents() {
    if (els.burger) {
      els.burger.addEventListener('click', function () {
        const open = !els.header.classList.contains('nav-open');
        els.header.classList.toggle('nav-open', open);
        document.body.classList.toggle('nav-open', open);
        els.burger.setAttribute('aria-expanded', open ? 'true' : 'false');
      });
    }
    document.addEventListener('click', function (event) {
      if (!els.header || !els.header.classList.contains('nav-open')) return;
      if (event.target.closest('#siteNav') || event.target.closest('#burger')) return;
      closeNav();
    });
    document.addEventListener('keydown', function (event) {
      if (event.key === 'Escape') closeNav();
    });
    if (els.nav) {
      els.nav.addEventListener('click', function (event) {
        if (event.target.closest('a')) closeNav();
      });
    }

    window.addEventListener('scroll', function () {
      if (els.header) els.header.classList.toggle('scrolled', window.scrollY > 8);
    }, { passive: true });

    els.menuChips.addEventListener('click', function (event) {
      const chip = event.target.closest('[data-cat-id]');
      if (!chip) return;
      state.activeCat = chip.getAttribute('data-cat-id');
      state.search = '';
      els.menuSearch.value = '';
      renderMenu();
    });
    els.menuGrid.addEventListener('error', function (event) {
      const img = event.target;
      if (img && img.classList && img.classList.contains('menu-item-img')) img.remove();
    }, true);
    els.menuSearch.addEventListener('input', function () {
      state.search = els.menuSearch.value || '';
      renderMenu();
    });

    els.galleryGrid.addEventListener('click', function (event) {
      const item = event.target.closest('[data-gallery-index]');
      if (!item) return;
      openLightbox(Number(item.getAttribute('data-gallery-index')));
    });
    if (els.lightbox) {
      els.lightboxClose.addEventListener('click', function () { els.lightbox.close ? els.lightbox.close() : els.lightbox.removeAttribute('open'); });
      els.lightbox.addEventListener('click', function (event) {
        if (event.target === els.lightbox) els.lightbox.close ? els.lightbox.close() : els.lightbox.removeAttribute('open');
      });
      els.lightbox.addEventListener('close', function () {
        els.lightboxImg.src = '';
        els.lightboxCaption.textContent = '';
      });
    }

    els.chatForm.addEventListener('submit', handleChatSubmit);
    els.chatText.addEventListener('input', updateCharCount);
    els.feedRefresh.addEventListener('click', async function () {
      if (state.chatLoading) return;
      const label = els.feedRefresh.textContent;
      els.feedRefresh.disabled = true;
      els.feedRefresh.textContent = 'Обновляем…';
      await refreshChat(false);
      els.feedRefresh.disabled = false;
      els.feedRefresh.textContent = label;
    });
    els.feed.addEventListener('click', function (event) {
      if (event.target.closest('[data-feed-retry]')) refreshChat(false);
    });
  }

  async function init() {
    cacheEls();
    const yearEl = $('#footerYear');
    if (yearEl) yearEl.textContent = String(new Date().getFullYear());
    renderStaticOptions();
    bindEvents();
    setupReveal();
    updateCharCount();

    // 1. Сначала показываем встроенный контент (быстро), затем — опубликованный.
    S.loadBundledContent().then(function (content) {
      if (!state.content) applyContent(content, 'bundled');
    }).catch(function () { /* ignore */ });

    S.loadRemoteContent().then(function (result) {
      applyContent(result.content, 'remote');
    }).catch(function () { /* остаёмся на встроенном контенте */ });

    // 2. Сообщения и опрос.
    S.loadChat().then(function (loaded) {
      state.chat = loaded.chat;
      state.chatError = null;
      state.chatLoaded = true;
      renderChat();
    }).catch(function (error) {
      state.chatError = error.message || 'Ошибка соединения';
      renderChat();
    });

    setInterval(function () {
      if (document.visibilityState === 'visible' && !state.sending) refreshChat(true);
    }, 12000);
    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'visible' && !state.sending) refreshChat(true);
    });
    setInterval(updateOpenStatus, 60000);
    updateOpenStatus();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
