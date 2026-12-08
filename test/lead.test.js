import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateLead, formatLeadMessage, handleLead } from '../lib/lead.js';

const good = () => ({
  furniture: ['kitchen', 'other'],
  furnitureOther: 'Стеллаж',
  room: 'apartment',
  measurements: 'need',
  sizes: '3,2 м',
  features: 'Ниша <b>под</b> холодильник',
  delivery: 'assembly',
  city: 'Киев',
  deadline: '1-2',
  name: 'Иван',
  phone: '+380 67 123 45 67',
  email: '',
  contactMethod: 'telegram',
  comment: '',
  consent: true,
  website: '',
  startedAt: Date.now() - 60_000,
  utm: { utm_source: 'google', evil: 'x' },
});

test('корректная заявка проходит проверку', () => {
  const r = validateLead(good());
  assert.equal(r.ok, true);
  assert.deepEqual(r.lead.utm, { utm_source: 'google' });
});

test('пустая заявка — ошибки по всем обязательным полям', () => {
  const r = validateLead({ startedAt: Date.now() - 60_000 });
  assert.equal(r.ok, false);
  for (const k of ['furniture', 'room', 'measurements', 'delivery', 'deadline', 'name', 'phone', 'consent']) {
    assert.ok(r.errors[k], `нет ошибки для ${k}`);
  }
});

test('неизвестные значения вариантов отклоняются', () => {
  const r = validateLead({ ...good(), room: 'castle', furniture: ['<script>'] });
  assert.equal(r.ok, false);
  assert.ok(r.errors.room && r.errors.furniture);
});

test('доставка без адреса — ошибка, самовывоз без адреса — ок', () => {
  assert.ok(validateLead({ ...good(), city: '' }).errors.city);
  assert.equal(validateLead({ ...good(), city: '', delivery: 'pickup' }).ok, true);
});

test('плохой телефон и e-mail', () => {
  const r = validateLead({ ...good(), phone: '123', email: 'abc' });
  assert.ok(r.errors.phone && r.errors.email);
});

test('спам: заполнена ловушка или форма заполнена слишком быстро', () => {
  assert.equal(validateLead({ ...good(), website: 'http://spam' }).spam, true);
  assert.equal(validateLead({ ...good(), startedAt: Date.now() - 500 }).spam, true);
  assert.equal(validateLead({ ...good(), startedAt: 'x' }).spam, true);
});

test('текст для Telegram экранирует HTML', () => {
  const { lead } = validateLead(good());
  const text = formatLeadMessage(lead, 'L-1');
  assert.match(text, /&lt;b&gt;под&lt;\/b&gt;/);
  assert.match(text, /Доставка \+ сборка/);
  assert.match(text, /Другое: Стеллаж/);
});

test('handleLead: без настроенных каналов использует fallback', async () => {
  delete process.env.TELEGRAM_BOT_TOKEN;
  delete process.env.LEAD_WEBHOOK_URL;
  let saved = null;
  const r = await handleLead({ body: good(), ip: '1.1.1.1', fallback: async (lead, id) => (saved = id) });
  assert.equal(r.status, 200);
  assert.equal(r.body.id, saved);
});

test('handleLead: без каналов и без fallback — ошибка, а не тихая потеря заявки', async () => {
  const r = await handleLead({ body: good(), ip: '2.2.2.2' });
  assert.equal(r.status, 502);
});

test('handleLead: спам получает «успех», но никуда не отправляется', async () => {
  let called = false;
  const r = await handleLead({ body: { ...good(), website: 'x' }, ip: '3.3.3.3', fallback: async () => (called = true) });
  assert.equal(r.status, 200);
  assert.equal(called, false);
});

test('handleLead: ограничение частоты', async () => {
  let last;
  for (let i = 0; i < 6; i++) last = await handleLead({ body: good(), ip: '9.9.9.9', fallback: async () => {} });
  assert.equal(last.status, 429);
});

test('handleLead: отправка в Telegram', async () => {
  process.env.TELEGRAM_BOT_TOKEN = 'TEST';
  process.env.TELEGRAM_CHAT_ID = '-100,200';
  const calls = [];
  const orig = globalThis.fetch;
  globalThis.fetch = async (url, opts) => (calls.push([url, JSON.parse(opts.body)]), new Response('{"ok":true}'));
  try {
    const r = await handleLead({ body: good(), ip: '4.4.4.4' });
    assert.equal(r.status, 200);
    assert.equal(calls.length, 2);
    assert.equal(calls[0][0], 'https://api.telegram.org/botTEST/sendMessage');
    assert.equal(calls[1][1].chat_id, '200');
    assert.equal(calls[0][1].parse_mode, 'HTML');
  } finally {
    globalThis.fetch = orig;
    delete process.env.TELEGRAM_BOT_TOKEN;
    delete process.env.TELEGRAM_CHAT_ID;
  }
});

test('handleLead: чужой сайт отклоняется, если задан ALLOWED_ORIGINS', async () => {
  process.env.ALLOWED_ORIGINS = 'https://mpro.example';
  try {
    const r = await handleLead({ body: good(), ip: '5.5.5.5', origin: 'https://evil.example', fallback: async () => {} });
    assert.equal(r.status, 403);
  } finally {
    delete process.env.ALLOWED_ORIGINS;
  }
});
