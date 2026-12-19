import { NextResponse } from "next/server";
import { createClient, supabaseAdmin } from "@/lib/supabase/server";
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

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("claim_referral", {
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
  if (customerId && result.new_customer === true) {
    const admin = supabaseAdmin();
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
