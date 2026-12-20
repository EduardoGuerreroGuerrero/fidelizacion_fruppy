import Link from "next/link";
import Image from "next/image";
import { notFound, redirect } from "next/navigation";
import { createClient, getAuthUser } from "@/lib/supabase/server";
import { addReferralParticipant, createReferralCampaign, redeemReferralVoucher, updateReferralCampaignTerms } from "./actions";

export const instant = false;

type Campaign = {
  id: string; name: string; status: string; starts_at: string | null;
  ends_at: string | null; created_at: string; max_referrals_per_participant: number | null; minimum_referrals_for_reward: number; terms_and_conditions: string;
};

const statusLabel: Record<string, string> = {
  draft: "Borrador", active: "Activa", paused: "Pausada", ended: "Finalizada",
};

export default async function ReferralsPage({
  params, searchParams,
}: {
  params: Promise<{ org: string }>;
  searchParams: Promise<{ ok?: string; error?: string }>;
}) {
  const { org: slug } = await params;
  const { ok, error } = await searchParams;
  const supabase = await createClient();
  const user = await getAuthUser();
  if (!user) redirect("/login");

  const { data: org } = await supabase.from("organizations")
    .select("id,name").eq("slug", slug).maybeSingle();
  if (!org) notFound();

  const { data } = await supabase.from("referral_campaigns")
    .select("id,name,status,starts_at,ends_at,created_at,max_referrals_per_participant,minimum_referrals_for_reward,terms_and_conditions")
    .eq("organization_id", org.id).order("created_at", { ascending: false }).limit(50);
  const campaigns = (data ?? []) as Campaign[];
  const { data: customers } = await supabase.from("customers").select("id,first_name,phone").eq("organization_id", org.id).order("first_name").limit(500);
  const { data: vouchers } = await supabase.from("referral_vouchers")
    .select("id,code,beneficiary_name,beneficiary_type,reward_snapshot,status,expires_at,created_at")
    .eq("organization_id", org.id).order("created_at", { ascending: false }).limit(100);
  const ids = campaigns.map((c) => c.id);
  const { data: claims } = ids.length
    ? await supabase.from("referral_claims").select("campaign_id").eq("organization_id", org.id).in("campaign_id", ids)
    : { data: [] as { campaign_id: string }[] };
  const counts = new Map<string, number>();
  for (const claim of claims ?? []) counts.set(claim.campaign_id, (counts.get(claim.campaign_id) ?? 0) + 1);

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <header>
        <p className="text-sm font-medium text-brand">Marketing</p>
        <h1 className="mt-1 text-2xl font-semibold">Programa de referidos</h1>
        <p className="mt-1 max-w-2xl text-sm text-ink-soft">
          Activa el boca a boca de tu comercio. Crea campañas, comparte enlaces o códigos QR
          y entrega beneficios configurables a nuevos clientes y referentes.
        </p>
      </header>
      {ok ? <p role="status" className="rounded-xl bg-green-50 px-4 py-3 text-sm text-green-800">{ok}</p> : null}
      {error ? <p role="alert" className="rounded-xl bg-red-50 px-4 py-3 text-sm text-red-800">{error}</p> : null}

      <section className="grid gap-3 sm:grid-cols-3">
        <div className="rounded-2xl border border-ink/10 bg-white p-4">
          <p className="text-xs text-ink-soft">Campañas</p><p className="mt-1 text-2xl font-semibold">{campaigns.length}</p>
        </div>
        <div className="rounded-2xl border border-ink/10 bg-white p-4">
          <p className="text-xs text-ink-soft">Referidos registrados</p><p className="mt-1 text-2xl font-semibold">{claims?.length ?? 0}</p>
        </div>
        <div className="rounded-2xl border border-ink/10 bg-white p-4">
          <p className="text-xs text-ink-soft">Acceso</p><p className="mt-1 text-lg font-semibold">Todos los planes</p>
        </div>
      </section>

      <section className="rounded-2xl border border-ink/10 bg-white p-5 shadow-sm">
        <h2 className="font-semibold">Crear campaña</h2>
        <p className="mt-1 text-sm text-ink-soft">Elige quién refiere y configura los beneficios de cada lado.</p>
        <form action={createReferralCampaign.bind(null, slug)} className="mt-4 grid gap-4 sm:grid-cols-2">
          <label className="grid gap-1 text-sm font-medium">Nombre de campaña
            <input name="name" required minLength={2} maxLength={120} placeholder="Ej. Invita y gana" className="rounded-xl border border-ink/15 px-3 py-2 font-normal" />
          </label>
          <label className="grid gap-1 text-sm font-medium">Nombre del referente
            <input name="participant" required maxLength={120} placeholder="Ej. Aliado comercial" className="rounded-xl border border-ink/15 px-3 py-2 font-normal" />
          </label>
          <label className="grid gap-1 text-sm font-medium">Beneficio para el nuevo cliente
            <input name="referred_reward" required maxLength={120} defaultValue="Beneficio de bienvenida" className="rounded-xl border border-ink/15 px-3 py-2 font-normal" />
          </label>
          <label className="grid gap-1 text-sm font-medium">Beneficio para quien refiere (opcional)
            <input name="referrer_reward" maxLength={120} placeholder="Ej. Bono por cada referido" className="rounded-xl border border-ink/15 px-3 py-2 font-normal" />
          </label>
          <label className="grid gap-1 text-sm font-medium">Máximo de referidos por enlace
            <input name="max_referrals" type="number" min="1" max="100000" placeholder="Sin límite" className="rounded-xl border border-ink/15 px-3 py-2 font-normal" />
          </label>
          <label className="grid gap-1 text-sm font-medium">Mínimo de referidos para ganar premio
            <input name="minimum_referrals_for_reward" type="number" min="1" max="100000" defaultValue="3" required className="rounded-xl border border-ink/15 px-3 py-2 font-normal" />
          </label>
          <label className="grid gap-1 text-sm font-medium">Políticas y condiciones de la campaña
            <textarea name="terms_and_conditions" rows={5} placeholder="Se aplicarán las políticas predeterminadas editables después de crear la campaña." className="rounded-xl border border-ink/15 px-3 py-2 font-normal" />
          </label>
          <label className="grid gap-1 text-sm font-medium">Vigencia del beneficio (días)
            <input name="validity_days" type="number" min="1" max="3650" defaultValue="30" required className="rounded-xl border border-ink/15 px-3 py-2 font-normal" />
          </label>
          <div className="sm:col-span-2">
            <button className="rounded-full bg-brand-dark px-5 py-2.5 text-sm font-semibold text-white hover:opacity-90">Crear campaña y generar enlace</button>
          </div>
        </form>
      </section>

      <section>
        <h2 className="mb-3 font-semibold">Campañas y enlaces</h2>
        <div className="space-y-3">
          {campaigns.map((campaign) => (
            <article key={campaign.id} className="rounded-2xl border border-ink/10 bg-white p-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h3 className="font-semibold">{campaign.name}</h3>
                  <p className="mt-1 text-xs text-ink-soft">{counts.get(campaign.id) ?? 0} referidos · {campaign.max_referrals_per_participant ?? "Sin límite"} por referente</p>
                </div>
                <span className="rounded-full bg-neutral-100 px-3 py-1 text-xs font-semibold">{statusLabel[campaign.status] ?? campaign.status}</span>
              </div>
              <p className="mt-2 text-xs text-ink-soft">Meta de premio: {campaign.minimum_referrals_for_reward} referidos válidos por persona.</p>
              <form action={addReferralParticipant.bind(null, slug)} className="mt-4 flex flex-wrap gap-2 border-t border-ink/10 pt-3">
                <input type="hidden" name="campaign_id" value={campaign.id} />
                <select name="customer_id" required className="min-w-0 flex-1 rounded-xl border border-ink/15 px-3 py-2 text-sm">
                  <option value="">Seleccionar cliente como referente…</option>
                  {(customers ?? []).map((customer) => <option key={customer.id} value={customer.id}>{customer.first_name} · {customer.phone ?? "Sin celular"}</option>)}
                </select>
                <button className="rounded-full bg-brand-dark px-4 py-2 text-sm font-semibold text-white">Agregar referente y generar enlace</button>
              </form>
              <details className="mt-3 rounded-xl bg-neutral-50 p-3">
                <summary className="cursor-pointer text-sm font-semibold">Editar políticas y meta de la campaña</summary>
                <form action={updateReferralCampaignTerms.bind(null, slug)} className="mt-3 space-y-2">
                  <input type="hidden" name="campaign_id" value={campaign.id} />
                  <label className="block text-xs font-medium">Mínimo de referidos para premio
                    <input name="minimum_referrals_for_reward" type="number" min="1" max="100000" required defaultValue={campaign.minimum_referrals_for_reward ?? 3} className="mt-1 w-full rounded-lg border border-ink/15 px-3 py-2 text-sm" />
                  </label>
                  <label className="block text-xs font-medium">Políticas y condiciones (editables)
                    <textarea name="terms_and_conditions" rows={7} required defaultValue={campaign.terms_and_conditions ?? ""} className="mt-1 w-full rounded-lg border border-ink/15 px-3 py-2 text-sm font-normal" />
                  </label>
                  <button className="rounded-full border border-ink/20 px-4 py-2 text-sm font-semibold">Guardar cambios</button>
                </form>
              </details>
              <CampaignLinks campaignId={campaign.id} orgId={org.id} />
            </article>
          ))}
          {campaigns.length === 0 ? <p className="rounded-2xl border border-dashed border-ink/15 p-8 text-center text-sm text-ink-soft">Aún no hay campañas. Crea la primera para generar tu enlace de referidos.</p> : null}
        </div>
      </section>

      <section className="rounded-2xl border border-ink/10 bg-white p-5 shadow-sm">
        <h2 className="font-semibold">Validar beneficio</h2>
        <p className="mt-1 text-sm text-ink-soft">El personal del comercio puede ingresar el código para marcar el beneficio como utilizado. Cada código se acepta una sola vez.</p>
        <form action={redeemReferralVoucher.bind(null, slug)} className="mt-3 flex flex-wrap gap-2">
          <input name="voucher_code" required maxLength={16} placeholder="Código del beneficio" className="min-w-0 flex-1 rounded-xl border border-ink/15 px-3 py-2 uppercase" />
          <button className="rounded-full bg-brand-dark px-4 py-2 text-sm font-semibold text-white">Validar código</button>
        </form>
      </section>

      <section>
        <h2 className="mb-3 font-semibold">Beneficios emitidos</h2>
        <div className="space-y-2">
          {(vouchers ?? []).map((voucher) => (
            <article key={voucher.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-ink/10 bg-white p-3">
              <div className="min-w-0">
                <p className="font-medium">{voucher.beneficiary_name} · {voucher.beneficiary_type === "referred" ? "Nuevo cliente" : "Referente"}</p>
                <p className="mt-0.5 text-xs text-ink-soft">{(voucher.reward_snapshot as { label?: string })?.label ?? "Beneficio"} · Código <span className="font-mono font-semibold tracking-wide">{voucher.code}</span></p>
              </div>
              <span className="rounded-full bg-neutral-100 px-3 py-1 text-xs font-semibold">{voucher.status === "available" ? "Disponible" : voucher.status === "redeemed" ? "Canjeado" : voucher.status === "expired" ? "Vencido" : "Cancelado"}</span>
            </article>
          ))}
          {(vouchers ?? []).length === 0 ? <p className="rounded-xl border border-dashed border-ink/15 p-5 text-center text-sm text-ink-soft">Aún no se han emitido beneficios.</p> : null}
        </div>
      </section>
    </div>
  );
}

