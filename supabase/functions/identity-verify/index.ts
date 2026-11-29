// Identity checks for students, powered by Didit (https://didit.me).
//
// POST multipart/form-data with the student's session (Authorization: Bearer <JWT>):
//   kind=nin       nin=<11 digits>             selfie=<image>   NIN looked up at NIMC and face-matched
//   kind=document  front=<image> [back=<image>] selfie=<image>   passport / ID card / driver's licence scan,
//                                                                 then the selfie is matched to its photo
// Replies { status: "approved" | "declined" | "review", reason?, sandbox }.
//
// Secret: DIDIT_API_KEY (Supabase › Edge Functions › Secrets), or public.internal_secrets 'didit_api_key'.
// sk_test_ keys are Didit's sandbox: nothing real is checked and results are simulated.

import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const DIDIT = "https://verification.didit.me/v3";
const DAILY_TRIES = 5;
const FACE_THRESHOLD = Number(Deno.env.get("DIDIT_FACE_THRESHOLD") || 45);

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...CORS, "Content-Type": "application/json" },
  });
}

type Status = "approved" | "declined" | "review";
type Verdict = {
  status: Status;
  reason?: string;
  documentType?: string;
  idLast4?: string;
  holderName?: string;
  requestId?: string;
};
type Warning = { risk?: string; short_description?: string };
type Profile = { first_name?: string | null; last_name?: string | null; full_name?: string | null; date_of_birth?: string | null };

class DiditError extends Error {
  constructor(public code: number, message: string) {
    super(message);
  }
}

const words = (s?: string | null) =>
  (s ?? "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .split(/[^a-z]+/)
    .filter((w) => w.length > 1);

/** True when the name on the ID shares at least one name with the student's profile. */
function namesOverlap(idName: string | undefined, p: Profile) {
  const mine = new Set([...words(p.full_name), ...words(p.first_name), ...words(p.last_name)]);
  if (!mine.size || !idName) return true;
  return words(idName).some((w) => mine.has(w));
}

function firstWarning(list: unknown): string | undefined {
  const w = (Array.isArray(list) ? list : [])[0] as Warning | undefined;
  return w?.short_description || w?.risk;
}

function mapStatus(s: unknown): Status {
  if (s === "Approved") return "approved";
  if (s === "Declined") return "declined";
  return "review";
}

async function didit(key: string, path: string, form: FormData) {
  const res = await fetch(`${DIDIT}${path}`, {
    method: "POST",
    headers: { "x-api-key": key },
    body: form,
    signal: AbortSignal.timeout(45_000),
  });
  const body = await res.json().catch(() => ({}));
  if (res.status === 403) throw new DiditError(503, "ID checks aren't set up yet. Try again later.");
  if (res.status === 402) throw new DiditError(503, "ID checks are paused right now. Try again later.");
  if (res.status === 429) throw new DiditError(429, "Too many ID checks right now. Try again in a few minutes.");
  if (res.status >= 500) throw new DiditError(502, "The ID service is down. Try again shortly.");
  return { status: res.status, body: body as Record<string, unknown> };
}

async function checkNin(key: string, uid: string, nin: string, selfie: File, p: Profile): Promise<Verdict> {
  const form = new FormData();
  form.set("issuing_state", "NGA");
  form.set("services", "nga_national_id_facial");
  form.set("national_id", nin);
  form.set("selfie", selfie, selfie.name || "selfie.jpg");
  if (p.first_name) form.set("first_name", p.first_name);
  if (p.last_name) form.set("last_name", p.last_name);
  if (p.date_of_birth) form.set("date_of_birth", p.date_of_birth);
  form.set("vendor_data", uid);

  const { status, body } = await didit(key, "/database-validation/", form);
  if (status === 400) {
    return { status: "declined", reason: "Check the NIN and try again.", idLast4: nin.slice(-4) };
  }
  const dv = (body.database_validation ?? {}) as Record<string, unknown>;
  const warnings = (dv.warnings ?? body.warnings) as Warning[] | undefined;
  const risks = (warnings ?? []).map((w) => w.risk);
  const source = (dv.source_data ?? {}) as Record<string, unknown>;
  const holderName = [source.first_name, source.middle_name, source.last_name].filter(Boolean).join(" ") || undefined;
  const base = { idLast4: nin.slice(-4), documentType: "NIN", holderName, requestId: String(body.request_id ?? "") };

  if (risks.includes("BIOMETRIC_NO_MATCH")) {
    return { ...base, status: "declined", reason: "Your selfie doesn't match the photo NIMC has for this NIN." };
  }
  if (risks.includes("DOCUMENT_NOT_FOUND")) {
    return { ...base, status: "declined", reason: "That NIN wasn't found. Check the number and try again." };
  }
  const verdict = mapStatus(dv.status);
  if (verdict === "approved") {
    const v = (dv.validations ?? {}) as Record<string, string>;
    if (v.full_name === "no_match") {
      return { ...base, status: "review", reason: "The name on your NIN doesn't match your profile name." };
    }
  }
  return { ...base, status: verdict, reason: verdict === "approved" ? undefined : firstWarning(warnings) };
}

function base64ToBlob(data: string) {
  const raw = data.replace(/^data:[^,]+,/, "");
  const bin = atob(raw);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type: "image/jpeg" });
}

