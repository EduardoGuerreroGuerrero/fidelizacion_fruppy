-- ============================================================================
-- Referral programs — native, multi-tenant referral campaigns
-- ============================================================================
-- Public acquisition flow:
--   /r/{link_code} -> get_referral_offer() -> claim_referral()
-- Staff redemption:
--   redeem_referral_voucher() (authenticated, membership checked in DB)
--
-- All public writes are performed by narrowly-scoped SECURITY DEFINER RPCs.
-- No anon table access is granted. Every tenant-owned row carries org_id.
-- ============================================================================

create table public.referral_campaigns (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  name text not null check (char_length(name) between 2 and 120),
  description text,
  status text not null default 'draft'
    check (status in ('draft','active','paused','ended')),
  starts_at timestamptz,
  ends_at timestamptz,
  max_referrals_per_participant integer
    check (max_referrals_per_participant is null or max_referrals_per_participant between 1 and 100000),
  referred_reward jsonb not null default '{"type":"custom","label":"Beneficio de bienvenida"}'::jsonb,
  referrer_reward jsonb,
  voucher_validity_days integer not null default 30
    check (voucher_validity_days between 1 and 3650),
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (starts_at is null or ends_at is null or ends_at > starts_at),
  check (jsonb_typeof(referred_reward) = 'object'),
  check (referrer_reward is null or jsonb_typeof(referrer_reward) = 'object'),
  unique (organization_id, id)
);
create index referral_campaigns_org_status_idx
  on public.referral_campaigns (organization_id, status, created_at desc);
create trigger referral_campaigns_updated_at before update on public.referral_campaigns
  for each row execute function public.set_updated_at();

alter table public.customers
  add constraint customers_org_id_id_referrals_key unique (organization_id, id);

create table public.referral_participants (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  participant_type text not null default 'partner'
    check (participant_type in ('partner','customer','staff','other')),
  customer_id uuid,
  display_name text not null check (char_length(display_name) between 1 and 120),
  phone text,
  status text not null default 'active' check (status in ('active','inactive')),
  created_at timestamptz not null default now(),
  unique (organization_id, id),
  foreign key (organization_id, customer_id)
    references public.customers(organization_id, id) on delete restrict,
  check (participant_type <> 'customer' or customer_id is not null)
);
create index referral_participants_org_idx
  on public.referral_participants (organization_id, status, display_name);

create table public.referral_links (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  campaign_id uuid not null,
  participant_id uuid not null,
  code text not null unique default replace(gen_random_uuid()::text, '-', ''),
  status text not null default 'active' check (status in ('active','revoked')),
  created_at timestamptz not null default now(),
  foreign key (organization_id, campaign_id)
    references public.referral_campaigns(organization_id, id) on delete cascade,
  foreign key (organization_id, participant_id)
    references public.referral_participants(organization_id, id) on delete cascade,
  unique (campaign_id, participant_id),
  unique (organization_id, id)
);
create index referral_links_code_idx on public.referral_links (code) where status = 'active';
create index referral_links_org_campaign_idx
  on public.referral_links (organization_id, campaign_id);

create table public.referral_claims (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  campaign_id uuid not null,
  link_id uuid not null,
  participant_id uuid not null,
  customer_id uuid not null references public.customers(id) on delete restrict,
  referred_first_name text not null,
  phone_normalized text not null,
  created_at timestamptz not null default now(),
  foreign key (organization_id, campaign_id)
    references public.referral_campaigns(organization_id, id) on delete cascade,
  foreign key (organization_id, link_id)
    references public.referral_links(organization_id, id) on delete cascade,
  foreign key (organization_id, participant_id)
    references public.referral_participants(organization_id, id) on delete cascade,
  unique (organization_id, campaign_id, phone_normalized)
);
create index referral_claims_org_campaign_idx
  on public.referral_claims (organization_id, campaign_id, created_at desc);
create index referral_claims_participant_idx
  on public.referral_claims (organization_id, participant_id, campaign_id);

create table public.referral_vouchers (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  claim_id uuid not null references public.referral_claims(id) on delete cascade,
  beneficiary_type text not null check (beneficiary_type in ('referred','referrer')),
  participant_id uuid,
  customer_id uuid references public.customers(id) on delete set null,
  beneficiary_name text not null,
  reward_snapshot jsonb not null check (jsonb_typeof(reward_snapshot) = 'object'),
  code text not null unique default upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 12)),
  status text not null default 'available'
    check (status in ('available','redeemed','expired','cancelled')),
  expires_at timestamptz,
  redeemed_at timestamptz,
  redeemed_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  foreign key (organization_id, participant_id)
    references public.referral_participants(organization_id, id) on delete restrict,
  check ((status = 'redeemed') = (redeemed_at is not null))
);
create index referral_vouchers_org_status_idx
  on public.referral_vouchers (organization_id, status, created_at desc);
