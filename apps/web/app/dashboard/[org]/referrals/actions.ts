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
  const back = `/dashboard/${encodeURIComponent(slug)}/referrals`;

  if (name.length < 2 || name.length > 120 || participantName.length < 1 ||
      participantName.length > 120 || referredLabel.length < 1 ||
      referredLabel.length > 120 || !Number.isInteger(validity) ||
      validity < 1 || validity > 3650 ||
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

  const { error } = await supabase.rpc("create_referral_campaign", {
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
