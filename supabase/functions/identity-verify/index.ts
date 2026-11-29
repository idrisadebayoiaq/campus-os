// Identity checks for students, powered by ID Analyzer (https://developer.idanalyzer.com).
//
// POST multipart/form-data with the student's session (Authorization: Bearer <JWT>):
//   kind=nin       nin=<11 digits>  front=<photo of NIN slip or card>  selfie=<photo>
//   kind=document  front=<photo>    [back=<photo>]                     selfie=<photo>
//                  (international passport, national ID card, driver's licence, voter's card)
// One /scan call reads the document (OCR, forgery checks) and face-matches the selfie to the photo on it.
// Replies { status: "approved" | "declined" | "review", reason?, sandbox }.
// Reviews are finished in the ID Analyzer portal and reported back to idanalyzer-webhook.
//
// Secrets: ID_ANALYZER_API_KEY and ID_ANALYZER_PROFILE (env), or public.internal_secrets
// 'id_analyzer_api_key' and 'id_analyzer_profile'.

import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const API = "https://api2.idanalyzer.com";
const DAILY_TRIES = 5;

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...CORS, "Content-Type": "application/json" },
  });
}

type Status = "approved" | "declined" | "review";
type Warning = { code?: string; decision?: string; description?: string };
type Scan = {
  transactionId?: string;
  decision?: string;
  warning?: Warning[];
  data?: Record<string, unknown>;
  scores?: { faceCompare?: number };
};
type Profile = { first_name?: string | null; last_name?: string | null; full_name?: string | null };