create index referral_vouchers_claim_idx on public.referral_vouchers (claim_id);

-- RLS: tenant isolation. Public users interact only through the two public RPCs.
alter table public.referral_campaigns enable row level security;
alter table public.referral_participants enable row level security;
alter table public.referral_links enable row level security;
alter table public.referral_claims enable row level security;
alter table public.referral_vouchers enable row level security;

create policy referral_campaigns_select on public.referral_campaigns
  for select to authenticated
  using (organization_id in (select public.current_user_org_ids()));
create policy referral_campaigns_insert on public.referral_campaigns
  for insert to authenticated
  with check (public.current_user_has_role(organization_id, array['owner','admin','manager']));
create policy referral_campaigns_update on public.referral_campaigns
  for update to authenticated
  using (public.current_user_has_role(organization_id, array['owner','admin','manager']))
  with check (public.current_user_has_role(organization_id, array['owner','admin','manager']));
create policy referral_campaigns_delete on public.referral_campaigns
  for delete to authenticated
  using (public.current_user_has_role(organization_id, array['owner','admin']));

create policy referral_participants_select on public.referral_participants
  for select to authenticated
  using (organization_id in (select public.current_user_org_ids()));
create policy referral_participants_insert on public.referral_participants
  for insert to authenticated
  with check (public.current_user_has_role(organization_id, array['owner','admin','manager']));
create policy referral_participants_update on public.referral_participants
  for update to authenticated
  using (public.current_user_has_role(organization_id, array['owner','admin','manager']))
  with check (public.current_user_has_role(organization_id, array['owner','admin','manager']));

create policy referral_links_select on public.referral_links
  for select to authenticated
  using (organization_id in (select public.current_user_org_ids()));
create policy referral_links_insert on public.referral_links
  for insert to authenticated
  with check (public.current_user_has_role(organization_id, array['owner','admin','manager']));
create policy referral_links_update on public.referral_links
  for update to authenticated
  using (public.current_user_has_role(organization_id, array['owner','admin','manager']))
  with check (public.current_user_has_role(organization_id, array['owner','admin','manager']));

create policy referral_claims_select on public.referral_claims
  for select to authenticated
  using (organization_id in (select public.current_user_org_ids()));

create policy referral_vouchers_select on public.referral_vouchers
  for select to authenticated
  using (organization_id in (select public.current_user_org_ids()));

grant select, insert, update, delete on public.referral_campaigns to authenticated;
grant select, insert, update on public.referral_participants to authenticated;
grant select, insert, update on public.referral_links to authenticated;
grant select on public.referral_claims, public.referral_vouchers to authenticated;
revoke all on public.referral_campaigns, public.referral_participants,
  public.referral_links, public.referral_claims, public.referral_vouchers from anon;


-- Atomic campaign bootstrap: campaign + participant + shareable link in one tx.
create or replace function public.create_referral_campaign(
  p_organization_id uuid,
  p_name text,
  p_participant_name text,
  p_referred_reward_label text,
  p_referrer_reward_label text default null,
  p_max_referrals integer default null,
  p_validity_days integer default 30
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_campaign uuid;
  v_participant uuid;
  v_code text;
begin
  if auth.uid() is null or not public.current_user_has_role(
    p_organization_id, array['owner','admin','manager']
  ) then
    raise exception 'forbidden';
  end if;
  if p_name is null or char_length(btrim(p_name)) not between 2 and 120
     or p_participant_name is null or char_length(btrim(p_participant_name)) not between 1 and 120
     or p_referred_reward_label is null or char_length(btrim(p_referred_reward_label)) not between 1 and 120
     or (p_referrer_reward_label is not null and char_length(btrim(p_referrer_reward_label)) > 120)
     or (p_max_referrals is not null and p_max_referrals not between 1 and 100000)
     or p_validity_days not between 1 and 3650 then
    raise exception 'invalid_campaign_data';
  end if;

  insert into public.referral_campaigns (
    organization_id, name, status, starts_at, max_referrals_per_participant,
    voucher_validity_days, referred_reward, referrer_reward, created_by
  ) values (
    p_organization_id, btrim(p_name), 'active', now(), p_max_referrals,
    p_validity_days, jsonb_build_object('type','custom','label',btrim(p_referred_reward_label)),
    case when nullif(btrim(p_referrer_reward_label),'') is null then null
      else jsonb_build_object('type','custom','label',btrim(p_referrer_reward_label)) end,
    auth.uid()
  ) returning id into v_campaign;

  insert into public.referral_participants (
    organization_id, participant_type, display_name
  ) values (
    p_organization_id, 'partner', btrim(p_participant_name)
  ) returning id into v_participant;

  insert into public.referral_links (
    organization_id, campaign_id, participant_id
  ) values (
    p_organization_id, v_campaign, v_participant
  ) returning code into v_code;

  return jsonb_build_object('campaign_id',v_campaign,'participant_id',v_participant,'code',v_code);
end;
$$;
revoke all on function public.create_referral_campaign(uuid,text,text,text,text,integer,integer) from public, anon;
grant execute on function public.create_referral_campaign(uuid,text,text,text,text,integer,integer) to authenticated;

-- Public landing: intentionally returns only campaign/merchant/reward copy.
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
         c.voucher_validity_days, o.name as organization_name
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
    'voucher_validity_days', v.voucher_validity_days
  );
