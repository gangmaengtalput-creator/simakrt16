-- Jalankan di Supabase SQL Editor untuk mengaktifkan QR verifikasi foto rumah.
alter table public.master_warga
  add column if not exists token_verifikasi_rumah uuid default gen_random_uuid();

update public.master_warga
set token_verifikasi_rumah = gen_random_uuid()
where token_verifikasi_rumah is null;

alter table public.master_warga
  alter column token_verifikasi_rumah set default gen_random_uuid(),
  alter column token_verifikasi_rumah set not null;

create unique index if not exists master_warga_token_verifikasi_rumah_key
  on public.master_warga (token_verifikasi_rumah);

create or replace function public.verifikasi_rumah_public(p_token uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select pg_catalog.to_jsonb(w)
    - 'token_verifikasi_rumah'
    - 'password'
    - 'password_hash'
    - 'access_token'
    - 'refresh_token'
  from public.master_warga w
  where w.token_verifikasi_rumah = p_token
  limit 1;
$$;

revoke all on function public.verifikasi_rumah_public(uuid) from public;
grant execute on function public.verifikasi_rumah_public(uuid) to anon, authenticated;