async function portraitBlob(portrait: string) {
  if (/^https?:\/\//.test(portrait)) {
    const res = await fetch(portrait, { signal: AbortSignal.timeout(15_000) });
    return res.ok ? await res.blob() : null;
  }
  return base64ToBlob(portrait);
}

async function checkDocument(
  key: string,
  uid: string,
  front: File,
  back: File | null,
  selfie: File,
  p: Profile,
  sandbox: boolean,
): Promise<Verdict> {
  const form = new FormData();
  form.set("front_image", front, front.name || "front.jpg");
  if (back) form.set("back_image", back, back.name || "back.jpg");
  form.set("save_api_request", "false");
  form.set("vendor_data", uid);

  const { status, body } = await didit(key, "/id-verification/", form);
  if (status === 400) {
    return { status: "declined", reason: "We couldn't read that document. Take a clear photo with all four corners showing." };
  }
  const iv = (body.id_verification ?? {}) as Record<string, unknown>;
  const docNo = String(iv.document_number ?? iv.personal_number ?? "");
  const base = {
    documentType: String(iv.document_type ?? "") || undefined,
    idLast4: docNo ? docNo.slice(-4) : undefined,
    holderName: String(iv.full_name ?? "") || undefined,
    requestId: String(body.request_id ?? ""),
  };
  const verdict = mapStatus(iv.status);
  if (verdict !== "approved") return { ...base, status: verdict, reason: firstWarning(iv.warnings) };

  // The cropped portrait when Didit returns one, otherwise the whole front photo (it shows the same face).
  const portrait = typeof iv.portrait_image === "string" && iv.portrait_image ? await portraitBlob(iv.portrait_image) : null;

  const fm = new FormData();
  fm.set("user_image", selfie, selfie.name || "selfie.jpg");
  fm.set("ref_image", portrait ?? front, portrait ? "portrait.jpg" : front.name || "front.jpg");
  fm.set("face_match_score_decline_threshold", String(FACE_THRESHOLD));
  fm.set("rotate_image", "true");
  fm.set("save_api_request", "false");
  fm.set("vendor_data", uid);
  const match = await didit(key, "/face-match/", fm);
  const face = (match.body.face_match ?? {}) as Record<string, unknown>;
  if (face.status !== "Approved") {
    return { ...base, status: "declined", reason: "Your selfie doesn't match the photo on the document." };
  }
  // Sandbox always reads the document as "Sandbox User", so only compare names on live checks.
  if (!sandbox && !namesOverlap(base.holderName, p)) {
    return { ...base, status: "review", reason: "The name on the document doesn't match your profile name." };
  }
  return { ...base, status: "approved" };
}

const clean = (v?: string | null) => v?.trim().replace(/^["']|["']$/g, "") || "";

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

  let key = clean(Deno.env.get("DIDIT_API_KEY"));
  if (!key) {
    const { data } = await admin.from("internal_secrets").select("value").eq("key", "didit_api_key").maybeSingle();
    key = clean((data as { value?: string } | null)?.value);
  }
  if (!key) return json({ error: "ID checks aren't set up yet. Try again later." }, 503);
  const sandbox = key.startsWith("sk_test_");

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
  const selfie = file("selfie");
  if (kind !== "nin" && kind !== "document") return json({ error: "Choose NIN or document." }, 400);
  if (!selfie) return json({ error: "Take a selfie first." }, 400);
  for (const f of [selfie, file("front"), file("back")]) {
    if (f && f.size > 5 * 1024 * 1024) return json({ error: "That photo is too large. Try again with a smaller one." }, 413);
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

  const { data: profile } = await admin
    .from("profiles")
    .select("first_name, last_name, full_name, date_of_birth")
    .eq("id", user.id)
    .maybeSingle();
  const p = (profile ?? {}) as Profile;

  let verdict: Verdict;
  try {
    if (kind === "nin") {
      const nin = String(form.get("nin") ?? "").replace(/\D/g, "");
      if (nin.length !== 11) return json({ error: "Your NIN has 11 digits." }, 400);
      verdict = await checkNin(key, user.id, nin, selfie, p);
    } else {
      const front = file("front");
      if (!front) return json({ error: "Take a photo of the front of your document." }, 400);
      verdict = await checkDocument(key, user.id, front, file("back"), selfie, p, sandbox);
    }
  } catch (e) {
    if (e instanceof DiditError) return json({ error: e.message }, e.code);
    const timeout = e instanceof DOMException && (e.name === "TimeoutError" || e.name === "AbortError");
    console.error("didit_failed", e instanceof Error ? e.message : String(e));
    return json({ error: timeout ? "The ID check took too long. Try again." : "Couldn't reach the ID service. Try again." }, 502);
  }

  const { error } = await admin.rpc("record_identity_check", {
    p_user: user.id,
    p_kind: kind,
    p_status: verdict.status,
    p_sandbox: sandbox,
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

  return json({ status: verdict.status, reason: verdict.reason, sandbox });
});
