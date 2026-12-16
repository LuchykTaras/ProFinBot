import type { LeadEnv } from './leads';

export type ConsentStatus = 'granted' | 'revoked';

export type ConsentInput = {
  subscriber_id: string;
  topic_id: string;
  status: ConsentStatus;
  source: string;
  event_id: string;
  consent_version: string;
  changed_at: number;
};

type ConsentEvent = ConsentInput & {
  consent_id: string;
  sync_status: string;
};

export const CONSENT_VERSION = '1.0';

async function consentRequest(
  env: LeadEnv,
  action: string,
  payload: Record<string, unknown> = {}
) {
  const url = new URL(env.SHEETS_URL);

  if (
    url.origin !== 'https://script.google.com' ||
    !/^\/macros\/s\/[\w-]+\/exec$/.test(url.pathname) ||
    !env.PROFIN_SHEETS_SECRET
  ) {
    throw new Error('Consent configuration invalid');
  }

  const signal = AbortSignal.timeout(12_000);

  let res = await fetch(url, {
    method: 'POST',
    redirect: 'manual',
    signal,
    headers: {
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      ...payload,
      action,
      secret: env.PROFIN_SHEETS_SECRET
    })
  });

  if (res.status === 302 || res.status === 303) {
    const redirect = new URL(
      res.headers.get('Location') ?? ''
    );

    if (
      redirect.origin !==
      'https://script.googleusercontent.com'
    ) {
      throw new Error('Invalid consent redirect');
    }

    res = await fetch(redirect, {
      redirect: 'manual',
      signal
    });
  }

  if (!res.ok) {
    throw new Error('Consent HTTP error');
  }

  const data = await res.json() as {
    ok?: boolean;
    rows?: string[][];
    consent_id?: string;
    created?: boolean;
  };

  if (data.ok !== true) {
    throw new Error('Consent request failed');
  }

  return data;
}

export async function listSubscriptionTopics(
  env: LeadEnv
) {
  const data = await consentRequest(
    env,
    'topics_list'
  );

  if (!Array.isArray(data.rows)) {
    throw new Error('Invalid topics response');
  }

  return data.rows
    .filter(row => row[3] === 'active')
    .map(row => ({
      topic_id: row[0],
      name: row[1],
      description: row[2],
      status: row[3],
      sort_order: Number(row[4])
    }))
    .sort((a, b) => a.sort_order - b.sort_order);
}

export async function listConsentHistory(
  env: LeadEnv,
  subscriberId: string
) {
  if (!/^tg-[1-9]\d{0,15}$/.test(subscriberId)) {
    throw new Error('Invalid subscriber ID');
  }

  const data = await consentRequest(
    env,
    'consents_list',
    { subscriber_id: subscriberId }
  );

  if (!Array.isArray(data.rows)) {
    throw new Error('Invalid consents response');
  }

  return data.rows;
}

