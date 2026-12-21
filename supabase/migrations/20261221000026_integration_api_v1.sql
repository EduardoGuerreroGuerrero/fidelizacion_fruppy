-- ============================================================================
-- 0026 · F6: Claves de integración servidor-a-servidor (POS / Bot WhatsApp)
-- ============================================================================

create table if not exists public.integration_keys (
  id              uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  name            text not null check (char_length(name) between 1 and 80),
  key_hash        bytea not null unique,
  prefix          text not null check (char_length(prefix) between 4 and 16),
  scopes          text[] not null default array['read', 'earn', 'redeem'],
  active          boolean not null default true,
  created_at      timestamptz not null default now(),
  last_used_at    timestamptz,
  revoked_at      timestamptz
);

create index if not exists integration_keys_org_idx on public.integration_keys (organization_id);
alter table public.integration_keys enable row level security;

create or replace function public.integration_key_validar(
  p_key   text,
  p_scope text
)
returns table (id uuid, organization_id uuid, name text)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row public.integration_keys;
begin
  if p_key is null or trim(p_key) = '' then
    raise exception 'integration_key_invalida' using errcode = '42501';
  end if;

  select k.* into v_row
    from public.integration_keys k
    join public.organizations o on o.id = k.organization_id
   where k.key_hash = extensions.digest(trim(p_key), 'sha256')
     and k.active
     and o.status <> 'closed';

  if not found or not (p_scope = any(v_row.scopes)) then
    raise exception 'integration_key_invalida' using errcode = '42501';
  end if;

  update public.integration_keys set last_used_at = now() where public.integration_keys.id = v_row.id;
  return query select v_row.id, v_row.organization_id, v_row.name;
end;
$$;

create or replace function public.integration_customer_by_phone(
  p_organization_id uuid,
  p_phone           text
)
returns table (
  customer_id uuid,
  first_name  text,
  last_name   text,
  phone       text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_digits text := regexp_replace(coalesce(p_phone, ''), '\D+', '', 'g');
  v_e164   text;
begin
  if length(v_digits) = 10 and left(v_digits, 1) = '3' then
    v_e164 := '+57' || v_digits;
  elsif length(v_digits) = 12 and left(v_digits, 3) = '573' then
    v_e164 := '+' || v_digits;
  elsif v_digits <> '' then
    v_e164 := '+' || v_digits;
  else
    return;
  end if;

  return query
    select c.id, c.first_name, c.last_name, c.phone
      from public.customers c
     where c.organization_id = p_organization_id
       and (
         c.phone = v_e164
         or regexp_replace(coalesce(c.phone, ''), '\D+', '', 'g') = v_digits
         or ('+' || regexp_replace(coalesce(c.phone, ''), '\D+', '', 'g')) = v_e164
         or ('+57' || regexp_replace(coalesce(c.phone, ''), '\D+', '', 'g')) = v_e164
       )
     limit 1;
end;
$$;

revoke execute on function public.integration_key_validar(text, text) from public, anon, authenticated;
revoke execute on function public.integration_customer_by_phone(uuid, text) from public, anon, authenticated;

do $$
begin
  if exists (select 1 from pg_catalog.pg_roles where rolname = 'service_role') then
    grant execute on function public.integration_key_validar(text, text) to service_role;
    grant execute on function public.integration_customer_by_phone(uuid, text) to service_role;
  end if;
end $$;
