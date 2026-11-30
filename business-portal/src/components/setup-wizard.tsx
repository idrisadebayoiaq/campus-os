"use client";

import { useRouter } from "next/navigation";
import { FormEvent, useEffect, useMemo, useState } from "react";
import { publicMediaUrl, uploadPublicMedia } from "@/lib/media";
import { createClient } from "@/lib/supabase/client";
import {
  DAYS,
  SETUP_STEPS,
  defaultHours,
  type HoursMap,
  type SetupStepKey,
} from "@/lib/setup";
import { callPaystack } from "@/components/billing-panels";
import { LocationPicker, type PickedPlace } from "@/components/location-picker";
import { Button, Field, Input } from "@/components/ui";

type Business = {
  id: string;
  display_name: string;
  bio: string | null;
  phone: string | null;
  email: string | null;
  whatsapp: string | null;
  service_zones: string[] | null;
  discovery_tags?: string[] | null;
  website_url?: string | null;
  social_links?: Record<string, string> | null;
  years_operating?: string | null;
  pickup_available?: boolean | null;
  delivery_note?: string | null;
  logo_url: string | null;
  cover_url: string | null;
  hours: HoursMap | null;
  show_phone_public: boolean;
  show_whatsapp_public: boolean;
  show_email_public: boolean;
  setup_complete: boolean;
  setup_step: string;
  slug: string | null;
  address_text?: string | null;
  lat?: number | null;
  lng?: number | null;
};

type Payment = {
  account_name: string;
  bank_name: string;
  account_number: string;
  bank_code: string | null;
  is_verified?: boolean;
} | null;

type Campus = {
  id: string;
  name: string;
  city: string | null;
  lat?: number | null;
  lng?: number | null;
};