async function CampaignLinks({ campaignId, orgId }: { campaignId: string; orgId: string }) {
  const supabase = await createClient();
  const { data: links } = await supabase.from("referral_links")
    .select("code, referral_participants(display_name)")
    .eq("organization_id", orgId).eq("campaign_id", campaignId).limit(20);
  if (!links?.length) return null;
  return <ul className="mt-3 space-y-2 border-t border-ink/10 pt-3">
    {links.map((link) => {
      const participant = Array.isArray(link.referral_participants) ? link.referral_participants[0] : link.referral_participants;
      const url = `https://pineappleloyalty.com/r/${link.code}`;
      return <li key={link.code} className="flex flex-wrap items-center gap-3 text-sm">
        <Image src={`/r/${link.code}/qr`} alt={`Código QR de ${participant?.display_name ?? "referente"}`} width={72} height={72} unoptimized className="size-[72px] rounded-lg border border-ink/10 p-1" />
        <div className="min-w-0 flex-1">
          <p className="font-medium text-ink">{participant?.display_name ?? "Referente"}</p>
          <p className="mt-0.5 break-all text-xs text-ink-soft">{url}</p>
        </div>
        <Link href={url} target="_blank" className="font-medium text-brand underline underline-offset-2">Abrir enlace</Link>
      </li>;
    })}
  </ul>;
}
