import type { ButtonHTMLAttributes, InputHTMLAttributes, ReactNode, SelectHTMLAttributes, TextareaHTMLAttributes } from 'react';

import { cn } from '@/lib/utils';

/**
 * The few shapes every page is built from. Plain elements with the design
 * tokens applied; no state of their own except what the DOM gives them.
 */
type Variant = 'primary' | 'ghost' | 'accent' | 'quiet';
type Size = 'md' | 'sm' | 'lg';

const variants: Record<Variant, string> = {
  primary: 'bg-ink text-bg hover:opacity-85',
  ghost: 'bg-transparent border-line-strong text-ink hover:bg-surface',
  accent: 'bg-accent text-accent-ink hover:brightness-105',
  quiet: 'bg-transparent text-ink-2 hover:text-ink',
};
const sizes: Record<Size, string> = { md: 'h-10 px-4 text-sm rounded-[10px]', sm: 'h-8 px-3 text-[13px] rounded-lg', lg: 'h-12 px-6 text-[15px] rounded-xl' };

export function Button({ variant = 'primary', size = 'md', className, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; size?: Size }) {
  return (
    <button
      {...rest}
      className={cn(
        'inline-flex items-center justify-center gap-2 font-medium border border-transparent whitespace-nowrap transition-[background,opacity,border-color] duration-150 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed active:translate-y-px',
        variants[variant],
        sizes[size],
        className,
      )}
    />
  );
}

export function Card({ className, children }: { className?: string; children: ReactNode }) {
  return <div className={cn('bg-surface border border-line rounded-[14px]', className)}>{children}</div>;
}

export function Eyebrow({ children, className }: { children: ReactNode; className?: string }) {
  return <span className={cn('font-mono text-xs tracking-[0.04em] uppercase text-ink-3', className)}>{children}</span>;
}

export function Field({ label, hint, htmlFor, children, className, status }: { label: ReactNode; hint?: ReactNode; htmlFor?: string; children: ReactNode; className?: string; status?: 'ok' | 'err' | 'warn' }) {
  return (
    <div className={cn('grid gap-1.5', className)}>
      <label htmlFor={htmlFor} className="text-[13px] font-medium text-ink">
        {label}
      </label>
      {children}
      {hint && <p className={cn('text-xs leading-relaxed', status === 'ok' ? 'text-good' : status === 'err' ? 'text-critical' : status === 'warn' ? 'text-medium' : 'text-ink-3')}>{hint}</p>}
    </div>
  );
}

const control =
  'w-full h-10 px-3 text-sm bg-bg border border-line-strong rounded-[9px] text-ink placeholder:text-ink-3 focus:outline-2 focus:outline-accent focus:-outline-offset-1 focus:border-transparent disabled:opacity-50';

export function Input({ className, mono, ...rest }: InputHTMLAttributes<HTMLInputElement> & { mono?: boolean }) {
  return <input {...rest} className={cn(control, mono && 'font-mono text-[13px]', className)} />;
}

export function Textarea({ className, mono, ...rest }: TextareaHTMLAttributes<HTMLTextAreaElement> & { mono?: boolean }) {
  return <textarea {...rest} className={cn(control, 'h-auto min-h-10 py-2.5 resize-y', mono && 'font-mono text-[13px]', className)} />;
}

export function Select({ className, ...rest }: SelectHTMLAttributes<HTMLSelectElement>) {
  return <select {...rest} className={cn(control, className)} />;
}

