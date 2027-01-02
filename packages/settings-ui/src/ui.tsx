import type { ButtonHTMLAttributes, InputHTMLAttributes, ReactNode } from 'react';

export function Card({ children, className = '' }: { children: ReactNode; className?: string }) {
  return (
    <section
      className={`rounded-[var(--radius-card)] border border-[var(--color-border)] bg-[var(--color-surface)] p-6 shadow-sm ${className}`}
    >
      {children}
    </section>
  );
}

export function Button({
  variant = 'primary',
  className = '',
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: 'primary' | 'secondary' | 'danger' }) {
  const styles = {
    primary: 'bg-[var(--color-accent)] text-[var(--color-accent-contrast)] hover:opacity-90',
    secondary:
      'border border-[var(--color-border)] text-[var(--color-text)] hover:bg-[var(--color-bg)]',
    danger: 'bg-[var(--color-danger)] text-white hover:opacity-90',
  }[variant];
  return (
    <button
      className={`rounded-xl px-4 py-2 font-medium transition max-lg:min-h-11 disabled:cursor-not-allowed disabled:opacity-50 ${styles} ${className}`}
      {...props}
    />
  );
}

export function Input(props: InputHTMLAttributes<HTMLInputElement>) {
  return (
    <input
      className="w-full rounded-xl border border-[var(--color-border)] bg-[var(--color-bg)] px-3 py-2 text-[var(--color-text)]"
      {...props}
    />
  );
}