export function SetupWizard({
  business,
  businessType,
  payment,
  campuses,
  campusId,
  userId,
}: {
  business: Business;
  businessType: string;
  payment: Payment;
  campuses: Campus[];
  campusId: string | null;
  userId: string;
}) {
  const router = useRouter();
  const initialStep = (SETUP_STEPS.find((s) => s.key === business.setup_step)?.key ??
    "profile") as SetupStepKey;
  const [step, setStep] = useState<SetupStepKey>(
    business.setup_complete ? "review" : initialStep,
  );
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [done, setDone] = useState(business.setup_complete);

  const [displayName, setDisplayName] = useState(business.display_name);
  const [bio, setBio] = useState(business.bio ?? "");
  const [zones, setZones] = useState((business.service_zones ?? []).join(", "));
  const [tags, setTags] = useState((business.discovery_tags ?? []).join(", "));
  const [yearsOperating, setYearsOperating] = useState(business.years_operating ?? "");
  const [pickupAvailable, setPickupAvailable] = useState(business.pickup_available ?? true);
  const [deliveryNote, setDeliveryNote] = useState(business.delivery_note ?? "");
  const [selectedCampus, setSelectedCampus] = useState(campusId ?? campuses[0]?.id ?? "");
  const [campusQuery, setCampusQuery] = useState("");
  const [location, setLocation] = useState<PickedPlace | null>(
    business.lat != null && business.lng != null && business.address_text
      ? { lat: business.lat, lng: business.lng, label: business.address_text }
      : null,
  );
  const [logoUrl, setLogoUrl] = useState(business.logo_url);
  const [coverUrl, setCoverUrl] = useState(business.cover_url);

  const filteredCampuses = useMemo(() => {
    const q = campusQuery.trim().toLowerCase();
    if (!q) return campuses;
    return campuses.filter((c) =>
      `${c.name} ${c.city || ""}`.toLowerCase().includes(q),
    );
  }, [campuses, campusQuery]);

  const activeCampusId = filteredCampuses.some((c) => c.id === selectedCampus)
    ? selectedCampus
    : (filteredCampuses[0]?.id ?? "");

  const selectedCampusRow = campuses.find((c) => c.id === activeCampusId);
  const campusCenter =
    selectedCampusRow?.lat != null && selectedCampusRow?.lng != null
      ? { lat: selectedCampusRow.lat, lng: selectedCampusRow.lng }
      : null;

  const [hours, setHours] = useState<HoursMap>(
    business.hours && typeof business.hours === "object"
      ? { ...defaultHours(), ...business.hours }
      : defaultHours(),
  );

  const [phone, setPhone] = useState(business.phone ?? "");
  const [whatsapp, setWhatsapp] = useState(business.whatsapp ?? "");
  const [email, setEmail] = useState(business.email ?? "");
  const [websiteUrl, setWebsiteUrl] = useState(business.website_url ?? "");
  const [instagram, setInstagram] = useState(business.social_links?.instagram ?? "");
  const [twitter, setTwitter] = useState(business.social_links?.x ?? business.social_links?.twitter ?? "");
  const [tiktok, setTiktok] = useState(business.social_links?.tiktok ?? "");
  const [showPhone, setShowPhone] = useState(business.show_phone_public);
  const [showWhatsapp, setShowWhatsapp] = useState(business.show_whatsapp_public);
  const [showEmail, setShowEmail] = useState(business.show_email_public);

  const [banks, setBanks] = useState<{ name: string; code: string }[]>([]);
  const [paystackConfigured, setPaystackConfigured] = useState<boolean | null>(null);
  const [bankCode, setBankCode] = useState(payment?.bank_code ?? "");
  const [accountNumber, setAccountNumber] = useState(payment?.account_number ?? "");
  const [accountName, setAccountName] = useState(payment?.account_name ?? "");
  const [bankName, setBankName] = useState(payment?.bank_name ?? "");
  const [paymentVerified, setPaymentVerified] = useState(Boolean(payment?.is_verified));
  const [changingBank, setChangingBank] = useState(!payment?.is_verified);
  const [resolvedBank, setResolvedBank] = useState<{
    account_name: string;
    bank_name: string | null;
    bank_code: string;
    account_number: string;
  } | null>(null);
  const [bankBusy, setBankBusy] = useState(false);

  const [accepted, setAccepted] = useState(business.setup_complete);

  const stepIndex = useMemo(
    () => SETUP_STEPS.findIndex((s) => s.key === step),
    [step],
  );

  useEffect(() => {
    void (async () => {
      const res = await callPaystack({ action: "banks" });
      if (res.ok) {
        setPaystackConfigured(true);
        setBanks((res.data.banks as { name: string; code: string }[]) ?? []);
      } else {
        setPaystackConfigured(res.code === "not_configured" ? false : true);
      }
    })();
  }, []);

  async function uploadImage(file: File, kind: "logo" | "cover") {
    const path = `${userId}/${business.id}/${kind}-${Date.now()}-${file.name}`;
    const { url } = await uploadPublicMedia("business-media", path, file, { upsert: true });
    return url;
  }

  async function saveProfile() {
    if (!location) {
      throw new Error("Select a business location.");
    }
    const supabase = createClient();
    const { error: updateError } = await supabase
      .from("business_profiles")
      .update({
        display_name: displayName.trim(),
        bio: bio.trim() || null,
        service_zones: zones
          .split(",")
          .map((z) => z.trim())
          .filter(Boolean),
        discovery_tags: tags
          .split(",")
          .map((t) => t.trim())
          .filter(Boolean)
          .slice(0, 12),
        years_operating: yearsOperating.trim() || null,
        pickup_available: pickupAvailable,
        delivery_note: deliveryNote.trim() || null,
        campus_id: activeCampusId || null,
        address_text: location.label,
        lat: location.lat,
        lng: location.lng,
        logo_url: logoUrl,
        cover_url: coverUrl,
        setup_step: "hours",
      })
      .eq("id", business.id);
    if (updateError) throw updateError;
  }

  async function saveHours() {
    const supabase = createClient();
    const { error: updateError } = await supabase
      .from("business_profiles")
      .update({ hours, setup_step: "contact" })
      .eq("id", business.id);
    if (updateError) throw updateError;
  }

  async function saveContact() {
    const supabase = createClient();
    const socials: Record<string, string> = {};
    if (instagram.trim()) socials.instagram = instagram.trim();
    if (twitter.trim()) socials.x = twitter.trim();
    if (tiktok.trim()) socials.tiktok = tiktok.trim();
    const cleanSite = websiteUrl.trim();
    const normalizedSite = cleanSite
      ? /^https?:\/\//i.test(cleanSite)
        ? cleanSite
        : `https://${cleanSite}`
      : null;

    const { error: updateError } = await supabase
      .from("business_profiles")
      .update({
        phone: phone.trim() || null,
        whatsapp: whatsapp.trim() || null,
        email: email.trim() || null,
        website_url: normalizedSite,
        social_links: socials,
        show_phone_public: showPhone,
        show_whatsapp_public: showWhatsapp,
        show_email_public: showEmail,
        setup_step: "payment",
      })
      .eq("id", business.id);
    if (updateError) throw updateError;
  }

  async function resolveBank() {
    setError(null);
    const digits = accountNumber.replace(/\D/g, "");
    if (!bankCode || digits.length !== 10) {
      setError("Select your bank and enter a 10-digit account number.");
      return;
    }
    setBankBusy(true);
    setResolvedBank(null);
    const res = await callPaystack({
      action: "resolve-bank",
      business_id: business.id,
      bank_code: bankCode,
      account_number: digits,
    });
    setBankBusy(false);
    if (!res.ok) {
      setError(res.message);
      return;
    }
    setResolvedBank({
      account_name: String(res.data.account_name),
      bank_name: (res.data.bank_name as string | null) ?? banks.find((b) => b.code === bankCode)?.name ?? null,
      bank_code: bankCode,
      account_number: digits,
    });
  }

  async function confirmBank() {
    if (!resolvedBank) return;
    setBankBusy(true);
    setError(null);
    const res = await callPaystack({
      action: "verify-bank",
      business_id: business.id,
      bank_code: resolvedBank.bank_code,
      account_number: resolvedBank.account_number,
    });
    if (!res.ok) {
      setBankBusy(false);
      setError(res.message);
      return;
    }
    const confirmedName = String(res.data.account_name ?? resolvedBank.account_name);
    const confirmedBank = resolvedBank.bank_name ?? banks.find((b) => b.code === resolvedBank.bank_code)?.name ?? "";
    setAccountName(confirmedName);
    setBankName(confirmedBank);
    setAccountNumber(resolvedBank.account_number);
    setBankCode(resolvedBank.bank_code);
    setPaymentVerified(true);
    setChangingBank(false);
    setResolvedBank(null);
    await createClient()
      .from("business_profiles")
      .update({ setup_step: "review" })
      .eq("id", business.id);
    setBankBusy(false);
    setStep("review");
  }

  async function savePayment() {
    const supabase = createClient();
    if (paystackConfigured !== false) {
      if (!paymentVerified || changingBank) {
        throw new Error("Verify and confirm your payout bank account first.");
      }
      const { error: updateError } = await supabase
        .from("business_profiles")
        .update({ setup_step: "review" })
        .eq("id", business.id);
      if (updateError) throw updateError;
      return;
    }

    if (!accountName.trim() || !bankName.trim() || !accountNumber.trim()) {
      throw new Error("Complete all bank fields.");
    }
    const { error: paymentError } = await supabase.from("business_payment_methods").upsert(
      {
        business_id: business.id,
        provider: "paystack",
        account_name: accountName.trim(),
        bank_name: bankName.trim(),
        account_number: accountNumber.trim(),
        bank_code: bankCode.trim() || null,
      },
      { onConflict: "business_id" },
    );
    if (paymentError) throw paymentError;

    const { error: updateError } = await supabase
      .from("business_profiles")
      .update({ setup_step: "review" })
      .eq("id", business.id);
    if (updateError) throw updateError;
  }

  async function completeSetup() {
    if (!accepted) {
      throw new Error("Accept the business rules to finish setup.");
    }
    if (!paymentVerified && (!accountName.trim() || !bankName.trim() || !accountNumber.trim())) {
      throw new Error("Add and verify your payout bank account first.");
    }
    const supabase = createClient();
    const { error: updateError } = await supabase
      .from("business_profiles")
      .update({
        setup_complete: true,
        setup_step: "review",
        policies_accepted_at: new Date().toISOString(),
      })
      .eq("id", business.id);
    if (updateError) throw updateError;
    setDone(true);
  }

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    setLoading(true);
    setError(null);
    try {
      if (step === "profile") {
        await saveProfile();
        setStep("hours");
      } else if (step === "hours") {
        await saveHours();
        setStep("contact");
      } else if (step === "contact") {
        await saveContact();
        setStep("payment");
      } else if (step === "payment") {
        await savePayment();
        setStep("review");
      } else {
        await completeSetup();
        router.refresh();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save this step.");
    } finally {
      setLoading(false);
    }
  }

  const nextWorkspaceHref =
    businessType === "tutor"
      ? "/rooms"
      : businessType === "food_vendor"
        ? "/listings/menu"
        : "/listings";

  return (
    <div className="space-y-8">
      <ol className="flex flex-wrap gap-2 text-sm">
        {SETUP_STEPS.map((item, index) => (
          <li
            key={item.key}
            className={`rounded-md border px-3 py-1.5 ${
              index === stepIndex
                ? "border-fg bg-fg text-inverse-fg"
                : index < stepIndex || done
                  ? "border-border bg-surface text-fg"
                  : "border-border text-muted"
            }`}
          >
            {index + 1}. {item.label}
          </li>
        ))}
      </ol>

      <form onSubmit={onSubmit} className="space-y-5">
        {step === "profile" ? (
          <>
            <Field label="Public business name">
              <Input
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                required
              />
            </Field>
            <Field label="Filter campus">
              <Input
                value={campusQuery}
                onChange={(e) => setCampusQuery(e.target.value)}
                placeholder="Type campus name or city"
              />
            </Field>
            <Field label={`Campus (${filteredCampuses.length})`}>
              <select
                className="h-11 w-full rounded-md border border-border bg-bg px-3 text-sm outline-none focus:border-fg"
                value={activeCampusId}
                onChange={(e) => setSelectedCampus(e.target.value)}
                required
              >
                {!filteredCampuses.length ? <option value="">No campuses match</option> : null}
                {filteredCampuses.map((campus) => (
                  <option key={campus.id} value={campus.id}>
                    {campus.name}
                    {campus.city ? ` · ${campus.city}` : ""}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Business location">
              <LocationPicker
                names={{ address: "business_address", lat: "business_lat", lng: "business_lng" }}
                defaultValue={location}
                bias={campusCenter}
                required
                allowApproximate
                addressLabel="Address students see"
                onChange={setLocation}
              />
            </Field>
            <Field label="Service zones (comma-separated)">
              <Input value={zones} onChange={(e) => setZones(e.target.value)} placeholder="Main Campus, New Hall, Moremi" />
            </Field>
            <Field label="Categories & specialties (comma-separated, optional)">
              <Input value={tags} onChange={(e) => setTags(e.target.value)} placeholder="Jollof, Grills, Quick delivery" />
            </Field>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Years operating (optional)">
                <Input value={yearsOperating} onChange={(e) => setYearsOperating(e.target.value)} placeholder="e.g. 3 years" />
              </Field>
              <Field label="Delivery / pickup note (optional)">
                <Input value={deliveryNote} onChange={(e) => setDeliveryNote(e.target.value)} placeholder="e.g. 25–40 min on campus" />
              </Field>
            </div>
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={pickupAvailable}
                onChange={(e) => setPickupAvailable(e.target.checked)}
              />
              Customers can pick up orders in person
            </label>
            <Field label="Bio">
              <textarea
                value={bio}
                onChange={(e) => setBio(e.target.value)}
                rows={4}
                className="w-full rounded-md border border-border bg-bg px-3 py-2 text-sm outline-none focus:border-fg"
              />
            </Field>
            <Field label="Logo (optional)">
              <Input
                type="file"
                accept="image/jpeg,image/png,image/webp"
                onChange={async (e) => {
                  const file = e.target.files?.[0];
                  if (!file) return;
                  setLoading(true);
                  setError(null);
                  try {
                    const url = await uploadImage(file, "logo");
                    setLogoUrl(url);
                  } catch (err) {
                    setError(err instanceof Error ? err.message : "Logo upload failed");
                  } finally {
                    setLoading(false);
                  }
                }}
              />
              {logoUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={publicMediaUrl("business-media", logoUrl) ?? ""} alt="Logo preview" className="mt-2 h-16 w-16 object-cover" />
              ) : null}
            </Field>
            <Field label="Cover image (optional)">
              <Input
                type="file"
                accept="image/jpeg,image/png,image/webp"
                onChange={async (e) => {
                  const file = e.target.files?.[0];
                  if (!file) return;
                  setLoading(true);
                  setError(null);
                  try {
                    const url = await uploadImage(file, "cover");
                    setCoverUrl(url);
                  } catch (err) {
                    setError(err instanceof Error ? err.message : "Cover upload failed");
                  } finally {
                    setLoading(false);
                  }
                }}
              />
              {coverUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={publicMediaUrl("business-media", coverUrl) ?? ""} alt="Cover preview" className="mt-2 h-24 w-full max-w-md object-cover" />
              ) : null}
            </Field>
          </>
        ) : null}

        {step === "hours" ? (
          <div className="space-y-3">
            {DAYS.map((day) => (
              <div
                key={day}
                className="grid grid-cols-1 items-center gap-2 border-b border-border py-3 sm:grid-cols-[8rem_auto_1fr_1fr]"
              >
                <p className="text-sm font-medium capitalize">{day}</p>
                <label className="flex items-center gap-2 text-sm text-muted">
                  <input
                    type="checkbox"
                    checked={hours[day].closed}
                    onChange={(e) =>
                      setHours((prev) => ({
                        ...prev,
                        [day]: { ...prev[day], closed: e.target.checked },
                      }))
                    }
                  />
                  Closed
                </label>
                <Input
                  type="time"
                  disabled={hours[day].closed}
                  value={hours[day].open}
                  onChange={(e) =>
                    setHours((prev) => ({
                      ...prev,
                      [day]: { ...prev[day], open: e.target.value },
                    }))
                  }
                />
                <Input
                  type="time"
                  disabled={hours[day].closed}
                  value={hours[day].close}
                  onChange={(e) =>
                    setHours((prev) => ({
                      ...prev,
                      [day]: { ...prev[day], close: e.target.value },
                    }))
                  }
                />
              </div>
            ))}
          </div>
        ) : null}

        {step === "contact" ? (
          <>
            <Field label="Phone">
              <Input value={phone} onChange={(e) => setPhone(e.target.value)} />
            </Field>
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={showPhone}
                onChange={(e) => setShowPhone(e.target.checked)}
              />
              Show phone publicly
            </label>
            <Field label="WhatsApp">
              <Input value={whatsapp} onChange={(e) => setWhatsapp(e.target.value)} />
            </Field>
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={showWhatsapp}
                onChange={(e) => setShowWhatsapp(e.target.checked)}
              />
              Show WhatsApp publicly
            </label>
            <Field label="Email">
              <Input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
            </Field>
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={showEmail}
                onChange={(e) => setShowEmail(e.target.checked)}
              />
              Show email publicly
            </label>
            <Field label="Website (optional)">
              <Input
                value={websiteUrl}
                onChange={(e) => setWebsiteUrl(e.target.value)}
                placeholder="https://yourbusiness.com"
              />
            </Field>
            <div className="grid gap-4 sm:grid-cols-3">
              <Field label="Instagram (optional)">
                <Input value={instagram} onChange={(e) => setInstagram(e.target.value)} placeholder="@handle" />
              </Field>
              <Field label="X / Twitter (optional)">
                <Input value={twitter} onChange={(e) => setTwitter(e.target.value)} placeholder="@handle" />
              </Field>
              <Field label="TikTok (optional)">
                <Input value={tiktok} onChange={(e) => setTiktok(e.target.value)} placeholder="@handle" />
              </Field>
            </div>
          </>
        ) : null}

        {step === "payment" ? (
          <div className="space-y-4">
            <p className="text-sm text-muted">
              Private payout account. Verified via Paystack.
            </p>
            {paymentVerified && !changingBank ? (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-border bg-surface p-4 text-sm">
                <div>
                  <p className="font-medium">{accountName}</p>
                  <p className="text-muted">
                    {bankName} · ••••{accountNumber.slice(-4)}
                  </p>
                </div>
                <Button
                  type="button"
                  variant="secondary"
                  onClick={() => {
                    setChangingBank(true);
                    setResolvedBank(null);
                  }}
                >
                  Change bank
                </Button>
              </div>
            ) : paystackConfigured === false ? (
              <div className="space-y-4">
                <Field label="Account name">
                  <Input value={accountName} onChange={(e) => setAccountName(e.target.value)} required />
                </Field>
                <Field label="Bank name">
                  <Input value={bankName} onChange={(e) => setBankName(e.target.value)} required />
                </Field>
                <Field label="Account number">
                  <Input
                    value={accountNumber}
                    onChange={(e) => setAccountNumber(e.target.value)}
                    required
                    inputMode="numeric"
                  />
                </Field>
                <Field label="Bank code (optional)">
                  <Input value={bankCode} onChange={(e) => setBankCode(e.target.value)} />
                </Field>
              </div>
            ) : (
              <div className="space-y-4">
                <Field label="Bank">
                  <select
                    value={bankCode}
                    onChange={(e) => {
                      setBankCode(e.target.value);
                      setResolvedBank(null);
                    }}
                    className="h-11 w-full rounded-md border border-border bg-bg px-3 text-sm outline-none focus:border-fg"
                    disabled={!banks.length}
                  >
                    <option value="">{banks.length ? "Select bank" : "Loading banks…"}</option>
                    {banks.map((b) => (
                      <option key={b.code} value={b.code}>
                        {b.name}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field label="10-digit account number">
                  <Input
                    value={accountNumber}
                    onChange={(e) => {
                      setAccountNumber(e.target.value.replace(/\D/g, "").slice(0, 10));
                      setResolvedBank(null);
                    }}
                    inputMode="numeric"
                    maxLength={10}
                    placeholder="0123456789"
                  />
                </Field>
                {!resolvedBank ? (
                  <Button
                    type="button"
                    variant="secondary"
                    disabled={bankBusy || !banks.length || !bankCode || accountNumber.length !== 10}
                    onClick={() => void resolveBank()}
                  >
                    {bankBusy ? "Checking…" : "Check account"}
                  </Button>
                ) : (
                  <div className="space-y-3 rounded-2xl border border-border bg-surface p-4 text-sm">
                    <p>
                      <span className="font-semibold">{resolvedBank.account_name}</span>
                      <span className="text-muted">
                        {" "}
                        · {resolvedBank.bank_name} · ••••{resolvedBank.account_number.slice(-4)}
                      </span>
                    </p>
                    <div className="flex flex-wrap gap-2">
                      <Button type="button" disabled={bankBusy} onClick={() => void confirmBank()}>
                        {bankBusy ? "Saving…" : "Confirm & continue"}
                      </Button>
                      <Button type="button" variant="secondary" disabled={bankBusy} onClick={() => setResolvedBank(null)}>
                        Change
                      </Button>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        ) : null}

        {step === "review" ? (
          <div className="space-y-4">
            <div className="rounded-md border border-border p-4 text-sm">
              <p className="font-medium">{displayName}</p>
              <p className="mt-2 text-muted">{bio || "No bio yet"}</p>
              <p className="mt-2 text-muted">Zones: {zones || "—"}</p>
              <p className="mt-2 text-muted">
                Payout bank: {accountName ? `${accountName} · ${bankName}` : "Missing"}
              </p>
            </div>
            <label className="flex items-start gap-2 text-sm">
              <input
                type="checkbox"
                className="mt-1"
                checked={accepted}
                onChange={(e) => setAccepted(e.target.checked)}
                disabled={done}
              />
              <span>
                I accept the{" "}
                <a href="/business-rules" className="underline underline-offset-2">
                  business rules
                </a>{" "}
                and confirm my details are accurate.
              </span>
            </label>
            {done ? (
              <div className="rounded-md border border-border bg-surface p-4 text-sm">
                <p className="font-medium text-success">Setup complete</p>
                <p className="mt-1 text-muted">Your business is ready to publish.</p>
              </div>
            ) : null}
          </div>
        ) : null}

        {error ? <p className="text-sm text-danger">{error}</p> : null}

        <div className="flex flex-wrap gap-3">
          {stepIndex > 0 && !done ? (
            <Button
              type="button"
              variant="secondary"
              onClick={() => setStep(SETUP_STEPS[stepIndex - 1].key)}
            >
              Back
            </Button>
          ) : null}
          {!done || step !== "review" ? (
            step === "payment" && paystackConfigured !== false && (!paymentVerified || changingBank) ? null : (
              <Button type="submit" disabled={loading}>
                {loading
                  ? "Saving…"
                  : step === "review"
                    ? "Finish setup"
                    : "Save and continue"}
              </Button>
            )
          ) : (
            <>
              <Button type="button" onClick={() => router.push(nextWorkspaceHref)}>
                Go to listings
              </Button>
              <Button type="button" variant="secondary" onClick={() => router.push("/dashboard")}>
                Dashboard
              </Button>
            </>
          )}
        </div>
      </form>
    </div>
  );
}