export async function syncConsent(
  env: LeadEnv,
  consentId: string
) {
  const db = env.AUDIT_DB;

  const event = await db.prepare(`
    SELECT *
    FROM consent_events
    WHERE consent_id = ?
  `)
    .bind(consentId)
    .first<ConsentEvent>();

  if (!event) {
    throw new Error('Consent event not found');
  }

  if (event.sync_status === 'synced') {
    return true;
  }

  const now = Date.now();

const claimed = await db.prepare(`
  UPDATE consent_events
  SET next_retry_at = ?
  WHERE consent_id = ?
    AND sync_status != 'synced'
    AND next_retry_at <= ?
`)
  .bind(now + 60_000, consentId, now)
  .run();

if (claimed.meta.changes !== 1) {
  return false;
}

  try {
    const result = await consentRequest(
      env,
      'consent_record',
      {
        consent: {
          subscriber_id: event.subscriber_id,
          topic_id: event.topic_id,
          status: event.status,
          source: event.source,
          event_id: event.event_id,
          consent_version: event.consent_version,
          changed_at: new Date(
            event.changed_at
          ).toISOString()
        }
      }
    );

    if (result.consent_id !== consentId) {
      throw new Error('Consent ID mismatch');
    }

    await db.batch([
      db.prepare(`
        UPDATE consent_events
        SET sync_status = 'synced',
        synced_at = ?,
        next_retry_at = 0,
        last_error = NULL
        WHERE consent_id = ?
      `).bind(Date.now(), consentId),

      db.prepare(`
        UPDATE consent_state
        SET sync_status = 'synced'
        WHERE subscriber_id = ?
          AND topic_id = ?
          AND last_event_id = ?
      `).bind(
        event.subscriber_id,
        event.topic_id,
        event.event_id
      )
    ]);

    return true;

  } catch {
    await db.batch([
      db.prepare(`
        UPDATE consent_events
        SET sync_status = 'error',
            sync_attempts = sync_attempts + 1,
            next_retry_at = ?,
            last_error = 'Synchronization failed'
        WHERE consent_id = ?
          AND sync_status != 'synced'
      `).bind(Date.now() + 60_000, consentId),

      db.prepare(`
        UPDATE consent_state
        SET sync_status = 'error'
        WHERE subscriber_id = ?
          AND topic_id = ?
          AND last_event_id = ?
          AND sync_status != 'synced'
      `).bind(
        event.subscriber_id,
        event.topic_id,
        event.event_id
      )
    ]);

    return false;
  }
}

export async function recordConsent(
  env: LeadEnv,
  input: ConsentInput
) {
  if (
    !/^tg-[1-9]\d{0,15}$/.test(input.subscriber_id) ||
    !/^[a-z0-9_-]{1,64}$/.test(input.topic_id) ||
    !['granted', 'revoked'].includes(input.status) ||
    !/^[a-zA-Z0-9_-]{1,64}$/.test(input.source) ||
    !/^[a-zA-Z0-9:_-]{1,128}$/.test(input.event_id) ||
    !/^[a-zA-Z0-9._-]{1,32}$/.test(input.consent_version) ||
    !Number.isSafeInteger(input.changed_at) ||
    input.changed_at <= 0 ||
    input.changed_at > Date.now()
  ) {
    throw new Error('Invalid consent event');
  }

  const consentId = [
    input.subscriber_id,
    input.topic_id,
    input.event_id
  ].join(':');

  const db = env.AUDIT_DB;

  await db.batch([
    db.prepare(`
      INSERT INTO consent_events (
        consent_id,
        subscriber_id,
        topic_id,
        event_id,
        status,
        source,
        consent_version,
        changed_at
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(consent_id) DO NOTHING
    `).bind(
      consentId,
      input.subscriber_id,
      input.topic_id,
      input.event_id,
      input.status,
      input.source,
      input.consent_version,
      input.changed_at
    ),

    db.prepare(`
      INSERT INTO consent_state (
        subscriber_id,
        topic_id,
        status,
        consent_version,
        last_event_id,
        changed_at,
        sync_status
      )
      SELECT
        subscriber_id,
        topic_id,
        status,
        consent_version,
        event_id,
        changed_at,
        sync_status
      FROM consent_events
      WHERE consent_id = ?
      ON CONFLICT(subscriber_id, topic_id)
      DO UPDATE SET
        status = excluded.status,
        consent_version = excluded.consent_version,
        last_event_id = excluded.last_event_id,
        changed_at = excluded.changed_at,
        sync_status = excluded.sync_status
      WHERE
        excluded.changed_at > consent_state.changed_at
        OR (
          excluded.changed_at = consent_state.changed_at
          AND excluded.status = 'revoked'
          AND consent_state.status = 'granted'
        )
    `).bind(consentId)
  ]);

  const synced = await syncConsent(env, consentId);

  return {
    consent_id: consentId,
    synced
  };
}

