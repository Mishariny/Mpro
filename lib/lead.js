/**
 * Обработка заявки из квиза: проверка, защита от спама и отправка в отдел продаж.
 *
 * Используется в двух местах:
 *  - api/lead.js  — серверная функция на хостинге Vercel;
 *  - server.js    — локальный сервер для запуска сайта на своём компьютере.
 *
 * Все секреты берутся только из переменных окружения (.env), см. .env.example.
 */

// ---------- Справочники допустимых ответов (те же значения, что в форме) ----------

export const OPTIONS = {
  furniture: {
    kitchen: 'Кухня',
    wardrobe: 'Шкаф / гардеробная',
    cabinet: 'Корпусная мебель',
    upholstered: 'Мягкая мебель',
    complex: 'Комплекс для интерьера',
    other: 'Другое',
  },
  room: {
    apartment: 'Квартира',
    house: 'Частный дом',
    office: 'Офис',
    commercial: 'Коммерческое помещение',
  },
  measurements: {
    project: 'Есть дизайн-проект',
    sizes: 'Есть свои замеры',
    need: 'Нужен замер специалиста',
  },
  delivery: {
    pickup: 'Только поставка в упаковке',
    delivery: 'Доставка до объекта',
    assembly: 'Доставка + сборка нашим мастером',
  },
  deadline: {
    urgent: 'Срочно, до 1 месяца',
    '1-2': '1–2 месяца',
    '2-3': '2–3 месяца',
    flexible: 'Не срочно, планирую заранее',
  },
  contactMethod: {
    call: 'Звонок',
    telegram: 'Telegram',
    viber: 'Viber',
    whatsapp: 'WhatsApp',
  },
};

const MIN_FILL_TIME_MS = 4000; // человек не заполнит 4 шага быстрее 4 секунд
const MAX_FORM_AGE_MS = 24 * 60 * 60 * 1000; // форма открыта не дольше суток
const RATE_LIMIT = { max: 5, windowMs: 10 * 60 * 1000 }; // 5 заявок за 10 минут с одного IP

// ---------- Вспомогательные функции ----------

const clean = (value, max = 500) =>
  typeof value === 'string' ? value.replace(/[\u0000-\u001F\u007F]/g, ' ').trim().slice(0, max) : '';

const cleanMultiline = (value, max = 1000) =>
  typeof value === 'string'
    ? value.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0009\u000B-\u001F\u007F]/g, ' ').trim().slice(0, max)
    : '';

const escapeHtml = (s) =>
  String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const oneOf = (dict, value) => (typeof value === 'string' && Object.hasOwn(dict, value) ? value : null);

function makeLeadId(now = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  const date = `${String(now.getFullYear()).slice(2)}${p(now.getMonth() + 1)}${p(now.getDate())}`;
  const rnd = Math.random().toString(36).slice(2, 6).toUpperCase();
  return `L-${date}-${rnd}`;
}

// Простой счётчик в памяти. На бесплатном хостинге память может сбрасываться,
// поэтому это «первая линия» защиты, а не единственная.
const hits = new Map();
function isRateLimited(ip, now = Date.now()) {
  if (!ip) return false;
  const list = (hits.get(ip) || []).filter((t) => now - t < RATE_LIMIT.windowMs);
  list.push(now);
  hits.set(ip, list);
  if (hits.size > 5000) hits.clear(); // не даём памяти разрастаться
  return list.length > RATE_LIMIT.max;
}

// ---------- Проверка данных ----------

/**
 * Проверяет и нормализует данные заявки.
 * @returns {{ ok: true, lead: object } | { ok: false, errors: Record<string,string>, spam?: boolean }}
 */
