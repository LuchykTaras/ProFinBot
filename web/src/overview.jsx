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

  async function refresh() {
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
      value: null,
      icon: Users,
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
          disabled={status === 'loading'}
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
        {metrics.map(({ label, value, icon: Icon, connected }) => (
          <article className="overview-card" key={label}>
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
                : status === 'loading'
                  ? 'Завантаження…'
                  : status === 'error'
                    ? 'Дані недоступні'
                    : 'За даними CRM'}
            </p>
          </article>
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
    </main>
  );
}