export async function applyConsentAction(
  env: LeadEnv,
  subscriberId: string,
  revision: number,
  eventId: string,
  action: 'g' | 'r' | 'a',
  topicId = ''
) {
  const db = env.AUDIT_DB;
  const now = Date.now();
  const status = action === 'g' ? 'granted' : 'revoked';

  if (
    !/^tg-[1-9]\d{0,15}$/.test(subscriberId) ||
    !Number.isSafeInteger(revision) ||
    revision <= 0 ||
    revision >= Number.MAX_SAFE_INTEGER ||
    !/^[a-zA-Z0-9:_-]{1,128}$/.test(eventId) ||
    !['g', 'r', 'a'].includes(action) ||
    (action !== 'a' &&
      !/^[a-z0-9_-]{1,58}$/.test(topicId))
  ) {
    throw new Error('Invalid consent action');
  }

  const guard = `
    EXISTS (
      SELECT 1 FROM consent_menu_revision
      WHERE subscriber_id = ?
        AND revision = ?
    )
  `;

  const insert = action === 'a'
    ? db.prepare(`
        INSERT INTO consent_events (
          consent_id,
          subscriber_id,
          topic_id,
          event_id,
          status,
          source,
          consent_version,
          changed_at
        )
        SELECT
          subscriber_id || ':' || topic_id || ':' || ?,
          subscriber_id,
          topic_id,
          ?,
          'revoked',
          'telegram',
          ?,
          MAX(?, changed_at + 1)
        FROM consent_state
        WHERE subscriber_id = ?
        AND status = 'granted'
        AND ${guard}
      `).bind(
        eventId,
        eventId,
        CONSENT_VERSION,
        now,
        subscriberId,
        subscriberId,
        revision
      )
    : db.prepare(`
        INSERT INTO consent_events (
          consent_id,
          subscriber_id,
          topic_id,
          event_id,
          status,
          source,
          consent_version,
          changed_at
        )
        SELECT
          ?, ?, ?, ?, ?, 'telegram', ?,
          MAX(?, COALESCE((
            SELECT changed_at + 1
            FROM consent_state
            WHERE subscriber_id = ?
              AND topic_id = ?
          ), 0))
        WHERE ${guard}
      `).bind(
        `${subscriberId}:${topicId}:${eventId}`,
        subscriberId,
        topicId,
        eventId,
        status,
        CONSENT_VERSION,
        now,
        subscriberId,
        topicId,
        subscriberId,
        revision
      );

  const results = await db.batch([
    insert,

    db.prepare(`
      INSERT INTO consent_state (
        subscriber_id,
        topic_id,
        status,
        consent_version,
        last_event_id,
        changed_at,
        sync_status
      )
      SELECT
        subscriber_id,
        topic_id,
        status,
        consent_version,
        event_id,
        changed_at,
        sync_status
      FROM consent_events
      WHERE subscriber_id = ?
        AND event_id = ?
        AND ${guard}
      ON CONFLICT(subscriber_id, topic_id)
      DO UPDATE SET
        status = excluded.status,
        consent_version = excluded.consent_version,
        last_event_id = excluded.last_event_id,
        changed_at = excluded.changed_at,
        sync_status = excluded.sync_status
      WHERE excluded.changed_at > consent_state.changed_at
    `).bind(
      subscriberId,
      eventId,
      subscriberId,
      revision
    ),

    db.prepare(`
      UPDATE consent_menu_revision
      SET revision = revision + 1
      WHERE subscriber_id = ?
        AND revision = ?
    `).bind(subscriberId, revision)
  ]);

  const applied = results[2].meta.changes === 1;

return {
  applied,
  nextRevision: applied ? revision + 1 : null
};
}

export async function syncPendingConsents(
  env: LeadEnv,
  subscriberId?: string
) {
  const id = subscriberId ?? null;

  const events = await env.AUDIT_DB.prepare(`
    SELECT consent_id
    FROM consent_events
    WHERE sync_status != 'synced'
      AND next_retry_at <= ?
      AND (? IS NULL OR subscriber_id = ?)
    ORDER BY
      CASE
        WHEN next_retry_at = 0 THEN changed_at
        ELSE next_retry_at
      END,
      changed_at
    LIMIT 3
  `)
    .bind(Date.now(), id, id)
    .all<{ consent_id: string }>();

  await Promise.allSettled(
    events.results.map(event =>
      syncConsent(env, event.consent_id)
    )
  );
}