export function validateLead(input, now = Date.now()) {
  const data = input && typeof input === 'object' ? input : {};
  const errors = {};

  // --- Антиспам: скрытое поле-ловушка и время заполнения ---
  if (clean(data.website)) return { ok: false, spam: true, errors: { form: 'spam' } };
  const startedAt = Number(data.startedAt);
  if (!Number.isFinite(startedAt) || now - startedAt < MIN_FILL_TIME_MS || now - startedAt > MAX_FORM_AGE_MS) {
    return { ok: false, spam: true, errors: { form: 'spam' } };
  }

  // --- Шаг 1: тип мебели ---
  const furniture = Array.isArray(data.furniture)
    ? [...new Set(data.furniture.map((v) => oneOf(OPTIONS.furniture, v)).filter(Boolean))]
    : [];
  if (furniture.length === 0) errors.furniture = 'Выберите хотя бы один вариант';
  const furnitureOther = clean(data.furnitureOther, 200);
  if (furniture.includes('other') && !furnitureOther) errors.furnitureOther = 'Уточните, что нужно';

  // --- Шаг 2: помещение ---
  const room = oneOf(OPTIONS.room, data.room);
  if (!room) errors.room = 'Выберите тип помещения';
  const measurements = oneOf(OPTIONS.measurements, data.measurements);
  if (!measurements) errors.measurements = 'Выберите вариант';
  const sizes = clean(data.sizes, 300);
  const features = cleanMultiline(data.features, 1000);

  // --- Шаг 3: поставка / сборка ---
  const delivery = oneOf(OPTIONS.delivery, data.delivery);
  if (!delivery) errors.delivery = 'Выберите формат';
  const city = clean(data.city, 120);
  if (delivery && delivery !== 'pickup' && !city) errors.city = 'Укажите город или адрес доставки';

  // --- Шаг 4: сроки и контакты ---
  const deadline = oneOf(OPTIONS.deadline, data.deadline);
  if (!deadline) errors.deadline = 'Выберите желаемые сроки';

  const name = clean(data.name, 80);
  if (name.length < 2) errors.name = 'Укажите имя';

  const phoneRaw = clean(data.phone, 40);
  const phoneDigits = phoneRaw.replace(/\D/g, '');
  if (!/^[+\d\s()-]+$/.test(phoneRaw) || phoneDigits.length < 10 || phoneDigits.length > 15) {
    errors.phone = 'Проверьте номер телефона';
  }

  const email = clean(data.email, 120);
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) errors.email = 'Проверьте e-mail';

  const contactMethod = oneOf(OPTIONS.contactMethod, data.contactMethod) || 'call';
  const comment = cleanMultiline(data.comment, 1000);

  if (data.consent !== true) errors.consent = 'Нужно согласие на обработку данных';

  if (Object.keys(errors).length) return { ok: false, errors };

  // Метки рекламы (utm) — помогают понять, откуда пришёл клиент
  const utm = {};
  if (data.utm && typeof data.utm === 'object') {
    for (const key of ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term']) {
      const v = clean(data.utm[key], 100);
      if (v) utm[key] = v;
    }
  }

  return {
    ok: true,
    lead: {
      furniture,
      furnitureOther,
      room,
      measurements,
      sizes,
      features,
      delivery,
      city,
      deadline,
      name,
      phone: phoneRaw,
      email,
      contactMethod,
      comment,
      utm,
      page: clean(data.page, 300),
    },
  };
}

// ---------- Текст сообщения для отдела продаж ----------

export function formatLeadMessage(lead, id, date = new Date()) {
  const label = (dict, v) => escapeHtml(OPTIONS[dict][v] || v);
  const furniture = lead.furniture
    .map((v) => (v === 'other' && lead.furnitureOther ? `Другое: ${escapeHtml(lead.furnitureOther)}` : label('furniture', v)))
    .join(', ');

  const lines = [
    `🛋 <b>Новая заявка ${escapeHtml(id)}</b>`,
    '',
    `<b>Что нужно:</b> ${furniture}`,
    `<b>Помещение:</b> ${label('room', lead.room)}`,
    `<b>Замеры:</b> ${label('measurements', lead.measurements)}`,
  ];
  if (lead.sizes) lines.push(`<b>Габариты:</b> ${escapeHtml(lead.sizes)}`);
  if (lead.features) lines.push(`<b>Особенности:</b> ${escapeHtml(lead.features)}`);
  lines.push(`<b>Формат:</b> ${label('delivery', lead.delivery)}`);
  if (lead.city) lines.push(`<b>Город / адрес:</b> ${escapeHtml(lead.city)}`);
  lines.push(`<b>Сроки:</b> ${label('deadline', lead.deadline)}`);
  lines.push('', '👤 <b>Контакты</b>');
  lines.push(`<b>Имя:</b> ${escapeHtml(lead.name)}`);
  lines.push(`<b>Телефон:</b> ${escapeHtml(lead.phone)}`);
  if (lead.email) lines.push(`<b>E-mail:</b> ${escapeHtml(lead.email)}`);
  lines.push(`<b>Как связаться:</b> ${label('contactMethod', lead.contactMethod)}`);
  if (lead.comment) lines.push(`<b>Комментарий:</b> ${escapeHtml(lead.comment)}`);

  const utm = Object.entries(lead.utm || {});
  if (utm.length) lines.push('', `📈 ${utm.map(([k, v]) => `${k}=${escapeHtml(v)}`).join(' · ')}`);

  const time = date.toLocaleString('ru-RU', { timeZone: process.env.LEAD_TIMEZONE || 'Europe/Kyiv' });
  lines.push('', `<i>${escapeHtml(time)}</i>`);
  return lines.join('\n');
}

