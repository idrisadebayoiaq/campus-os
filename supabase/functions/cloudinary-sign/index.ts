// Signs a direct-to-Cloudinary upload for a signed-in person. Only public media (posts, avatars,
// listing photos, room covers, report photos) goes to Cloudinary; private files stay in Supabase Storage.
// The folder is always `campusos/<kind>/<user id>` so nobody can write into someone else's folder.
// Secrets (internal_secrets, falling back to env): cloudinary_cloud_name, cloudinary_api_key, cloudinary_api_secret.

import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

const KINDS = new Set(["avatars", "post-media", "listing-media", "chat-media", "room-covers", "business-media"]);

async function sha1Hex(text: string) {
  const digest = await crypto.subtle.digest("SHA-1", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const userClient = createClient(supabaseUrl, Deno.env.get("SUPABASE_ANON_KEY")!, {
      global: { headers: { Authorization: req.headers.get("Authorization") || "" } },
    });
    const { data: { user }, error: userErr } = await userClient.auth.getUser();
    if (userErr || !user) return json({ error: "Unauthorized" }, 401);

    const stored: Record<string, string> = {};
    const svc = createClient(supabaseUrl, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
    const { data: rows } = await svc
      .from("internal_secrets")
      .select("key, value")
      .in("key", ["cloudinary_cloud_name", "cloudinary_api_key", "cloudinary_api_secret"]);
    for (const r of rows ?? []) stored[r.key] = r.value;
    const cloudName = stored.cloudinary_cloud_name || Deno.env.get("CLOUDINARY_CLOUD_NAME");
    const apiKey = stored.cloudinary_api_key || Deno.env.get("CLOUDINARY_API_KEY");
    const apiSecret = stored.cloudinary_api_secret || Deno.env.get("CLOUDINARY_API_SECRET");
    if (!cloudName || !apiKey || !apiSecret) return json({ error: "Media uploads are not set up yet" }, 503);

    const body = (await req.json().catch(() => null)) as { kind?: string } | null;
    const kind = body?.kind && KINDS.has(body.kind) ? body.kind : "post-media";
    const folder = `campusos/${kind}/${user.id}`;
    const timestamp = Math.floor(Date.now() / 1000).toString();
    // Cloudinary signs the alphabetically sorted params joined with & followed by the secret.
    const signature = await sha1Hex(`folder=${folder}&timestamp=${timestamp}${apiSecret}`);

    return json({
      cloudName,
      apiKey,
      folder,
      timestamp,
      signature,
      uploadUrl: `https://api.cloudinary.com/v1_1/${cloudName}/auto/upload`,
    });
  } catch (e) {
    return json({ error: e instanceof Error ? e.message : String(e) }, 500);
  }
});
