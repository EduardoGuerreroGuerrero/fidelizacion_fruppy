"use server";

import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";

export async function claimReferral(code: string, formData: FormData) {
  const firstName = String(formData.get("first_name") ?? "").trim();
  const phone = String(formData.get("phone") ?? "").trim();
  const email = String(formData.get("email") ?? "").trim();
  const consent = formData.get("data_consent") === "on";

  const supabase = await createClient();
  const { error } = await supabase.rpc("claim_referral", {
    p_code: code,
    p_first_name: firstName,
    p_phone: phone,
    p_email: email || null,
    p_data_consent: consent,
  });

  if (error) {
    const message = error.message.includes("referral_already_claimed")
      ? "Este número ya participó en esta campaña."
      : error.message.includes("referral_limit_reached")
        ? "Este enlace alcanzó el máximo de referidos."
        : error.message.includes("referral_campaign_inactive")
          ? "Esta campaña ya no está disponible."
          : error.message.includes("data_consent_required")
            ? "Debes autorizar el tratamiento de datos para continuar."
            : "No fue posible completar el registro. Verifica los datos e inténtalo de nuevo.";
    redirect(`/r/${encodeURIComponent(code)}?error=${encodeURIComponent(message)}`);
  }

  redirect(`/r/${encodeURIComponent(code)}?success=1`);
}
