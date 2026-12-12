import { notFound } from 'next/navigation';
import { createSupabaseServerClient } from '../../../lib/supabase/server';

export const dynamic = 'force-dynamic';

const formatTanggal = (tanggal) => {
  if (!tanggal) return '-';

  return new Date(tanggal).toLocaleDateString('id-ID', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });
};

function Detail({ label, value }) {
  return (
    <div className="border-b border-slate-100 py-3 last:border-0">
      <dt className="text-xs font-bold uppercase tracking-wide text-slate-500">{label}</dt>
      <dd className="mt-1 break-words font-medium text-slate-900">{value || '-'}</dd>
    </div>
  );
}

export default async function VerifikasiSuratPage({ params }) {
  const { token } = await params;
  const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

  if (!uuidPattern.test(token)) notFound();

  const supabase = await createSupabaseServerClient();
  const { data: surat, error } = await supabase.rpc('verifikasi_surat_public', {
    p_token: token,
  });

  if (error) {
    console.error('Gagal memverifikasi surat secara publik:', error);
    return (
      <main className="mx-auto flex min-h-screen max-w-2xl items-center px-5 py-12">
        <section className="w-full rounded-3xl border border-amber-200 bg-white p-8 text-center shadow-xl">
          <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-full bg-amber-100 text-amber-700">
            <span className="text-2xl font-black">!</span>
          </div>
          <h1 className="text-2xl font-black text-slate-900">Verifikasi belum tersedia</h1>
          <p className="mt-3 leading-relaxed text-slate-600">
            Data verifikasi surat belum dapat diakses. Silakan hubungi Ketua RT.16 untuk memastikan
            dokumen ini.
          </p>
        </section>
      </main>
    );
  }

  if (!surat) notFound();

  const warga = surat.warga || {};
  const jenisKelamin = warga.jenis_kelamin
    ? String(warga.jenis_kelamin).toLowerCase().startsWith('l') ? 'Laki-laki' : 'Perempuan'
    : '-';

  return (
    <main
      className="min-h-screen bg-slate-50 px-4 py-8 sm:px-6 sm:py-12"
      style={{ fontFamily: '"Times New Roman", Times, serif' }}
    >
      <div className="mx-auto max-w-3xl">
        <header className="rounded-t-3xl bg-gradient-to-r from-emerald-700 to-teal-600 px-6 py-8 text-white sm:px-9">
          <div className="mb-4 inline-flex items-center gap-2 rounded-full bg-white/15 px-3 py-1.5 text-xs font-bold uppercase tracking-wider">
            <span className="flex h-5 w-5 items-center justify-center rounded-full bg-white text-emerald-700">✓</span>
            Dokumen terdaftar
          </div>
          <h1 className="text-2xl font-black sm:text-3xl">Verifikasi Keaslian Surat</h1>
          <p className="mt-2 text-sm text-emerald-50">Ketua RT.16 RW.04 Kelurahan Talangputri</p>
        </header>

        <div className="rounded-b-3xl border border-t-0 border-slate-200 bg-white p-6 shadow-xl sm:p-9">
          <section>
            <h2 className="mb-2 text-lg font-black text-slate-900">Informasi Surat</h2>
            <dl>
              <Detail label="Nomor surat" value={surat.nomor_surat} />
              <Detail label="Tanggal diterbitkan" value={formatTanggal(surat.created_at)} />
              <Detail label="Tahun" value={surat.tahun} />
              <Detail label="Deskripsi keterangan" value={surat.deskripsi} />
              <Detail label="Tujuan surat" value={surat.tujuan_surat} />
              <Detail label={`Status PBB tahun ${surat.tahun || ''}`} value={surat.status_pbb} />
              <Detail label="Pejabat penerbit" value="GUNTUR BAYU JANTORO - Ketua RT.16" />
              <Detail label="Mengetahui" value="HERIYANSAH - Ketua RW.04" />
            </dl>
          </section>

          <section className="mt-8">
            <h2 className="mb-2 text-lg font-black text-slate-900">Identitas yang diterangkan</h2>
            <dl>
              <Detail label="Nama" value={warga.nama} />
              <Detail label="NIK" value={warga.nik} />
              <Detail label="Jenis kelamin" value={jenisKelamin} />
              <Detail
                label="Tempat/tanggal lahir"
                value={[warga.tempat_lahir, formatTanggal(warga.tgl_lahir)].filter(Boolean).join(', ')}
              />
              <Detail label="Agama" value={warga.agama} />
              <Detail label="Pekerjaan" value={warga.pekerjaan} />
              <Detail
                label="Alamat"
                value={`${warga.alamat || '-'}, RT.16 RW.04 Kelurahan Talangputri, Kecamatan Plaju, Kota Palembang`}
              />
              <Detail label="Nomor kartu keluarga" value={warga.no_kk} />
            </dl>
          </section>

          <p className="mt-8 rounded-2xl bg-emerald-50 p-4 text-sm leading-relaxed text-emerald-900">
            Data di atas sesuai dengan arsip surat pada sistem RT.16. Jika terdapat perbedaan,
            silakan konfirmasi kepada Ketua RT.16.
          </p>
        </div>
      </div>
    </main>
  );
}
