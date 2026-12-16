import type { LeadEnv } from './leads';
import { buildSubscriptionMenu } from './subscription-menu';

type RefreshEnv = LeadEnv & {
  TELEGRAM_BOT_TOKEN?: string;
};

type RefreshJob = {
  subscriber_id: string;
  message_id: number;
  revision: number;
  pending_topics: string;
  next_retry_at: number;
};

export async function sendTrackedSubscriptionMenu(
  env: RefreshEnv,
  telegramId: number,
  messageId?: number,
  expectedRevision?: number
): Promise<Response> {
  const db = env.AUDIT_DB;
  const subscriberId = 'tg-' + telegramId;

  const menu = await buildSubscriptionMenu(
    env,
    telegramId,
    expectedRevision
  );

  const buttons = menu.reply_markup.inline_keyboard.flat();

  const home = buttons.find(button =>
    button.callback_data.startsWith('sub:v2:h:')
  );

  const revision = Number(
    home?.callback_data.split(':')[3]
  );

  if (!Number.isSafeInteger(revision) || revision <= 0) {
    throw new Error('Invalid menu revision');
  }

  const pendingTopics = buttons
    .filter(button => button.text.startsWith('⏳'))
    .map(button => button.callback_data.split(':')[4]);

  if (!env.TELEGRAM_BOT_TOKEN) {
    throw new Error('Telegram token missing');
  }

  const method = messageId === undefined
    ? 'sendMessage'
    : 'editMessageText';

  const response = await fetch(
    `https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/${method}`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        chat_id: telegramId,
        ...(messageId === undefined
          ? {}
          : { message_id: messageId }),
        ...menu
      }),
      signal: AbortSignal.timeout(5000)
    }
  );

  const result = await response.json() as {
    ok?: boolean;
    result?: {
      message_id?: number;
    };
  };

  if (!response.ok || result.ok !== true) {
    throw new Error('Telegram menu update failed');
  }

  const actualMessageId =
    messageId ?? result.result?.message_id;

  if (
    typeof actualMessageId !== 'number' ||
    !Number.isSafeInteger(actualMessageId) ||
    actualMessageId <= 0
  ) {
    throw new Error('Invalid message ID');
  }

  if (pendingTopics.length === 0) {
    await db.prepare(`
      DELETE FROM consent_menu_refresh
      WHERE subscriber_id = ?
        AND revision <= ?
    `).bind(subscriberId, revision).run();

  } else {
    await db.prepare(`
      INSERT INTO consent_menu_refresh (
        subscriber_id,
        message_id,
        revision,
        pending_topics,
        next_retry_at
      )
      SELECT ?, ?, ?, ?, 0
      WHERE EXISTS (
        SELECT 1
        FROM consent_menu_revision
        WHERE subscriber_id = ?
          AND revision = ?
      )
      ON CONFLICT(subscriber_id)
      DO UPDATE SET
        message_id = excluded.message_id,
        revision = excluded.revision,
        pending_topics = excluded.pending_topics,
        next_retry_at = 0
      WHERE consent_menu_refresh.revision
        <= excluded.revision
    `).bind(
      subscriberId,
      actualMessageId,
      revision,
      JSON.stringify(pendingTopics),
      subscriberId,
      revision
    ).run();
  }

  return Response.json({ ok: true });
}

export async function refreshConsentMenu(
  env: RefreshEnv,
  subscriberId: string
) {
  const db = env.AUDIT_DB;
  const now = Date.now();
  const lease = now + 60_000;

  const job = await db.prepare(`
    UPDATE consent_menu_refresh
    SET next_retry_at = ?
    WHERE subscriber_id = ?
      AND next_retry_at <= ?
    RETURNING *
  `)
    .bind(lease, subscriberId, now)
    .first<RefreshJob>();

  if (!job) {
    return;
  }

  const current = await db.prepare(`
    SELECT revision
    FROM consent_menu_revision
    WHERE subscriber_id = ?
  `)
    .bind(subscriberId)
    .first<{ revision: number }>();

  if (!current || current.revision !== job.revision) {
    await db.prepare(`
      DELETE FROM consent_menu_refresh
      WHERE subscriber_id = ?
        AND revision = ?
        AND next_retry_at = ?
    `)
      .bind(subscriberId, job.revision, lease)
      .run();

    return;
  }

  const states = await db.prepare(`
    SELECT topic_id
    FROM consent_state
    WHERE subscriber_id = ?
      AND status = 'granted'
      AND sync_status != 'synced'
  `)
    .bind(subscriberId)
    .all<{ topic_id: string }>();

  const pending = new Set(
    states.results.map(state => state.topic_id)
  );

  const tracked = JSON.parse(
    job.pending_topics
  ) as string[];

  if (tracked.every(topic => pending.has(topic))) {
    return;
  }

  const nextRevision = job.revision + 1;

  if (!Number.isSafeInteger(nextRevision)) {
    throw new Error('Revision limit reached');
  }

  const results = await db.batch([
    db.prepare(`
      UPDATE consent_menu_refresh
      SET revision = ?
      WHERE subscriber_id = ?
        AND revision = ?
        AND next_retry_at = ?
        AND EXISTS (
          SELECT 1
          FROM consent_menu_revision
          WHERE subscriber_id = ?
            AND revision = ?
        )
    `).bind(
      nextRevision,
      subscriberId,
      job.revision,
      lease,
      subscriberId,
      job.revision
    ),

    db.prepare(`
      UPDATE consent_menu_revision
      SET revision = ?
      WHERE subscriber_id = ?
        AND revision = ?
        AND EXISTS (
          SELECT 1
          FROM consent_menu_refresh
          WHERE subscriber_id = ?
            AND revision = ?
            AND next_retry_at = ?
        )
    `).bind(
      nextRevision,
      subscriberId,
      job.revision,
      subscriberId,
      nextRevision,
      lease
    )
  ]);

  if (
    results[0].meta.changes !== 1 ||
    results[1].meta.changes !== 1
  ) {
    return;
  }

  await sendTrackedSubscriptionMenu(
    env,
    Number(subscriberId.slice(3)),
    job.message_id,
    nextRevision
  );
}

export async function refreshPendingSubscriptionMenus(
  env: RefreshEnv
) {
  const jobs = await env.AUDIT_DB.prepare(`
    SELECT subscriber_id
    FROM consent_menu_refresh
    WHERE next_retry_at <= ?
    ORDER BY next_retry_at
    LIMIT 3
  `)
    .bind(Date.now())
    .all<{ subscriber_id: string }>();

  for (const job of jobs.results) {
    try {
      await refreshConsentMenu(
        env,
        job.subscriber_id
      );
    } catch {
      console.warn('Consent menu refresh failed');
    }
  }
}