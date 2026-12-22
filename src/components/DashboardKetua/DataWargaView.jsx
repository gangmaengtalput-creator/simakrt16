import React, { useState, useMemo, useEffect, useRef } from 'react';
import QRCode from 'qrcode';
import { getMapCoordinates, getOpenStreetMapTileGrid, isGoogleMapsUrl } from '../../lib/googleMaps';
import { getSupabaseClient } from '../../lib/supabaseClient';

// --- Konstanta Label Etnis (Sama dengan Laporan Triwulan) ---
const arrEtnis = ['Aceh','Batak','Nias','Jawa','Banten','Cirebon','Betawi','Sunda','Bali','Ambon','Flores','Papua','Samawa','Melayu/Palembang','Minangkabau','Afrika','Australia','China','Amerika','Eropa','Arab','Lainnya'];

const DESIL_KK_FIELDS = [
  'desil', 'foto_rumah_depan', 'foto_ruang_tamu', 'foto_kamar_mandi',
  'status_kepemilikan_rumah', 'id_pln', 'id_pdam',
  'pendapatan_kerja', 'pendapatan_usaha', 'pendapatan_pemberian',
  'pengeluaran_makan_mingguan', 'pengeluaran_listrik_bulanan',
  'pengeluaran_lain_bulanan', 'pengeluaran_tahunan',
];

const PERSONAL_DOCUMENTS = [
  { field: 'foto_warga', label: 'Foto', accept: 'image/*' },
  { field: 'dokumen_ktp', label: 'KTP', accept: 'image/*,application/pdf' },
  { field: 'dokumen_kk', label: 'Kartu Keluarga', accept: 'image/*,application/pdf' },
];

const HOUSE_CONDITION_PHOTOS = [
  { field: 'foto_rumah_depan', label: 'Foto Rumah Tampak Depan' },
  { field: 'foto_ruang_tamu', label: 'Foto Ruang Tamu' },
  { field: 'foto_kamar_mandi', label: 'Foto Kamar Mandi' },
];

const HOUSE_MAP_PREVIEW_WIDTH_PX = (10 * 96) / 25.4;
const HOUSE_MAP_PREVIEW_HEIGHT_PX = (7.5 * 96) / 25.4;
const HOUSE_MAP_TILE_SCALE = HOUSE_MAP_PREVIEW_WIDTH_PX / 240;
const HOUSE_MAP_TILE_SIZE_PX = 256 * HOUSE_MAP_TILE_SCALE;

const MARITAL_DOCUMENTS = {
  menikah: { field: 'dokumen_buku_nikah', label: 'Buku Nikah' },
  cerai_hidup: { field: 'dokumen_akta_cerai', label: 'Akta Cerai' },
  cerai_mati: { field: 'dokumen_akta_kematian_pasangan', label: 'Akta Kematian Pasangan' },
};

const scoreDesilRecord = (w) => DESIL_KK_FIELDS.reduce((sum, field) => {
  const value = w?.[field];
  if (value == null || value === '') return sum;
  if (typeof value === 'number' && value === 0) return sum;
  return sum + 1;
}, 0);

const pickKkDesilSource = (dataWarga, noKk) => {
  if (!noKk) return null;
  const members = dataWarga.filter((w) => w && String(w.no_kk) === String(noKk) && w.status_warga !== 'mantan');
  if (!members.length) return null;
  const ranked = [...members].sort((a, b) => scoreDesilRecord(b) - scoreDesilRecord(a));
  return scoreDesilRecord(ranked[0]) > 0 ? ranked[0] : null;
};

const extractKkDesilData = (source) => {
  if (!source) return {};
  return Object.fromEntries(DESIL_KK_FIELDS.map((field) => [field, source[field]]));
};

const buildKkDesilPayload = (values) => {
  const payload = {};
  DESIL_KK_FIELDS.forEach((field) => {
    const value = values?.[field];
    if (field === 'desil') {
      payload.desil = value ? Number(value) : null;
      return;
    }
    if (typeof value === 'number') {
      payload[field] = value;
      return;
    }
    payload[field] = value || null;
  });
  return payload;
};

const compressImageTo50Kb = (file) => new Promise((resolve, reject) => {
  const reader = new FileReader();
  reader.onerror = () => reject(new Error('Foto tidak dapat dibaca.'));
  reader.onload = (event) => {
    const image = new Image();
    image.onerror = () => reject(new Error('Format foto tidak didukung.'));
    image.onload = () => {
      let maxWidth = 1280;
      let quality = 0.8;
      const compress = () => {
        const scale = Math.min(1, maxWidth / image.width);
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(image.width * scale));
        canvas.height = Math.max(1, Math.round(image.height * scale));
        canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
        canvas.toBlob((blob) => {
          if (!blob) return reject(new Error('Foto gagal dikompres.'));
          if (blob.size <= 50 * 1024 || (quality <= 0.1 && maxWidth <= 320)) {
            resolve(new File([blob], `${file.name.replace(/\.[^.]+$/, '')}.jpg`, { type: 'image/jpeg' }));
            return;
          }
          if (quality > 0.1) quality = Math.max(0.1, quality - 0.1);
          else { quality = 0.8; maxWidth = Math.round(maxWidth * 0.8); }
          compress();
        }, 'image/jpeg', quality);
      };
      compress();
    };
    image.src = event.target.result;
  };
  reader.readAsDataURL(file);
});

const compressImageTo10Kb = (file) => new Promise((resolve, reject) => {
  const reader = new FileReader();
  reader.onerror = () => reject(new Error('Foto tidak dapat dibaca.'));
  reader.onload = (event) => {
    const image = new Image();
    image.onerror = () => reject(new Error('Format foto tidak didukung.'));
    image.onload = () => {
      let maxDimension = 1600;
      let quality = 0.85;
      const compress = () => {
        const scale = Math.min(1, maxDimension / Math.max(image.width, image.height));
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(image.width * scale));
        canvas.height = Math.max(1, Math.round(image.height * scale));
        const context = canvas.getContext('2d');
        if (!context) return reject(new Error('Foto gagal dikompres.'));
        context.drawImage(image, 0, 0, canvas.width, canvas.height);
        canvas.toBlob((blob) => {
          if (!blob) return reject(new Error('Foto gagal dikompres.'));
          if (blob.size <= 10 * 1024) {
            resolve(new File([blob], `${file.name.replace(/\.[^.]+$/, '')}.jpg`, { type: 'image/jpeg' }));
            return;
          }
          if (quality > 0.1) quality = Math.max(0.1, quality - 0.1);
          else if (maxDimension > 64) { maxDimension = Math.max(64, Math.floor(maxDimension * 0.8)); quality = 0.85; }
          else return reject(new Error('Foto tidak dapat dikompres hingga maksimal 10 KB.'));
          compress();
        }, 'image/jpeg', quality);
      };
      compress();
    };
    image.src = event.target.result;
  };
  reader.readAsDataURL(file);
});

const MaritalStatusField = ({ value, onChange }) => (
  <div>
    <label className="font-bold text-gray-700 block mb-1.5">Status Perkawinan</label>
    <select name="status_perkawinan" value={value || ''} onChange={onChange} className="w-full border border-gray-300 p-2.5 rounded-xl bg-gray-50">
      <option value="">Pilih status...</option>
      <option value="belum_menikah">Belum Menikah</option>
      <option value="menikah">Menikah</option>
      <option value="cerai_hidup">Cerai Hidup</option>
      <option value="cerai_mati">Cerai Mati</option>
    </select>
  </div>
);

const PersonalDocumentsEditor = ({ values, files, onFileChange, onUploadDocument, uploadingDocument }) => {
  const maritalDocument = MARITAL_DOCUMENTS[values?.status_perkawinan];
  const documents = [
    ...PERSONAL_DOCUMENTS,
    ...(maritalDocument ? [{ ...maritalDocument, accept: 'image/*,application/pdf' }] : []),
  ];
  return (
  <div className="col-span-1 sm:col-span-2 bg-sky-50 p-5 rounded-2xl border border-sky-100">
    <h4 className="font-black text-sky-800 mb-1">Dokumen Personal</h4>
    <p className="text-xs text-sky-700/80 mb-4">Foto dikompres otomatis hingga maksimal 10 KB. KTP, KK, dan dokumen perkawinan dapat berupa gambar atau PDF.</p>
    <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
      {documents.map(({ field, label, accept }) => (
        <div key={field} className="bg-white p-4 rounded-xl border border-sky-100 min-w-0">
          <label htmlFor={`personal-${field}`} className="font-bold text-gray-700 block mb-2">{label}</label>
          <input id={`personal-${field}`} type="file" accept={accept} onChange={(event) => onFileChange(field, event.target.files?.[0] || null)} className="block w-full text-xs text-gray-600 file:mr-2 file:rounded-lg file:border-0 file:bg-sky-100 file:px-3 file:py-2 file:font-bold file:text-sky-800" />
          {files[field] && <p className="mt-2 text-xs text-gray-500 break-all">Dipilih: {files[field].name}</p>}
          {!files[field] && values?.[field] && <p className="mt-2 text-xs text-emerald-700">Dokumen tersimpan</p>}
          {files[field] && <button type="button" onClick={() => onUploadDocument(field)} disabled={uploadingDocument === field} className="mt-3 px-3 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-bold disabled:opacity-50">{uploadingDocument === field ? 'Mengunggah...' : 'Unggah'}</button>}
        </div>
      ))}
    </div>
  </div>
  );
};

const PersonalDocumentPreview = ({ label, filePath, supabase }) => {
  const [preview, setPreview] = useState({ filePath: null, urls: null, error: '' });

  useEffect(() => {
    let active = true;
    if (!filePath) return () => { active = false; };
    Promise.all([
      supabase.storage.from('dokumen-warga').createSignedUrl(filePath, 60),
      supabase.storage.from('dokumen-warga').createSignedUrl(filePath, 60, { download: true }),
    ]).then(([viewResult, downloadResult]) => {
      if (!active) return;
      if (viewResult.error || downloadResult.error) {
        setPreview({
          filePath,
          urls: null,
          error: viewResult.error?.message || downloadResult.error?.message || 'Dokumen tidak dapat dibuka.',
        });
        return;
      }
      setPreview({
        filePath,
        urls: { view: viewResult.data.signedUrl, download: downloadResult.data.signedUrl },
        error: '',
      });
    });
    return () => { active = false; };
  }, [filePath, supabase]);

  const currentPreview = preview.filePath === filePath ? preview : null;
  const isPdf = filePath?.toLowerCase().endsWith('.pdf');
  return (
    <div className="bg-white p-4 rounded-xl border border-sky-100 min-w-0">
      <p className="font-bold text-gray-700 mb-2">{label}</p>
      {!filePath && <div className="h-28 rounded-lg bg-gray-50 flex items-center justify-center text-xs text-gray-400">Belum diunggah</div>}
      {filePath && !currentPreview?.urls && !currentPreview?.error && <div className="h-28 rounded-lg bg-gray-50 flex items-center justify-center text-xs text-gray-400">Memuat dokumen...</div>}
      {currentPreview?.error && <div className="h-28 rounded-lg bg-red-50 flex items-center justify-center text-xs text-red-600">{currentPreview.error}</div>}
      {currentPreview?.urls && (isPdf
        ? <a href={currentPreview.urls.view} target="_blank" rel="noreferrer" className="h-28 rounded-lg bg-gray-50 flex items-center justify-center text-sm font-bold text-sky-700">Buka PDF</a>
        : <a href={currentPreview.urls.view} target="_blank" rel="noreferrer"><img src={currentPreview.urls.view} alt={label} className="w-full h-28 object-contain rounded-lg bg-gray-50" /></a>)}
      {currentPreview?.urls && <a href={currentPreview.urls.download} className="inline-block mt-2 text-xs font-bold text-sky-700">Unduh</a>}
    </div>
  );
};

const PersonalDocumentsView = ({ values, supabase }) => {
  const maritalDocument = MARITAL_DOCUMENTS[values?.status_perkawinan];
  const documents = [
    ...PERSONAL_DOCUMENTS,
    ...(maritalDocument ? [maritalDocument] : []),
  ];
  return (
    <div className="col-span-1 sm:col-span-2 bg-sky-50 p-5 rounded-2xl border border-sky-100">
      <h3 className="font-black text-sky-800 mb-4">Dokumen Personal</h3>
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        {documents.map(({ field, label }) => <PersonalDocumentPreview key={field} label={label} filePath={values?.[field]} supabase={supabase} />)}
      </div>
    </div>
  );
};

const formatFileSize = (bytes) => `${(bytes / 1024).toFixed(1)} KB`;
const formatRupiah = (value) => `Rp ${Number(value || 0).toLocaleString('id-ID')}`;

