import type { LeadEnv } from './leads';

import {
  applyConsentAction,
  syncPendingConsents,
  listSubscriptionTopics
} from './consents';

import {
  MAIN_MENU,
  buildSubscriptionMenu,
  subscriptionMenuResponse,
  SUBSCRIPTIONS_BUTTON
} from './subscription-menu';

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
  env: LeadEnv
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

  return subscriptionMenuResponse(env, id);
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
    typeof messageId !== 'number'
  ) {
    return Response.json({ ok: true });
  }

  ctx.waitUntil(
    answerCallback(env, callback.id).catch(() => {
      console.warn('Callback acknowledgement failed');
    })
  );

  const subscriberId = 'tg-' + telegramId;

  if (data === 'sub:home') {
    return Response.json({
      method: 'sendMessage',
      chat_id: telegramId,
      text: 'Головне меню ProFin',
      reply_markup: MAIN_MENU
    });
  }

  const single = data.match(
    /^sub:(g|r):(\d+):([a-z0-9_-]{1,58})$/
  );

  const all = data.match(/^sub:a:(\d+)$/);

  if (!single && !all) {
    return subscriptionMenuResponse(env, telegramId);
  }

  const action = all
    ? 'a'
    : single![1] as 'g' | 'r';

  const revision = Number(
    all ? all[1] : single![2]
  );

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

  ctx.waitUntil(
    syncPendingConsents(env, subscriberId).catch(() => {
      console.warn('Consent synchronization failed');
    })
  );

  try {
    const menu = await buildSubscriptionMenu(
      env,
      telegramId
    );

    return Response.json({
      method: 'editMessageText',
      chat_id: telegramId,
      message_id: messageId,
      ...menu,
      text: result.applied
        ? menu.text
        : 'Меню було застарілим. Спробуйте ще раз.\n\n'
          + menu.text
    });
  } catch {
    return Response.json({
      method: 'sendMessage',
      chat_id: telegramId,
      text: result.applied
        ? 'Зміни збережено. Відкрийте меню підписок повторно.'
        : 'Меню застаріло. Відкрийте його повторно.',
      reply_markup: MAIN_MENU
    });
  }
}