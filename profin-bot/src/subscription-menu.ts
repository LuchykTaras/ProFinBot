import type { LeadEnv } from './leads';
import {
  listSubscriptionTopics,
  CONSENT_VERSION
} from './consents';

export const SUBSCRIPTIONS_BUTTON = 'Налаштувати підписки';

export const MAIN_MENU = {
  keyboard: [
    [{ text: 'Залишити заявку' }],
    [{ text: SUBSCRIPTIONS_BUTTON }]
  ],
  resize_keyboard: true
};

type SubscriptionState = {
  topic_id: string;
  status: 'granted' | 'revoked';
  consent_version: string;
  sync_status: string;
};

export async function buildSubscriptionMenu(
  env: LeadEnv,
  telegramId: number,
  expectedRevision?: number
) {
  if (!Number.isSafeInteger(telegramId) || telegramId <= 0) {
    throw new Error('Invalid Telegram ID');
  }

  const subscriberId = 'tg-' + telegramId;

  const db = env.AUDIT_DB;
const topics = await listSubscriptionTopics(env);

const revisionStatement =
  expectedRevision === undefined
    ? db.prepare(`
        INSERT INTO consent_menu_revision (
          subscriber_id,
          revision
        )
        VALUES (?, 1)
        ON CONFLICT(subscriber_id)
        DO UPDATE SET revision = revision + 1
        RETURNING revision
      `).bind(subscriberId)
    : db.prepare(`
        SELECT revision
        FROM consent_menu_revision
        WHERE subscriber_id = ?
          AND revision = ?
      `).bind(subscriberId, expectedRevision);

const [revisionResult, states] = await db.batch([
  revisionStatement,

  db.prepare(`
    SELECT
      topic_id,
      status,
      consent_version,
      sync_status
    FROM consent_state
    WHERE subscriber_id = ?
  `).bind(subscriberId)
]);

const revisionRow = revisionResult.results[0] as
  { revision: number } | undefined;

if (
  !revisionRow ||
  !Number.isSafeInteger(revisionRow.revision) ||
  revisionRow.revision <= 0
) {
  throw new Error('Subscription menu expired');
}

const revision = revisionRow.revision;

  const stateMap = new Map<string, SubscriptionState>(
  (states.results as SubscriptionState[]).map(
    state => [state.topic_id, state]
  )
);

  const keyboard = topics.map(topic => {
    const state = stateMap.get(topic.topic_id);

    const granted =
      state?.status === 'granted' &&
      state.consent_version === CONSENT_VERSION &&
      state.sync_status === 'synced';

    const pending =
      state?.status === 'granted' &&
      state.sync_status !== 'synced';

    const label = granted
      ? '✅'
      : pending
        ? '⏳'
        : '⬜';

    const action = granted || pending ? 'r' : 'g';
    const callback = `sub:v2:${action}:${revision}:${topic.topic_id}`;

    if (new TextEncoder().encode(callback).length > 64) {
      throw new Error('Subscription callback too long');
    }

    return [{
      text: `${label} ${topic.name}`,
      callback_data: callback
    }];
  });

  keyboard.push([{
    text: '🔕 Відписатися від усіх',
    callback_data: `sub:v2:a:${revision}`
  }]);

  keyboard.push([{
    text: '🏠 Головне меню',
    callback_data: `sub:v2:h:${revision}`
  }]);

  return {
    text: [
      '🔔 Налаштування підписок',
      '',
      'Оберіть категорії матеріалів, які бажаєте отримувати від ProFin у Telegram.',
      '',
      ...topics.map(topic =>
        `${topic.name}: ${topic.description}`
      ),
      '',
      'Натискання невибраної категорії означає згоду на отримання відповідних повідомлень.',
      'Відкликати згоду можна в будь-який момент.',
      '',
      '✅ — підписка активна',
      '⬜ — підписка відсутня',
      '⏳ — очікується синхронізація'
    ].join('\n'),

    reply_markup: {
      inline_keyboard: keyboard
    }
  };
}

export async function subscriptionMenuResponse(
  env: LeadEnv,
  telegramId: number
) {
  const menu = await buildSubscriptionMenu(
    env,
    telegramId
  );

  return Response.json({
    method: 'sendMessage',
    chat_id: telegramId,
    ...menu
  });
}