const DesilFields = ({ values, onChange, onPhotoChange, onPhotoUpload, photoFiles, photoInfo, uploadingPhoto }) => {
  const photoInputRefs = useRef({});
  const numberField = (name, label) => <div><label className="font-bold text-gray-700 block mb-1.5">{label}</label><input type="number" min="0" name={name} value={values?.[name] ?? 0} onChange={onChange} className="w-full border border-gray-300 p-2.5 rounded-xl bg-gray-50" /></div>;
  const totalPendapatan = ['pendapatan_kerja', 'pendapatan_usaha', 'pendapatan_pemberian'].reduce((sum, key) => sum + Number(values?.[key] || 0), 0);
  const totalPengeluaran = Number(values?.pengeluaran_makan_mingguan || 0) * 52 / 12 + Number(values?.pengeluaran_listrik_bulanan || 0) + Number(values?.pengeluaran_lain_bulanan || 0) + Number(values?.pengeluaran_tahunan || 0) / 12;
  return <div className="col-span-1 sm:col-span-2 bg-cyan-50 p-5 rounded-2xl border border-cyan-100"><h4 className="font-black text-cyan-800 mb-1">Data Desil Warga</h4><p className="text-xs text-cyan-700/80 mb-4">Data desil berlaku untuk seluruh anggota KK. Cukup isi atau ubah pada satu NIK dalam KK yang sama.</p><div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
    <div><label className="font-bold text-gray-700 block mb-1.5">Desil</label><select name="desil" value={values?.desil ?? ''} onChange={onChange} className="w-full border border-gray-300 p-2.5 rounded-xl bg-white"><option value="">Pilih desil...</option>{Array.from({ length: 10 }, (_, index) => <option key={index + 1} value={index + 1}>{index + 1}</option>)}</select></div>
    {['foto_rumah_depan', 'foto_ruang_tamu', 'foto_kamar_mandi'].map((field) => { const label = field === 'foto_rumah_depan' ? 'Foto rumah tampak depan' : field === 'foto_ruang_tamu' ? 'Foto ruang tamu' : 'Foto kamar mandi'; const info = photoInfo[field]; const displaySize = info?.compressedSize ?? info?.size; const withinLimit = displaySize != null && displaySize <= 50 * 1024; return <div key={field}><label className="font-bold text-gray-700 block mb-0.5">{label}</label><p className="text-[11px] text-gray-500 mb-1.5">Maks. 50 KB setelah kompresi otomatis</p><input ref={(element) => { photoInputRefs.current[`${field}-camera`] = element; }} type="file" accept="image/*" capture="environment" onChange={(event) => onPhotoChange(field, event.target.files?.[0] || null)} className="hidden" /><input ref={(element) => { photoInputRefs.current[`${field}-file`] = element; }} type="file" accept="*/*" onChange={(event) => onPhotoChange(field, event.target.files?.[0] || null)} className="hidden" /><input ref={(element) => { photoInputRefs.current[`${field}-gallery`] = element; }} type="file" accept="image/*" onChange={(event) => onPhotoChange(field, event.target.files?.[0] || null)} className="hidden" /><div className="flex flex-wrap gap-2"><button type="button" onClick={() => photoInputRefs.current[`${field}-camera`]?.click()} className="px-3 py-2 rounded-lg bg-blue-50 text-blue-700 text-xs font-bold">Ambil dengan kamera</button><button type="button" onClick={() => photoInputRefs.current[`${field}-file`]?.click()} className="px-3 py-2 rounded-lg bg-gray-100 text-gray-700 text-xs font-bold">Pilih file</button><button type="button" onClick={() => photoInputRefs.current[`${field}-gallery`]?.click()} className="px-3 py-2 rounded-lg bg-teal-50 text-teal-700 text-xs font-bold">Pilih galeri</button>{photoFiles[field] && <button type="button" onClick={() => onPhotoUpload(field)} disabled={uploadingPhoto === field || info?.compressing} className="px-3 py-2 rounded-lg bg-cyan-600 text-white text-xs font-bold disabled:opacity-50">{uploadingPhoto === field ? 'Mengunggah...' : 'Upload'}</button>}</div>{info && <p className={`mt-2 text-xs font-semibold ${info.compressing ? 'text-gray-500' : withinLimit ? 'text-green-700' : 'text-red-600'}`}>{info.compressing ? `Mengompres ${info.name}...` : `${info.name}: asli ${formatFileSize(info.size)}${info.compressedSize != null ? ` → ${formatFileSize(info.compressedSize)}` : ''}${info.compressedSize != null ? (withinLimit ? ' (siap upload, maks. 50 KB)' : ' (melebihi 50 KB)') : ''}`}</p>}{values?.[field] && <img src={values[field]} alt={`Pratinjau ${label}`} className="mt-2 h-20 w-28 object-cover rounded-lg border" />}</div>; })}
    <div><label className="font-bold text-gray-700 block mb-1.5">Status kepemilikan rumah</label><select name="status_kepemilikan_rumah" value={values?.status_kepemilikan_rumah || ''} onChange={onChange} className="w-full border border-gray-300 p-2.5 rounded-xl bg-white"><option value="">Pilih...</option><option>Milik sendiri</option><option>Sewa</option><option>Menumpang</option><option>Lainnya</option></select></div>
    <div><label className="font-bold text-gray-700 block mb-1.5">ID PLN</label><input name="id_pln" value={values?.id_pln || ''} onChange={onChange} className="w-full border border-gray-300 p-2.5 rounded-xl bg-white" /></div>
    <div><label className="font-bold text-gray-700 block mb-1.5">ID PDAM</label><input name="id_pdam" value={values?.id_pdam || ''} onChange={onChange} className="w-full border border-gray-300 p-2.5 rounded-xl bg-white" /></div>
    {numberField('pendapatan_kerja', 'Pendapatan dari kerja / bulan')}{numberField('pendapatan_usaha', 'Pendapatan dari usaha / bulan')}{numberField('pendapatan_pemberian', 'Pendapatan pemberian orang lain / bulan')}{numberField('pengeluaran_makan_mingguan', 'Pengeluaran makan / minggu')}{numberField('pengeluaran_listrik_bulanan', 'Pengeluaran listrik / bulan')}{numberField('pengeluaran_lain_bulanan', 'Pengeluaran selain makan / bulan')}{numberField('pengeluaran_tahunan', 'Pengeluaran tahunan')}
    <div className="bg-white p-3 rounded-xl"><span className="text-xs font-bold text-gray-500 block">Total pendapatan / bulan</span><strong className="text-lg text-green-700">Rp {totalPendapatan.toLocaleString('id-ID')}</strong></div><div className="bg-white p-3 rounded-xl"><span className="text-xs font-bold text-gray-500 block">Total pengeluaran / bulan</span><strong className="text-lg text-red-700">Rp {Math.round(totalPengeluaran).toLocaleString('id-ID')}</strong></div><div className="sm:col-span-2 bg-white p-3 rounded-xl"><span className="text-xs font-bold text-gray-500 block">Tabungan setiap bulan</span><strong className={totalPendapatan > totalPengeluaran ? 'text-green-700' : 'text-red-700'}>{totalPendapatan > totalPengeluaran ? 'Ya' : 'Tidak'}</strong></div>
  </div></div>;
};

const CustomFields = ({ definitions, values, onChange }) => definitions.length > 0 ? <div className="col-span-1 sm:col-span-2 bg-violet-50 p-5 rounded-2xl border border-violet-100"><h4 className="font-black text-violet-800 mb-4">Field Custom</h4><div className="grid grid-cols-1 sm:grid-cols-2 gap-4">{definitions.map(field => <div key={field.id}><label className="font-bold text-gray-700 block mb-1.5">{field.label} <span className="text-xs text-gray-400">({field.target})</span></label>{field.field_type === 'boolean' ? <select value={values?.[field.field_key] ?? ''} onChange={e => onChange(field.field_key, e.target.value === 'true')} className="w-full border border-gray-300 p-2.5 rounded-xl bg-white"><option value="">Pilih...</option><option value="true">Ya</option><option value="false">Tidak</option></select> : <input type={field.field_type} value={values?.[field.field_key] ?? ''} onChange={e => onChange(field.field_key, field.field_type === 'number' ? Number(e.target.value) : e.target.value)} className="w-full border border-gray-300 p-2.5 rounded-xl bg-white" />}</div>)}</div></div> : null;

