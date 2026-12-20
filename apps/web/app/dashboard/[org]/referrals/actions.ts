"use server";

import { redirect } from "next/navigation";
import { createClient, getAuthUser } from "@/lib/supabase/server";

export async function createReferralCampaign(slug: string, formData: FormData) {
  const name = String(formData.get("name") ?? "").trim();
  const participantName = String(formData.get("participant") ?? "").trim();
  const referredLabel = String(formData.get("referred_reward") ?? "").trim();
  const referrerLabel = String(formData.get("referrer_reward") ?? "").trim();
  const maxRaw = String(formData.get("max_referrals") ?? "").trim();
  const validity = Number(formData.get("validity_days") ?? 30);\n  const minimumGoal = Number(formData.get("minimum_referrals_for_reward") ?? 3);\n  const terms = String(formData.get("terms_and_conditions") ?? "").trim();
  const maxReferrals = maxRaw ? Number(maxRaw) : null;
  const back = `/dashboard/${encodeURIComponent(slug)}/referrals`;

  if (name.length < 2 || name.length > 120 || participantName.length < 1 ||
      participantName.length > 120 || referredLabel.length < 1 ||
      referredLabel.length > 120 || !Number.isInteger(validity) ||
      validity < 1 || validity > 3650 || !Number.isInteger(minimumGoal) || minimumGoal < 1 || minimumGoal > 100000 || terms.length > 12000 ||
      (maxReferrals !== null && (!Number.isInteger(maxReferrals) || maxReferrals < 1 || maxReferrals > 100000))) {
    redirect(back + "?error=" + encodeURIComponent("Revisa los datos de la campaña."));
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

  const { data: campaignData, error } = await supabase.rpc("create_referral_campaign", {
    p_organization_id: membership.organization_id,
    p_name: name,
    p_participant_name: participantName,
    p_referred_reward_label: referredLabel,
    p_referrer_reward_label: referrerLabel || null,
    p_max_referrals: maxReferrals,
    p_validity_days: validity,
  });

  if (error) redirect(back + "?error=" + encodeURIComponent("No fue posible crear la campaña. Verifica los datos e inténtalo de nuevo."));
  redirect(back + "?ok=" + encodeURIComponent("Campaña creada y enlace generado."));
}

export async function redeemReferralVoucher(slug: string, formData: FormData) {
  const code = String(formData.get("voucher_code") ?? "").trim().toUpperCase();
  const back = `/dashboard/${encodeURIComponent(slug)}/referrals`;
  if (!/^[A-Z0-9]{8,16}$/.test(code)) {
    redirect(back + "?error=" + encodeURIComponent("Código de beneficio inválido."));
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
  if (!membership || !["owner", "admin", "manager", "staff"].includes(membership.role)) {
    redirect("/dashboard?error=" + encodeURIComponent("No tienes permisos para validar beneficios."));
  }

  const { data, error } = await supabase.rpc("redeem_referral_voucher", { p_code: code });
  if (data && (data as { status?: string }).status === "expired") {
    redirect(back + "?error=" + encodeURIComponent("Este beneficio está vencido."));
  }
  if (error) {
    const message = error.message.includes("voucher_already_redeemed")
      ? "Este beneficio ya fue utilizado."
      : error.message.includes("voucher_expired")
        ? "Este beneficio está vencido."
        : "No se pudo validar el beneficio. Comprueba que pertenezca a este comercio.";
    redirect(back + "?error=" + encodeURIComponent(message));
  }
  redirect(back + "?ok=" + encodeURIComponent("Beneficio validado correctamente."));
}


export async function addReferralParticipant(slug: string, formData: FormData) {
  const customerId = String(formData.get("customer_id") ?? "").trim();
  const campaignId = String(formData.get("campaign_id") ?? "").trim();
  const back = `/dashboard/${encodeURIComponent(slug)}/referrals`;
  if (!customerId || !campaignId) redirect(back + "?error=" + encodeURIComponent("Selecciona la campaña y el cliente referente."));
  const supabase = await createClient();
  const user = await getAuthUser();
  if (!user) redirect("/login");
  const { data: membership } = await supabase.from("organization_members")
    .select("organization_id,role,organizations!inner(slug)")
    .eq("user_id", user.id).eq("status", "active")
    .eq("organizations.slug", slug).maybeSingle();
  if (!membership || !["owner", "admin", "manager"].includes(membership.role)) redirect("/dashboard");
  const { data: customer } = await supabase.from("customers")
    .select("id,first_name,phone").eq("organization_id", membership.organization_id)
    .eq("id", customerId).maybeSingle();
  if (!customer) redirect(back + "?error=" + encodeURIComponent("No se encontró el cliente seleccionado."));
  const { data: campaign } = await supabase.from("referral_campaigns")
    .select("id").eq("organization_id", membership.organization_id).eq("id", campaignId).maybeSingle();
  if (!campaign) redirect(back + "?error=" + encodeURIComponent("Campaña no válida."));
  const { data: participant, error: participantError } = await supabase.from("referral_participants")
    .upsert({ organization_id: membership.organization_id, participant_type: "customer",
      customer_id: customer.id, display_name: customer.first_name, phone: customer.phone, status: "active" },
      { onConflict: "organization_id,customer_id" })
    .select("id").single();
  if (participantError || !participant) redirect(back + "?error=" + encodeURIComponent("No fue posible crear el referente."));
  const { error: linkError } = await supabase.from("referral_links").upsert({
    organization_id: membership.organization_id, campaign_id: campaign.id, participant_id: participant.id, status: "active",
  }, { onConflict: "campaign_id,participant_id" });
  if (linkError) redirect(back + "?error=" + encodeURIComponent("No fue posible generar el enlace. Comprueba si ya existe."));
  redirect(back + "?ok=" + encodeURIComponent("Referente agregado y enlace generado."));
}

export async function updateReferralCampaignTerms(slug: string, formData: FormData) {
  const campaignId = String(formData.get("campaign_id") ?? "").trim();
  const terms = String(formData.get("terms_and_conditions") ?? "").trim();
  const goal = Number(formData.get("minimum_referrals_for_reward") ?? 3);
  const back = `/dashboard/${encodeURIComponent(slug)}/referrals`;
  if (!campaignId || terms.length < 20 || terms.length > 12000 ||
      !Number.isInteger(goal) || goal < 1 || goal > 100000) {
    redirect(back + "?error=" + encodeURIComponent("Revisa las políticas y la meta mínima."));
  }
  const supabase = await createClient();
  const user = await getAuthUser();
  if (!user) redirect("/login");
  const { data: membership } = await supabase.from("organization_members")
    .select("organization_id,role,organizations!inner(slug)")
    .eq("user_id", user.id).eq("status", "active")
    .eq("organizations.slug", slug).maybeSingle();
  if (!membership || !["owner", "admin", "manager"].includes(membership.role)) redirect("/dashboard");
  const { error } = await supabase.from("referral_campaigns").update({
    terms_and_conditions: terms, minimum_referrals_for_reward: goal,
  }).eq("organization_id", membership.organization_id).eq("id", campaignId);
  if (error) redirect(back + "?error=" + encodeURIComponent("No fue posible guardar las políticas."));
  redirect(back + "?ok=" + encodeURIComponent("Políticas y meta actualizadas."));
}