end;
$$;

-- Public registration: atomically validates the referral limit, deduplicates
-- by normalized phone within the campaign, creates/reuses the CRM customer,
-- records data consent, and issues the configured voucher(s).
create or replace function public.claim_referral(
  p_code text,
  p_first_name text,
  p_phone text,
  p_email text default null,
  p_data_consent boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_link public.referral_links%rowtype;
  v_campaign public.referral_campaigns%rowtype;
  v_participant public.referral_participants%rowtype;
  v_customer uuid;
  v_claim uuid;
  v_phone text;
  v_count integer;
  v_referred_voucher text;
  v_referrer_voucher text;
  v_expires timestamptz;
  v_program record;
  v_account uuid;
  v_customer_new boolean := false;
begin
  if coalesce(p_data_consent, false) is not true then
    raise exception 'data_consent_required';
  end if;
  if p_first_name is null or char_length(btrim(p_first_name)) not between 1 and 80 then
    raise exception 'invalid_first_name';
  end if;
  if p_phone is null or char_length(p_phone) > 32 then
    raise exception 'invalid_phone';
  end if;

  v_phone := pg_catalog.regexp_replace(p_phone, '[^0-9]', '', 'g');
  if char_length(v_phone) < 7 or char_length(v_phone) > 15 then
    raise exception 'invalid_phone';
  end if;

  select * into v_link from public.referral_links
   where code = p_code and status = 'active';
  if not found then raise exception 'referral_link_not_found'; end if;

  select * into v_campaign from public.referral_campaigns
   where id = v_link.campaign_id and organization_id = v_link.organization_id
     and status = 'active'
     and (starts_at is null or starts_at <= now())
     and (ends_at is null or ends_at > now());
  if not found then raise exception 'referral_campaign_inactive'; end if;

  select * into v_participant from public.referral_participants
   where id = v_link.participant_id and organization_id = v_link.organization_id
     and status = 'active';
  if not found then raise exception 'referral_participant_inactive'; end if;
  if not exists (select 1 from public.loyalty_programs where organization_id = v_link.organization_id and status = 'active') then
    raise exception 'no_program';
  end if;

  -- Serialize claims per referral link to enforce the configured cap under load.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext(v_link.id::text));
  if v_campaign.max_referrals_per_participant is not null then
    select count(*) into v_count from public.referral_claims
     where organization_id = v_link.organization_id
       and campaign_id = v_campaign.id
       and participant_id = v_participant.id;
    if v_count >= v_campaign.max_referrals_per_participant then
      raise exception 'referral_limit_reached';
    end if;
  end if;

  -- Serialize by organization + normalized phone BEFORE checking for an
  -- existing claim, including when the same person uses two different links.
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtext(v_link.organization_id::text || ':' || v_phone)
  );

  -- A phone number can claim a given campaign only once.
  if exists (
    select 1 from public.referral_claims
     where organization_id = v_link.organization_id
       and campaign_id = v_campaign.id and phone_normalized = v_phone
  ) then
    raise exception 'referral_already_claimed';
  end if;
  select id into v_customer from public.customers
   where organization_id = v_link.organization_id
     and pg_catalog.regexp_replace(coalesce(phone, ''), '[^0-9]', '', 'g') = v_phone
   limit 1;

  if v_customer is null then
    insert into public.customers (
      organization_id, first_name, email, phone, data_consent_at
    ) values (
      v_link.organization_id, btrim(p_first_name), nullif(btrim(p_email), ''),
      v_phone, now()
    ) returning id into v_customer;
    v_customer_new := true;
  else
    update public.customers set
      data_consent_at = coalesce(data_consent_at, now()),
      email = coalesce(email, nullif(btrim(p_email), '')),
      updated_at = now()
    where id = v_customer;
  end if;

  -- Provision the customer's loyalty account and private QR card for every
  -- active program, following the existing QR registration model.
  for v_program in
    select id from public.loyalty_programs
     where organization_id = v_link.organization_id and status = 'active'
  loop
    insert into public.loyalty_accounts (organization_id, customer_id, program_id)
    values (v_link.organization_id, v_customer, v_program.id)
    on conflict (organization_id, customer_id, program_id) do nothing;

    select id into v_account from public.loyalty_accounts
     where organization_id = v_link.organization_id
       and customer_id = v_customer and program_id = v_program.id;

    insert into public.customer_cards (organization_id, customer_id, account_id)
    values (v_link.organization_id, v_customer, v_account)
    on conflict (account_id) do nothing;
  end loop;

  insert into public.referral_claims (
    organization_id, campaign_id, link_id, participant_id,
    customer_id, referred_first_name, phone_normalized
  ) values (
    v_link.organization_id, v_campaign.id, v_link.id, v_participant.id,
    v_customer, btrim(p_first_name), v_phone
  ) returning id into v_claim;

  v_expires := now() + make_interval(days => v_campaign.voucher_validity_days);

  insert into public.referral_vouchers (
    organization_id, claim_id, beneficiary_type, customer_id,
    beneficiary_name, reward_snapshot, expires_at
  ) values (
    v_link.organization_id, v_claim, 'referred', v_customer,
    btrim(p_first_name), v_campaign.referred_reward, v_expires
  ) returning code into v_referred_voucher;

  if v_campaign.referrer_reward is not null then
    insert into public.referral_vouchers (
      organization_id, claim_id, beneficiary_type, participant_id,
      customer_id, beneficiary_name, reward_snapshot, expires_at
    ) values (
      v_link.organization_id, v_claim, 'referrer', v_participant.id,
      v_participant.customer_id, v_participant.display_name,
      v_campaign.referrer_reward, v_expires
    ) returning code into v_referrer_voucher;
  end if;

  return jsonb_build_object(
    'claim_id', v_claim,
    'customer_id', v_customer,
    'new_customer', v_customer_new,
    'expires_at', v_expires
  );
