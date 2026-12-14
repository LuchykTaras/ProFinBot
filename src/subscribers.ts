import type { LeadEnv } from './leads';

type TelegramUser = {
  id?: number;
  is_bot?: boolean;
  username?: string;
  first_name?: string;
  last_name?: string;
};

export type SubscriberMessage = {
  text?: string;
  from?: TelegramUser;
  chat?: {
    id?: number;
    type?: string;
  };
};

type SubscriberSync = {
  last_synced_at: number;
  last_seen_at: number;
  sync_status: string;
};

const SYNC_INTERVAL = 5 * 60 * 1000;

async function subscribersRequest(
  env: LeadEnv,
  action: 'subscriber_upsert' | 'subscribers_list',
  subscriber?: Record<string, string>
) {
  const url = new URL(env.SHEETS_URL);

  if (
    url.origin !== 'https://script.google.com' ||
    !/^\/macros\/s\/[\w-]+\/exec$/.test(url.pathname) ||
    !env.PROFIN_SHEETS_SECRET
  ) {
    throw new Error('Subscribers configuration invalid');
  }

  const signal = AbortSignal.timeout(12_000);

  let res = await fetch(url, {
    method: 'POST',
    redirect: 'manual',
    signal,
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      action,
      subscriber,
      secret: env.PROFIN_SHEETS_SECRET,
    }),
  });

  if (res.status === 302 || res.status === 303) {
    const redirect = new URL(
      res.headers.get('Location') ?? ''
    );

    if (
      redirect.origin !==
      'https://script.googleusercontent.com'
    ) {
      throw new Error('Invalid subscribers redirect');
    }

    res = await fetch(redirect, {
      redirect: 'manual',
      signal,
    });
  }

  if (!res.ok) {
    throw new Error('Subscribers HTTP error');
  }

  const data = await res.json() as {
    ok?: boolean;
    rows?: string[][];
    subscriber_id?: string;
    created?: boolean;
  };

  if (data.ok !== true) {
    throw new Error('Subscribers request failed');
  }

  return data;
}

export async function registerSubscriber(
  message: SubscriberMessage | undefined,
  env: LeadEnv
) {
  const user = message?.from;
  const chat = message?.chat;

  if (
    !user ||
    !chat ||
    chat.type !== 'private' ||
    user.is_bot ||
    typeof user.id !== 'number' ||
    typeof chat.id !== 'number' ||
    !Number.isSafeInteger(user.id) ||
    !Number.isSafeInteger(chat.id) ||
    user.id <= 0 ||
    user.id !== chat.id
  ) {
    return;
  }

  const telegramId = String(user.id);
  const chatId = String(chat.id);
  const now = Date.now();

  const db = env.AUDIT_DB;

  const existing = await db.prepare(`
    SELECT last_synced_at, last_seen_at, sync_status
    FROM subscriber_sync
    WHERE telegram_user_id = ?
  `)
    .bind(telegramId)
    .first<SubscriberSync>();

  await db.prepare(`
    INSERT INTO subscriber_sync (
      telegram_user_id,
      chat_id,
      last_seen_at,
      sync_status
    )
    VALUES (?, ?, ?, 'pending')
    ON CONFLICT(telegram_user_id)
    DO UPDATE SET
      chat_id = excluded.chat_id,
      last_seen_at = MAX(
        subscriber_sync.last_seen_at,
        excluded.last_seen_at
      )
  `)
    .bind(telegramId, chatId, now)
    .run();

  if (
    existing?.sync_status === 'synced' &&
    now - existing.last_synced_at < SYNC_INTERVAL
  ) {
    return;
  }

  const text = (message?.text ?? '').trim();

  const source = text === '/start board_pitch'
    ? 'Board Pitch'
    : 'Telegram';

  try {
    const result = await subscribersRequest(
      env,
      'subscriber_upsert',
      {
        telegram_user_id: telegramId,
        chat_id: chatId,
        username: user.username ?? '',
        first_name: user.first_name ?? '',
        last_name: user.last_name ?? '',
        source,
      }
    );

    await db.prepare(`
      UPDATE subscriber_sync
      SET
        last_synced_at = MAX(last_synced_at, ?),
        sync_status = 'synced'
      WHERE telegram_user_id = ?
    `)
      .bind(now, telegramId)
      .run();

    console.log(
      result.created
        ? 'Subscriber registered'
        : 'Subscriber synchronized'
    );

  } catch {
    await db.prepare(`
      UPDATE subscriber_sync
      SET sync_status = 'error'
      WHERE telegram_user_id = ?
        AND last_synced_at < ?
    `)
      .bind(telegramId, now)
      .run();

    throw new Error('Subscriber synchronization failed');
  }
}

export async function listSubscribers(env: LeadEnv) {
  const data = await subscribersRequest(
    env,
    'subscribers_list'
  );

  if (!Array.isArray(data.rows)) {
    throw new Error('Invalid subscribers response');
  }

  return data.rows;
}