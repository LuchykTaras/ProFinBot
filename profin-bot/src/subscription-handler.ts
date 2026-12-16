import type { LeadEnv } from './leads';

import {
  applyConsentAction,
  syncPendingConsents,
  listSubscriptionTopics
} from './consents';

import {
  MAIN_MENU,
  SUBSCRIPTIONS_BUTTON
} from './subscription-menu';

import {
  sendTrackedSubscriptionMenu,
  refreshConsentMenu
} from './subscription-refresh';

export type SubscriptionEnv = LeadEnv & {
  TELEGRAM_BOT_TOKEN?: string;
};

type SubscriptionMessage = {
  text?: string;
  from?: { id?: number };
  chat?: {
    id?: number;
    type?: string;
  };
};

export type SubscriptionCallback = {
  id: string;
  data?: string;
  from?: { id?: number };
  message?: {
    message_id?: number;
    chat?: {
      id?: number;
      type?: string;
    };
  };
};

async function answerCallback(
  env: SubscriptionEnv,
  callbackId: string
) {
  if (!env.TELEGRAM_BOT_TOKEN) {
    throw new Error('Telegram token missing');
  }

  const response = await fetch(
    `https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/answerCallbackQuery`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        callback_query_id: callbackId
      }),
      signal: AbortSignal.timeout(5000)
    }
  );

  const result = await response.json() as {
    ok?: boolean;
  };

  if (!response.ok || result.ok !== true) {
    throw new Error('Callback acknowledgement failed');
  }
}

export async function handleSubscriptionMessage(
  message: SubscriptionMessage | undefined,
  env: SubscriptionEnv
): Promise<Response | null> {
  if (
    !message ||
    message.chat?.type !== 'private' ||
    message.text !== SUBSCRIPTIONS_BUTTON
  ) {
    return null;
  }

  const id = message.from?.id;

  if (
    typeof id !== 'number' ||
    !Number.isSafeInteger(id) ||
    id <= 0 ||
    id !== message.chat.id
  ) {
    return null;
  }

  return sendTrackedSubscriptionMenu(env, id);
}

export async function handleSubscriptionCallback(
  callback: SubscriptionCallback,
  env: SubscriptionEnv,
  ctx: ExecutionContext
): Promise<Response | null> {
  const data = callback.data ?? '';

  if (!data.startsWith('sub:')) {
    return null;
  }

  const telegramId = callback.from?.id;
  const messageId = callback.message?.message_id;

  if (
    typeof telegramId !== 'number' ||
    !Number.isSafeInteger(telegramId) ||
    telegramId <= 0 ||
    callback.message?.chat?.type !== 'private' ||
    callback.message.chat.id !== telegramId ||
    typeof messageId !== 'number' ||
    !Number.isSafeInteger(messageId) ||
    messageId <= 0 ||
    typeof callback.id !== 'string' ||
    !callback.id
  ) {
    return Response.json({ ok: true });
  }

  ctx.waitUntil(
    answerCallback(env, callback.id).catch(() => {
      console.warn('Callback acknowledgement failed');
    })
  );

  const subscriberId = 'tg-' + telegramId;
  const db = env.AUDIT_DB;

  const staleResponse = () =>
    Response.json({
      method: 'sendMessage',
      chat_id: telegramId,
      text: 'Меню застаріло. Відкрийте налаштування підписок повторно.'
    });

  const single = data.match(
    /^sub:v2:(g|r):(\d+):([a-z0-9_-]{1,58})$/
  );

  const all = data.match(
    /^sub:v2:a:(\d+)$/
  );

  const home = data.match(
    /^sub:v2:h:(\d+)$/
  );

  if (!single && !all && !home) {
    return staleResponse();
  }

  const revision = Number(
    single
      ? single[2]
      : all
        ? all[1]
        : home![1]
  );

  if (
    !Number.isSafeInteger(revision) ||
    revision <= 0 ||
    revision >= Number.MAX_SAFE_INTEGER
  ) {
    return staleResponse();
  }

  const current = await db.prepare(`
    SELECT revision
    FROM consent_menu_revision
    WHERE subscriber_id = ?
  `)
    .bind(subscriberId)
    .first<{ revision: number }>();

  if (!current || current.revision !== revision) {
    return staleResponse();
  }

  if (home) {
    const closed = await db.prepare(`
      UPDATE consent_menu_revision
      SET revision = revision + 1
      WHERE subscriber_id = ?
        AND revision = ?
    `)
      .bind(subscriberId, revision)
      .run();

    if (closed.meta.changes !== 1) {
      return staleResponse();
    }

    return Response.json({
      method: 'sendMessage',
      chat_id: telegramId,
      text: 'Головне меню ProFin',
      reply_markup: MAIN_MENU
    });
  }

  const action: 'g' | 'r' | 'a' = all
    ? 'a'
    : single![1] as 'g' | 'r';

  const topicId = all ? '' : single![3];

  if (action === 'g') {
    const topics = await listSubscriptionTopics(env);

    if (!topics.some(t => t.topic_id === topicId)) {
      return Response.json({
        method: 'sendMessage',
        chat_id: telegramId,
        text: 'Ця категорія недоступна.'
      });
    }
  }

  const result = await applyConsentAction(
    env,
    subscriberId,
    revision,
    'callback:' + callback.id,
    action,
    topicId
  );

  if (!result.applied || result.nextRevision === null) {
  return staleResponse();
}

    try {
    return await sendTrackedSubscriptionMenu(
      env,
      telegramId,
      messageId,
      result.nextRevision
    );
  } catch {
    return Response.json({
      method: 'sendMessage',
      chat_id: telegramId,
      text: 'Зміни збережено. Відкрийте налаштування підписок повторно.'
    });
  } finally {
    ctx.waitUntil(
      (async () => {
        await syncPendingConsents(env, subscriberId);
        await refreshConsentMenu(env, subscriberId);
      })().catch(() => {
        console.warn('Consent background processing failed');
      })
    );
  }
}