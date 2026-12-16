import { useState, type FormEvent } from 'react';
import { login, register, type AuthUser } from './api';
import egressIcon from '../assets/egress-icon.png';

type Props = {
  onAuthenticated: (user: AuthUser) => void;
  onDemo: () => void;
};

export default function AuthScreen({ onAuthenticated, onDemo }: Props) {
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [showPassword, setShowPassword] = useState(false);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const registering = mode === 'register';

  const changeMode = (next: 'login' | 'register') => {
    setMode(next);
    setError('');
  };

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError('');
    if (registering && password !== confirmation) {
      setError('Паролите не съвпадат.');
      return;
    }
    setBusy(true);
    try {
      const user = registering
        ? await register(name, email, password)
        : await login(email, password);
      onAuthenticated(user);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Възникна грешка. Опитайте отново.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="relative flex min-h-full items-center justify-center overflow-hidden bg-base px-4 py-10 sm:px-8">
      <div className="pointer-events-none absolute -left-32 -top-32 h-96 w-96 rounded-full bg-accent-bright/20 blur-3xl" />
      <div className="pointer-events-none absolute -bottom-40 -right-32 h-[28rem] w-[28rem] rounded-full bg-plum/10 blur-3xl" />
      <div className="relative grid w-full max-w-5xl overflow-hidden rounded-[2rem] bg-surface shadow-[0_30px_100px_-40px_rgba(29,30,44,.35)] ring-1 ring-black/5 lg:grid-cols-[1fr_0.88fr]">
        <section className="relative hidden min-h-[620px] flex-col justify-between overflow-hidden bg-gradient-to-br from-[#183b43] via-accent to-[#75a9a7] p-10 text-white lg:flex">
          <div className="absolute inset-0 opacity-20" style={{ backgroundImage: 'linear-gradient(rgba(255,255,255,.15) 1px, transparent 1px), linear-gradient(90deg, rgba(255,255,255,.15) 1px, transparent 1px)', backgroundSize: '36px 36px' }} />
          <div className="absolute -bottom-28 -right-24 h-80 w-80 rounded-full border border-white/20" />
          <div className="absolute -bottom-16 -right-12 h-56 w-56 rounded-full border border-white/20" />
          <div className="relative flex items-center gap-3">
            <img src={egressIcon} alt="" className="h-10 w-auto brightness-0 invert" />
            <span className="font-display text-2xl font-bold tracking-tight">Egress</span>
          </div>
          <div className="relative max-w-md">
            <div className="mb-5 grid h-12 w-12 place-items-center rounded-2xl bg-white/15 ring-1 ring-white/25">
              <svg viewBox="0 0 24 24" className="h-6 w-6" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M12 3 4.5 6v5.5c0 4.5 3.2 7.7 7.5 9.5 4.3-1.8 7.5-5 7.5-9.5V6L12 3Z" />
                <path d="m9 12 2 2 4-4" />
              </svg>
            </div>
            <h1 className="font-display text-4xl font-bold leading-tight tracking-tight">По-добра подготовка започва с ясна картина.</h1>
            <p className="mt-4 text-base leading-relaxed text-white/80">Създавайте собствени планове и симулации. Демо сградата е достъпна и без профил.</p>
          </div>
          <p className="relative text-sm text-white/70">Планирай. Симулирай. Подобри безопасността.</p>
        </section>

        <section className="flex items-center px-6 py-9 sm:px-10 lg:px-12">
          <div className="mx-auto w-full max-w-md">
            <a href="#" className="mb-10 inline-flex items-center gap-2.5 lg:hidden">
              <img src={egressIcon} alt="" className="h-8 w-auto" />
              <span className="font-display text-xl font-bold tracking-tight">Egress</span>
            </a>
            <p className="text-sm font-semibold uppercase tracking-[.18em] text-accent">Безопасност с план</p>
            <h2 className="mt-2 font-display text-3xl font-bold tracking-tight text-ink">
              {registering ? 'Създайте профил' : 'Добре дошли отново'}
            </h2>
            <p className="mt-2 text-sm leading-relaxed text-ink-dim">
              {registering ? 'Регистрирайте се, за да създадете собствени планове и симулации.' : 'Влезте, за да продължите към собствените си проекти.'}
            </p>

            <div className="mt-7 grid grid-cols-2 rounded-xl bg-raised p-1" role="tablist" aria-label="Избор на форма">
              <button type="button" role="tab" aria-selected={!registering} onClick={() => changeMode('login')} className={`rounded-lg px-3 py-2.5 text-sm font-semibold transition ${!registering ? 'bg-white text-ink shadow-sm' : 'text-ink-dim hover:text-ink'}`}>Вход</button>
              <button type="button" role="tab" aria-selected={registering} onClick={() => changeMode('register')} className={`rounded-lg px-3 py-2.5 text-sm font-semibold transition ${registering ? 'bg-white text-ink shadow-sm' : 'text-ink-dim hover:text-ink'}`}>Регистрация</button>
            </div>

            <form className="mt-6 space-y-4" onSubmit={submit}>
              {registering && (
                <label className="block text-sm font-semibold text-ink">
                  Име
                  <input autoComplete="name" required maxLength={80} value={name} onChange={(event) => setName(event.target.value)} className="mt-1.5 w-full rounded-xl border border-line bg-white px-4 py-3 font-normal outline-none transition placeholder:text-ink-dim/60 focus:border-accent focus:ring-4 focus:ring-accent/10" placeholder="Вашето име" />
                </label>
              )}
              <label className="block text-sm font-semibold text-ink">
                Имейл
                <input type="email" autoComplete="email" required maxLength={254} value={email} onChange={(event) => setEmail(event.target.value)} className="mt-1.5 w-full rounded-xl border border-line bg-white px-4 py-3 font-normal outline-none transition placeholder:text-ink-dim/60 focus:border-accent focus:ring-4 focus:ring-accent/10" placeholder="name@example.com" />
              </label>
              <label className="block text-sm font-semibold text-ink">
                Парола
                <span className="relative mt-1.5 block">
                  <input type={showPassword ? 'text' : 'password'} autoComplete={registering ? 'new-password' : 'current-password'} required minLength={registering ? 12 : undefined} maxLength={128} value={password} onChange={(event) => setPassword(event.target.value)} className="w-full rounded-xl border border-line bg-white px-4 py-3 pr-20 font-normal outline-none transition placeholder:text-ink-dim/60 focus:border-accent focus:ring-4 focus:ring-accent/10" placeholder={registering ? 'Минимум 12 символа' : 'Вашата парола'} />
                  <button type="button" onClick={() => setShowPassword((value) => !value)} className="absolute inset-y-0 right-3 my-auto h-9 rounded-md px-2 text-xs font-semibold text-accent hover:bg-accent/5" aria-label={showPassword ? 'Скрий паролата' : 'Покажи паролата'}>{showPassword ? 'Скрий' : 'Покажи'}</button>
                </span>
              </label>
              {registering && (
                <label className="block text-sm font-semibold text-ink">
                  Потвърди паролата
                  <input type={showPassword ? 'text' : 'password'} autoComplete="new-password" required minLength={12} maxLength={128} value={confirmation} onChange={(event) => setConfirmation(event.target.value)} className="mt-1.5 w-full rounded-xl border border-line bg-white px-4 py-3 font-normal outline-none transition placeholder:text-ink-dim/60 focus:border-accent focus:ring-4 focus:ring-accent/10" placeholder="Въведете паролата отново" />
                </label>
              )}

              {error && <p role="alert" className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm leading-relaxed text-red-700">{error}</p>}

              <button type="submit" disabled={busy} className="group flex w-full items-center justify-center gap-2 rounded-xl bg-accent px-4 py-3.5 font-semibold text-white shadow-[0_10px_25px_-10px_var(--color-accent)] transition hover:-translate-y-0.5 hover:bg-accent-bright disabled:cursor-wait disabled:opacity-70">
                {busy ? 'Моля, изчакайте…' : registering ? 'Създай профил' : 'Вход в профила'}
                {!busy && <svg viewBox="0 0 24 24" className="h-4 w-4 transition group-hover:translate-x-0.5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6" /></svg>}
              </button>
            </form>

            <button type="button" onClick={onDemo} className="mt-4 w-full rounded-xl border border-line px-4 py-3 text-sm font-semibold text-ink transition hover:bg-raised">
              Разгледай демо сградата без профил
            </button>
            <p className="mt-6 text-center text-xs leading-relaxed text-ink-dim">Сесията ви се пази защитено в HttpOnly cookie. Паролата ви не се съхранява в четим вид.</p>
          </div>
        </section>
      </div>
    </main>
  );
}
