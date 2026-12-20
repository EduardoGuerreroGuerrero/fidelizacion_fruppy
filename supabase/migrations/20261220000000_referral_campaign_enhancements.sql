-- Referral campaign enhancements: terms, configurable milestone and multi-referrer support.
alter table public.referral_campaigns
  add column if not exists minimum_referrals_for_reward integer not null default 3
    check (minimum_referrals_for_reward between 1 and 100000),
  add column if not exists terms_and_conditions text not null default
    E'1. La participación es gratuita y voluntaria.\n2. Cada persona invitada debe ser un cliente nuevo para esta campaña.\n3. El registro debe completarse mediante el enlace personal del referente.\n4. No se permiten autorreferidos, registros duplicados ni datos falsos.\n5. Los beneficios están sujetos a disponibilidad y vigencia indicada por el comercio.\n6. El comercio podrá verificar la validez de los registros antes de entregar premios.\n7. La campaña puede finalizar en las fechas informadas; los beneficios ya obtenidos conservarán la vigencia indicada.';

-- Referrer vouchers are issued only when the participant reaches a configured
-- multiple of the minimum goal (3, 6, 9, ...), not for every single signup.
create or replace function public.apply_referral_reward_threshold()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_campaign public.referral_campaigns%rowtype;
  v_count integer;
begin
  if new.beneficiary_type <> 'referrer' then return new; end if;
  select * into v_campaign from public.referral_campaigns
   where id = (select campaign_id from public.referral_claims where id = new.claim_id)
     and organization_id = new.organization_id;
  if not found or v_campaign.referrer_reward is null then return null; end if;

  select count(*) into v_count
    from public.referral_claims
   where campaign_id = v_campaign.id
     and participant_id = new.participant_id
     and organization_id = new.organization_id;

  if v_count < v_campaign.minimum_referrals_for_reward
     or mod(v_count, v_campaign.minimum_referrals_for_reward) <> 0 then
    return null;
  end if;
  return new;
end;
$$;

drop trigger if exists referral_reward_threshold on public.referral_vouchers;
create trigger referral_reward_threshold
before insert on public.referral_vouchers
for each row execute function public.apply_referral_reward_threshold();

create or replace function public.get_referral_offer(p_code text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v record;
begin
  select c.id as campaign_id, c.name as campaign_name,
         c.description, c.referred_reward, c.referrer_reward,
         c.voucher_validity_days, c.terms_and_conditions,
         c.minimum_referrals_for_reward, o.name as organization_name
    into v
    from public.referral_links l
    join public.referral_campaigns c
      on c.id = l.campaign_id and c.organization_id = l.organization_id
    join public.organizations o on o.id = c.organization_id
    join public.referral_participants p
      on p.id = l.participant_id and p.organization_id = l.organization_id
   where l.code = p_code
     and l.status = 'active'
     and p.status = 'active'
     and c.status = 'active'
     and (c.starts_at is null or c.starts_at <= now())
     and (c.ends_at is null or c.ends_at > now());
  if not found then return null; end if;
  return jsonb_build_object(
    'campaign_name', v.campaign_name,
    'description', v.description,
    'organization_name', v.organization_name,
    'referred_reward', v.referred_reward,
    'voucher_validity_days', v.voucher_validity_days,
    'terms_and_conditions', v.terms_and_conditions,
    'minimum_referrals_for_reward', v.minimum_referrals_for_reward
  );
end;
$$;
revoke all on function public.apply_referral_reward_threshold() from public, anon, authenticated;
revoke all on function public.get_referral_offer(text) from public;
grant execute on function public.get_referral_offer(text) to anon, authenticated;
