import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import ReferralTurnstile from "@/components/referral-turnstile";

export const instant = false;

export default async function ReferralLanding({
  params, searchParams,
}: {
  params: Promise<{ code: string }>;
  searchParams: Promise<{ error?: string; success?: string }>;
}) {
  const { code } = await params;
  const { error, success } = await searchParams;
  const supabase = await createClient();
  const { data: offer } = await supabase.rpc("get_referral_offer", { p_code: code });
  if (!offer) notFound();

  return (
    <main className="min-h-[75vh] bg-pl-cream px-4 py-10">
      <div className="mx-auto max-w-md overflow-hidden rounded-3xl bg-white shadow-xl ring-1 ring-black/5">
        <div className="bg-pl-green px-7 py-8 text-white">
          <p className="text-xs font-semibold uppercase tracking-[0.18em]">PineappleLoyalty · Invitación</p>
          <h1 className="mt-3 text-3xl font-bold">{offer.organization_name}</h1>
          <p className="mt-2 text-sm text-white/85">{offer.campaign_name}</p>
        </div>
        <div className="p-7">
          {success ? (
            <div role="status" className="py-5 text-center">
              <div className="mx-auto flex size-14 items-center justify-center rounded-full bg-green-50 text-2xl text-green-700">✓</div>
              <h2 className="mt-4 text-xl font-semibold text-ink">¡Ya haces parte!</h2>
              <p className="mt-2 text-sm text-ink-soft">Tu registro quedó asociado a esta invitación. Consulta con el comercio cómo reclamar tu beneficio.</p>
            </div>
          ) : (
            <>
              <h2 className="text-xl font-semibold text-ink">Te invitaron a descubrir {offer.organization_name}</h2>
              <p className="mt-2 text-sm text-ink-soft">{offer.description || "Regístrate y recibe tu beneficio de bienvenida."}</p>
              <div className="mt-4 rounded-2xl bg-pl-cream p-4">
                <p className="text-xs font-semibold uppercase tracking-wide text-pl-green">Tu beneficio</p>
                <p className="mt-1 font-semibold text-ink">{offer.referred_reward?.label ?? "Beneficio de bienvenida"}</p>
              </div>
              <details className="mt-4 rounded-xl border border-ink/10 p-3">
                <summary className="cursor-pointer text-sm font-semibold text-ink">Consultar políticas y condiciones del programa</summary>
                <p className="mt-2 whitespace-pre-wrap text-xs leading-5 text-ink-soft">{offer.terms_and_conditions || "Consulta las condiciones directamente en el establecimiento."}</p>
              </details>
              {error ? <p role="alert" className="mt-4 rounded-xl bg-red-50 px-3 py-2 text-sm text-red-800">{error}</p> : null}
              <form method="post" action={`/api/referrals/${code}`} className="mt-5 space-y-4">
                <label className="sr-only" aria-hidden="true">Empresa<input name="empresa" tabIndex={-1} autoComplete="off" /></label>
                <label className="block text-sm font-medium text-ink">Nombre
                  <input name="first_name" required maxLength={80} autoComplete="given-name" className="mt-1 w-full rounded-xl border border-ink/15 px-3 py-2.5" />
                </label>
                <label className="block text-sm font-medium text-ink">Celular
                  <input name="phone" required type="tel" maxLength={32} autoComplete="tel" className="mt-1 w-full rounded-xl border border-ink/15 px-3 py-2.5" />
                </label>
                <label className="block text-sm font-medium text-ink">Correo electrónico
                  <input name="email" type="email" required maxLength={254} autoComplete="email" className="mt-1 w-full rounded-xl border border-ink/15 px-3 py-2.5" />
                </label>
                <ReferralTurnstile />
                <label className="flex items-start gap-2 text-xs leading-5 text-ink-soft">
                  <input name="data_consent" type="checkbox" required className="mt-1" />
                  Autorizo el tratamiento de mis datos personales por parte de {offer.organization_name}, conforme a su política de privacidad.
                </label>
                <button className="w-full rounded-full bg-pl-green px-5 py-3 font-semibold text-white hover:opacity-90">Registrarme y reclamar beneficio</button>
              </form>
              <p className="mt-4 text-center text-[11px] text-ink-soft">Beneficio sujeto a términos, disponibilidad y vigencia de la campaña.</p>
            </>
          )}
        </div>
      </div>
    </main>
  );
}
