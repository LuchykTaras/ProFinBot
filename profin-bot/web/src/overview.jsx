import './overview.css';

import React, { useEffect, useState } from 'react';
import {
  Filter, FileText, CalendarClock, Calendar,
  AlertCircle, Users, TrendingUp, RefreshCw,
  CircleCheck, Plus,
} from 'lucide-react';
import './overview.css';

const dateFormat = new Intl.DateTimeFormat('uk-UA', {
  dateStyle: 'short',
  timeStyle: 'short',
  timeZone: 'Europe/Kyiv',
});

export function Overview({ expire }) {
  const [rows, setRows] = useState([]);
  const [status, setStatus] = useState('loading');
  const [subscribers, setSubscribers] = useState([]);
const [subscriberStatus, setSubscriberStatus] = useState('loading');
const [selectedMetric, setSelectedMetric] = useState(null);

async function refreshSubscribers() {
  setSubscriberStatus('loading');

  try {
    const res = await fetch('/api/subscribers', {
      cache: 'no-store',
      credentials: 'same-origin',
    });

    if (res.status === 401) return expire();
    if (!res.ok) throw new Error();

    const data = await res.json();

    if (!data.ok || !Array.isArray(data.rows)) {
      throw new Error();
    }

    setSubscribers(data.rows);
    setSubscriberStatus('ready');
  } catch {
    setSubscriberStatus('error');
  }
}

  async function refresh() {
  void refreshSubscribers();
  setStatus('loading');

    try {
      const res = await fetch('/api/leads', {
        cache: 'no-store',
        credentials: 'same-origin',
      });

      if (res.status === 401) return expire();
      if (!res.ok) throw new Error();

      const data = await res.json();

      if (!Array.isArray(data.rows)) throw new Error();

      setRows(data.rows);
      setStatus('ready');
    } catch {
      setStatus('error');
    }
  }

  useEffect(() => {
    void refresh();
  }, []);

  const newLeads = rows.filter(
    row => String(row[5]).trim() === 'Нова'
  ).length;

  const metrics = [
    {
      label: 'Активні воронки',
      value: null,
      icon: Filter,
    },
    {
      label: 'Нові заявки',
      value: status === 'ready' ? newLeads : null,
      icon: FileText,
      connected: true,
    },
    {
      label: 'Аудити очікують призначення',
      value: null,
      icon: CalendarClock,
    },
    {
      label: 'Заплановані повідомлення',
      value: null,
      icon: Calendar,
    },
    {
      label: 'Помилки доставки',
      value: null,
      icon: AlertCircle,
    },
    {
  label: 'Кількість підписників',
  value: subscriberStatus === 'ready'
    ? subscribers.length
    : null,
  icon: Users,
  connected: true,
  metricStatus: subscriberStatus,
  sourceLabel: 'За даними Telegram',
},
    {
      label: 'Конверсія в заявку',
      value: null,
      icon: TrendingUp,
    },
  ];

  const events = [...rows]
    .sort((a, b) =>
      (Date.parse(b[4]) || 0) -
      (Date.parse(a[4]) || 0)
    )
    .slice(0, 10);

  return (
    <main className="overview-view">
      <div className="overview-heading">
        <div>
          <h2>Операційний огляд</h2>
          <p>Ключові показники системи ProFin</p>
        </div>

        <button
          type="button"
          className="overview-refresh"
          onClick={refresh}
          disabled={
          status === 'loading' ||
          subscriberStatus === 'loading'
          }
        >
          <RefreshCw size={18} />
          Оновити
        </button>
      </div>

      {status === 'error' && (
        <p className="overview-error" role="alert">
          Не вдалося завантажити дані.
          Спробуйте оновити сторінку.
        </p>
      )}

      <section
        className="overview-grid"
        aria-label="Ключові показники"
      >
        {metrics.map(({
       label,
       value,
       icon: Icon,
       connected,
       metricStatus = status,
       sourceLabel = 'За даними CRM',
       }) => (
          <button
          type="button"
          className="overview-card overview-card-clickable"
          key={label}
          onClick={() => setSelectedMetric(label)}
          >
            <div className="overview-card-icon">
              <Icon size={24} />
            </div>

            <h3>{label}</h3>

            <div className="overview-value">
              {value ?? '—'}
            </div>

            <p>
  {!connected
    ? 'Джерело не підключено'
    : metricStatus === 'loading'
      ? 'Завантаження…'
      : metricStatus === 'error'
        ? 'Дані недоступні'
        : sourceLabel}
</p>
          </button>
        ))}
      </section>

      <section className="overview-events">
        <div className="overview-events-heading">
          <h2>Останні події</h2>
          <span>Останні 10 заявок</span>
        </div>

        {status === 'loading' && (
          <p role="status">Завантажуємо події…</p>
        )}

        {status === 'ready' && events.length === 0 && (
          <p>Подій поки немає.</p>
        )}

        {status === 'ready' && events.map(
          ([id, name, phone, source, date]) => (
            <div className="overview-event" key={id}>
              <div className="overview-event-icon">
                <CircleCheck size={22} />
              </div>

              <div className="overview-event-info">
                <strong>Отримано нову заявку</strong>
                <span>{name} · {source}</span>
              </div>

              <time>
                {Number.isFinite(Date.parse(date))
                  ? dateFormat.format(new Date(date))
                  : date}
              </time>
            </div>
          )
        )}
      </section>

      {selectedMetric && (
  <div
    className="overview-overlay"
    onClick={() => setSelectedMetric(null)}
  >
    <aside
      className="overview-drawer"
      onClick={event => event.stopPropagation()}
      aria-label={selectedMetric}
    >
      <div className="overview-drawer-header">
        <h2>{selectedMetric}</h2>

        <button
          type="button"
          className="overview-drawer-close"
          aria-label="Закрити"
          onClick={() => setSelectedMetric(null)}
        >
          ×
        </button>
      </div>

      {selectedMetric === 'Нові заявки' ? (
        <>
          {status === 'loading' ? (
            <p>Завантаження…</p>
          ) : status === 'error' ? (
            <p>Дані тимчасово недоступні.</p>
          ) : (
            <>
              <div className="overview-drawer-total">
                {newLeads}
              </div>

              {rows
                .filter(row => String(row[5]).trim() === 'Нова')
                .sort((a, b) => Date.parse(b[4]) - Date.parse(a[4]))
                .map(([id, name, phone, source, date, state]) => (
                  <article
                    className="overview-detail-card"
                    key={id}
                  >
                    <h3>{name}</h3>
                    <p>Телефон: {phone}</p>
                    <p>Джерело: {source}</p>
                    <p>
                      Дата: {
                        Number.isFinite(Date.parse(date))
                          ? dateFormat.format(new Date(date))
                          : date
                      }
                    </p>
                    <span className="overview-detail-status">
                      {state}
                    </span>
                  </article>
                ))}

              {newLeads === 0 && (
                <p>Нових заявок немає.</p>
              )}
            </>
          )}
        </>
      ) : selectedMetric === 'Кількість підписників' ? (
  <>
    {subscriberStatus === 'loading' ? (
      <p>Завантаження…</p>
    ) : subscriberStatus === 'error' ? (
      <p>Дані тимчасово недоступні.</p>
    ) : (
      <>
        <div className="overview-drawer-total">
          {subscribers.length}
        </div>

        {subscribers.map(user => (
          <article
            className="overview-detail-card"
            key={user.subscriber_id}
          >
            <h3>
              {`${user.first_name || ''} ${user.last_name || ''}`.trim()
                || user.username
                || user.telegram_user_id}
            </h3>

            <p>Username: {user.username ? `@${user.username}` : '—'}</p>
            <p>Telegram ID: {user.telegram_user_id}</p>
            <p>Джерело: {user.source}</p>
            <p>
              Реєстрація: {
                Number.isFinite(Date.parse(user.created_at))
                  ? dateFormat.format(new Date(user.created_at))
                  : '—'
              }
            </p>
            <p>
              Остання активність: {
                Number.isFinite(Date.parse(user.last_activity_at))
                  ? dateFormat.format(new Date(user.last_activity_at))
                  : '—'
              }
            </p>

            <p>
              Статус: {user.status === 'active'
                ? 'Активний'
                : user.status}
            </p>
          </article>
        ))}

        {subscribers.length === 0 && (
          <p>Зареєстрованих учасників немає.</p>
        )}
      </>
    )}
  </>
) : (
  <div className="overview-detail-empty">
          <h3>Джерело не підключено</h3>
          <p>
            Інформація з’явиться після підключення
            відповідного модуля системи.
          </p>
        </div>
      )}
    </aside>
  </div>
)}
    </main>
  );
}