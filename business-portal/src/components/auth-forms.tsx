"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { FormEvent, useEffect, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { Button, Field, Input } from "@/components/ui";

function PasswordField({
  name,
  autoComplete,
  placeholder,
  minLength = 6,
}: {
  name: string;
  autoComplete: string;
  placeholder?: string;
  minLength?: number;
}) {
  const [show, setShow] = useState(false);
  return (
    <div className="relative">
      <Input
        name={name}
        type={show ? "text" : "password"}
        required
        autoComplete={autoComplete}
        minLength={minLength}
        placeholder={placeholder}
        className="pr-16"
      />
      <button
        type="button"
        onClick={() => setShow((v) => !v)}
        className="absolute inset-y-0 right-0 px-3 text-xs font-medium text-muted hover:text-fg"
      >
        {show ? "Hide" : "Show"}
      </button>
    </div>
  );
}

export function LoginForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [mode, setMode] = useState<"login" | "forgot" | "recovery">("login");
  const [email, setEmail] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    const supabase = createClient();
    const code = searchParams.get("code");
    if (code) {
      void supabase.auth.exchangeCodeForSession(code).then(({ error: exErr }) => {
        if (!exErr) setMode("recovery");
      });
    }
    const { data: sub } = supabase.auth.onAuthStateChange((event) => {
      if (event === "PASSWORD_RECOVERY") {
        setMode("recovery");
        setError(null);
        setMessage(null);
      }
    });
    return () => sub.subscription.unsubscribe();
  }, [searchParams]);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setLoading(true);
    setError(null);
    setMessage(null);

    const form = new FormData(event.currentTarget);
    const supabase = createClient();

    if (mode === "forgot") {
      const targetEmail = String(form.get("email") || email).trim();
      const { error: resetErr } = await supabase.auth.resetPasswordForEmail(targetEmail, {
        redirectTo: `${window.location.origin}/login`,
      });
      setLoading(false);
      if (resetErr) {
        setError(resetErr.message);
        return;
      }
      setMessage("Check your email for a password reset link.");
      return;
    }

    if (mode === "recovery") {
      const pw = String(form.get("password") || "");
      const pw2 = String(form.get("password_confirm") || "");
      if (pw.length < 8) {
        setLoading(false);
        setError("Use at least 8 characters.");
        return;
      }
      if (pw !== pw2) {
        setLoading(false);
        setError("Passwords do not match.");
        return;
      }
      const { error: updErr } = await supabase.auth.updateUser({ password: pw });
      setLoading(false);
      if (updErr) {
        setError(updErr.message);
        return;
      }
      router.push("/dashboard");
      router.refresh();
      return;
    }

    const loginEmail = String(form.get("email") || "");
    const password = String(form.get("password") || "");
    const { error: signInError } = await supabase.auth.signInWithPassword({
      email: loginEmail,
      password,
    });

    setLoading(false);

    if (signInError) {
      setError(signInError.message);
      return;
    }

    const next = searchParams.get("next");
    router.push(next && next.startsWith("/") ? next : "/dashboard");
    router.refresh();
  }

  if (mode === "recovery") {
    return (
      <form onSubmit={onSubmit} className="space-y-4">
        <Field label="New password">
          <PasswordField name="password" autoComplete="new-password" minLength={8} placeholder="At least 8 characters" />
        </Field>
        <Field label="Confirm password">
          <PasswordField name="password_confirm" autoComplete="new-password" minLength={8} />
        </Field>
        {error ? (
          <p className="rounded-md border border-danger/30 bg-surface px-3 py-2 text-sm text-danger">{error}</p>
        ) : null}
        <Button type="submit" disabled={loading} className="w-full">
          {loading ? "Saving…" : "Set new password"}
        </Button>
      </form>
    );
  }

  if (mode === "forgot") {
    return (
      <form onSubmit={onSubmit} className="space-y-4">
        <Field label="Work email">
          <Input
            name="email"
            type="email"
            required
            autoComplete="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="you@business.com"
          />
        </Field>
        {error ? (
          <p className="rounded-md border border-danger/30 bg-surface px-3 py-2 text-sm text-danger">{error}</p>
        ) : null}
        {message ? (
          <p className="rounded-md border border-success/30 bg-surface px-3 py-2 text-sm text-success">{message}</p>
        ) : null}
        <Button type="submit" disabled={loading} className="w-full">
          {loading ? "Sending…" : "Send reset link"}
        </Button>
        <button
          type="button"
          onClick={() => {
            setMode("login");
            setError(null);
            setMessage(null);
          }}
          className="block w-full text-center text-xs font-medium text-muted hover:text-fg"
        >
          Back to log in
        </button>
      </form>
    );
  }

  return (
    <form onSubmit={onSubmit} className="space-y-4">
      <Field label="Work email">
        <Input
          name="email"
          type="email"
          required
          autoComplete="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          placeholder="you@business.com"
        />
      </Field>
      <div className="space-y-1.5">
        <div className="flex items-center justify-between">
          <span className="text-sm font-medium text-fg">Password</span>
          <button
            type="button"
            onClick={() => {
              setMode("forgot");
              setError(null);
              setMessage(null);
            }}
            className="text-xs font-medium text-muted hover:text-fg"
          >
            Forgot password?
          </button>
        </div>
        <PasswordField name="password" autoComplete="current-password" />
      </div>
      {error ? (
        <p className="rounded-md border border-danger/30 bg-surface px-3 py-2 text-sm text-danger">
          {error}
        </p>
      ) : null}
      <Button type="submit" disabled={loading} className="w-full">
        {loading ? "Signing in…" : "Log in"}
      </Button>
    </form>
  );
}

