import { listSubscribers } from './subscribers';

export type LeadEnv = {
  AUDIT_DB: D1Database;
  SHEETS_URL: string;
  PROFIN_SHEETS_SECRET: string;
  CABINET_PASSWORD: string;
};

type Dialog = {
  step: 'idle' | 'phone' | 'name' | 'pending';
  source: string;
  attempt?: number;
  phone?: string;
  row?: string[];
};

type Message = {
  message_id?: number;
  date?: number;
  text?: string;
  from?: { id?: number };
  chat?: { id?: number; type?: string };
  contact?: { phone_number?: string; user_id?: number };
};

const encode = new TextEncoder();
const origin = 'https://profinbot.vercel.app';
const cookie = '__Host-profin-session';
const attributes = 'Path=/; HttpOnly; Secure; SameSite=Strict';
const ttl = 28800;
const cta = 'Залишити заявку';

const menu = {
  keyboard: [[{ text: cta }]],
  resize_keyboard: true,
};
const phoneMenu = {
  keyboard: [[{ text: 'Поділитися телефоном', request_contact: true }]],
  resize_keyboard: true,
  one_time_keyboard: true,
};

async function sheets(env: LeadEnv, action: 'add' | 'list', row?: string[]) {
  const url = new URL(env.SHEETS_URL);
  if (url.origin !== 'https://script.google.com' ||
      !/^\/macros\/s\/[\w-]+\/exec$/.test(url.pathname) ||
      !env.PROFIN_SHEETS_SECRET) throw new Error('Sheets configuration');

  const signal = AbortSignal.timeout(12_000);
  let res = await fetch(url, {
    method: 'POST', redirect: 'manual', signal,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action, row, secret: env.PROFIN_SHEETS_SECRET }),
  });

  if (res.status === 302 || res.status === 303) {
    const redirect = new URL(res.headers.get('Location') ?? '');
    if (redirect.origin !== 'https://script.googleusercontent.com') throw new Error('Sheets redirect');
    res = await fetch(redirect, { redirect: 'manual', signal });

if (res.status >= 300 && res.status < 400) {
  throw new Error('Unexpected Sheets redirect');
}
  }

  const data = await res.json() as { ok?: boolean; rows?: string[][] };
  if (!res.ok || data.ok !== true) throw new Error('Sheets request failed');
  return data.rows ?? [];
}