export default function DataWargaView({ setActiveView, dataWarga, fetchWarga }) {

  const supabase = getSupabaseClient();
  // ==========================================
  // 1. STATE LOKAL KHUSUS WARGA
  // ==========================================
  const [searchQuery, setSearchQuery] = useState('');
  const [tabWarga, setTabWarga] = useState('aktif'); 
  const [ageFilter, setAgeFilter] = useState('all');
  
  // State Modals & Form
  const [showModal, setShowModal] = useState({ add: false, edit: false, delete: false, view: false });
  const [formData, setFormData] = useState({});
  const [deleteReason, setDeleteReason] = useState('');
  const [deleteJenis, setDeleteJenis] = useState('pindah');
  const [deleteDate, setDeleteDate] = useState(new Date().toISOString().slice(0, 10));
  const [selectedWarga, setSelectedWarga] = useState(null);
  const [housePrint, setHousePrint] = useState(null);
  const [housePrintRequest, setHousePrintRequest] = useState(null);
  const [houseMapsLink, setHouseMapsLink] = useState('');
  const [isResolvingMapsLink, setIsResolvingMapsLink] = useState(false);
  const [isPreparingHousePrint, setIsPreparingHousePrint] = useState(false);
  const [isProcessing, setIsProcessing] = useState(false);
  const [photoFiles, setPhotoFiles] = useState({});
  const [photoInfo, setPhotoInfo] = useState({});
  const [uploadingPhoto, setUploadingPhoto] = useState(null);
  const [personalFiles, setPersonalFiles] = useState({});
  const [uploadingDocument, setUploadingDocument] = useState(null);

  // State Khusus Dropdown Etnis
  const [showEtnisLainnya, setShowEtnisLainnya] = useState(false);

  // State Pagination
  const [currentPage, setCurrentPage] = useState(1);
  const [itemsPerPage, setItemsPerPage] = useState(10);

  // State Data Profiles (Untuk mengambil No. HP)
  const [profilesMap, setProfilesMap] = useState({});
  const [customFieldDefinitions, setCustomFieldDefinitions] = useState([]);
  const housePrintRef = useRef(null);

  // ==========================================
  // 2. STATE MODAL ALERT PROFESIONAL
  // ==========================================
  const [alertModal, setAlertModal] = useState({
    isOpen: false,
    title: '',
    message: '',
    type: 'info' // 'success', 'error', 'warning', 'info'
  });

  const showAlert = (title, message, type = 'info') => {
    setAlertModal({ isOpen: true, title, message, type });
  };

  const closeAlert = () => {
    setAlertModal({ ...alertModal, isOpen: false });
  };

  useEffect(() => {
    if (!housePrint) return undefined;

    let active = true;
    const handleAfterPrint = () => setHousePrint(null);
    window.addEventListener('afterprint', handleAfterPrint);

    const images = Array.from(housePrintRef.current?.querySelectorAll('img') || []);
    Promise.all(images.map((image) => image.decode())).then(() => {
      if (active) window.print();
    }).catch((error) => {
      if (!active) return;
      console.error('Foto dokumen kondisi rumah gagal dimuat:', error);
      setHousePrint(null);
      showAlert('Gagal Menyiapkan Cetak', 'Salah satu foto, thumbnail peta, atau tanda tangan tidak dapat dimuat. Periksa koneksi internet lalu coba lagi.', 'error');
    });

    return () => {
      active = false;
      window.removeEventListener('afterprint', handleAfterPrint);
    };
  }, [housePrint]);

  // ==========================================
  // 3. FETCH PROFILES UNTUK NO HP
  // ==========================================
  useEffect(() => {
    const fetchProfiles = async () => {
      const { data, error } = await supabase.from('profiles').select('nik, no_hp');
      if (data && !error) {
        const pMap = {};
        data.forEach(p => {
          if (p.nik && p.no_hp) pMap[p.nik] = p.no_hp;
        });
        setProfilesMap(pMap);
      }
    };
    fetchProfiles();
  }, [supabase]);

  useEffect(() => {
    supabase.from('custom_field_definitions').select('*').order('created_at', { ascending: true }).then(({ data }) => setCustomFieldDefinitions(data || []));
  }, [supabase]);

  // ==========================================
  // 4. LOGIKA STATISTIK DEMOGRAFI
  // ==========================================
  const calculateAge = (dob) => {
    if (!dob) return 0;
    const birthDate = new Date(dob); 
    const today = new Date();
    let age = today.getFullYear() - birthDate.getFullYear();
    const m = today.getMonth() - birthDate.getMonth();
    if (m < 0 || (m === 0 && today.getDate() < birthDate.getDate())) age--;
    return age;
  };

  const stats = useMemo(() => {
    const aktif = dataWarga.filter(w => w && w.status_warga !== 'mantan');
    const unikKK = new Set(aktif.map(w => w?.no_kk).filter(Boolean)); 
    let l = 0, p = 0, u0_5 = 0, u6_10 = 0, u11_17 = 0, u18_60 = 0, u60plus = 0;
    
    aktif.forEach(w => {
      if (w?.jenis_kelamin?.toUpperCase().startsWith('L')) l++;
      if (w?.jenis_kelamin?.toUpperCase().startsWith('P')) p++;
      
      const age = calculateAge(w?.tgl_lahir);
      if (age >= 0 && age <= 5) u0_5++; 
      else if (age >= 6 && age <= 10) u6_10++; 
      else if (age >= 11 && age <= 17) u11_17++; 
      else if (age >= 18 && age <= 60) u18_60++; 
      else if (age > 60) u60plus++;
    });
    return { total: aktif.length, kk: unikKK.size, l, p, u0_5, u6_10, u11_17, u18_60, u60plus };
  }, [dataWarga]);

  // ==========================================
  // 5. LOGIKA FILTER, PENGURUTAN HIERARKI & PAGINATION
  // ==========================================
  const dataTerproses = useMemo(() => {
    const bobotStatus = {
      'KEPALA KELUARGA': 1, 'SUAMI': 2, 'ISTRI': 3, 'ANAK': 4,
      'MENANTU': 5, 'CUCU': 6, 'ORANG TUA': 7, 'MERTUA': 8,
      'FAMILI LAIN': 9, 'PEMBANTU': 10
    };
    const getBobot = (status) => bobotStatus[status?.toUpperCase()] || 99;

    let filtered = dataWarga.filter(w => {
      if (!w) return false;
      const isMatchTab = tabWarga === 'aktif' ? w.status_warga !== 'mantan' : w.status_warga === 'mantan';
      
      const query = searchQuery.toLowerCase().trim();
      const safeNama = w.nama ? String(w.nama).toLowerCase() : ''; 
      const safeNik = w.nik ? String(w.nik).toLowerCase() : '';
      const safeKk = w.no_kk ? String(w.no_kk).toLowerCase() : '';
      const isMatchSearch = safeNama.includes(query) || safeNik.includes(query) || safeKk.includes(query);
      
      let isMatchAge = true;
      if (ageFilter !== 'all') {
        const age = calculateAge(w?.tgl_lahir);
        if (ageFilter === '0_5') isMatchAge = age >= 0 && age <= 5; 
        else if (ageFilter === '6_10') isMatchAge = age >= 6 && age <= 10; 
        else if (ageFilter === '11_17') isMatchAge = age >= 11 && age <= 17; 
        else if (ageFilter === '18_60') isMatchAge = age >= 18 && age <= 60; 
        else if (ageFilter === '60plus') isMatchAge = age > 60;
      }
      return isMatchTab && isMatchSearch && isMatchAge;
    });

    filtered.sort((a, b) => {
      const kkA = a.no_kk ? String(a.no_kk) : '';
      const kkB = b.no_kk ? String(b.no_kk) : '';
      
      if (kkA !== kkB) return kkA.localeCompare(kkB);
      return getBobot(a.status_kk) - getBobot(b.status_kk);
    });

    return filtered;
  }, [dataWarga, tabWarga, searchQuery, ageFilter]);

  const totalPages = Math.ceil(dataTerproses.length / itemsPerPage) || 1;
  const startIndex = (currentPage - 1) * itemsPerPage;
  const dataHalamanIni = dataTerproses.slice(startIndex, startIndex + itemsPerPage);

  useEffect(() => {
    setCurrentPage(1);
  }, [searchQuery, itemsPerPage, tabWarga, ageFilter]);

  // ==========================================
  // 6. FUNGSI CRUD WARGA (UPDATED WITH CUSTOM ALERTS)
  // ==========================================
  const getKkDesilData = (noKk) => extractKkDesilData(pickKkDesilSource(dataWarga, noKk));

  const syncDesilToKk = async (noKk, values) => {
    if (!noKk) return;
    const { error } = await supabase.from('master_warga').update(buildKkDesilPayload(values)).eq('no_kk', noKk);
    if (error) throw error;
  };

  const syncPersonalDocumentToHousehold = async (field, noKk, currentNik, filePath) => {
    if (!noKk || !filePath) return;
    if (field === 'dokumen_kk') {
      const { error } = await supabase.from('master_warga').update({ dokumen_kk: filePath }).eq('no_kk', noKk);
      if (error) throw error;
      return;
    }
    if (field === 'dokumen_buku_nikah') {
      const { data: household, error: householdError } = await supabase
        .from('master_warga')
        .select('nik, status_kk')
        .eq('no_kk', noKk);
      if (householdError) throw householdError;
      const spouseRoles = new Set(['KEPALA KELUARGA', 'SUAMI', 'ISTRI']);
      const spouseNiks = (household || [])
        .filter((member) => spouseRoles.has(String(member.status_kk || '').trim().toUpperCase()))
        .map((member) => member.nik);
      if (!spouseNiks.some((nik) => String(nik) === String(currentNik))) spouseNiks.push(currentNik);
      const { error } = await supabase.from('master_warga').update({ dokumen_buku_nikah: filePath }).in('nik', spouseNiks);
      if (error) throw error;
    }
  };

  const handleInputChange = (e) => {
    const { name, value } = e.target;
    if (name === 'nik') {
      setFormData({ ...formData, nik: value.replace(/\D/g, '').slice(0, 16) });
      return;
    }
    if (name === 'no_kk') {
      setFormData({ ...formData, no_kk: value, ...getKkDesilData(value) });
      return;
    }
    setFormData({ ...formData, [name]: value });
  };
  const handleCustomFieldChange = (key, value) => setFormData({ ...formData, custom_fields: { ...(formData.custom_fields || {}), [key]: value } });
  const handlePhotoChange = async (field, file) => {
    if (!file) {
      setPhotoFiles((current) => { const next = { ...current }; delete next[field]; return next; });
      setPhotoInfo((current) => { const next = { ...current }; delete next[field]; return next; });
      return;
    }
    setPhotoInfo((current) => ({ ...current, [field]: { name: file.name, size: file.size, compressing: true } }));
    try {
      const compressedFile = await compressImageTo50Kb(file);
      setPhotoFiles((current) => ({ ...current, [field]: compressedFile }));
      setPhotoInfo((current) => ({ ...current, [field]: { name: file.name, size: file.size, compressedSize: compressedFile.size, compressing: false } }));
    } catch (error) {
      setPhotoFiles((current) => ({ ...current, [field]: file }));
      setPhotoInfo((current) => ({ ...current, [field]: { name: file.name, size: file.size, compressing: false, error: error.message } }));
      showAlert('Gagal Kompres Foto', error.message, 'error');
    }
  };

  const handlePersonalFileChange = async (field, file) => {
    if (!file) {
      setPersonalFiles((current) => { const next = { ...current }; delete next[field]; return next; });
      return;
    }
    if (field === 'foto_warga') {
      if (!file.type.startsWith('image/') || file.type === 'image/svg+xml') {
        showAlert('Format Tidak Didukung', 'Foto harus berupa gambar raster.', 'warning');
        return;
      }
      try {
        const compressedFile = await compressImageTo10Kb(file);
        setPersonalFiles((current) => ({ ...current, [field]: compressedFile }));
      } catch (error) {
        showAlert('Gagal Kompres Foto', error.message, 'error');
      }
      return;
    }
    if (!file.type.startsWith('image/') && file.type !== 'application/pdf') {
      showAlert('Format Tidak Didukung', 'KTP dan KK harus berupa gambar atau PDF.', 'warning');
      return;
    }
    setPersonalFiles((current) => ({ ...current, [field]: file }));
  };

  const uploadPersonalDocument = async (field) => {
    const file = personalFiles[field];
    const nik = String(formData.nik || '').trim();
    const maritalDocument = MARITAL_DOCUMENTS[formData.status_perkawinan];
    const allowedFields = [...PERSONAL_DOCUMENTS.map((document) => document.field), ...(maritalDocument ? [maritalDocument.field] : [])];
    if (!file || !nik || !allowedFields.includes(field)) return;
    setUploadingDocument(field);
    try {
      const uploadFile = field === 'foto_warga' ? await compressImageTo10Kb(file) : file;
      const extension = field === 'foto_warga' ? 'jpg' : (file.name.match(/\.([a-z0-9]{1,8})$/i)?.[1]?.toLowerCase() || 'bin');
      const filePath = `${nik}/personal/${field}_${Date.now()}.${extension}`;
      const { error: uploadError } = await supabase.storage.from('dokumen-warga').upload(filePath, uploadFile, {
        contentType: uploadFile.type || 'application/octet-stream',
      });
      if (uploadError) throw uploadError;
      setFormData((current) => ({ ...current, [field]: filePath }));
      setPersonalFiles((current) => { const next = { ...current }; delete next[field]; return next; });
      showAlert('Berhasil', 'Dokumen diunggah. Klik Update Data untuk menyimpan perubahan.', 'success');
    } catch (error) {
      showAlert('Gagal Upload Dokumen', error.message, 'error');
    } finally {
      setUploadingDocument(null);
    }
  };

  const uploadPhoto = async (field) => {
    const file = photoFiles[field];
    const nik = String(formData.nik || '').trim();
    if (!file || !nik) {
      showAlert('Perhatian', 'Isi NIK terlebih dahulu sebelum mengunggah foto.', 'warning');
      return;
    }
    setUploadingPhoto(field);
    try {
      const compressedFile = await compressImageTo50Kb(file);
      setPhotoInfo((current) => ({ ...current, [field]: { ...current[field], compressedSize: compressedFile.size } }));
      const filePath = `${nik}/${field}_${Date.now()}.jpg`;
      const { error: uploadError } = await supabase.storage.from('warga').upload(filePath, compressedFile, { upsert: true, contentType: 'image/jpeg' });
      if (uploadError) throw uploadError;
      const { data: urlData } = supabase.storage.from('warga').getPublicUrl(filePath);
      setFormData((current) => ({ ...current, [field]: urlData.publicUrl }));
      setPhotoInfo((current) => ({ ...current, [field]: { ...current[field], compressedSize: compressedFile.size } }));
      setPhotoFiles((current) => { const next = { ...current }; delete next[field]; return next; });
    } catch (error) {
      showAlert('Gagal Upload Foto', error.message, 'error');
    } finally {
      setUploadingPhoto(null);
    }
  };

  const uploadPhotos = async (nik) => {
    const uploadedValues = {};
    for (const [field, file] of Object.entries(photoFiles)) {
      if (!file) continue;
      const compressedFile = await compressImageTo50Kb(file);
      setPhotoInfo((current) => ({ ...current, [field]: { ...current[field], compressedSize: compressedFile.size } }));
      const filePath = `${nik}/${field}_${Date.now()}.jpg`;
      const { error: uploadError } = await supabase.storage.from('warga').upload(filePath, compressedFile, { upsert: true, contentType: 'image/jpeg' });
      if (uploadError) throw uploadError;
      const { data: urlData } = supabase.storage.from('warga').getPublicUrl(filePath);
      uploadedValues[field] = urlData.publicUrl;
    }
    return uploadedValues;
  };

  const handleEtnisChange = (e) => {
    if (e.target.value === 'Lainnya') {
      setShowEtnisLainnya(true);
      setFormData({ ...formData, etnis: '' });
    } else {
      setShowEtnisLainnya(false);
      setFormData({ ...formData, etnis: e.target.value });
    }
  };

  const saveAdd = async (e) => {
    e.preventDefault(); 
    setIsProcessing(true);
    try {
      const nik = String(formData.nik || '').trim();
      if (!/^\d{16}$/.test(nik)) throw new Error('NIK harus terdiri dari tepat 16 digit angka.');
      const uploadedPhotos = await uploadPhotos(nik);
      const { error } = await supabase.from('master_warga').insert([{ ...formData, ...uploadedPhotos, status_warga: 'aktif' }]);
      if (error) throw error;
      await syncDesilToKk(formData.no_kk, { ...formData, ...uploadedPhotos });
      setShowModal({ ...showModal, add: false }); 
      setPhotoFiles({});
      setPhotoInfo({});
      setPersonalFiles({});
      fetchWarga(); 
      showAlert("Berhasil", "Data warga baru telah berhasil ditambahkan.", "success");
    } catch (error) {
      showAlert("Gagal Menyimpan", error.message, "error");
    } finally {
      setIsProcessing(false);
    }
  };

  const saveEdit = async (e) => {
    e.preventDefault(); 
    setIsProcessing(true);
    const oldNik = String(selectedWarga?.nik || '').trim();
    const newNik = String(formData.nik || '').trim();
    try {
      if (!newNik) throw new Error('NIK wajib diisi.');
      if (!/^\d{16}$/.test(newNik)) throw new Error('NIK harus terdiri dari tepat 16 digit angka.');
      if (newNik !== oldNik) {
        const { data: existingWarga, error: existingError } = await supabase.from('master_warga').select('nik').eq('nik', newNik).maybeSingle();
        if (existingError) throw existingError;
        if (existingWarga) throw new Error('NIK baru sudah digunakan warga lain.');
      }

      const uploadedPhotos = await uploadPhotos(newNik);
      const dataToUpdate = { ...formData, ...uploadedPhotos };
      delete dataToUpdate.nik;
      if (newNik !== oldNik) {
        const { error: nikError } = await supabase.rpc('update_warga_nik', {
          p_old_nik: oldNik,
          p_new_nik: newNik
        });
        if (nikError) throw nikError;
      }
      const { error } = await supabase.from('master_warga').update(dataToUpdate).eq('nik', newNik);
      if (error) throw error;
      await syncPersonalDocumentToHousehold('dokumen_kk', formData.no_kk, newNik, dataToUpdate.dokumen_kk);
      await syncPersonalDocumentToHousehold('dokumen_buku_nikah', formData.no_kk, newNik, dataToUpdate.dokumen_buku_nikah);
      await syncDesilToKk(formData.no_kk, { ...formData, ...uploadedPhotos });
      setShowModal({ ...showModal, edit: false }); 
      setPhotoFiles({});
      setPhotoInfo({});
      setPersonalFiles({});
      fetchWarga(); 
      showAlert(
        "Berhasil",
        newNik !== oldNik
          ? "Perubahan data warga berhasil disimpan. Sesi warga akan otomatis berakhir maksimal dalam 15 detik. Untuk login kembali, gunakan NIK baru."
          : "Perubahan data warga berhasil disimpan.",
        "success"
      );
    } catch (error) {
      showAlert("Gagal Memperbarui", error.message, "error");
    } finally {
      setIsProcessing(false);
    }
  };

  const saveDelete = async (e) => {
    e.preventDefault(); 
    if (!deleteJenis) {
      showAlert("Perhatian", "Jenis mutasi wajib dipilih!", "warning");
      return; 
    }
    if (!deleteReason) {
      showAlert("Perhatian", "Alasan mutasi atau pindah wajib diisi!", "warning");
      return; 
    }
    
    setIsProcessing(true);
    const prefix = deleteJenis === 'meninggal' ? '[MENINGGAL] ' : deleteJenis === 'pindah' ? '[PINDAH] ' : '';
    const { error } = await supabase.from('master_warga').update({
      status_warga: 'mantan',
      alasan_hapus: `${prefix}${deleteReason}`.trim(),
      tanggal_keluar: deleteDate,
      is_registered: false
    }).eq('nik', selectedWarga?.nik);
    setIsProcessing(false);
    
    if (!error) { 
      setShowModal({ ...showModal, delete: false }); 
      setDeleteReason('');
      setDeleteJenis('pindah');
      fetchWarga(); 
      showAlert("Mutasi Berhasil", "Warga telah dipindahkan ke daftar Mantan Warga.", "success");
    } else {
      showAlert("Gagal Memutasi", error.message, "error");
    }
  };

  const openView = (warga) => { setPersonalFiles({}); setSelectedWarga({ ...warga, ...getKkDesilData(warga.no_kk) }); setShowModal({ ...showModal, view: true }); };
  const openDelete = (warga) => { setSelectedWarga(warga); setDeleteReason(''); setDeleteDate(new Date().toISOString().slice(0, 10)); setShowModal({ ...showModal, delete: true }); };

  const requestHousePrint = (warga) => {
    const missingPhotos = HOUSE_CONDITION_PHOTOS.filter(({ field }) => !warga[field]);
    if (missingPhotos.length) {
      showAlert('Foto Belum Lengkap', `Unggah terlebih dahulu: ${missingPhotos.map(({ label }) => label).join(', ')}.`, 'warning');
      return;
    }

    setHouseMapsLink('');
    setHousePrintRequest(warga);
  };

  const submitHousePrintRequest = async () => {
    let mapsUrl;
    try {
      mapsUrl = new URL(houseMapsLink.trim());
    } catch {
      showAlert('Tautan Maps Tidak Valid', 'Masukkan tautan Google Maps yang valid, misalnya https://maps.google.com/?q=koordinat.', 'warning');
      return;
    }

    if (!['http:', 'https:'].includes(mapsUrl.protocol) || mapsUrl.username || mapsUrl.password) {
      showAlert('Tautan Maps Tidak Valid', 'Tautan Maps harus menggunakan alamat web HTTP atau HTTPS yang valid.', 'warning');
      return;
    }

    let coordinates = getMapCoordinates(mapsUrl);
    if (!coordinates && isGoogleMapsUrl(mapsUrl)) {
      setIsResolvingMapsLink(true);
      try {
        const response = await fetch('/api/maps/resolve', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ url: mapsUrl.href }),
        });
        const result = await response.json();
        if (!response.ok) throw new Error(result.error || 'Titik lokasi dari tautan tidak dapat ditemukan.');
        coordinates = result.coordinates;
      } catch (error) {
        showAlert('Gagal Membaca Tautan Maps', error.message || 'Titik lokasi dari tautan tidak dapat ditemukan.', 'warning');
        return;
      } finally {
        setIsResolvingMapsLink(false);
      }
    }

    if (!coordinates) {
      showAlert('Koordinat Tidak Ditemukan', 'Tautan Maps harus memuat titik pin atau pusat tampilan peta.', 'warning');
      return;
    }

    const warga = housePrintRequest;
    setHousePrintRequest(null);
    if (warga) void printHouseCondition(warga, coordinates);
  };

  const printHouseCondition = async (warga, coordinates) => {
    setIsPreparingHousePrint(true);
    try {
      const token = warga.token_verifikasi_rumah;
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(token || '')) {
        throw new Error('Token verifikasi tidak tersedia. Jalankan migrasi verifikasi foto rumah di Supabase, lalu muat ulang halaman.');
      }

      const verificationUrl = `${window.location.origin}/verifikasi-rumah/${encodeURIComponent(token)}`;
      const verificationQr = await QRCode.toDataURL(verificationUrl, {
        errorCorrectionLevel: 'M',
        margin: 1,
        width: 180,
      });
      const { latitude, longitude } = coordinates;
      const mapThumbnail = getOpenStreetMapTileGrid(latitude, longitude);
      const now = new Date();

      setHousePrint({
        warga,
        photos: HOUSE_CONDITION_PHOTOS,
        verificationQr,
        coordinates: `${latitude.toFixed(6)}, ${longitude.toFixed(6)}`,
        coordinateSource: coordinates.source,
        mapThumbnail,
        date: now.toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric' }),
        time: now.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }),
      });
    } catch (error) {
      const message = error.message || 'Gagal menyiapkan dokumen foto rumah.';
      showAlert('Gagal Menyiapkan Cetak', message, 'error');
    } finally {
      setIsPreparingHousePrint(false);
    }
  };

  const openAdd = () => { 
    setFormData({ tanggal_masuk: new Date().toISOString().slice(0, 10) });
    setPhotoFiles({});
    setPhotoInfo({});
    setShowEtnisLainnya(false); 
    setShowModal({ ...showModal, add: true }); 
  };

  const openEdit = (warga) => { 
    setSelectedWarga(warga); 
    setPhotoFiles({});
    setPhotoInfo({});
    setPersonalFiles({});
    const existingHp = warga.no_hp || profilesMap[warga.nik] || '';
    setFormData({ ...warga, no_hp: existingHp, ...getKkDesilData(warga.no_kk) });
    setShowEtnisLainnya(warga.etnis && !arrEtnis.slice(0, -1).includes(warga.etnis));
    setShowModal({ ...showModal, edit: true }); 
  };

  const totalPendapatanBulanan = Number(selectedWarga?.pendapatan_kerja || 0) + Number(selectedWarga?.pendapatan_usaha || 0) + Number(selectedWarga?.pendapatan_pemberian || 0);
  const totalPengeluaranBulanan = Number(selectedWarga?.pengeluaran_makan_mingguan || 0) * 52 / 12
    + Number(selectedWarga?.pengeluaran_listrik_bulanan || 0)
    + Number(selectedWarga?.pengeluaran_lain_bulanan || 0)
    + Number(selectedWarga?.pengeluaran_tahunan || 0) / 12;

  return (
    <>
    <div className="max-w-7xl mx-auto space-y-6 print:hidden">
      {/* HEADER */}
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
        <button onClick={() => setActiveView('menu')} className="text-sm text-blue-600 font-bold hover:underline bg-blue-50 px-4 py-2 rounded-lg transition hover:bg-blue-100">&larr; Kembali ke Menu Utama</button>
        <button onClick={openAdd} className="bg-blue-600 text-white px-6 py-2 rounded-xl font-bold shadow-md shadow-blue-200 hover:bg-blue-700 w-full sm:w-auto transition-transform active:scale-95">+ Tambah Data Warga</button>
      </div>

      {/* STATISTIK KARTU */}
      <div className="space-y-4">
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
          <div className="bg-white p-5 rounded-2xl shadow-sm border border-gray-100 flex flex-col justify-center"><p className="text-xs text-gray-400 font-bold uppercase mb-1">Total Warga Aktif</p><h3 className="text-4xl font-black text-blue-700">{stats.total}</h3></div>
          <div className="bg-white p-5 rounded-2xl shadow-sm border border-gray-100 flex flex-col justify-center"><p className="text-xs text-gray-400 font-bold uppercase mb-1">Kepala Keluarga</p><h3 className="text-4xl font-black text-indigo-700">{stats.kk}</h3></div>
          <div className="bg-white p-5 rounded-2xl shadow-sm border border-gray-100 flex flex-col justify-center"><p className="text-xs text-gray-400 font-bold uppercase mb-1">Laki-laki</p><h3 className="text-4xl font-black text-teal-600">{stats.l}</h3></div>
          <div className="bg-white p-5 rounded-2xl shadow-sm border border-gray-100 flex flex-col justify-center"><p className="text-xs text-gray-400 font-bold uppercase mb-1">Perempuan</p><h3 className="text-4xl font-black text-blue-600">{stats.p}</h3></div>
        </div>

        <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
          <div onClick={() => setAgeFilter(ageFilter === '0_5' ? 'all' : '0_5')} className={`p-4 rounded-2xl shadow-sm border-l-4 cursor-pointer transition-all hover:-translate-y-1 ${ageFilter === '0_5' ? 'bg-orange-50 ring-2 ring-orange-400 border-l-orange-500' : 'bg-white hover:bg-orange-50 border-l-orange-200'}`}>
            <p className="text-[10px] text-gray-500 font-bold uppercase mb-1">Balita (0-5 th)</p><h3 className="text-2xl font-black text-orange-600">{stats.u0_5}</h3>
          </div>
          <div onClick={() => setAgeFilter(ageFilter === '6_10' ? 'all' : '6_10')} className={`p-4 rounded-2xl shadow-sm border-l-4 cursor-pointer transition-all hover:-translate-y-1 ${ageFilter === '6_10' ? 'bg-yellow-50 ring-2 ring-yellow-400 border-l-yellow-500' : 'bg-white hover:bg-yellow-50 border-l-yellow-200'}`}>
            <p className="text-[10px] text-gray-500 font-bold uppercase mb-1">Anak (6-10 th)</p><h3 className="text-2xl font-black text-yellow-600">{stats.u6_10}</h3>
          </div>
          <div onClick={() => setAgeFilter(ageFilter === '11_17' ? 'all' : '11_17')} className={`p-4 rounded-2xl shadow-sm border-l-4 cursor-pointer transition-all hover:-translate-y-1 ${ageFilter === '11_17' ? 'bg-green-50 ring-2 ring-green-400 border-l-green-500' : 'bg-white hover:bg-green-50 border-l-green-200'}`}>
            <p className="text-[10px] text-gray-500 font-bold uppercase mb-1">Remaja (11-17 th)</p><h3 className="text-2xl font-black text-green-600">{stats.u11_17}</h3>
          </div>
          <div onClick={() => setAgeFilter(ageFilter === '18_60' ? 'all' : '18_60')} className={`p-4 rounded-2xl shadow-sm border-l-4 cursor-pointer transition-all hover:-translate-y-1 ${ageFilter === '18_60' ? 'bg-blue-50 ring-2 ring-blue-400 border-l-blue-500' : 'bg-white hover:bg-blue-50 border-l-blue-200'}`}>
            <p className="text-[10px] text-gray-500 font-bold uppercase mb-1">Dewasa (18-60 th)</p><h3 className="text-2xl font-black text-blue-600">{stats.u18_60}</h3>
          </div>
          <div onClick={() => setAgeFilter(ageFilter === '60plus' ? 'all' : '60plus')} className={`p-4 rounded-2xl shadow-sm border-l-4 cursor-pointer transition-all hover:-translate-y-1 ${ageFilter === '60plus' ? 'bg-purple-50 ring-2 ring-purple-400 border-l-purple-500' : 'bg-white hover:bg-purple-50 border-l-purple-200'}`}>
            <p className="text-[10px] text-gray-500 font-bold uppercase mb-1">Lansia (&gt;60 th)</p><h3 className="text-2xl font-black text-purple-600">{stats.u60plus}</h3>
          </div>
        </div>
      </div>

      {/* FILTER, SEARCH & PAGINATION KONTROL */}
      <div className="bg-white p-4 rounded-2xl shadow-sm border border-gray-100 flex flex-col lg:flex-row gap-4 justify-between items-center">
        <div className="flex gap-2 w-full lg:w-auto p-1 bg-gray-100 rounded-xl">
          <button onClick={() => setTabWarga('aktif')} className={`px-5 py-2 rounded-lg text-sm font-bold flex-1 lg:flex-none transition-all ${tabWarga === 'aktif' ? 'bg-white text-blue-700 shadow-sm' : 'text-gray-500 hover:text-gray-700'}`}>Warga Aktif</button>
          <button onClick={() => setTabWarga('mantan')} className={`px-5 py-2 rounded-lg text-sm font-bold flex-1 lg:flex-none transition-all ${tabWarga === 'mantan' ? 'bg-white text-red-600 shadow-sm' : 'text-gray-500 hover:text-gray-700'}`}>Mantan Warga</button>
        </div>
        <div className="flex flex-col sm:flex-row gap-3 w-full lg:w-auto items-center">
          <div className="relative w-full sm:w-64">
            <svg className="absolute left-3 top-2.5 w-5 h-5 text-gray-400" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z"></path></svg>
            <input type="text" placeholder="Cari NIK, NAMA..." value={searchQuery} onChange={(e) => setSearchQuery(e.target.value)} className="w-full border-gray-200 pl-10 pr-4 py-2.5 rounded-xl bg-gray-50 text-sm focus:bg-white focus:ring-2 focus:ring-blue-500 outline-none transition-all" />
          </div>
          <div className="flex items-center gap-2 text-sm w-full sm:w-auto bg-gray-50 border border-gray-200 px-3 py-1 rounded-xl">
            <span className="font-semibold text-gray-500 hidden sm:inline">Tampil:</span>
            <select value={itemsPerPage} onChange={(e) => setItemsPerPage(Number(e.target.value))} className="bg-transparent font-bold text-gray-700 py-1.5 focus:outline-none w-full sm:w-auto">
              <option value={10}>10 Baris</option><option value={20}>20 Baris</option><option value={50}>50 Baris</option><option value={100}>100 Baris</option>
            </select>
          </div>
        </div>
      </div>

      {/* TABEL DATA WARGA */}
      <div className="bg-white rounded-2xl shadow-[0_2px_15px_-3px_rgba(0,0,0,0.07)] border border-gray-100 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse whitespace-nowrap text-sm min-w-[1000px]">
            <thead>
              <tr className="bg-gray-50/80 text-gray-500 text-xs uppercase tracking-wider border-b border-gray-200">
                <th className="py-4 px-5 font-bold">NIK / No. KK</th>
                <th className="py-4 px-5 font-bold">Nama Lengkap</th>
                <th className="py-4 px-5 font-bold text-center">L/P</th>
                <th className="py-4 px-5 font-bold">Umur</th>
                <th className="py-4 px-5 font-bold">No. HP</th>
                <th className="py-4 px-5 font-bold">Pekerjaan</th>
                <th className="py-4 px-5 font-bold text-center">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {dataHalamanIni.map((warga, index) => {
                const isNewKK = index > 0 && String(warga.no_kk) !== String(dataHalamanIni[index - 1].no_kk);
                const displayHp = warga.no_hp || profilesMap[warga.nik] || '-';

                return (
                  <tr key={warga.id || warga.nik} className={`hover:bg-blue-50/50 transition-colors ${isNewKK ? 'border-t-[3px] border-t-gray-200/60' : ''}`}>
                    <td className="py-3 px-5">
                      <div className="font-black text-gray-800">{warga.nik}</div>
                      <div className="text-[11px] text-gray-400 font-mono mt-0.5">KK: {warga.no_kk}</div>
                    </td>
                    <td className="py-3 px-5">
                      <div className="font-bold text-blue-800 uppercase">{warga.nama}</div>
                      <span className="inline-block mt-1 text-[10px] font-bold tracking-widest text-gray-500 bg-gray-100 px-2.5 py-0.5 rounded-full uppercase border border-gray-200">
                        {warga.status_kk}
                      </span>
                    </td>
                    <td className="py-3 px-5 font-bold text-gray-600 text-center">
                      <div className={`w-7 h-7 mx-auto rounded-full flex items-center justify-center text-xs ${warga.jenis_kelamin?.toUpperCase().startsWith('L') ? 'bg-blue-100 text-blue-600' : 'bg-blue-100 text-blue-600'}`}>
                        {warga.jenis_kelamin?.toUpperCase().startsWith('L') ? 'L' : 'P'}
                      </div>
                    </td>
                    <td className="py-3 px-5 font-semibold text-gray-700">
                      {calculateAge(warga.tgl_lahir)} <span className="text-gray-400 text-xs font-normal">Thn</span>
                    </td>
                    <td className="py-3 px-5 font-mono text-gray-600 text-xs">
                      {displayHp}
                    </td>
                    <td className="py-3 px-5 text-gray-500 text-xs uppercase font-medium">
                      {warga.pekerjaan || '-'}
                    </td>
                    <td className="py-3 px-5 text-center">
                      <div className="flex items-center justify-center gap-2">
                        <button onClick={() => openView(warga)} className="bg-blue-50 hover:bg-blue-600 text-blue-600 hover:text-white px-3 py-1.5 rounded-lg text-xs font-bold transition-all shadow-sm">View</button>
                        <button onClick={() => requestHousePrint(warga)} disabled={isPreparingHousePrint} className="bg-emerald-50 hover:bg-emerald-600 text-emerald-700 hover:text-white px-3 py-1.5 rounded-lg text-xs font-bold transition-all shadow-sm disabled:cursor-wait disabled:opacity-50">{isPreparingHousePrint ? 'Menyiapkan...' : 'Print Kondisi Rumah'}</button>
                        {tabWarga === 'aktif' && (
                          <>
                            <button onClick={() => openEdit(warga)} className="bg-amber-50 hover:bg-amber-500 text-amber-600 hover:text-white px-3 py-1.5 rounded-lg text-xs font-bold transition-all shadow-sm">Edit</button>
                            <button onClick={() => openDelete(warga)} className="bg-red-50 hover:bg-red-600 text-red-600 hover:text-white px-3 py-1.5 rounded-lg text-xs font-bold transition-all shadow-sm">Mutasi</button>
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
              {dataHalamanIni.length === 0 && (
                <tr>
                  <td colSpan="7" className="py-12 text-center">
                    <div className="text-gray-400 mb-2">
                      <svg className="w-12 h-12 mx-auto" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.5" d="M20 13V6a2 2 0 00-2-2H6a2 2 0 00-2 2v7m16 0v5a2 2 0 01-2 2H6a2 2 0 01-2-2v-5m16 0h-2.586a1 1 0 00-.707.293l-2.414 2.414a1 1 0 01-.707.293h-3.172a1 1 0 01-.707-.293l-2.414-2.414A1 1 0 006.586 13H4"></path></svg>
                    </div>
                    <p className="text-gray-500 font-medium">Data warga tidak ditemukan.</p>
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        {/* KONTROL PAGINATION */}
        {totalPages > 1 && (
          <div className="bg-gray-50/50 p-4 border-t flex flex-col sm:flex-row items-center justify-between gap-4">
            <span className="text-sm text-gray-500">
              Menampilkan <span className="font-bold text-gray-800">{startIndex + 1}</span> - <span className="font-bold text-gray-800">{Math.min(startIndex + itemsPerPage, dataTerproses.length)}</span> dari <span className="font-bold text-gray-800">{dataTerproses.length}</span> warga
            </span>
            
            <div className="flex gap-1.5">
              <button 
                onClick={() => setCurrentPage(p => Math.max(1, p - 1))}
                disabled={currentPage === 1}
                className="px-3 py-1.5 rounded-lg border border-gray-200 bg-white text-gray-600 hover:bg-gray-50 hover:text-gray-900 disabled:opacity-40 disabled:cursor-not-allowed text-sm font-bold transition-all shadow-sm"
              >
                &larr; Prev
              </button>
              
              {Array.from({ length: totalPages }, (_, i) => i + 1)
                .filter(page => page === 1 || page === totalPages || Math.abs(currentPage - page) <= 1)
                .map((page, index, array) => (
                  <React.Fragment key={page}>
                    {index > 0 && array[index - 1] !== page - 1 && <span className="px-2 py-1 text-gray-400">...</span>}
                    <button
                      onClick={() => setCurrentPage(page)}
                      className={`px-3.5 py-1.5 rounded-lg text-sm font-bold transition-all shadow-sm ${
                        currentPage === page ? 'bg-blue-600 text-white border-transparent' : 'bg-white border border-gray-200 text-gray-600 hover:bg-gray-50'
                      }`}
                    >
                      {page}
                    </button>
                  </React.Fragment>
              ))}

              <button 
                onClick={() => setCurrentPage(p => Math.min(totalPages, p + 1))}
                disabled={currentPage === totalPages}
                className="px-3 py-1.5 rounded-lg border border-gray-200 bg-white text-gray-600 hover:bg-gray-50 hover:text-gray-900 disabled:opacity-40 disabled:cursor-not-allowed text-sm font-bold transition-all shadow-sm"
              >
                Next &rarr;
              </button>
            </div>
          </div>
        )}
      </div>

      {/* ========================================== */}
      {/* MODAL VIEW DETAIL WARGA                      */}
      {/* ========================================== */}
      {showModal.view && selectedWarga && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-gray-900/70 backdrop-blur-sm p-4 animate-in fade-in duration-200">
          <div className="bg-white rounded-3xl shadow-2xl w-full max-w-3xl overflow-hidden flex flex-col max-h-[90vh] transform transition-all animate-in zoom-in-95 duration-200">
            {/* Header Profil */}
            <div className={`p-8 flex flex-col sm:flex-row items-center gap-6 text-center sm:text-left text-white relative overflow-hidden ${selectedWarga.status_warga === 'aktif' ? 'bg-gradient-to-br from-blue-600 via-indigo-600 to-purple-700' : 'bg-gradient-to-br from-gray-600 to-gray-800'}`}>
              <div className="absolute top-0 right-0 w-64 h-64 bg-white opacity-5 rounded-full -mr-20 -mt-20"></div>
              <div className="absolute bottom-0 left-10 w-32 h-32 bg-black opacity-10 rounded-full -mb-10"></div>
              
              <div className="w-24 h-24 bg-white/20 backdrop-blur-md rounded-2xl flex items-center justify-center text-5xl font-black shadow-xl border border-white/30 shrink-0 z-10 rotate-3">
                {selectedWarga.nama?.charAt(0).toUpperCase()}
              </div>
              <div className="z-10 min-w-0 w-full">
                <h2 className="text-2xl sm:text-4xl font-black leading-tight break-words [overflow-wrap:anywhere]">{selectedWarga.nama}</h2>
                <div className="flex flex-wrap items-center gap-2 mt-2 justify-center sm:justify-start min-w-0">
                  <span className="text-sm bg-black/20 px-3 py-1 rounded-lg font-mono break-all backdrop-blur-sm border border-white/10">NIK: {selectedWarga.nik}</span>
                  {selectedWarga.status_warga === 'mantan' && <span className="text-xs bg-red-500/90 text-white px-2 py-1 rounded-lg font-bold shadow-sm uppercase tracking-widest border border-red-400">Mantan Warga</span>}
                </div>
              </div>
            </div>

            {/* Detail Profil Lengkap */}
            <div className="p-6 overflow-y-auto bg-gray-50 flex-1">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-6">
                
                <div className="bg-white p-5 rounded-2xl shadow-sm border border-gray-100">
                  <div className="flex items-center gap-2 mb-4 border-b pb-3">
                    <svg className="w-5 h-5 text-indigo-500" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M10 6H5a2 2 0 00-2 2v9a2 2 0 002 2h14a2 2 0 002-2V8a2 2 0 00-2-2h-5m-4 0V5a2 2 0 114 0v1m-4 0a2 2 0 104 0m-5 8a2 2 0 100-4 2 2 0 000 4zm0 0c1.306 0 2.417.835 2.83 2M9 14a3.001 3.001 0 00-2.83 2M15 11h3m-3 4h2"></path></svg>
                    <h3 className="text-xs font-black text-gray-500 tracking-widest">IDENTITAS KELUARGA</h3>
                  </div>
                  <div className="space-y-4">
                    <div><p className="text-[10px] text-gray-400 uppercase font-bold mb-0.5">No. Kartu Keluarga</p><p className="font-black text-indigo-900 text-lg">{selectedWarga.no_kk || '-'}</p></div>
                    <div><p className="text-[10px] text-gray-400 uppercase font-bold mb-0.5">Status dalam Keluarga</p><p className="font-bold text-gray-700 bg-gray-100 inline-block px-3 py-1 rounded-lg text-sm">{selectedWarga.status_kk || '-'}</p></div>
                  </div>
                </div>

                <div className="bg-white p-5 rounded-2xl shadow-sm border border-gray-100">
                  <div className="flex items-center gap-2 mb-4 border-b pb-3">
                    <svg className="w-5 h-5 text-blue-500" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M16 7a4 4 0 11-8 0 4 4 0 018 0zM12 14a7 7 0 00-7 7h14a7 7 0 00-7-7z"></path></svg>
                    <h3 className="text-xs font-black text-gray-500 tracking-widest">DATA PERSONAL</h3>
                  </div>
                  <div className="grid grid-cols-2 gap-y-4 gap-x-3 text-sm">
                    <div><p className="text-[10px] text-gray-400 uppercase font-bold mb-0.5">Status Warga</p><p className="font-bold text-gray-800 capitalize">{selectedWarga.status_warga || '-'}</p></div>
                    <div><p className="text-[10px] text-gray-400 uppercase font-bold mb-0.5">Tanggal Masuk</p><p className="font-bold text-gray-800">{selectedWarga.tanggal_masuk ? new Date(`${selectedWarga.tanggal_masuk}T00:00:00`).toLocaleDateString('id-ID') : '-'}</p></div>
                    <div className="col-span-2"><p className="text-[10px] text-gray-400 uppercase font-bold mb-0.5">Tempat, Tanggal Lahir</p><p className="font-bold text-gray-800">{selectedWarga.tempat_lahir || '-'}, {selectedWarga.tgl_lahir ? new Date(selectedWarga.tgl_lahir).toLocaleDateString('id-ID', {day:'numeric', month:'long', year:'numeric'}) : '-'}</p></div>
                    <div><p className="text-[10px] text-gray-400 uppercase font-bold mb-0.5">Usia</p><p className="font-black text-blue-600">{calculateAge(selectedWarga.tgl_lahir)} <span className="font-medium text-xs">Tahun</span></p></div>
                    <div><p className="text-[10px] text-gray-400 uppercase font-bold mb-0.5">Jenis Kelamin</p><p className="font-bold text-gray-800">{selectedWarga.jenis_kelamin || '-'}</p></div>
                    <div><p className="text-[10px] text-gray-400 uppercase font-bold mb-0.5">Agama</p><p className="font-bold text-gray-800">{selectedWarga.agama || '-'}</p></div>
                    <div><p className="text-[10px] text-gray-400 uppercase font-bold mb-0.5">Etnis / Suku</p><p className="font-bold text-gray-800">{selectedWarga.etnis || '-'}</p></div>
                    <div><p className="text-[10px] text-gray-400 uppercase font-bold mb-0.5">Nama Ayah</p><p className="font-bold text-gray-800">{selectedWarga.nama_ayah || '-'}</p></div>
                    <div><p className="text-[10px] text-gray-400 uppercase font-bold mb-0.5">Nama Ibu</p><p className="font-bold text-gray-800">{selectedWarga.nama_ibu || '-'}</p></div>
                    <div><p className="text-[10px] text-gray-400 uppercase font-bold mb-0.5">Status Perkawinan</p><p className="font-bold text-gray-800">{{ belum_menikah: 'Belum Menikah', menikah: 'Menikah', cerai_hidup: 'Cerai Hidup', cerai_mati: 'Cerai Mati' }[selectedWarga.status_perkawinan] || '-'}</p></div>
                    <div><p className="text-[10px] text-gray-400 uppercase font-bold mb-0.5">Pendidikan</p><p className="font-bold text-gray-800">{selectedWarga.pendidikan || '-'}</p></div>
                    <div><p className="text-[10px] text-gray-400 uppercase font-bold mb-0.5">No. Handphone</p><p className="font-bold text-gray-800 font-mono bg-gray-100 px-2 py-0.5 rounded">{selectedWarga.no_hp || profilesMap[selectedWarga.nik] || '-'}</p></div>
                    <div className="col-span-2"><p className="text-[10px] text-gray-400 uppercase font-bold mb-0.5">Pekerjaan</p><p className="font-bold text-gray-800">{selectedWarga.pekerjaan || '-'}</p></div>
                  </div>
                </div>

                <div className="bg-white p-5 rounded-2xl shadow-sm border border-gray-100 sm:col-span-2">
                  <div className="flex items-center gap-2 mb-3 border-b pb-3">
                    <svg className="w-5 h-5 text-teal-500" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M17.657 16.657L13.414 20.9a1.998 1.998 0 01-2.827 0l-4.244-4.243a8 8 0 1111.314 0z"></path><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M15 11a3 3 0 11-6 0 3 3 0 016 0z"></path></svg>
                    <h3 className="text-xs font-black text-gray-500 tracking-widest">ALAMAT LENGKAP</h3>
                  </div>
                  <p className="font-medium text-gray-700 text-sm leading-relaxed">{selectedWarga.alamat || '-'}</p>
                </div>

                <PersonalDocumentsView values={selectedWarga} supabase={supabase} />

                <div className="bg-white p-5 rounded-2xl shadow-sm border border-cyan-100 sm:col-span-2">
                  <h3 className="text-xs font-black text-cyan-700 tracking-widest mb-4">DATA DESIL</h3>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    {[
                      ['foto_rumah_depan', 'Rumah depan'],
                      ['foto_ruang_tamu', 'Ruang tamu'],
                      ['foto_kamar_mandi', 'Kamar mandi'],
                    ].map(([key, label]) => selectedWarga[key]
                      ? <div key={key}><p className="text-xs font-bold text-gray-500 mb-1">{label}</p><img src={selectedWarga[key]} alt={label} className="w-full h-32 object-cover rounded-xl border" /></div>
                      : <div key={key} className="h-32 rounded-xl bg-gray-50 flex items-center justify-center text-xs text-gray-400">{label} belum ada</div>)}
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 mt-4 text-sm">
                    <div><span className="text-gray-400 block text-xs">Desil</span><strong>{selectedWarga.desil || '-'}</strong></div>
                    <div><span className="text-gray-400 block text-xs">ID PLN</span><strong>{selectedWarga.id_pln || '-'}</strong></div>
                    <div><span className="text-gray-400 block text-xs">ID PDAM</span><strong>{selectedWarga.id_pdam || '-'}</strong></div>
                    <div><span className="text-gray-400 block text-xs">Kepemilikan Rumah</span><strong>{selectedWarga.status_kepemilikan_rumah || '-'}</strong></div>
                    <div><span className="text-gray-400 block text-xs">Pendapatan Kerja / Bulan</span><strong>{formatRupiah(selectedWarga.pendapatan_kerja)}</strong></div>
                    <div><span className="text-gray-400 block text-xs">Pendapatan Usaha / Bulan</span><strong>{formatRupiah(selectedWarga.pendapatan_usaha)}</strong></div>
                    <div><span className="text-gray-400 block text-xs">Pendapatan Pemberian / Bulan</span><strong>{formatRupiah(selectedWarga.pendapatan_pemberian)}</strong></div>
                    <div><span className="text-gray-400 block text-xs">Pengeluaran Makan / Minggu</span><strong>{formatRupiah(selectedWarga.pengeluaran_makan_mingguan)}</strong></div>
                    <div><span className="text-gray-400 block text-xs">Pengeluaran Listrik / Bulan</span><strong>{formatRupiah(selectedWarga.pengeluaran_listrik_bulanan)}</strong></div>
                    <div><span className="text-gray-400 block text-xs">Pengeluaran Lain / Bulan</span><strong>{formatRupiah(selectedWarga.pengeluaran_lain_bulanan)}</strong></div>
                    <div><span className="text-gray-400 block text-xs">Pengeluaran Tahunan</span><strong>{formatRupiah(selectedWarga.pengeluaran_tahunan)}</strong></div>
                    <div><span className="text-gray-400 block text-xs">Total Pendapatan / Bulan</span><strong>{formatRupiah(totalPendapatanBulanan)}</strong></div>
                    <div><span className="text-gray-400 block text-xs">Perkiraan Pengeluaran / Bulan</span><strong>{formatRupiah(Math.round(totalPengeluaranBulanan))}</strong></div>
                    <div><span className="text-gray-400 block text-xs">Tabungan Bulanan</span><strong>{totalPendapatanBulanan > totalPengeluaranBulanan ? 'Ya' : 'Tidak'}</strong></div>
                  </div>
                </div>

                {customFieldDefinitions.length > 0 && <div className="bg-white p-5 rounded-2xl shadow-sm border border-violet-100 sm:col-span-2">
                  <h3 className="text-xs font-black text-violet-700 tracking-widest mb-4">FIELD CUSTOM</h3>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-sm">
                    {customFieldDefinitions.map((field) => {
                      const value = selectedWarga.custom_fields?.[field.field_key];
                      const displayValue = typeof value === 'boolean' ? (value ? 'Ya' : 'Tidak') : value == null || value === '' ? '-' : value;
                      return <div key={field.id}><span className="text-gray-400 block text-xs">{field.label}</span><strong>{displayValue}</strong></div>;
                    })}
                  </div>
                </div>}

                {selectedWarga.status_warga === 'mantan' && selectedWarga.alasan_hapus && (
                  <div className="bg-red-50 p-5 rounded-2xl border border-red-200 sm:col-span-2 relative overflow-hidden">
                    <div className="absolute top-0 right-0 p-4 opacity-10">
                      <svg className="w-16 h-16 text-red-500" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z"></path></svg>
                    </div>
                    <h3 className="text-xs font-black text-red-600 mb-2 tracking-widest">ALASAN MUTASI / PINDAH</h3>
                    <p className="font-bold text-red-800 text-base italic relative z-10">&quot;{selectedWarga.alasan_hapus}&quot;</p>
                    <p className="text-xs text-red-700 mt-2">Tanggal keluar: {selectedWarga.tanggal_keluar ? new Date(`${selectedWarga.tanggal_keluar}T00:00:00`).toLocaleDateString('id-ID') : '-'}</p>
                  </div>
                )}

              </div>
            </div>

            <div className="bg-white p-5 border-t text-right shadow-sm z-10">
              <button onClick={() => setShowModal({...showModal, view: false})} className="w-full sm:w-auto px-8 py-3 bg-gray-100 hover:bg-gray-200 text-gray-700 font-bold rounded-xl text-sm transition-all active:scale-95">Tutup Profil</button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL ADD */}
      {showModal.add && ( 
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-gray-900/70 backdrop-blur-sm p-4 animate-in fade-in duration-200"> 
          <form onSubmit={saveAdd} className="bg-white rounded-3xl shadow-2xl w-full max-w-3xl flex flex-col max-h-[90vh] overflow-hidden transform transition-all animate-in zoom-in-95 duration-200"> 
            <div className="bg-blue-600 p-6 flex items-center gap-3">
              <div className="w-10 h-10 bg-white/20 rounded-full flex items-center justify-center text-white"><svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.5" d="M12 6v6m0 0v6m0-6h6m-6 0H6"></path></svg></div>
              <h3 className="text-xl font-black text-white">Tambah Warga Baru</h3>
            </div> 
            
            <div className="p-6 overflow-y-auto bg-gray-50 flex-1">
              <div className="bg-white p-6 rounded-2xl shadow-sm border border-gray-100">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-5 text-sm">
                  <div><label className="font-bold text-gray-700 block mb-1.5">No. KK <span className="text-red-500">*</span></label><input required name="no_kk" value={formData?.no_kk || ''} onChange={handleInputChange} className="w-full border border-gray-300 p-2.5 rounded-xl bg-gray-50 focus:bg-white focus:ring-2 focus:ring-blue-500 outline-none transition-all" /></div>
                  <div><label className="font-bold text-gray-700 block mb-1.5">NIK <span className="text-red-500">*</span></label><input required name="nik" value={formData?.nik || ''} onChange={handleInputChange} className="w-full border border-gray-300 p-2.5 rounded-xl bg-gray-50 focus:bg-white focus:ring-2 focus:ring-blue-500 outline-none transition-all" /></div>
                  <div className="col-span-1 sm:col-span-2"><label className="font-bold text-gray-700 block mb-1.5">Nama Lengkap <span className="text-red-500">*</span></label><input required name="nama" value={formData?.nama || ''} onChange={handleInputChange} className="w-full border border-gray-300 p-2.5 rounded-xl bg-gray-50 focus:bg-white focus:ring-2 focus:ring-blue-500 outline-none transition-all" /></div>
                  
                  <div>
                    <label className="font-bold text-gray-700 block mb-1.5">Jenis Kelamin <span className="text-red-500">*</span></label>
                    <select required name="jenis_kelamin" value={formData?.jenis_kelamin || ''} onChange={handleInputChange} className="w-full border border-gray-300 p-2.5 rounded-xl bg-gray-50 focus:bg-white focus:ring-2 focus:ring-blue-500 outline-none transition-all">
                      <option value="">Pilih...</option><option value="LAKI-LAKI">Laki-laki</option><option value="PEREMPUAN">Perempuan</option>
                    </select>
                  </div>
                  <div><label className="font-bold text-gray-700 block mb-1.5">Agama <span className="text-red-500">*</span></label><input required name="agama" value={formData?.agama || ''} onChange={handleInputChange} className="w-full border border-gray-300 p-2.5 rounded-xl bg-gray-50 focus:bg-white focus:ring-2 focus:ring-blue-500 outline-none transition-all" /></div>
                  
                  {/* KONTROL ETNIS */}
                  <div>
                    <label className="font-bold text-gray-700 block mb-1.5">Etnis / Suku <span className="text-red-500">*</span></label>
                    <select 
                      value={showEtnisLainnya ? 'Lainnya' : (formData?.etnis || '')} 
                      onChange={handleEtnisChange}
                      className="w-full border border-gray-300 p-2.5 rounded-xl bg-gray-50 focus:bg-white focus:ring-2 focus:ring-blue-500 outline-none transition-all"
                      required
                    >
                      <option value="">Pilih Etnis...</option>
                      {arrEtnis.map(e => <option key={e} value={e}>{e}</option>)}
                    </select>
                    {showEtnisLainnya && (
                      <input type="text" name="etnis" placeholder="Ketik nama etnis..." value={formData?.etnis || ''} onChange={handleInputChange} className="w-full border border-gray-300 p-2.5 rounded-xl bg-gray-50 focus:bg-white focus:ring-2 focus:ring-blue-500 outline-none transition-all mt-3" required />
                    )}
                  </div>
                  
                  {/* NO HP */}
                  <div>
                    <label className="font-bold text-gray-700 block mb-1.5">No. Handphone <span className="text-gray-400 font-normal">(Opsional)</span></label>
                    <input type="tel" name="no_hp" value={formData?.no_hp || ''} onChange={handleInputChange} className="w-full border border-gray-300 p-2.5 rounded-xl bg-gray-50 focus:bg-white focus:ring-2 focus:ring-blue-500 outline-none transition-all" placeholder="Contoh: 08123456789" />
                  </div>

                  <div><label className="font-bold text-gray-700 block mb-1.5">Tempat Lahir <span className="text-red-500">*</span></label><input required name="tempat_lahir" value={formData?.tempat_lahir || ''} onChange={handleInputChange} className="w-full border border-gray-300 p-2.5 rounded-xl bg-gray-50 focus:bg-white focus:ring-2 focus:ring-blue-500 outline-none transition-all" /></div>
                  <div><label className="font-bold text-gray-700 block mb-1.5">Tanggal Lahir <span className="text-red-500">*</span></label><input required type="date" name="tgl_lahir" value={formData?.tgl_lahir || ''} onChange={handleInputChange} className="w-full border border-gray-300 p-2.5 rounded-xl bg-gray-50 focus:bg-white focus:ring-2 focus:ring-blue-500 outline-none transition-all" /></div>
                  <div><label className="font-bold text-gray-700 block mb-1.5">Tanggal masuk warga</label><input type="date" name="tanggal_masuk" value={formData?.tanggal_masuk || ''} onChange={handleInputChange} className="w-full border border-gray-300 p-2.5 rounded-xl bg-gray-50 focus:bg-white focus:ring-2 focus:ring-blue-500 outline-none transition-all" /></div>
                  
                  <div><label className="font-bold text-gray-700 block mb-1.5">Status KK <span className="text-red-500">*</span></label><input required name="status_kk" placeholder="Contoh: KEPALA KELUARGA" value={formData?.status_kk || ''} onChange={handleInputChange} className="w-full border border-gray-300 p-2.5 rounded-xl bg-gray-50 focus:bg-white focus:ring-2 focus:ring-blue-500 outline-none transition-all" /></div>
                  <div><label className="font-bold text-gray-700 block mb-1.5">Pendidikan <span className="text-red-500">*</span></label><input required name="pendidikan" value={formData?.pendidikan || ''} onChange={handleInputChange} className="w-full border border-gray-300 p-2.5 rounded-xl bg-gray-50 focus:bg-white focus:ring-2 focus:ring-blue-500 outline-none transition-all" /></div>
                  <div><label className="font-bold text-gray-700 block mb-1.5">Nama Ayah</label><input name="nama_ayah" value={formData?.nama_ayah || ''} onChange={handleInputChange} className="w-full border border-gray-300 p-2.5 rounded-xl bg-gray-50 focus:bg-white focus:ring-2 focus:ring-blue-500 outline-none transition-all" /></div>
                  <div><label className="font-bold text-gray-700 block mb-1.5">Nama Ibu</label><input name="nama_ibu" value={formData?.nama_ibu || ''} onChange={handleInputChange} className="w-full border border-gray-300 p-2.5 rounded-xl bg-gray-50 focus:bg-white focus:ring-2 focus:ring-blue-500 outline-none transition-all" /></div>
                  <MaritalStatusField value={formData?.status_perkawinan} onChange={handleInputChange} />
                  
                  <div className="col-span-1 sm:col-span-2"><label className="font-bold text-gray-700 block mb-1.5">Pekerjaan</label><input name="pekerjaan" value={formData?.pekerjaan || ''} onChange={handleInputChange} className="w-full border border-gray-300 p-2.5 rounded-xl bg-gray-50 focus:bg-white focus:ring-2 focus:ring-blue-500 outline-none transition-all" /></div>
                  <div className="col-span-1 sm:col-span-2"><label className="font-bold text-gray-700 block mb-1.5">Alamat Lengkap <span className="text-red-500">*</span></label><textarea required name="alamat" value={formData?.alamat || ''} onChange={handleInputChange} className="w-full border border-gray-300 p-2.5 rounded-xl bg-gray-50 focus:bg-white focus:ring-2 focus:ring-blue-500 outline-none transition-all" rows="3"></textarea></div>
                  <DesilFields values={formData} onChange={handleInputChange} onPhotoChange={handlePhotoChange} onPhotoUpload={uploadPhoto} photoFiles={photoFiles} photoInfo={photoInfo} uploadingPhoto={uploadingPhoto} />
                </div>
              </div>
            </div> 
            
            <div className="bg-white p-5 flex flex-col-reverse sm:flex-row justify-end gap-3 border-t">
              <button type="button" onClick={() => setShowModal({...showModal, add: false})} className="w-full sm:w-auto px-6 py-3 bg-gray-100 hover:bg-gray-200 text-gray-700 rounded-xl font-bold text-sm transition-all">Batal</button>
              <button type="submit" disabled={isProcessing} className="w-full sm:w-auto px-6 py-3 bg-blue-600 hover:bg-blue-700 text-white rounded-xl font-bold text-sm shadow-md transition-all active:scale-95">{isProcessing ? 'Menyimpan...' : 'Simpan Data'}</button>
            </div> 
          </form> 
        </div> 
      )}

      {/* MODAL EDIT */}
      {showModal.edit && ( 
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-gray-900/70 backdrop-blur-sm p-4 animate-in fade-in duration-200"> 
          <form onSubmit={saveEdit} className="bg-white rounded-3xl shadow-2xl w-full max-w-3xl flex flex-col max-h-[90vh] overflow-hidden transform transition-all animate-in zoom-in-95 duration-200"> 
            <div className="bg-amber-500 p-6 flex items-center gap-3">
              <div className="w-10 h-10 bg-white/20 rounded-full flex items-center justify-center text-white"><svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.5" d="M15.232 5.232l3.536 3.536m-2.036-5.036a2.5 2.5 0 113.536 3.536L6.5 21.036H3v-3.572L16.732 3.732z"></path></svg></div>
              <h3 className="text-xl font-black text-white">Edit Data Warga</h3>
            </div> 
            
            <div className="p-6 overflow-y-auto bg-gray-50 flex-1">
              <div className="bg-white p-6 rounded-2xl shadow-sm border border-gray-100">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-5 text-sm">
                  <div><label className="font-bold text-gray-700 block mb-1.5">No. KK <span className="text-red-500">*</span></label><input required name="no_kk" value={formData?.no_kk || ''} onChange={handleInputChange} className="w-full border border-gray-300 p-2.5 rounded-xl bg-gray-50 focus:bg-white focus:ring-2 focus:ring-amber-500 outline-none transition-all" /></div>
                  <div><label className="font-bold text-gray-700 block mb-1.5">NIK <span className="text-red-500">*</span></label><input required name="nik" inputMode="numeric" pattern="\d{16}" maxLength={16} value={formData?.nik || ''} onChange={handleInputChange} className="w-full border border-gray-300 p-2.5 rounded-xl bg-gray-50 focus:bg-white focus:ring-2 focus:ring-amber-500 outline-none transition-all" /><p className="text-[11px] text-gray-500 mt-1">Admin dapat mengubah NIK (16 digit). Perubahan ikut memperbarui akun dan riwayat terkait.</p></div>
                  <div className="col-span-1 sm:col-span-2"><label className="font-bold text-gray-700 block mb-1.5">Nama Lengkap <span className="text-red-500">*</span></label><input required name="nama" value={formData?.nama || ''} onChange={handleInputChange} className="w-full border border-gray-300 p-2.5 rounded-xl bg-gray-50 focus:bg-white focus:ring-2 focus:ring-amber-500 outline-none transition-all" /></div>
                  
                  <div>
                    <label className="font-bold text-gray-700 block mb-1.5">Jenis Kelamin <span className="text-red-500">*</span></label>
                    <select required name="jenis_kelamin" value={formData?.jenis_kelamin || ''} onChange={handleInputChange} className="w-full border border-gray-300 p-2.5 rounded-xl bg-gray-50 focus:bg-white focus:ring-2 focus:ring-amber-500 outline-none transition-all">
                      <option value="">Pilih...</option><option value="LAKI-LAKI">Laki-laki</option><option value="PEREMPUAN">Perempuan</option>
                    </select>
                  </div>
                  <div><label className="font-bold text-gray-700 block mb-1.5">Agama <span className="text-red-500">*</span></label><input required name="agama" value={formData?.agama || ''} onChange={handleInputChange} className="w-full border border-gray-300 p-2.5 rounded-xl bg-gray-50 focus:bg-white focus:ring-2 focus:ring-amber-500 outline-none transition-all" /></div>
                  
                  {/* KONTROL ETNIS */}
                  <div>
                    <label className="font-bold text-gray-700 block mb-1.5">Etnis / Suku <span className="text-red-500">*</span></label>
                    <select 
                      value={showEtnisLainnya ? 'Lainnya' : (formData?.etnis || '')} 
                      onChange={handleEtnisChange}
                      className="w-full border border-gray-300 p-2.5 rounded-xl bg-gray-50 focus:bg-white focus:ring-2 focus:ring-amber-500 outline-none transition-all"
                      required
                    >
                      <option value="">Pilih Etnis...</option>
                      {arrEtnis.map(e => <option key={e} value={e}>{e}</option>)}
                    </select>
                    {showEtnisLainnya && (
                      <input type="text" name="etnis" placeholder="Ketik nama etnis..." value={formData?.etnis || ''} onChange={handleInputChange} className="w-full border border-gray-300 p-2.5 rounded-xl bg-gray-50 focus:bg-white focus:ring-2 focus:ring-amber-500 outline-none transition-all mt-3" required />
                    )}
                  </div>
                  
                  {/* NO HP */}
                  <div>
                    <label className="font-bold text-gray-700 block mb-1.5">No. Handphone <span className="text-gray-400 font-normal">(Opsional)</span></label>
                    <input type="tel" name="no_hp" value={formData?.no_hp || ''} onChange={handleInputChange} className="w-full border border-gray-300 p-2.5 rounded-xl bg-gray-50 focus:bg-white focus:ring-2 focus:ring-amber-500 outline-none transition-all" placeholder="Contoh: 08123456789" />
                  </div>

                  <div><label className="font-bold text-gray-700 block mb-1.5">Tempat Lahir <span className="text-red-500">*</span></label><input required name="tempat_lahir" value={formData?.tempat_lahir || ''} onChange={handleInputChange} className="w-full border border-gray-300 p-2.5 rounded-xl bg-gray-50 focus:bg-white focus:ring-2 focus:ring-amber-500 outline-none transition-all" /></div>
                  <div><label className="font-bold text-gray-700 block mb-1.5">Tanggal Lahir <span className="text-red-500">*</span></label><input required type="date" name="tgl_lahir" value={formData?.tgl_lahir || ''} onChange={handleInputChange} className="w-full border border-gray-300 p-2.5 rounded-xl bg-gray-50 focus:bg-white focus:ring-2 focus:ring-amber-500 outline-none transition-all" /></div>
                  <div><label className="font-bold text-gray-700 block mb-1.5">Tanggal masuk warga</label><input type="date" name="tanggal_masuk" value={formData?.tanggal_masuk || ''} onChange={handleInputChange} className="w-full border border-gray-300 p-2.5 rounded-xl bg-gray-50 focus:bg-white focus:ring-2 focus:ring-amber-500 outline-none transition-all" /></div>
                  
                  <div><label className="font-bold text-gray-700 block mb-1.5">Status KK <span className="text-red-500">*</span></label><input required name="status_kk" placeholder="Contoh: KEPALA KELUARGA" value={formData?.status_kk || ''} onChange={handleInputChange} className="w-full border border-gray-300 p-2.5 rounded-xl bg-gray-50 focus:bg-white focus:ring-2 focus:ring-amber-500 outline-none transition-all" /></div>
                  <div><label className="font-bold text-gray-700 block mb-1.5">Pendidikan <span className="text-red-500">*</span></label><input required name="pendidikan" value={formData?.pendidikan || ''} onChange={handleInputChange} className="w-full border border-gray-300 p-2.5 rounded-xl bg-gray-50 focus:bg-white focus:ring-2 focus:ring-amber-500 outline-none transition-all" /></div>
                  <div><label className="font-bold text-gray-700 block mb-1.5">Nama Ayah</label><input name="nama_ayah" value={formData?.nama_ayah || ''} onChange={handleInputChange} className="w-full border border-gray-300 p-2.5 rounded-xl bg-gray-50 focus:bg-white focus:ring-2 focus:ring-amber-500 outline-none transition-all" /></div>
                  <div><label className="font-bold text-gray-700 block mb-1.5">Nama Ibu</label><input name="nama_ibu" value={formData?.nama_ibu || ''} onChange={handleInputChange} className="w-full border border-gray-300 p-2.5 rounded-xl bg-gray-50 focus:bg-white focus:ring-2 focus:ring-amber-500 outline-none transition-all" /></div>
                  <MaritalStatusField value={formData?.status_perkawinan} onChange={handleInputChange} />
                  
                  <div className="col-span-1 sm:col-span-2"><label className="font-bold text-gray-700 block mb-1.5">Pekerjaan</label><input name="pekerjaan" value={formData?.pekerjaan || ''} onChange={handleInputChange} className="w-full border border-gray-300 p-2.5 rounded-xl bg-gray-50 focus:bg-white focus:ring-2 focus:ring-amber-500 outline-none transition-all" /></div>
                  <div className="col-span-1 sm:col-span-2"><label className="font-bold text-gray-700 block mb-1.5">Alamat Lengkap <span className="text-red-500">*</span></label><textarea required name="alamat" value={formData?.alamat || ''} onChange={handleInputChange} className="w-full border border-gray-300 p-2.5 rounded-xl bg-gray-50 focus:bg-white focus:ring-2 focus:ring-amber-500 outline-none transition-all" rows="3"></textarea></div>
                  <PersonalDocumentsEditor values={formData} files={personalFiles} onFileChange={handlePersonalFileChange} onUploadDocument={uploadPersonalDocument} uploadingDocument={uploadingDocument} />
                  <DesilFields values={formData} onChange={handleInputChange} onPhotoChange={handlePhotoChange} onPhotoUpload={uploadPhoto} photoFiles={photoFiles} photoInfo={photoInfo} uploadingPhoto={uploadingPhoto} />
                  <CustomFields definitions={customFieldDefinitions} values={formData.custom_fields} onChange={handleCustomFieldChange} />
                </div>
              </div>
            </div> 

            <div className="bg-white p-5 flex flex-col-reverse sm:flex-row justify-end gap-3 border-t">
              <button type="button" onClick={() => setShowModal({...showModal, edit: false})} className="w-full sm:w-auto px-6 py-3 bg-gray-100 hover:bg-gray-200 text-gray-700 rounded-xl font-bold text-sm transition-all">Batal</button>
              <button type="submit" disabled={isProcessing} className="w-full sm:w-auto px-6 py-3 bg-amber-500 hover:bg-amber-600 text-white rounded-xl font-bold text-sm shadow-md transition-all active:scale-95">{isProcessing ? 'Memperbarui...' : 'Update Data'}</button>
            </div>
          </form> 
        </div> 
      )}

      {/* MODAL DELETE / MUTASI */}
      {showModal.delete && ( 
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-gray-900/70 backdrop-blur-sm p-4 animate-in fade-in duration-200"> 
          <form onSubmit={saveDelete} className="bg-white rounded-3xl shadow-2xl w-full max-w-md overflow-hidden transform transition-all animate-in zoom-in-95 duration-200"> 
            <div className="bg-red-600 p-6 flex items-center gap-3">
              <div className="w-10 h-10 bg-white/20 rounded-full flex items-center justify-center text-white"><svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.5" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16"></path></svg></div>
              <h3 className="text-xl font-black text-white">Mutasi / Hapus Warga</h3>
            </div> 
            
            <div className="p-8">
              <div className="bg-red-50 text-red-700 p-4 rounded-xl text-sm mb-6 border border-red-100 flex items-start gap-3">
                <svg className="w-5 h-5 shrink-0 mt-0.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z"></path></svg>
                <p>Anda akan mengubah status <strong className="font-black">{selectedWarga?.nama}</strong> menjadi <strong>Mantan Warga</strong>. Data ini tidak akan terhapus permanen dari database.</p>
              </div>
              <label className="block text-sm font-bold text-gray-700 mb-2">Jenis Mutasi <span className="text-red-500">*</span></label>
              <select required value={deleteJenis} onChange={(e) => setDeleteJenis(e.target.value)} className="w-full border border-gray-300 p-3 rounded-xl bg-gray-50 focus:bg-white focus:ring-2 focus:ring-red-500 outline-none transition-all mb-4">
                <option value="pindah">Pindah / keluar RT</option>
                <option value="meninggal">Meninggal dunia</option>
                <option value="lainnya">Lainnya</option>
              </select>
              <label className="block text-sm font-bold text-gray-700 mb-2">Alasan Mutasi <span className="text-red-500">*</span></label>
              <textarea required rows="3" placeholder={deleteJenis === 'meninggal' ? 'Contoh: Meninggal karena sakit...' : 'Contoh: Pindah domisili ke luar kota...'} value={deleteReason} onChange={(e) => setDeleteReason(e.target.value)} className="w-full border border-gray-300 p-3 rounded-xl bg-gray-50 focus:bg-white focus:ring-2 focus:ring-red-500 outline-none transition-all"></textarea>
              <label className="block text-sm font-bold text-gray-700 mt-4 mb-2">Tanggal keluar <span className="text-red-500">*</span></label>
              <input required type="date" value={deleteDate} onChange={(e) => setDeleteDate(e.target.value)} className="w-full border border-gray-300 p-3 rounded-xl bg-gray-50 focus:bg-white focus:ring-2 focus:ring-red-500 outline-none transition-all" />
            </div> 
            
            <div className="bg-gray-50 p-5 flex flex-col-reverse sm:flex-row justify-end gap-3 border-t">
              <button type="button" onClick={() => setShowModal({...showModal, delete: false})} className="w-full sm:w-auto px-6 py-3 bg-gray-200 hover:bg-gray-300 text-gray-700 rounded-xl font-bold text-sm transition-all">Batal</button>
              <button type="submit" disabled={isProcessing} className="w-full sm:w-auto px-6 py-3 bg-red-600 hover:bg-red-700 text-white rounded-xl font-bold text-sm shadow-md transition-all active:scale-95">Pindahkan ke Mantan Warga</button>
            </div> 
          </form> 
        </div> 
      )}

      {/* ========================================== */}
      {/* MODAL GLOBAL ALERT PROFESIONAL             */}
      {/* ========================================== */}
      {housePrintRequest && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-gray-900/60 backdrop-blur-sm animate-in fade-in duration-200">
          <div role="group" aria-labelledby="house-maps-title" className="bg-white rounded-3xl shadow-2xl max-w-lg w-full overflow-hidden">
            <div className="p-6 sm:p-8">
              <h3 id="house-maps-title" className="text-xl font-black text-gray-900 mb-2">Tautan Lokasi Rumah</h3>
              <p className="text-sm text-gray-600 mb-5">Tempel tautan Google Maps yang menandai lokasi rumah. Koordinat pin dipakai jika tersedia; jika tidak, pusat peta menjadi patokan thumbnail dan stempel.</p>
              <label htmlFor="house-maps-link" className="block text-sm font-bold text-gray-700 mb-2">Link Google Maps <span className="text-red-500">*</span></label>
              <input
                id="house-maps-link"
                type="url"
                maxLength={2048}
                autoFocus
                disabled={isResolvingMapsLink}
                value={houseMapsLink}
                onChange={(event) => setHouseMapsLink(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
                    event.preventDefault();
                    if (!isResolvingMapsLink) void submitHousePrintRequest();
                  }
                }}
                placeholder="https://maps.google.com/?q=..."
                className="w-full border border-gray-300 p-3 rounded-xl bg-gray-50 focus:bg-white focus:ring-2 focus:ring-emerald-500 outline-none"
              />
            </div>
            <div className="bg-gray-50 p-5 flex flex-col-reverse sm:flex-row justify-end gap-3 border-t">
              <button type="button" onClick={() => setHousePrintRequest(null)} disabled={isResolvingMapsLink} className="w-full sm:w-auto px-6 py-3 bg-gray-200 hover:bg-gray-300 text-gray-700 rounded-xl font-bold text-sm disabled:opacity-50">Batal</button>
              <button type="button" onClick={() => void submitHousePrintRequest()} disabled={isResolvingMapsLink} className="w-full sm:w-auto px-6 py-3 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl font-bold text-sm shadow-md disabled:opacity-50">{isResolvingMapsLink ? 'Mencari Titik...' : 'Lanjutkan Cetak'}</button>
            </div>
          </div>
        </div>
      )}
      {alertModal.isOpen && (
        <div className="fixed inset-0 z-[110] flex items-center justify-center p-4 bg-gray-900/60 backdrop-blur-sm animate-in fade-in duration-200">
          <div className="bg-white rounded-3xl shadow-2xl max-w-sm w-full overflow-hidden transform transition-all animate-in zoom-in-95 duration-300">
            <div className="p-8 flex flex-col items-center text-center">
              
              {/* Icon Container based on Type */}
              <div className={`w-20 h-20 rounded-2xl flex items-center justify-center mb-6 rotate-3 ${
                alertModal.type === 'error' ? 'bg-red-50 text-red-500 shadow-sm shadow-red-100' :
                alertModal.type === 'warning' ? 'bg-amber-50 text-amber-500 shadow-sm shadow-amber-100' :
                alertModal.type === 'success' ? 'bg-green-50 text-green-500 shadow-sm shadow-green-100' :
                'bg-blue-50 text-blue-500 shadow-sm shadow-blue-100'
              }`}>
                {alertModal.type === 'error' && <svg className="w-10 h-10" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.5" d="M6 18L18 6M6 6l12 12"></path></svg>}
                {alertModal.type === 'warning' && <svg className="w-10 h-10" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.5" d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z"></path></svg>}
                {alertModal.type === 'success' && <svg className="w-10 h-10" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.5" d="M5 13l4 4L19 7"></path></svg>}
                {alertModal.type === 'info' && <svg className="w-10 h-10" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.5" d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z"></path></svg>}
              </div>

              <h3 className="text-2xl font-black text-gray-900 mb-3 leading-tight">{alertModal.title}</h3>
              <p className="text-gray-500 leading-relaxed font-medium mb-8 px-2">{alertModal.message}</p>
              
              <button
                onClick={closeAlert}
                className={`w-full py-4 px-6 rounded-2xl text-white font-bold transition-all transform hover:scale-[1.02] active:scale-[0.98] shadow-lg ${
                  alertModal.type === 'error' ? 'bg-red-500 hover:bg-red-600 shadow-red-200' :
                  alertModal.type === 'warning' ? 'bg-amber-500 hover:bg-amber-600 shadow-amber-200' :
                  alertModal.type === 'success' ? 'bg-green-500 hover:bg-green-600 shadow-green-200' :
                  'bg-blue-600 hover:bg-blue-700 shadow-blue-200'
                }`}
              >
                Mengerti
              </button>
            </div>
          </div>
        </div>
      )}

    </div>
    {housePrint && (
      <div ref={housePrintRef} className="house-print-document hidden print:block">
        <style>{`
          @page { size: A4 portrait; margin: 0; }
          @media screen { .house-print-document { display: none !important; } }
          @media print {
            html, body { margin: 0 !important; background: transparent !important; }
            body * { visibility: hidden !important; }
            .house-print-document, .house-print-document * { visibility: visible !important; }
            .house-print-document { display: block !important; position: absolute; inset: 0; width: 100%; background: transparent !important; }
            .house-print-page { box-sizing: border-box; width: 210mm; height: 297mm; margin: 0 auto; padding: 8mm 12mm; display: flex; flex-direction: column; font-family: Arial, sans-serif; color: #111827; background: transparent !important; }
            .house-print-title { margin: 0 0 4mm; text-align: center; font-size: 17pt; font-weight: 700; }
            .house-print-photos { display: grid; gap: 2mm; }
            .house-print-photo { position: relative; width: fit-content; max-width: 186mm; margin: 0 auto; overflow: hidden; background: transparent; break-inside: avoid; }
            .house-print-photo > img { display: block; width: auto; height: auto; max-width: 186mm; max-height: 67mm; margin: 0 auto; object-fit: contain; background: transparent; }
            .house-print-stamp { position: absolute; left: 2mm; right: 2mm; bottom: 1.5mm; display: flex; align-items: center; justify-content: flex-end; gap: 2mm; width: auto; max-width: none; padding: 1.5mm 2mm; background: rgba(0, 0, 0, 0.78); color: #fff; font-size: 7pt; line-height: 1.2; text-align: left; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
            .house-print-map-preview { position: relative; flex: 0 0 14mm; width: 14mm; height: 10.5mm; display: block; overflow: hidden; background: #e5e7eb; }
            .house-print-map-tile { position: absolute; width: ${HOUSE_MAP_TILE_SIZE_PX}px; height: ${HOUSE_MAP_TILE_SIZE_PX}px; max-width: none; }
            .house-print-map-marker { position: absolute; left: 50%; top: 50%; width: 2mm; height: 2mm; transform: translate(-50%, -50%); border: 0.5mm solid #fff; border-radius: 50%; background: #dc2626; box-shadow: 0 0 0.5mm #000; }
            .house-print-stamp-content { min-width: 0; flex: 1; text-align: left; }
            .house-print-timestamp { margin-top: 0.5mm; font-size: 8pt; font-weight: 700; }
            .house-print-footer { display: flex; align-items: flex-end; justify-content: space-between; gap: 8mm; margin-top: auto; padding-top: 5mm; break-inside: avoid; }
            .house-print-signature { width: 42mm; height: 24mm; object-fit: contain; }
            .house-print-signature-block { min-width: 55mm; text-align: center; }
            .house-print-qr { width: 27mm; height: 27mm; object-fit: contain; }
          }
        `}</style>
        <main className="house-print-page">
          <h1 className="house-print-title">Foto Rumah a.n. {housePrint.warga.nama} (NIK: {housePrint.warga.nik})</h1>
          <section className="house-print-photos">
            {housePrint.photos.map(({ field, label }) => (
              <figure className="house-print-photo" key={field}>
                <img src={housePrint.warga[field]} alt={label} />
                <figcaption className="house-print-stamp">
                  <span className="house-print-stamp-content">
                    <div>{housePrint.warga.alamat || '-'}, RT.16 RW.04</div>
                    <div>Kelurahan Talangputri, Kecamatan Plaju, Kota Palembang</div>
                    <div>
                      {housePrint.coordinateSource === 'map-center' ? 'Pusat Peta' : 'Titik Lokasi'}: {housePrint.coordinates} ·{' '}
                      <a href="https://www.openstreetmap.org/copyright" className="underline">© OpenStreetMap contributors</a>
                    </div>
                    <div className="house-print-timestamp">Waktu cetak: {housePrint.date} | {housePrint.time}</div>
                  </span>
                  <span className="house-print-map-preview" aria-hidden="true">
                    {housePrint.mapThumbnail.tiles.map((tile) => (
                      <img
                        key={tile.url}
                        className="house-print-map-tile"
                        src={tile.url}
                        alt=""
                        style={{
                          left: `${HOUSE_MAP_PREVIEW_WIDTH_PX / 2 - housePrint.mapThumbnail.pixelX * HOUSE_MAP_TILE_SCALE + tile.offsetX * HOUSE_MAP_TILE_SIZE_PX}px`,
                          top: `${HOUSE_MAP_PREVIEW_HEIGHT_PX / 2 - housePrint.mapThumbnail.pixelY * HOUSE_MAP_TILE_SCALE + tile.offsetY * HOUSE_MAP_TILE_SIZE_PX}px`,
                        }}
                      />
                    ))}
                    <span className="house-print-map-marker" />
                  </span>
                </figcaption>
              </figure>
            ))}
          </section>
          <footer className="house-print-footer">
            <div className="house-print-signature-block">
              <div>Mengetahui,</div>
              <div>Ketua RT.16</div>
              <img className="house-print-signature" src="/ttd-guntur.png" alt="Tanda tangan Ketua RT.16" />
              <div><strong>GUNTUR BAYU JANTORO</strong></div>
            </div>
            <div className="flex flex-col items-center text-center">
              <img className="house-print-qr" src={housePrint.verificationQr} alt="QR verifikasi data warga" />
              <div className="mt-1 text-[6pt] font-bold text-center">VERIFIKASI DOKUMEN INI</div>
            </div>
          </footer>
        </main>
      </div>
    )}
    </>
  );
}