-- Jalankan di Supabase SQL Editor untuk mengaktifkan QR verifikasi surat.
alter table public.surat_keterangan
  add column if not exists token_verifikasi uuid,
  add column if not exists status_pbb text,
  add column if not exists data_pemohon jsonb;

update public.surat_keterangan
set token_verifikasi = gen_random_uuid()
where token_verifikasi is null;

update public.surat_keterangan
set status_pbb = 'Lunas'
where status_pbb is null;

alter table public.surat_keterangan
  alter column token_verifikasi set default gen_random_uuid(),
  alter column token_verifikasi set not null,
  alter column status_pbb set default 'Lunas',
  alter column status_pbb set not null;

create unique index if not exists surat_keterangan_token_verifikasi_key
  on public.surat_keterangan (token_verifikasi);

create or replace function public.verifikasi_surat_public(p_token uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select pg_catalog.jsonb_build_object(
    'nomor_surat', s.nomor_surat,
    'deskripsi', s.deskripsi,
    'tujuan_surat', s.tujuan_surat,
    'created_at', s.created_at,
    'tahun', s.tahun,
    'status_pbb', s.status_pbb,
    'warga', coalesce(
      s.data_pemohon,
      pg_catalog.jsonb_build_object(
        'nama', w.nama,
        'nik', w.nik,
        'jenis_kelamin', w.jenis_kelamin,
        'tempat_lahir', w.tempat_lahir,
        'tgl_lahir', w.tgl_lahir,
        'agama', w.agama,
        'pekerjaan', w.pekerjaan,
        'alamat', w.alamat,
        'no_kk', w.no_kk
      )
    )
  )
  from public.surat_keterangan s
  left join public.master_warga w on w.nik::text = s.nik_warga::text
  where s.token_verifikasi = p_token
  limit 1;
$$;

revoke all on function public.verifikasi_surat_public(uuid) from public;
grant execute on function public.verifikasi_surat_public(uuid) to anon, authenticated;
