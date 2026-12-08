// Квиз заявки: 4 шага, проверка полей, отправка на /api/lead
(() => {
  'use strict';

  const dialog = document.getElementById('quiz');
  const form = document.getElementById('quiz-form');
  if (!dialog || !form) return;

  const steps = [...form.querySelectorAll('.quiz-step')];
  const total = steps.length;
  const btnPrev = form.querySelector('[data-prev]');
  const btnNext = form.querySelector('[data-next]');
  const btnSubmit = form.querySelector('[data-submit]');
  const progress = form.querySelector('.quiz-progress-bar');
  const stepNum = form.querySelector('[data-step-num]');
  const counter = form.querySelector('.quiz-counter');
  const message = form.querySelector('.form-message');
  const done = form.querySelector('.quiz-done');
  const nav = form.querySelector('.quiz-nav');

  let current = 1;
  let startedAt = 0;
  let sending = false;

  // Метки рекламы из адреса страницы (utm_source и т. п.)
  const utm = {};
  new URLSearchParams(location.search).forEach((v, k) => {
    if (k.startsWith('utm_')) utm[k] = v.slice(0, 100);
  });

  document.querySelectorAll('[data-year]').forEach((el) => (el.textContent = new Date().getFullYear()));

  // ---------- Открытие / закрытие ----------
  const supportsDialog = typeof dialog.showModal === 'function';

  function open() {
    if (!startedAt) startedAt = Date.now();
    if (supportsDialog) dialog.showModal();
    else dialog.setAttribute('open', '');
    document.body.classList.add('no-scroll');
    focusStep();
  }

  function close() {
    if (supportsDialog && dialog.open) dialog.close();
    else dialog.removeAttribute('open');
  }

  dialog.addEventListener('close', () => {
    document.body.classList.remove('no-scroll');
    if (!done.hidden) reset();
  });
  // Клик по затемнённому фону закрывает окно
  dialog.addEventListener('click', (e) => {
    if (e.target === dialog) close();
  });
  document.querySelectorAll('[data-open-quiz]').forEach((b) => b.addEventListener('click', open));
  form.querySelectorAll('[data-close-quiz]').forEach((b) => b.addEventListener('click', close));

  // ---------- Значения полей ----------
  const val = (name) => {
    const el = form.elements[name];
    if (!el) return '';
    if (el instanceof RadioNodeList) return el.value;
    return el.type === 'checkbox' ? el.checked : el.value.trim();
  };
  const checkedList = (name) => [...form.querySelectorAll(`input[name="${name}"]:checked`)].map((i) => i.value);

  // Поля, которые появляются в зависимости от ответа (например, «Другое» → уточнение)
  function updateConditional() {
    form.querySelectorAll('[data-show-if]').forEach((block) => {
      const [name, values] = block.dataset.showIf.split(':');
      const selected = checkedList(name);
      const show = values.split(',').some((v) => selected.includes(v));
      block.hidden = !show;
    });
  }
  form.addEventListener('change', (e) => {
    updateConditional();
    if (e.target.name) setError(e.target.name, '');
  });
  form.addEventListener('input', (e) => {
    if (e.target.name) setError(e.target.name, '');
  });

  // ---------- Ошибки ----------
  function setError(name, text) {
    const el = form.querySelector(`[data-error="${name}"]`);
    if (el) el.textContent = text;
    form.querySelectorAll(`[name="${name}"]`).forEach((input) => {
      if (text) input.setAttribute('aria-invalid', 'true');
      else input.removeAttribute('aria-invalid');
    });
  }

  // Те же правила, что и на сервере (lib/lead.js)
  const rules = {
    1: () => {
      const e = {};
      const list = checkedList('furniture');
      if (!list.length) e.furniture = 'Выберите хотя бы один вариант';
      if (list.includes('other') && !val('furnitureOther')) e.furnitureOther = 'Уточните, что нужно';
      return e;
    },
    2: () => {
      const e = {};
      if (!val('room')) e.room = 'Выберите тип помещения';
      if (!val('measurements')) e.measurements = 'Выберите вариант';
      return e;
    },
    3: () => {
      const e = {};
      const d = val('delivery');
      if (!d) e.delivery = 'Выберите формат';
      if (d && d !== 'pickup' && !val('city')) e.city = 'Укажите город или адрес доставки';
      return e;
    },
    4: () => {
      const e = {};
      if (!val('deadline')) e.deadline = 'Выберите желаемые сроки';
      if (val('name').length < 2) e.name = 'Укажите имя';
      const phone = val('phone');
      const digits = phone.replace(/\D/g, '');
      if (!/^[+\d\s()-]+$/.test(phone) || digits.length < 10 || digits.length > 15) e.phone = 'Проверьте номер телефона';
      const email = val('email');
      if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) e.email = 'Проверьте e-mail';
      if (!val('consent')) e.consent = 'Нужно согласие на обработку данных';
      return e;
    },
  };

  function validateStep(n) {
    const errors = rules[n]();
    const step = steps[n - 1];
    step.querySelectorAll('[data-error]').forEach((el) => setError(el.dataset.error, ''));
    Object.entries(errors).forEach(([name, text]) => setError(name, text));
    const firstName = Object.keys(errors)[0];
    if (firstName) form.querySelector(`[name="${firstName}"]`)?.focus();
    return !firstName;
  }

  // ---------- Навигация по шагам ----------
  function show(n) {
    current = n;
    steps.forEach((s, i) => (s.hidden = i !== n - 1));
    btnPrev.hidden = n === 1;
    btnNext.hidden = n === total;
    btnSubmit.hidden = n !== total;
    stepNum.textContent = n;
    progress.style.width = `${(n / total) * 100}%`;
    message.textContent = '';
    focusStep();
  }

  function focusStep() {
    const first = steps[current - 1]?.querySelector('input:not([type=hidden]), select, textarea');
    // На телефоне не открываем клавиатуру сразу — фокус только для мыши/клавиатуры
    if (first && window.matchMedia('(pointer: fine)').matches) first.focus({ preventScroll: true });
  }

  btnNext.addEventListener('click', () => {
    if (validateStep(current)) show(current + 1);
  });
  btnPrev.addEventListener('click', () => show(current - 1));

  // Enter в текстовом поле переходит к следующему шагу, а не отправляет форму
  form.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && e.target.tagName === 'INPUT' && current < total) {
      e.preventDefault();
      btnNext.click();
    }
  });

  // ---------- Отправка ----------
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (sending) return;
    for (let n = 1; n <= total; n++) {
      if (!validateStep(n)) {
        if (n !== current) show(n), validateStep(n);
        return;
      }
    }

    const data = {
      furniture: checkedList('furniture'),
      furnitureOther: val('furnitureOther'),
      room: val('room'),
      sizes: val('sizes'),
      features: val('features'),
      measurements: val('measurements'),
      delivery: val('delivery'),
      city: val('city'),
      deadline: val('deadline'),
      name: val('name'),
      phone: val('phone'),
      email: val('email'),
      contactMethod: val('contactMethod'),
      comment: val('comment'),
      consent: val('consent') === true,
      website: form.elements.website.value, // ловушка для ботов
      startedAt,
      utm,
      page: location.pathname,
    };

    sending = true;
    btnSubmit.disabled = true;
    btnSubmit.textContent = 'Отправляем…';
    message.textContent = '';

    try {
      const res = await fetch('/api/lead', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data),
      });
      const result = await res.json().catch(() => ({}));

      if (res.ok && result.ok) {
        steps.forEach((s) => (s.hidden = true));
        nav.hidden = true;
        counter.hidden = true;
        progress.style.width = '100%';
        done.hidden = false;
        done.querySelector('[data-lead-id]').textContent = result.id ? `Номер заявки: ${result.id}` : '';
        done.focus();
        // Событие для аналитики (GA4 / Google Tag Manager), если она будет подключена
        window.dataLayer?.push({ event: 'lead_submit', lead_id: result.id });
        return;
      }

      if (result.errors) {
        // Сервер нашёл ошибку — показываем её на нужном шаге
        const firstName = Object.keys(result.errors)[0];
        const stepEl = form.querySelector(`[data-error="${firstName}"]`)?.closest('.quiz-step');
        if (stepEl) show(steps.indexOf(stepEl) + 1);
        Object.entries(result.errors).forEach(([name, text]) => setError(name, text));
      }
      message.textContent = result.message || 'Не удалось отправить заявку. Попробуйте ещё раз.';
    } catch {
      message.textContent = 'Нет связи с сервером. Проверьте интернет и попробуйте ещё раз.';
    } finally {
      sending = false;
      btnSubmit.disabled = false;
      btnSubmit.textContent = 'Отправить заявку';
    }
  });

  function reset() {
    form.reset();
    done.hidden = true;
    nav.hidden = false;
    counter.hidden = false;
    startedAt = 0;
    updateConditional();
    show(1);
  }

  updateConditional();
  show(1);
})();
