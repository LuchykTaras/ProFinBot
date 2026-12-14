import { auditMessage, leadsApi, type LeadEnv } from './leads';
import { registerSubscriber } from './subscribers';

type BotEnv = LeadEnv & { TELEGRAM_WEBHOOK_SECRET?: string };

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
    if (!secret || request.headers.get('X-Telegram-Bot-Api-Secret-Token') !== secret) {
      return new Response('Forbidden', { status: 403 });
    }

    const update = await request.json().catch(() => null) as {
      message?: Parameters<typeof auditMessage>[0];
    } | null;
    if (!update) return new Response('Invalid JSON', { status: 400 });

ctx.waitUntil(
  registerSubscriber(update.message, env).catch(() => {
    console.warn('Subscriber synchronization failed');
  })
);

try {
  return await auditMessage(update.message, env);
    } catch {
      console.warn('audit-lead temporarily unavailable');
      return new Response('Retry', { status: 503 });
    }
  },
};