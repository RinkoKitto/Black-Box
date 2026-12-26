"use client";

import type { InputHTMLAttributes, TextareaHTMLAttributes, SelectHTMLAttributes, ReactNode } from "react";

/* ── Input ── */
type InputProps = InputHTMLAttributes<HTMLInputElement> & {
  className?: string;
};

export function Input({ className, ...rest }: InputProps) {
  return <input className={`ui-input ${className ?? ""}`} {...rest} />;
}

/* ── Textarea ── */
type TextareaProps = TextareaHTMLAttributes<HTMLTextAreaElement> & {
  className?: string;
};

export function Textarea({ className, ...rest }: TextareaProps) {
  return <textarea className={`ui-textarea ${className ?? ""}`} {...rest} />;
}

/* ── Select ── */
type SelectProps = SelectHTMLAttributes<HTMLSelectElement> & {
  className?: string;
  children: ReactNode;
};

export function Select({ className, children, ...rest }: SelectProps) {
  return (
    <select className={`ui-select ${className ?? ""}`} {...rest}>
      {children}
    </select>
  );
}

/* ── Toggle ── */
export function Toggle({
  checked,
  onChange,
  className,
  disabled,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  className?: string;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      className={`ui-toggle ${className ?? ""}`}
      data-ui="toggle"
      data-checked={checked ? "" : undefined}
      disabled={disabled}
      onClick={() => onChange(!checked)}
    >
      <span className="ui-toggle-knob" />
    </button>
  );
}