export function Chip({ on, children, className, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { on: boolean }) {
  return (
    <button
      type="button"
      aria-pressed={on}
      {...rest}
      className={cn(
        'h-9 px-3.5 rounded-full border text-sm inline-flex items-center gap-2 transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed',
        on ? 'bg-ink text-bg border-ink' : 'bg-bg text-ink border-line-strong hover:border-ink-3',
        className,
      )}>
      <span className={cn('w-2 h-2 rounded-full', on ? 'bg-bg/60' : 'bg-ink-3/50')} />
      {children}
    </button>
  );
}

export function Seg<T extends string>({ value, options, onChange, disabled, label }: { value: T; options: { v: T; label: string; off?: boolean }[]; onChange: (v: T) => void; disabled?: boolean; label: string }) {
  return (
    <div role="group" aria-label={label} className="inline-flex border border-line-strong rounded-[9px] p-[3px] bg-bg gap-0.5">
      {options.map((o) => (
        <button
          key={o.v}
          type="button"
          aria-pressed={value === o.v}
          disabled={disabled || o.off}
          onClick={() => onChange(o.v)}
          className={cn(
            'h-[30px] px-3 rounded-[7px] text-[13px] cursor-pointer transition-colors disabled:opacity-35 disabled:cursor-not-allowed',
            value === o.v ? 'bg-surface text-ink shadow-[0_1px_2px_rgba(0,0,0,.08)]' : 'text-ink-2 hover:text-ink',
          )}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Switch({ on, disabled, onClick, label }: { on: boolean; disabled?: boolean; onClick: () => void; label: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      disabled={disabled}
      onClick={onClick}
      className={cn('relative shrink-0 w-10 h-6 rounded-full border transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed', on ? 'bg-accent border-accent' : 'bg-surface-2 border-line-strong')}>
      <span className={cn('absolute top-[2px] left-[2px] w-[18px] h-[18px] rounded-full bg-surface shadow-[0_1px_2px_rgba(0,0,0,.2)] transition-transform', on && 'translate-x-4')} />
    </button>
  );
}

export function Pill({ tone = 'neutral', children, className }: { tone?: 'neutral' | 'good' | 'warn' | 'bad' | 'accent'; children: ReactNode; className?: string }) {
  const tones = {
    neutral: 'text-ink-2 border-line bg-surface',
    good: 'text-good border-good/35 bg-good/8',
    warn: 'text-medium border-medium/40 bg-medium/8',
    bad: 'text-critical border-critical/35 bg-critical/8',
    accent: 'text-accent border-accent/35 bg-accent-soft',
  };
  return <span className={cn('inline-flex items-center gap-1.5 px-2.5 py-[3px] rounded-full text-xs font-medium border whitespace-nowrap', tones[tone], className)}>{children}</span>;
}

export function Dot({ tone }: { tone: 'good' | 'warn' | 'bad' | 'neutral' | 'accent' }) {
  const c = { good: 'bg-good', warn: 'bg-medium', bad: 'bg-critical', neutral: 'bg-line-strong', accent: 'bg-accent' }[tone];
  return <span className={cn('inline-block w-[7px] h-[7px] rounded-full', c)} />;
}

export function Notice({ tone = 'neutral', children, className }: { tone?: 'neutral' | 'warn' | 'bad' | 'good'; children: ReactNode; className?: string }) {
  const tones = {
    neutral: 'border-line bg-surface text-ink-2',
    warn: 'border-medium/40 bg-medium/8 text-ink-2',
    bad: 'border-critical/40 bg-critical/8 text-ink',
    good: 'border-good/40 bg-good/8 text-ink-2',
  };
  return (
    <div role={tone === 'bad' ? 'alert' : undefined} className={cn('border rounded-xl px-4 py-3 text-sm leading-relaxed', tones[tone], className)}>
      {children}
    </div>
  );
}

export function Spinner({ className }: { className?: string }) {
  return (
    <svg className={cn('animate-spin', className)} width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <circle cx="12" cy="12" r="9" stroke="currentColor" strokeWidth="2.5" strokeOpacity=".25" />
      <path d="M21 12a9 9 0 0 0-9-9" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" />
    </svg>
  );
}

export function Check({ className }: { className?: string }) {
  return (
    <svg className={className} width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M20 6 9 17l-5-5" />
    </svg>
  );
}

export function Kbd({ children }: { children: ReactNode }) {
  return <kbd className="font-mono text-[12.5px] bg-bg border border-line rounded-md px-2 py-[3px] text-ink">{children}</kbd>;
}
