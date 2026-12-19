"use server";

import { redirect } from "next/navigation";
import { createClient, getAuthUser } from "@/lib/supabase/server";

export async function createReferralCampaign(slug: string, formData: FormData) {
  const name = String(formData.get("name") ?? "").trim();
  const participantName = String(formData.get("participant") ?? "").trim();
  const referredLabel = String(formData.get("referred_reward") ?? "").trim();
  const referrerLabel = String(formData.get("referrer_reward") ?? "").trim();
  const maxRaw = String(formData.get("max_referrals") ?? "").trim();
  const validity = Number(formData.get("validity_days") ?? 30);
  const maxReferrals = maxRaw ? Number(maxRaw) : null;

  if (name.length < 2 || name.length > 120 || participantName.length < 1 ||
      participantName.length > 120 || referredLabel.length < 1 ||
      referredLabel.length > 120 || !Number.isInteger(validity) ||
      validity < 1 || validity > 3650 ||
      (maxReferrals !== null && (!Number.isInteger(maxReferrals) || maxReferrals < 1 || maxReferrals > 100000))) {
    redirect(`/dashboard/${encodeURIComponent(slug)}/referrals?error=${encodeURIComponent("Revisa los datos de la campaña.")}`);
  }

  const supabase = await createClient();
  const user = await getAuthUser();
  if (!user) redirect("/login");

  const { data: membership } = await supabase
    .from("organization_members")
    .select("organization_id,role,organizations!inner(slug)")
    .eq("user_id", user.id)
    .eq("status", "active")
    .eq("organizations.slug", slug)
    .maybeSingle();

  if (!membership || !["owner", "admin", "manager"].includes(membership.role)) {
    redirect("/dashboard?error=" + encodeURIComponent("No tienes permisos para crear campañas."));
  }

  const orgId = membership.organization_id;
  const { data: campaign, error: campaignError } = await supabase
    .from("referral_campaigns")
    .insert({
      organization_id: orgId,
      name,
      status: "active",
      starts_at: new Date().toISOString(),
      max_referrals_per_participant: maxReferrals,
      voucher_validity_days: validity,
      referred_reward: { type: "custom", label: referredLabel },
      referrer_reward: referrerLabel ? { type: "custom", label: referrerLabel } : null,
      created_by: user.id,
    })
    .select("id")
    .single();

  if (campaignError || !campaign) {
    redirect(`/dashboard/${encodeURIComponent(slug)}/referrals?error=${encodeURIComponent("No fue posible crear la campaña.")}`);
  }

  const { data: participant, error: participantError } = await supabase
    .from("referral_participants")
    .insert({
      organization_id: orgId,
      participant_type: "partner",
      display_name: participantName,
    })
    .select("id")
    .single();

  if (participantError || !participant) {
    redirect(`/dashboard/${encodeURIComponent(slug)}/referrals?error=${encodeURIComponent("La campaña se creó, pero no se pudo crear el referente. Revisa la campaña e inténtalo de nuevo.")}`);
  }

  const { error: linkError } = await supabase.from("referral_links").insert({
    organization_id: orgId,
    campaign_id: campaign.id,
    participant_id: participant.id,
  });

  if (linkError) {
    redirect(`/dashboard/${encodeURIComponent(slug)}/referrals?error=${encodeURIComponent("La campaña se creó, pero no se pudo generar el enlace.")}`);
  }

  redirect(`/dashboard/${encodeURIComponent(slug)}/referrals?ok=${encodeURIComponent("Campaña creada y enlace generado.")}`);
}
