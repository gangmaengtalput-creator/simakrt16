import QRCode from 'qrcode';

export async function createSuratVerificationQr(token) {
  if (!token || typeof window === 'undefined') {
    throw new Error('Token verifikasi surat tidak tersedia.');
  }

  const url = `${window.location.origin}/verifikasi-surat/${encodeURIComponent(token)}`;
  return QRCode.toDataURL(url, {
    errorCorrectionLevel: 'M',
    margin: 1,
    width: 180,
  });
}
