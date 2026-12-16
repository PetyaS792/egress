import { useEffect, useRef, useState, type ReactNode } from 'react';

export function Section({ title, step, children }: { title: string; step?: number; children: ReactNode }) {
  return (
    <section className="border-b border-line px-4 py-4">
      <h2 className="mb-3 flex items-center gap-2 text-[1rem] font-semibold text-ink">
        {step !== undefined && (
          <span className="grid h-5 w-5 place-items-center rounded-full bg-plum text-[11px] text-white">{step}</span>
        )}
        {title}
      </h2>
      {children}
    </section>
  );
}

export function Btn({
  children, onClick, active, variant = 'default', className = '', disabled, title,
}: {
  children: ReactNode; onClick?: () => void; active?: boolean; variant?: 'default' | 'primary' | 'danger' | 'ghost';
  className?: string; disabled?: boolean; title?: string;
}) {
  const base = 'rounded-lg px-3 py-1.5 text-[1rem] font-medium transition disabled:opacity-40 disabled:cursor-not-allowed';
  const styles = {
    default: active
      ? 'bg-accent text-white'
      : 'bg-raised text-ink ring-1 ring-line hover:bg-line',
    primary: 'bg-accent text-white hover:bg-accent-bright shadow-[0_0_24px_-6px_var(--color-accent)]',
    danger: 'bg-raised text-red-600 ring-1 ring-red-500/40 hover:bg-red-500/10',
    ghost: 'text-ink-dim hover:bg-raised hover:text-ink',
  }[variant];
  return (
    <button type="button" title={title} disabled={disabled} onClick={onClick} className={`${base} ${styles} ${className}`}>
      {children}
    </button>
  );
}

export function NumberField({ label, value, onChange, min = 0, max = 500 }: { label: string; value: number; onChange: (v: number) => void; min?: number; max?: number }) {
  const [draft, setDraft] = useState(String(value));
  const isFocused = useRef(false);

  useEffect(() => {
    if (!isFocused.current) setDraft(String(value));
  }, [value]);

  const commit = () => {
    const entered = Number(draft);
    if (draft.trim() === '' || !Number.isFinite(entered)) {
      setDraft(String(value));
      return;
    }

    const next = Math.max(min, Math.min(max, entered));
    onChange(next);
    setDraft(String(next));
  };

  return (
    <label className="flex items-center justify-between gap-2 text-[1rem]">
      <span className="text-ink-dim">{label}</span>
      <input
        type="number"
        min={min}
        max={max}
        value={draft}
        onFocus={() => { isFocused.current = true; }}
        onChange={(e) => setDraft(e.target.value.replace(/^0+(?=\d)/, ''))}
        onBlur={() => {
          isFocused.current = false;
          commit();
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur();
        }}
        className="w-20 rounded-md border border-line bg-raised px-2 py-1 text-right text-ink tabular-nums focus:border-accent focus:outline-none"
      />
    </label>
  );
}

export function SliderField({
  label, value, min, max, step, onChange, className = '', suffix,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  onChange: (value: number) => void;
  className?: string;
  suffix?: string;
}) {
  const [draft, setDraft] = useState(String(value));
  const isFocused = useRef(false);
  const format = (v: number) => String(Number(v.toFixed(6)));

  useEffect(() => {
    if (!isFocused.current) setDraft(format(value));
  }, [value]);

  const commit = () => {
    const entered = Number(draft);
    if (draft.trim() === '' || !Number.isFinite(entered)) {
      setDraft(format(value));
      return;
    }

    const bounded = Math.max(min, Math.min(max, entered));
    const stepped = min + Math.round((bounded - min) / step) * step;
    const next = Number(Math.max(min, Math.min(max, stepped)).toFixed(6));
    onChange(next);
    setDraft(format(next));
  };

  return (
    <div className={`flex min-w-0 items-center gap-2 ${className}`}>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        aria-label={`${label} плъзгач`}
        onChange={(e) => onChange(Number(e.target.value))}
        className="min-w-0 flex-1 accent-accent"
      />
      <input
        type="number"
        min={min}
        max={max}
        step={step}
        value={draft}
        aria-label={label}
        onFocus={() => { isFocused.current = true; }}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => {
          isFocused.current = false;
          commit();
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur();
        }}
        className="w-20 rounded-md border border-line bg-raised px-2 py-1 text-right text-ink tabular-nums focus:border-accent focus:outline-none"
      />
      {suffix && <span className="text-ink-dim">{suffix}</span>}
    </div>
  );
}