export async function auditMessage(message: Message | undefined, env: LeadEnv) {
  const id = message?.chat?.id;
  const seq = message?.message_id;
  if (!message || message.chat?.type !== 'private' || typeof id !== 'number' ||
      !Number.isSafeInteger(id) || id <= 0 || typeof seq !== 'number' ||
      !Number.isSafeInteger(seq) || seq <= 0) return Response.json({ ok: true });

  const reply = (text: string, reply_markup: object = { remove_keyboard: true }) =>
    Response.json({ method: 'sendMessage', chat_id: id, text, reply_markup });

  const db = env.AUDIT_DB;
  const prev = await db.prepare('SELECT message_id, state FROM audit_dialog WHERE chat_id = ?')
    .bind(String(id)).first<{ message_id: number; state: string }>();
  let state: Dialog = prev ? JSON.parse(prev.state) : { step: 'idle', source: 'Telegram' };
  const last = prev?.message_id ?? 0;

  const finish = async (current: Dialog, currentSeq: number) => {
    await sheets(env, 'add', current.row);
    const done: Dialog = { step: 'idle', source: current.source };
    const result = await db.prepare(
      'UPDATE audit_dialog SET state = ? WHERE chat_id = ? AND message_id = ? AND state = ?'
    ).bind(JSON.stringify(done), String(id), currentSeq, JSON.stringify(current)).run();

    return result.meta.changes
      ? reply('Дякуємо! Заявку на аудит отримано.', menu)
      : Response.json({ ok: true });
  };

  if (state.step === 'pending' && seq >= last) {
    if (seq !== last) return new Response('Retry', { status: 503 });
    return finish(state, last);
  }
  if (seq <= last) return Response.json({ ok: true });

  const text = (message.text ?? '').trim();
  let response: Response;

  if (/^\/start(?:\s|$)/.test(text)) {
    state = { step: 'idle', source: text === '/start board_pitch' ? 'Board Pitch' : 'Telegram' };
    response = reply('Вітаємо у ProFin! Щоб записатися на аудит, залиш заявку.', menu);
  } else if (text === cta && state.step === 'idle') {
    state = { step: 'phone', source: state.source, attempt: seq };
    response = reply('Поділися своїм телефоном або введи його у форматі +380XXXXXXXXX.', phoneMenu);
  } else if (state.step === 'phone') {
    if (message.contact && (!message.contact.user_id || message.contact.user_id !== message.from?.id)) {
      return reply('Надішли власний номер телефону.', phoneMenu);
    }
    const raw = (message.contact?.phone_number ?? text).replace(/[\s()-]/g, '');
    const phone = message.contact && /^\d+$/.test(raw) ? '+' + raw : raw;
    if (!/^\+[1-9]\d{7,14}$/.test(phone)) {
      return reply('Введи номер у міжнародному форматі, наприклад +380XXXXXXXXX.', phoneMenu);
    }
    state = { ...state, step: 'name', phone };
    response = reply('Як тебе звати?');
  } else if (state.step === 'name') {
    if (text.length < 2 || text.length > 80 || !/^\p{L}[\p{L}\p{M} .’'ʼ-]*$/u.test(text)) {
      return reply('Введи ім’я, наприклад «Олена».');
    }
    const date = typeof message.date === 'number' && message.date > 0 ? message.date * 1000 : Date.now();
    state = {
      step: 'pending', source: state.source,
      row: ['tg-' + id + '-' + state.attempt, text, state.phone!, state.source,
        new Date(date).toISOString(), 'Нова'],
    };
    response = Response.json({ ok: true });
  } else {
    return reply('Натисни «Залишити заявку», щоб записатися на аудит.', menu);
  }

  const saved = await db.prepare(`
    INSERT INTO audit_dialog (chat_id, message_id, state) VALUES (?, ?, ?)
    ON CONFLICT(chat_id) DO UPDATE SET message_id = excluded.message_id, state = excluded.state
    WHERE audit_dialog.message_id = ? AND audit_dialog.state = ?
  `).bind(String(id), seq, JSON.stringify(state), last, prev?.state ?? '').run();

  if (!saved.meta.changes) return new Response('Retry', { status: 503 });
  return state.step === 'pending' ? finish(state, seq) : response;
}

async function sessionKey(password: string) {
  return crypto.subtle.importKey(
    'raw', encode.encode(password), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']
  );
}

export async function leadsApi(req: Request, env: LeadEnv, path: string) {
  const json = (value: object, status = 200, setCookie?: string) => Response.json(value, {
    status,
    headers: { 'Cache-Control': 'no-store', ...(setCookie ? { 'Set-Cookie': setCookie } : {}) },
  });

  const password = env.CABINET_PASSWORD;
  if (!/^[0-9a-f]{64}$/.test(password ?? '')) return json({ ok: false }, 503);

  if ((path === '/api/login' || path === '/api/logout') && req.method === 'POST') {
    if (req.headers.get('Origin') !== origin) return json({ ok: false }, 403);
    if (path === '/api/logout') return json({ ok: true }, 200, cookie + '=; Max-Age=0; ' + attributes);

    const input = await req.json().catch(() => null) as { password?: unknown } | null;
    if (typeof input?.password !== 'string' || input.password !== password) return json({ ok: false }, 401);

    const exp = String(Math.floor(Date.now() / 1000) + ttl);
    const sig = await crypto.subtle.sign('HMAC', await sessionKey(password), encode.encode(exp));
    const signature = btoa(String.fromCharCode(...new Uint8Array(sig)));
    return json({ ok: true }, 200, cookie + '=' + exp + '.' + signature + '; Max-Age=' + ttl + '; ' + attributes);
  }

  if (
  req.method !== 'GET' ||
  ![
    '/api/session',
    '/api/leads',
    '/api/subscribers'
  ].includes(path)
) {
  return json({ ok: false }, 404);
}
  const pair = (req.headers.get('Cookie') ?? '').match(/(?:^|;\s*)__Host-profin-session=(\d+)\.([A-Za-z0-9+/]{43}=)(?:;|$)/);
  if (!pair || Number(pair[1]) <= Date.now() / 1000 ||
      !await crypto.subtle.verify(
        'HMAC', await sessionKey(password),
        Uint8Array.from(atob(pair[2]), c => c.charCodeAt(0)), encode.encode(pair[1])
      )) return json({ ok: false }, 401);

  if (path === '/api/session') return json({ ok: true });

  if (path === '/api/subscribers') {
  try {
    const rows = await listSubscribers(env);

    return json({
      ok: true,
      total: rows.length,
      rows: rows.map(row => ({
        subscriber_id: row[0],
        telegram_user_id: row[1],
        chat_id: row[2],
        username: row[3],
        first_name: row[4],
        last_name: row[5],
        source: row[6],
        status: row[7],
        created_at: row[8],
        last_activity_at: row[9],
      })),
    });
  } catch {
    console.error('Subscribers read failed');
    return json({ ok: false }, 503);
  }
}

  try {
    return json({ ok: true, rows: await sheets(env, 'list') });
    } catch (error) {
    console.error('Leads read failed:', error);
    return json({ ok: false }, 503);
  }
}