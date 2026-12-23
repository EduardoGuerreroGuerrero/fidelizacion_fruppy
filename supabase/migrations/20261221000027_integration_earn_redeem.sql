-- ============================================================================
-- 0027 · F6: RPCs reales servidor-a-servidor para earn y redeem (/api/v1/*)
-- ============================================================================
-- Reemplaza los stubs de /api/v1/earn y /api/v1/redeem con escrituras atómicas
-- e idempotentes en el ledger inmutable (`loyalty_transactions` y `redemptions`).
-- Exclusivas para `service_role` (invocadas tras validar `integration_keys`).
-- ============================================================================

create or replace function public.integration_customer_id_by_phone_unico(
  p_organization_id uuid,
  p_phone           text
)
returns uuid
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_digits text := regexp_replace(coalesce(p_phone, ''), '\D+', '', 'g');
  v_e164   text;
  v_ids    uuid[];
begin
  if length(v_digits) = 10 and left(v_digits, 1) = '3' then
    v_e164 := '+57' || v_digits;
  elsif length(v_digits) = 12 and left(v_digits, 3) = '573' then
    v_e164 := '+' || v_digits;
  elsif v_digits <> '' then
    v_e164 := '+' || v_digits;
  else
    raise exception 'cliente_no_encontrado';
  end if;

  select array_agg(sub.id) into v_ids
    from (
      select c.id
        from public.customers c
       where c.organization_id = p_organization_id
         and c.status = 'active'
         and (
           c.phone = v_e164
           or regexp_replace(coalesce(c.phone, ''), '\D+', '', 'g') = v_digits
           or ('+' || regexp_replace(coalesce(c.phone, ''), '\D+', '', 'g')) = v_e164
           or ('+57' || regexp_replace(coalesce(c.phone, ''), '\D+', '', 'g')) = v_e164
         )
       limit 2
    ) sub;

  if v_ids is null or array_length(v_ids, 1) is null then
    raise exception 'cliente_no_encontrado';
  end if;
  if array_length(v_ids, 1) > 1 then
    raise exception 'telefono_ambiguo';
  end if;

  return v_ids[1];
end;
$$;

create or replace function public.integration_earn_by_phone(
  p_organization_id uuid,
  p_phone           text,
  p_amount_cop      bigint,
  p_idempotency_key text,
  p_reason          text default 'pos',
  p_stamps          int  default 1
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_customer_id uuid;
  v_program     public.loyalty_programs%rowtype;
  v_account     public.loyalty_accounts%rowtype;
  v_existing    public.loyalty_transactions%rowtype;
  v_tx_id       uuid;
  v_points      bigint := 0;
  v_stamps      int := 0;
  v_key         text := trim(coalesce(p_idempotency_key, ''));
begin
  if p_amount_cop is null or p_amount_cop <= 0 or p_amount_cop > 1000000000 then
    raise exception 'parametros_invalidos';
  end if;
  if v_key = '' then
    raise exception 'idempotency_key_requerida';
  end if;

  v_customer_id := public.integration_customer_id_by_phone_unico(p_organization_id, p_phone);

  -- Idempotencia: reintento con la misma clave devuelve la transacción original sin duplicar.
  select * into v_existing
    from public.loyalty_transactions
   where organization_id = p_organization_id
     and idempotency_key = v_key
   limit 1;
  if found then
    select * into v_account
      from public.loyalty_accounts
     where id = v_existing.account_id;
    return jsonb_build_object(
      'ok', true,
      'idempotent_replay', true,
      'organization_id', p_organization_id,
      'customer_id', v_customer_id,
      'account_id', v_existing.account_id,
      'transaction_id', v_existing.id,
      'reference_id', v_key,
      'points_earned', v_existing.points_delta,
      'stamps_earned', v_existing.stamps_delta,
      'current_points', coalesce(v_account.current_points, 0),
      'current_stamps', coalesce(v_account.current_stamps, 0)
    );
  end if;

  -- Preferir el programa activo donde el cliente ya tiene tarjeta inscrita;
  -- solo si no está inscrito en ninguno, usar el programa activo más reciente.
  select lp.* into v_program
    from public.loyalty_accounts la
    join public.loyalty_programs lp
      on lp.id = la.program_id
     and lp.organization_id = p_organization_id
     and lp.status = 'active'
   where la.organization_id = p_organization_id
     and la.customer_id = v_customer_id
   order by la.created_at desc, lp.created_at desc
   limit 1;

  if not found then
    select * into v_program
      from public.loyalty_programs
     where organization_id = p_organization_id
       and status = 'active'
     order by created_at desc
     limit 1;
  end if;
  if not found then
    raise exception 'programa_no_encontrado';
  end if;

  insert into public.loyalty_accounts (organization_id, customer_id, program_id)
  values (p_organization_id, v_customer_id, v_program.id)
  on conflict (organization_id, customer_id, program_id) do nothing;

  select * into v_account
    from public.loyalty_accounts
   where organization_id = p_organization_id
     and customer_id = v_customer_id
     and program_id = v_program.id
   for update;

  if v_program.program_type = 'points' then
    v_points := floor(p_amount_cop * coalesce(v_program.points_per_currency_unit, 0))::bigint;
    v_stamps := 0;
  else
    v_points := 0;
    v_stamps := greatest(coalesce(p_stamps, 1), 1);
  end if;

  insert into public.customer_visits (
    organization_id, customer_id, performed_by, source, purchase_amount_minor, idempotency_key
  ) values (
    p_organization_id, v_customer_id, null, 'pos', p_amount_cop * 100, v_key
  )
  on conflict do nothing;

  if v_points > 0 or v_stamps > 0 then
    update public.loyalty_accounts
       set current_points = current_points + v_points,
           current_stamps = current_stamps + v_stamps,
           version = version + 1
     where id = v_account.id
    returning * into v_account;

    insert into public.loyalty_transactions (
      organization_id, account_id, transaction_type,
      points_delta, stamps_delta, amount_minor,
      performed_by, idempotency_key, reason
    ) values (
      p_organization_id, v_account.id, 'earn',
      v_points, v_stamps, p_amount_cop * 100,
      null, v_key, coalesce(nullif(trim(p_reason), ''), 'pos')
    ) returning id into v_tx_id;
  end if;

  return jsonb_build_object(
    'ok', true,
    'idempotent_replay', false,
    'organization_id', p_organization_id,
    'customer_id', v_customer_id,
    'account_id', v_account.id,
    'program_type', v_program.program_type,
    'transaction_id', v_tx_id,
    'reference_id', v_key,
    'points_earned', v_points,
    'stamps_earned', v_stamps,
    'current_points', v_account.current_points,
    'current_stamps', v_account.current_stamps
  );
end;
$$;

create or replace function public.integration_redeem_by_phone(
  p_organization_id uuid,
  p_phone           text,
  p_reward_id       uuid,
  p_idempotency_key text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_customer_id uuid;
  v_reward      public.rewards%rowtype;
  v_account     public.loyalty_accounts%rowtype;
  v_existing    public.redemptions%rowtype;
  v_red_id      uuid;
  v_key         text := trim(coalesce(p_idempotency_key, ''));
begin
  if p_reward_id is null or v_key = '' then
    raise exception 'parametros_invalidos';
  end if;

  v_customer_id := public.integration_customer_id_by_phone_unico(p_organization_id, p_phone);

  select * into v_reward
    from public.rewards
   where id = p_reward_id
     and organization_id = p_organization_id
     and status = 'active';
  if not found then
    raise exception 'reward_not_found';
  end if;

  -- Idempotencia: mismo reference_id devuelve el canje original sin volver a descontar.
  select * into v_existing
    from public.redemptions
   where organization_id = p_organization_id
     and idempotency_key = v_key
   limit 1;
  if found then
    select * into v_account
      from public.loyalty_accounts
     where id = v_existing.account_id;
    return jsonb_build_object(
      'ok', true,
      'idempotent_replay', true,
      'organization_id', p_organization_id,
      'customer_id', v_customer_id,
      'account_id', v_existing.account_id,
      'reward_id', v_existing.reward_id,
      'redemption_id', v_existing.id,
      'reference_id', v_key,
      'points_spent', coalesce(v_reward.cost_points, 0),
      'stamps_spent', coalesce(v_reward.cost_stamps, 0),
      'current_points', coalesce(v_account.current_points, 0),
      'current_stamps', coalesce(v_account.current_stamps, 0)
    );
  end if;

  select * into v_account
    from public.loyalty_accounts
   where organization_id = p_organization_id
     and customer_id = v_customer_id
     and program_id = v_reward.program_id
   for update;
  if not found then
    raise exception 'account_not_found';
  end if;

  if v_reward.cost_stamps is not null then
    update public.loyalty_accounts
       set current_stamps = current_stamps - v_reward.cost_stamps,
           version = version + 1
     where id = v_account.id
       and current_stamps >= v_reward.cost_stamps
    returning * into v_account;
  else
    update public.loyalty_accounts
       set current_points = current_points - v_reward.cost_points,
           version = version + 1
     where id = v_account.id
       and current_points >= v_reward.cost_points
    returning * into v_account;
  end if;
  if not found then
    raise exception 'insufficient_balance';
  end if;

  insert into public.redemptions (
    organization_id, customer_id, reward_id, account_id,
    performed_by, status, idempotency_key
  ) values (
    p_organization_id, v_customer_id, p_reward_id, v_account.id,
    null, 'completed', v_key
  ) returning id into v_red_id;

  insert into public.loyalty_transactions (
    organization_id, account_id, transaction_type,
    points_delta, stamps_delta, performed_by, idempotency_key, reason
  ) values (
    p_organization_id, v_account.id, 'redeem',
    -coalesce(v_reward.cost_points, 0), -coalesce(v_reward.cost_stamps, 0),
    null, 'redeem:' || v_key, 'canje_api:' || v_reward.name
  );

  return jsonb_build_object(
    'ok', true,
    'idempotent_replay', false,
    'organization_id', p_organization_id,
    'customer_id', v_customer_id,
    'account_id', v_account.id,
    'reward_id', p_reward_id,
    'redemption_id', v_red_id,
    'reference_id', v_key,
    'points_spent', coalesce(v_reward.cost_points, 0),
    'stamps_spent', coalesce(v_reward.cost_stamps, 0),
    'current_points', v_account.current_points,
    'current_stamps', v_account.current_stamps
  );
end;
$$;

revoke execute on function public.integration_customer_id_by_phone_unico(uuid, text) from public, anon, authenticated;
revoke execute on function public.integration_earn_by_phone(uuid, text, bigint, text, text, int) from public, anon, authenticated;
revoke execute on function public.integration_redeem_by_phone(uuid, text, uuid, text) from public, anon, authenticated;

do $$
begin
  if exists (select 1 from pg_catalog.pg_roles where rolname = 'service_role') then
    grant execute on function public.integration_customer_id_by_phone_unico(uuid, text) to service_role;
    grant execute on function public.integration_earn_by_phone(uuid, text, bigint, text, text, int) to service_role;
    grant execute on function public.integration_redeem_by_phone(uuid, text, uuid, text) to service_role;
  end if;
end $$;
