import { syncPendingConsents } from './consents';
import { refreshPendingSubscriptionMenus } from './subscription-refresh';

import {
  handleSubscriptionMessage,
  handleSubscriptionCallback,
  type SubscriptionCallback
} from './subscription-handler';

import { auditMessage, leadsApi, type LeadEnv } from './leads';
import { registerSubscriber } from './subscribers';

type BotEnv = LeadEnv & {
  TELEGRAM_WEBHOOK_SECRET?: string;
  TELEGRAM_BOT_TOKEN?: string;
};

export default {
  async fetch(
  request: Request,
  env: BotEnv,
  ctx: ExecutionContext
): Promise<Response> {
    const { pathname } = new URL(request.url);

    if (pathname === '/' && request.method === 'GET') return new Response('ProFin Bot працює');
    if (pathname.startsWith('/api/')) return leadsApi(request, env, pathname);
    if (pathname !== '/telegram/webhook') return new Response('Not Found', { status: 404 });

    if (request.method !== 'POST') {
      return new Response('Method Not Allowed', { status: 405, headers: { Allow: 'POST' } });
    }

    const secret = env.TELEGRAM_WEBHOOK_SECRET;
    const receivedSecret = request.headers.get(
  'X-Telegram-Bot-Api-Secret-Token'
);

console.log('Webhook diagnostic', {
  secretExists: Boolean(secret),
  expectedLength: secret?.length ?? 0,
  receivedLength: receivedSecret?.length ?? 0,
  match: Boolean(secret) && secret === receivedSecret
});
    if (!secret || request.headers.get('X-Telegram-Bot-Api-Secret-Token') !== secret) {
      return new Response('Forbidden', { status: 403 });
    }

    const update = await request.json().catch(() => null) as {
      message?: Parameters<typeof auditMessage>[0];
      callback_query?: SubscriptionCallback;
    } | null;
    if (!update) return new Response('Invalid JSON', { status: 400 });

    if (update.callback_query) {
  try {
    return await handleSubscriptionCallback(
      update.callback_query,
      env,
      ctx
    ) ?? Response.json({ ok: true });
  } catch {
    console.warn('Subscription callback failed');
    return new Response('Retry', { status: 503 });
  }
}

ctx.waitUntil(
  registerSubscriber(update.message, env).catch(error => {
  console.warn(
    'Subscriber synchronization failed:',
    error instanceof Error
      ? `${error.name}: ${error.message}`
      : String(error)
  );
})
);

try {
  const subscriptionResponse =
    await handleSubscriptionMessage(
      update.message,
      env
    );

  if (subscriptionResponse) {
    return subscriptionResponse;
  }

  return await auditMessage(update.message, env);
    } catch (error) {
  console.warn(
    'audit-lead temporarily unavailable:',
    error instanceof Error
      ? `${error.name}: ${error.message}`
      : String(error)
  );

  return new Response('Retry', { status: 503 });
}
    },

  async scheduled(
    _controller: ScheduledController,
    env: BotEnv,
    _ctx: ExecutionContext
  ): Promise<void> {
    console.log('Consent scheduler started');

    await syncPendingConsents(env);
    await refreshPendingSubscriptionMenus(env);

    console.log('Consent scheduler completed');
  }
};