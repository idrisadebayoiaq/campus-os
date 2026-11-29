// ID Analyzer webhook: a reviewer changed a student's ID check decision in the ID Analyzer portal.
// Set this URL as the webhook of the "CampusOS students" KYC profile.
//
// Each request is signed: X-IDA-Signature = "v1=" + HEX(HMAC_SHA256(secret, X-IDA-Timestamp + "." + rawBody)).
// Requests without a valid signature, or older than 5 minutes, are rejected.
//
// Secret: IDA_WEBHOOK_SECRET (Supabase › Edge Functions › Secrets), or public.internal_secrets 'id_analyzer_webhook_secret'.

import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const MAX_AGE_S = 300;

const clean = (v?: string | null) => v?.trim().replace(/^["']|["']$/g, "") || "";

function hex(buf: ArrayBuffer) {
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function sameText(a: string, b: string) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

async function sign(secret: string, payload: string) {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  return hex(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(payload)));
}

type Warning = { code?: string; decision?: string; description?: string };
type Payload = {
  event?: string;
  transactionId?: string;
  decision?: string;
  warning?: Warning[];
};

function reasonFrom(warnings: Warning[] | undefined) {
  const w = (warnings ?? []).find((x) => x.decision === "reject") ?? (warnings ?? []).find((x) => x.decision === "review");
  return w?.description || w?.code || undefined;
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return new Response("Use POST", { status: 405 });

  const url = Deno.env.get("SUPABASE_URL")!;
  const service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const admin = createClient(url, service, { auth: { persistSession: false } });

  let secret = clean(Deno.env.get("IDA_WEBHOOK_SECRET"));
  if (!secret) {
    const { data } = await admin.from("internal_secrets").select("value").eq("key", "id_analyzer_webhook_secret").maybeSingle();
    secret = clean((data as { value?: string } | null)?.value);
  }
  if (!secret) return new Response("not configured", { status: 503 });

  const raw = await req.text();
  const ts = req.headers.get("X-IDA-Timestamp") ?? "";
  const sig = req.headers.get("X-IDA-Signature") ?? "";
  const now = Math.floor(Date.now() / 1000);
  const tsNum = Number(ts);
  if (!ts || !Number.isFinite(tsNum) || Math.abs(now - tsNum) > MAX_AGE_S) {
    return new Response("stale or missing timestamp", { status: 401 });
  }
  const expected = "v1=" + (await sign(secret, `${ts}.${raw}`));
  if (!sameText(sig, expected)) return new Response("bad signature", { status: 401 });

  let body: Payload;
  try {
    body = JSON.parse(raw) as Payload;
  } catch {
    return new Response("bad json", { status: 400 });
  }

  // Only decision changes matter here; "new" and "delete" need no action.
  if (body.event !== "update" || !body.transactionId) {
    return new Response("ignored", { status: 200 });
  }

  const status =
    body.decision === "accept" ? "approved" : body.decision === "reject" ? "declined" : body.decision === "review" ? "review" : null;
  if (!status) return new Response("ignored", { status: 200 });

  const { data, error } = await admin.rpc("apply_identity_review", {
    p_request: body.transactionId,
    p_status: status,
    p_reason: status === "approved" ? null : reasonFrom(body.warning) ?? null,
  });
  if (error) {
    console.error("apply_identity_review", error.message);
    return new Response("retry", { status: 500 });
  }
  return new Response(JSON.stringify({ ok: true, result: data }), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
});