const clean = (v?: string | null) => v?.trim().replace(/^["']|["']$/g, "") || "";

const words = (s?: string | null) =>
  (s ?? "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .split(/[^a-z]+/)
    .filter((w) => w.length > 1);

/** True when the name on the document shares at least one name with the student's profile. */
function namesOverlap(idName: string | undefined, p: Profile) {
  const mine = new Set([...words(p.full_name), ...words(p.first_name), ...words(p.last_name)]);
  if (!mine.size || !idName) return true;
  return words(idName).some((w) => mine.has(w));
}

/** ID Analyzer returns extracted fields as lists: [{ value, ... }]. */
function field(data: Record<string, unknown>, key: string): string | undefined {
  const v = data[key];
  if (Array.isArray(v)) {
    const first = v[0] as { value?: unknown } | undefined;
    return first?.value ? String(first.value) : undefined;
  }
  if (typeof v === "string" && v) return v;
  return undefined;
}

function reasonFrom(warnings: Warning[] | undefined) {
  const list = warnings ?? [];
  const w = list.find((x) => x.decision === "reject") ?? list.find((x) => x.decision === "review");
  return w?.description || undefined;
}

async function b64(f: File) {
  const bytes = new Uint8Array(await f.arrayBuffer());
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

class ProviderError extends Error {
  constructor(
    public code: number,
    message: string,
  ) {
    super(message);
  }
}

async function scan(key: string, body: Record<string, unknown>): Promise<{ status: number; body: Scan & { error?: { code?: string; message?: string } } }> {
  const res = await fetch(`${API}/scan`, {
    method: "POST",
    headers: { "X-API-KEY": key, "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(60_000),
  });
  const parsed = await res.json().catch(() => ({}));
  return { status: res.status, body: parsed };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "Use POST" }, 405);

  const url = Deno.env.get("SUPABASE_URL")!;
  const anon = Deno.env.get("SUPABASE_ANON_KEY")!;
  const service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

  const userClient = createClient(url, anon, {
    global: { headers: { Authorization: req.headers.get("Authorization") ?? "" } },
    auth: { persistSession: false },
  });
  const {
    data: { user },
  } = await userClient.auth.getUser();
  if (!user) return json({ error: "Sign in to verify your ID." }, 401);

  const admin = createClient(url, service, { auth: { persistSession: false } });

  let key = clean(Deno.env.get("ID_ANALYZER_API_KEY"));
  let profileId = clean(Deno.env.get("ID_ANALYZER_PROFILE"));
  if (!key || !profileId) {
    const { data } = await admin.from("internal_secrets").select("key, value").in("key", ["id_analyzer_api_key", "id_analyzer_profile"]);
    for (const row of (data ?? []) as { key: string; value: string }[]) {
      if (row.key === "id_analyzer_api_key" && !key) key = clean(row.value);
      if (row.key === "id_analyzer_profile" && !profileId) profileId = clean(row.value);
    }
  }
  if (!key || !profileId) return json({ error: "ID checks aren't set up yet. Try again later." }, 503);

  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return json({ error: "Send the photos as a form upload." }, 400);
  }
  const kind = String(form.get("kind") ?? "");
  const file = (name: string) => {
    const v = form.get(name);
    return v instanceof File && v.size > 0 ? v : null;
  };
  if (kind !== "nin" && kind !== "document") return json({ error: "Choose NIN or document." }, 400);
  const selfie = file("selfie");
  const front = file("front");
  const back = file("back");
  if (!selfie) return json({ error: "Take a selfie first." }, 400);
  if (!front) return json({ error: "Take a photo of your document first." }, 400);
  for (const f of [selfie, front, back]) {
    if (f && f.size > 5 * 1024 * 1024) return json({ error: "That photo is too large. Try again with a smaller one." }, 413);
  }

  let nin = "";
  if (kind === "nin") {
    nin = String(form.get("nin") ?? "").replace(/\D/g, "");
    if (nin.length !== 11) return json({ error: "Your NIN has 11 digits." }, 400);
  }

  const since = new Date(Date.now() - 24 * 3600 * 1000).toISOString();
  const { count } = await admin
    .from("identity_checks")
    .select("id", { count: "exact", head: true })
    .eq("user_id", user.id)
    .gte("created_at", since);
  if ((count ?? 0) >= DAILY_TRIES) {
    return json({ error: "You've used today's ID checks. Try again tomorrow or upload your student ID instead." }, 429);
  }

  const { data: profile } = await admin.from("profiles").select("first_name, last_name, full_name").eq("id", user.id).maybeSingle();
  const p = (profile ?? {}) as Profile;

  const body: Record<string, unknown> = {
    profile: profileId,
    document: await b64(front),
    face: await b64(selfie),
    restrictType: kind === "nin" ? "I" : "IPD",
    customData: user.id,
  };
  if (back) body.documentBack = await b64(back);
  if (nin) body.verifyDocumentNumber = nin;

  let verdict: { status: Status; reason?: string; idLast4?: string; holderName?: string; requestId?: string; documentType?: string };
  try {
    const { status, body: res } = await scan(key, body);
    if (status === 401 || status === 403) throw new ProviderError(503, "ID checks aren't set up yet. Try again later.");
    if (status === 402 || status === 429) throw new ProviderError(503, "ID checks are paused right now. Try again later.");
    if (status === 400 || status === 415) {
      const msg = res.error?.message ?? "";
      if (/corrupt|format|not supported/i.test(msg)) {
        return json({ error: "We couldn't read that photo. Use a clear JPG or PNG with all four corners showing." }, 400);
      }
      throw new ProviderError(400, "We couldn't read that photo. Retake it and try again.");
    }
    if (status >= 500 || !res.decision) throw new ProviderError(502, "The ID service is down. Try again shortly.");

    const data = res.data ?? {};
    const docNo = field(data, "documentNumber") ?? field(data, "personalNumber") ?? "";
    const holderName = field(data, "fullName") ?? field(data, "fullname");
    const warnings = res.warning ?? [];
    const base = {
      requestId: res.transactionId ? String(res.transactionId) : undefined,
      idLast4: docNo ? docNo.slice(-4) : undefined,
      holderName,
      documentType: kind === "nin" ? "NIN" : field(data, "documentType") || "ID document",
    };
    if (res.decision === "accept") {
      verdict = { ...base, status: "approved" };
    } else if (res.decision === "reject") {
      verdict = { ...base, status: "declined", reason: reasonFrom(warnings) || "We couldn't verify that document. Try clearer photos." };
    } else {
      verdict = { ...base, status: "review", reason: reasonFrom(warnings) };
    }
    // Name on the document must roughly match the student's profile; otherwise a person reviews it.
    if (verdict.status === "approved" && !namesOverlap(holderName, p)) {
      verdict = { ...base, status: "review", reason: "The name on the document doesn't match your profile name." };
    }
  } catch (e) {
    if (e instanceof ProviderError) return json({ error: e.message }, e.code);
    const timeout = e instanceof DOMException && (e.name === "TimeoutError" || e.name === "AbortError");
    console.error("idanalyzer_failed", e instanceof Error ? e.message : String(e));
    return json({ error: timeout ? "The ID check took too long. Try again." : "Couldn't reach the ID service. Try again." }, 502);
  }

  const { error } = await admin.rpc("record_identity_check", {
    p_user: user.id,
    p_kind: kind,
    p_status: verdict.status,
    p_sandbox: false,
    p_request_id: verdict.requestId || null,
    p_document_type: verdict.documentType || null,
    p_id_last4: verdict.idLast4 || null,
    p_holder_name: verdict.holderName || null,
    p_reason: verdict.reason || null,
  });
  if (error) {
    console.error("record_identity_check", error.message);
    return json({ error: "Your check finished but we couldn't save it. Try again." }, 500);
  }

  return json({ status: verdict.status, reason: verdict.reason, sandbox: false });
});
