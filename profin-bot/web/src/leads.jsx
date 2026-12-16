import React, { useEffect, useState } from 'react';

function api(path, options) {
  return fetch('/api/' + path, { ...options, cache: 'no-store', credentials: 'same-origin' });
}

export function Cabinet({ children }) {
  const [session, setSession] = useState('loading');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api('session').then(res => setSession(res.ok ? 'ready' : res.status === 401 ? 'login' : 'error'))
      .catch(() => setSession('error'));
  }, []);

  async function login(event) {
    event.preventDefault();
    const password = new FormData(event.currentTarget).get('password');
    setBusy(true);
    setError('');
    try {
      const res = await api('login', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password }),
      });
      if (res.ok) setSession('ready');
      else setError(res.status === 401 ? 'Невірний пароль.' : 'Вхід тимчасово недоступний.');
    } catch {
      setError('Сервер не відповідає.');
    } finally {
      setBusy(false);
    }
  }

  async function logout() {
    try {
      if (!(await api('logout', { method: 'POST' })).ok) throw new Error();
      setSession('login');
      setError('');
    } catch {
      setError('Не вдалося вийти. Спробуй ще раз.');
    }
  }

  if (session === 'ready') {
    return <>{error && <p role="alert">{error}</p>}{children({ logout, expire: () => setSession('login') })}</>;
  }

  return (
    <main className="cabinet-login">
      <h1>Вхід до ProFin</h1>
      {session === 'loading' ? <p role="status">Перевіряємо вхід…</p> : session === 'error'
        ? <p role="alert">Сервіс входу недоступний. Онови сторінку.</p>
        : <form onSubmit={login}>
          <label htmlFor="cabinet-password">Пароль кабінету</label>
          <input id="cabinet-password" name="password" type="password" autoComplete="current-password" required />
          <button disabled={busy}>{busy ? 'Вхід…' : 'Увійти'}</button>
          {error && <p role="alert">{error}</p>}
        </form>}
    </main>
  );
}

const dateFormat = new Intl.DateTimeFormat('uk-UA', {
  dateStyle: 'short', timeStyle: 'short', timeZone: 'Europe/Kyiv',
});

export function Leads({ expire }) {
  const [rows, setRows] = useState([]);
  const [status, setStatus] = useState('loading');

  async function refresh() {
    setStatus('loading');
    try {
      const res = await api('leads');
      if (res.status === 401) return expire();
      if (!res.ok) throw new Error();
      const data = await res.json();
      setRows(data.rows);
      setStatus('ready');
    } catch {
      setStatus('error');
    }
  }

  useEffect(() => { void refresh(); }, []);

  return (
    <main className="leads-view">
      <button type="button" disabled={status === 'loading'} onClick={refresh}>Оновити</button>
      {status === 'loading' && <p role="status">Завантажуємо заявки…</p>}
      {status === 'error' && <p role="alert">Не вдалося завантажити заявки.</p>}
      {status === 'ready' && (rows.length ? (
        <table>
          <thead><tr>{['Ім’я', 'Телефон', 'Джерело', 'Дата', 'Статус'].map(label =>
            <th scope="col" key={label}>{label}</th>
          )}</tr></thead>
          <tbody>{rows.map(([id, name, phone, source, date, state]) =>
            <tr key={id}><td>{name}</td><td>{phone}</td><td>{source}</td>
              <td>{Number.isFinite(Date.parse(date)) ? dateFormat.format(new Date(date)) : date}</td>
              <td>{state}</td></tr>
          )}</tbody>
        </table>
      ) : <p>Заявок поки немає.</p>)}
    </main>
  );
}