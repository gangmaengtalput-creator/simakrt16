import { notFound } from 'next/navigation';
import { createSupabaseServerClient } from '../../../lib/supabase/server';

export const dynamic = 'force-dynamic';

const LABELS = {
  nik: 'NIK',
  no_kk: 'Nomor Kartu Keluarga',
  nama: 'Nama lengkap',
  nama_ayah: 'Nama ayah',
  nama_ibu: 'Nama ibu',
  jenis_kelamin: 'Jenis kelamin',
  tgl_lahir: 'Tanggal lahir',
  status_kk: 'Status dalam keluarga',
  status_warga: 'Status warga',
  foto_rumah_depan: 'Foto rumah tampak depan',
  foto_ruang_tamu: 'Foto ruang tamu',
  foto_kamar_mandi: 'Foto kamar mandi',
};

const formatLabel = (key) => LABELS[key] || key.replaceAll('_', ' ').replace(/\b\w/g, (letter) => letter.toUpperCase());
const formatValue = (value) => {
  if (value == null || value === '') return '-';
  if (typeof value === 'boolean') return value ? 'Ya' : 'Tidak';
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
};

function Detail({ label, value }) {
  return (
    <div className="border-b border-slate-100 py-3 last:border-0">
      <dt className="text-xs font-bold uppercase tracking-wide text-slate-500">{label}</dt>
      <dd className="mt-1 break-words font-medium text-slate-900">{formatValue(value)}</dd>
    </div>
  );
}

export default async function VerifikasiRumahPage({ params }) {
  const { token } = await params;
  const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (!uuidPattern.test(token)) notFound();

  const supabase = await createSupabaseServerClient();
  const { data: warga, error } = await supabase.rpc('verifikasi_rumah_public', { p_token: token });

  if (error) {
    console.error('Gagal memverifikasi data warga secara publik:', error);
    return (
      <main className="mx-auto flex min-h-screen max-w-2xl items-center px-5 py-12">
        <section className="w-full rounded-3xl border border-amber-200 bg-white p-8 text-center shadow-xl">
          <h1 className="text-2xl font-black text-slate-900">Verifikasi belum tersedia</h1>
          <p className="mt-3 leading-relaxed text-slate-600">Data verifikasi belum dapat diakses. Silakan hubungi Ketua RT.16.</p>
        </section>
      </main>
    );
  }

  if (!warga) notFound();

  const details = Object.entries(warga).filter(([key]) => key !== 'token_verifikasi_rumah');

  return (
    <main className="min-h-screen bg-slate-50 px-4 py-8 sm:px-6 sm:py-12">
      <div className="mx-auto max-w-3xl">
        <header className="rounded-t-3xl bg-gradient-to-r from-emerald-700 to-teal-600 px-6 py-8 text-white sm:px-9">
          <div className="mb-4 inline-flex items-center gap-2 rounded-full bg-white/15 px-3 py-1.5 text-xs font-bold uppercase tracking-wider">
            <span className="flex h-5 w-5 items-center justify-center rounded-full bg-white text-emerald-700">✓</span>
            Dokumen terdaftar
          </div>
          <h1 className="text-2xl font-black sm:text-3xl">Verifikasi Data Warga</h1>
          <p className="mt-2 text-sm text-emerald-50">Foto Rumah a.n. {warga.nama || '-'} (NIK: {warga.nik || '-'})</p>
        </header>

        <section className="rounded-b-3xl border border-t-0 border-slate-200 bg-white p-6 shadow-xl sm:p-9">
          <h2 className="mb-2 text-lg font-black text-slate-900">Informasi Warga</h2>
          <dl>
            {details.map(([key, value]) => <Detail key={key} label={formatLabel(key)} value={value} />)}
          </dl>
          <p className="mt-8 rounded-2xl bg-emerald-50 p-4 text-sm leading-relaxed text-emerald-900">
            Informasi ini ditampilkan dari arsip data warga RT.16 menggunakan token verifikasi pada dokumen.
          </p>
        </section>
      </div>
    </main>
  );
}