// ---------- Каналы доставки заявок ----------

async function sendToTelegram(text) {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  const chatIds = (process.env.TELEGRAM_CHAT_ID || '').split(',').map((s) => s.trim()).filter(Boolean);
  if (!token || chatIds.length === 0) return null; // канал не настроен

  for (const chatId of chatIds) {
    const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: chatId, text, parse_mode: 'HTML', disable_web_page_preview: true }),
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      // Токен в лог не пишем — только код ответа и описание ошибки Telegram
      throw new Error(`Telegram ответил ${res.status}: ${body.slice(0, 200)}`);
    }
  }
  return 'telegram';
}

// Необязательный второй канал: например CRM или сервис автоматизации (Make, Zapier, n8n)
async function sendToWebhook(lead, id) {
  const url = process.env.LEAD_WEBHOOK_URL;
  if (!url) return null;
  const headers = { 'Content-Type': 'application/json' };
  if (process.env.LEAD_WEBHOOK_SECRET) headers['X-Webhook-Secret'] = process.env.LEAD_WEBHOOK_SECRET;
  const res = await fetch(url, {
    method: 'POST',
    headers,
    body: JSON.stringify({ id, createdAt: new Date().toISOString(), ...lead }),
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) throw new Error(`Webhook ответил ${res.status}`);
  return 'webhook';
}

// ---------- Главная функция ----------

/**
 * @param {object} params
 * @param {unknown} params.body  — данные формы (уже разобранный JSON)
 * @param {string} [params.ip]   — IP посетителя (для ограничения частоты)
 * @param {string} [params.origin] — заголовок Origin (защита от отправки с чужих сайтов)
 * @param {(lead:object, id:string, text:string) => Promise<void>} [params.fallback]
 *        — что делать, если ни один канал не настроен (локально: печать в консоль)
 * @returns {Promise<{ status: number, body: object }>}
 */
export async function handleLead({ body, ip, origin, fallback }) {
  const allowed = (process.env.ALLOWED_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean);
  if (allowed.length && origin && !allowed.includes(origin)) {
    return { status: 403, body: { ok: false, message: 'Запрос отклонён' } };
  }

  if (isRateLimited(ip)) {
    return { status: 429, body: { ok: false, message: 'Слишком много заявок. Попробуйте через несколько минут или позвоните нам.' } };
  }

  const result = validateLead(body);
  if (!result.ok) {
    // Боту отвечаем «успехом», чтобы он не подбирал обход защиты
    if (result.spam) return { status: 200, body: { ok: true } };
    return { status: 422, body: { ok: false, message: 'Проверьте заполнение формы', errors: result.errors } };
  }

  const id = makeLeadId();
  const text = formatLeadMessage(result.lead, id);

  const outcomes = await Promise.allSettled([sendToTelegram(text), sendToWebhook(result.lead, id)]);
  const delivered = outcomes.filter((o) => o.status === 'fulfilled' && o.value).map((o) => o.value);
  const failures = outcomes.filter((o) => o.status === 'rejected').map((o) => o.reason?.message || String(o.reason));
  failures.forEach((f) => console.error(`[lead ${id}] ошибка доставки:`, f));

  if (delivered.length) return { status: 200, body: { ok: true, id } };

  if (failures.length === 0 && fallback) {
    await fallback(result.lead, id, text);
    return { status: 200, body: { ok: true, id } };
  }

  if (failures.length === 0) console.error(`[lead ${id}] не настроен ни один канал: задайте TELEGRAM_BOT_TOKEN и TELEGRAM_CHAT_ID`);
  return {
    status: 502,
    body: { ok: false, message: 'Не удалось отправить заявку. Пожалуйста, позвоните нам или попробуйте ещё раз.' },
  };
}
