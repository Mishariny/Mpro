// Серверная функция Vercel: принимает заявку из квиза по адресу POST /api/lead
import { handleLead } from '../lib/lead.js';

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ ok: false, message: 'Method Not Allowed' });
  }

  let body = req.body;
  if (typeof body === 'string') {
    try {
      body = JSON.parse(body);
    } catch {
      return res.status(400).json({ ok: false, message: 'Неверный формат данных' });
    }
  }

  const ip = String(req.headers['x-real-ip'] || req.headers['x-forwarded-for'] || '').split(',')[0].trim();
  const result = await handleLead({ body, ip, origin: req.headers.origin });
  res.setHeader('Cache-Control', 'no-store');
  return res.status(result.status).json(result.body);
}
