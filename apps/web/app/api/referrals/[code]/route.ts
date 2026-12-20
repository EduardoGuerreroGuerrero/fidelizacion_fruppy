import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase/server";
import { ANTIBOT_MESSAGE, verifyAntiBot } from "@/lib/antibot";
import { clientIp, limitRequest } from "@/lib/ratelimit";

export async function POST(req: Request, ctx: { params: Promise<{ code: string }> }) {
  const { code } = await ctx.params;
  const base = new URL(req.url).origin;
  const back = `${base}/r/${encodeURIComponent(code)}`;

  if (!/^[a-f0-9]{32}$/i.test(code)) return NextResponse.redirect(base, 303);
  const limited = await limitRequest(req, "referral-claim", code, 8, 3600);
  if (limited) return limited;

  const form = await req.formData().catch(() => null);
  if (!form) return NextResponse.redirect(back, 303);
  if (String(form.get("empresa") ?? "").trim()) {
    return NextResponse.redirect(back + "?success=1", 303);
  }
  if (!(await verifyAntiBot(form, clientIp(req.headers))).ok) {
    return NextResponse.redirect(back + "?error=" + encodeURIComponent(ANTIBOT_MESSAGE), 303);
  }

  const firstName = String(form.get("first_name") ?? "").trim();
  const phone = String(form.get("phone") ?? "").trim();
  const email = String(form.get("email") ?? "").trim();
  const consent = form.get("data_consent") === "on";
  if (!consent || firstName.length < 1 || firstName.length > 80 ||
      phone.length < 7 || phone.length > 32 ||
      (email && (email.length > 254 || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)))) {
    return NextResponse.redirect(back + "?error=" + encodeURIComponent("Revisa los datos y autoriza el tratamiento de datos."), 303);
  }

  const admin = supabaseAdmin();
  const { data, error } = await admin.rpc("claim_referral", {
    p_code: code,
    p_first_name: firstName,
    p_phone: phone,
    p_email: email || null,
    p_data_consent: consent,
  });
  if (error || !data || (data as { error?: string }).error) {
    const raw = error?.message ?? (data as { error?: string } | null)?.error ?? "";
    const message = raw.includes("referral_already_claimed")
      ? "Este número ya participó en esta campaña."
      : raw.includes("referral_limit_reached")
        ? "Este enlace alcanzó el máximo de referidos."
        : raw.includes("referral_campaign_inactive")
          ? "Esta campaña ya no está disponible."
          : raw.includes("no_program")
            ? "El comercio aún no tiene un programa de fidelización activo."
            : raw.includes("referral_link_not_found")
              ? "Este enlace no está disponible."
              : "No fue posible completar el registro. Verifica los datos e inténtalo de nuevo.";
    return NextResponse.redirect(back + "?error=" + encodeURIComponent(message), 303);
  }

  const result = data as { customer_id?: string; new_customer?: boolean };
  const customerId = result.customer_id;
  if (customerId) {
    const { data: link } = await admin.from("referral_links")
      .select("organization_id,campaign_id,participant_id,referral_participants(display_name,customer_id,customers(email,first_name))")
      .eq("code", code).maybeSingle();
    if (link) {
      const { data: campaign } = await admin.from("referral_campaigns")
        .select("name,minimum_referrals_for_reward,referrer_reward,referred_reward")
        .eq("id", link.campaign_id).maybeSingle();
      const { data: claim } = await admin.from("referral_claims")
        .select("id").eq("campaign_id", link.campaign_id)
        .eq("participant_id", link.participant_id).eq("customer_id", customerId).maybeSingle();
      const { data: customer } = await admin.from("customers")
        .select("first_name,email").eq("id", customerId).maybeSingle();
      const participantRaw = link.referral_participants as unknown;
      const participant = Array.isArray(participantRaw) ? participantRaw[0] : participantRaw;
      const participantRecord = participant as { display_name?: string; customer_id?: string; customers?: unknown } | null;
      const referrerCustomerRaw = participantRecord?.customers;
      const referrerCustomer = (Array.isArray(referrerCustomerRaw) ? referrerCustomerRaw[0] : referrerCustomerRaw) as { email?: string | null; first_name?: string } | null;
      const { count } = await admin.from("referral_claims").select("id", { count: "exact", head: true })
        .eq("campaign_id", link.campaign_id).eq("participant_id", link.participant_id);
      const goal = Math.max(1, campaign?.minimum_referrals_for_reward ?? 3);
      const total = count ?? 0;
      const remaining = Math.max(0, goal - (total % goal));
      const apiKey = process.env.RESEND_API_KEY;
      const from = process.env.EMAIL_FROM;
      const { data: organization } = await admin.from("organizations").select("name").eq("id", (link as { organization_id?: string }).organization_id ?? "").maybeSingle();
      const organizationName = organization?.name ?? "el comercio";
      const sendEmail = async (to: string | null | undefined, subject: string, html: string) => {
        if (!to || !apiKey || !from) return;
        try {
          await fetch("https://api.resend.com/emails", {
            method: "POST",
            headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
            body: JSON.stringify({ from, to, subject, html }),
            signal: AbortSignal.timeout(8000),
          });
        } catch { /* Email delivery must not roll back a successful referral claim. */ }
      };
      if (result.new_customer === true && customer?.email) {
        await sendEmail(customer.email, `¡Bienvenido a ${organizationName}!`,
          `<div style="font-family:Arial,sans-serif;line-height:1.6"><h2>¡Hola ${customer.first_name ?? firstName}!</h2><p>Gracias por unirte a ${organizationName}. Tu registro fue exitoso y ya haces parte de nuestro programa.</p><p><strong>Tu beneficio de bienvenida:</strong> ${(campaign?.referred_reward as {label?:string}|null)?.label ?? "Beneficio de bienvenida"}</p><p>Presenta tu tarjeta o código de beneficio en el establecimiento. ¡Te esperamos!</p></div>`);
      }
      if (claim && referrerCustomer?.email) {
        const reached = total > 0 && total % goal === 0;
        const progress = total % goal;
        const left = reached ? 0 : goal - progress;
        const message = reached
          ? `¡Felicitaciones, ${participantRecord?.display_name ?? "referente"}! Alcanzaste la meta de ${goal} referidos válidos. Tu premio: ${(campaign?.referrer_reward as {label?:string}|null)?.label ?? "beneficio de referente"}.`
          : `¡Hola ${participantRecord?.display_name ?? "referente"}! Ya llevas ${progress} de ${goal} referidos válidos para tu próximo premio. Te faltan ${left}.`;
        await sendEmail(referrerCustomer.email,
          reached ? "¡Meta de referidos cumplida!" : "Tu progreso en el programa de referidos",
          `<div style="font-family:Arial,sans-serif;line-height:1.6"><h2>${reached ? "¡Lo lograste!" : "¡Vas por buen camino!"}</h2><p>${message}</p><p>Campaña: ${campaign?.name ?? "Programa de referidos"}.</p></div>`);
      }
    }
  }
  if (customerId && result.new_customer === true) {
    const { data: card } = await admin.from("customer_cards")
      .select("token")
      .eq("customer_id", customerId)
      .eq("status", "active")
      .order("created_at", { ascending: true })
      .limit(1)
      .maybeSingle();
    if (card?.token) return NextResponse.redirect(`${base}/t/${card.token}?bienvenida=1`, 303);
  }

  return NextResponse.redirect(back + "?success=1", 303);
}