end;
$$;

-- Staff redemption: one-time, atomic, tenant-scoped voucher consumption.
create or replace function public.redeem_referral_voucher(p_code text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_voucher public.referral_vouchers%rowtype;
begin
  if auth.uid() is null then raise exception 'not_authenticated'; end if;

  select * into v_voucher from public.referral_vouchers
   where code = upper(btrim(p_code))
   for update;
  if not found then raise exception 'voucher_not_found'; end if;

  if not public.current_user_has_role(
    v_voucher.organization_id, array['owner','admin','manager','staff']
  ) then
    raise exception 'forbidden';
  end if;

  if v_voucher.status = 'redeemed' then raise exception 'voucher_already_redeemed'; end if;
  if v_voucher.status <> 'available' then raise exception 'voucher_not_available'; end if;
  if v_voucher.expires_at is not null and v_voucher.expires_at <= now() then
    update public.referral_vouchers set status = 'expired' where id = v_voucher.id;
    return jsonb_build_object('status','expired');
  end if;

  update public.referral_vouchers
     set status = 'redeemed', redeemed_at = now(), redeemed_by = auth.uid()
   where id = v_voucher.id;

  return jsonb_build_object(
    'status', 'redeemed',
    'voucher_id', v_voucher.id,
    'beneficiary_name', v_voucher.beneficiary_name,
    'beneficiary_type', v_voucher.beneficiary_type,
    'reward', v_voucher.reward_snapshot,
    'redeemed_at', now()
  );
end;
$$;

revoke all on function public.get_referral_offer(text) from public;
revoke all on function public.claim_referral(text, text, text, text, boolean) from public, anon, authenticated;
revoke all on function public.redeem_referral_voucher(text) from public, anon;
grant execute on function public.get_referral_offer(text) to anon, authenticated;
do $grant$
begin
  if exists (select 1 from pg_catalog.pg_roles where rolname = 'service_role') then
    grant execute on function public.claim_referral(text, text, text, text, boolean) to service_role;
  end if;
end;
$grant$;
grant execute on function public.redeem_referral_voucher(text) to authenticated;