export function SignupForm({
  intent = "business",
  redirectTo = "/dashboard",
}: {
  intent?: "business" | "lecturer" | "school" | "support" | "staff";
  redirectTo?: string;
} = {}) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setLoading(true);
    setError(null);
    setMessage(null);

    const form = new FormData(event.currentTarget);
    const fullName = String(form.get("full_name") || "");
    const email = String(form.get("email") || "");
    const password = String(form.get("password") || "");
    if (form.get("terms") !== "on") {
      setLoading(false);
      setError("Please agree to the Terms of Service and Privacy Policy.");
      return;
    }
    if (password.length < 8) {
      setLoading(false);
      setError("Use a password with at least 8 characters.");
      return;
    }
    const supabase = createClient();

    const { data, error: signUpError } = await supabase.auth.signUp({
      email,
      password,
      options: {
        data: {
          full_name: fullName,
          signup_intent: intent,
          terms_accepted: true,
          consent_version: "2026-11",
        },
      },
    });

    setLoading(false);

    if (signUpError) {
      setError(signUpError.message);
      return;
    }

    if (!data.session) {
      setMessage("Check your email to confirm your account, then log in.");
      return;
    }

    router.push(redirectTo);
    router.refresh();
  }

  return (
    <form onSubmit={onSubmit} className="space-y-4">
      <Field label="Full name">
        <Input
          name="full_name"
          required
          autoComplete="name"
          placeholder={intent === "business" ? "Business owner name" : "Your full name"}
        />
      </Field>
      <Field label="Work email">
        <Input
          name="email"
          type="email"
          required
          autoComplete="email"
          placeholder="you@business.com"
        />
      </Field>
      <Field label="Password">
        <PasswordField
          name="password"
          autoComplete="new-password"
          minLength={8}
          placeholder="At least 8 characters"
        />
      </Field>
      <label className="flex items-start gap-3 rounded-2xl border border-border bg-surface/60 p-3 text-sm text-muted">
        <input name="terms" type="checkbox" className="mt-0.5" required />
        <span>
          I agree to the{" "}
          <Link href="/terms" target="_blank" className="font-medium text-fg underline underline-offset-2">
            Terms
          </Link>{" "}
          and{" "}
          <Link href="/privacy" target="_blank" className="font-medium text-fg underline underline-offset-2">
            Privacy Policy
          </Link>
          {intent === "business" ? (
            <>
              , and{" "}
              <Link
                href="/business-rules"
                target="_blank"
                className="font-medium text-fg underline underline-offset-2"
              >
                Business rules
              </Link>
            </>
          ) : null}
          .
        </span>
      </label>
      {error ? (
        <p className="rounded-md border border-danger/30 bg-surface px-3 py-2 text-sm text-danger">
          {error}
        </p>
      ) : null}
      {message ? (
        <p className="rounded-md border border-success/30 bg-surface px-3 py-2 text-sm text-success">
          {message}
        </p>
      ) : null}
      <Button type="submit" disabled={loading} className="w-full">
        {loading ? "Creating account…" : "Create account"}
      </Button>
    </form>
  );
}

export function SignupTypePicker({
  options,
}: {
  options: { href: string; label: string; hint?: string }[];
}) {
  const router = useRouter();
  const [selected, setSelected] = useState(options[0]?.href ?? "/signup/business");
  const current = options.find((o) => o.href === selected);

  return (
    <div className="space-y-4">
      <Field label="Account type">
        <select
          value={selected}
          onChange={(e) => setSelected(e.target.value)}
          className="h-11 w-full rounded-2xl border border-border bg-bg px-3 text-sm outline-none focus:border-accent"
        >
          {options.map((o) => (
            <option key={o.href} value={o.href}>
              {o.label}
            </option>
          ))}
        </select>
      </Field>
      {current?.hint ? <p className="text-xs text-muted">{current.hint}</p> : null}
      <Button type="button" className="w-full" onClick={() => router.push(selected)}>
        Continue
      </Button>
    </div>
  );
}
