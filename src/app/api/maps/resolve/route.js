import { getMapCoordinates, isGoogleMapsUrl } from '../../../../lib/googleMaps';

const MAX_REDIRECTS = 5;

const isSafeGoogleMapsUrl = (url) => (
  url.protocol === 'https:'
  && !url.username
  && !url.password
  && !url.port
  && isGoogleMapsUrl(url)
);

export async function POST(request) {
  let body;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: 'Format permintaan tautan tidak valid.' }, { status: 400 });
  }

  if (typeof body?.url !== 'string' || body.url.length > 2048) {
    return Response.json({ error: 'Tautan Google Maps tidak valid.' }, { status: 400 });
  }

  let currentUrl;
  try {
    currentUrl = new URL(body.url);
  } catch {
    return Response.json({ error: 'Tautan Google Maps tidak valid.' }, { status: 400 });
  }

  if (!isGoogleMapsUrl(currentUrl) || currentUrl.port) {
    return Response.json({ error: 'Gunakan tautan dari Google Maps.' }, { status: 400 });
  }
  if (currentUrl.protocol === 'http:') currentUrl.protocol = 'https:';

  for (let redirectCount = 0; redirectCount <= MAX_REDIRECTS; redirectCount += 1) {
    const coordinates = getMapCoordinates(currentUrl);
    if (coordinates) return Response.json({ coordinates });
    if (redirectCount === MAX_REDIRECTS) break;
    if (!isSafeGoogleMapsUrl(currentUrl)) {
      return Response.json({ error: 'Tautan Maps mengarah ke alamat yang tidak diizinkan.' }, { status: 400 });
    }

    let response;
    try {
      response = await fetch(currentUrl, {
        redirect: 'manual',
        cache: 'no-store',
        signal: AbortSignal.timeout(8000),
        headers: { 'user-agent': 'Mozilla/5.0 (compatible; SIMAK-RT16/1.0)' },
      });
    } catch (error) {
      console.error('Gagal membuka tautan pendek Google Maps:', error);
      return Response.json({ error: 'Tautan Google Maps tidak dapat dibuka. Periksa tautan dan koneksi internet.' }, { status: 502 });
    }

    if (response.status >= 400) {
      await response.body?.cancel();
      return Response.json({
        error: response.status === 404
          ? 'Tautan Google Maps sudah tidak tersedia.'
          : 'Google Maps menolak akses ke tautan ini. Pastikan tautan dapat dibuka publik.',
      }, { status: response.status === 404 ? 404 : 502 });
    }

    if (response.status < 300) {
      await response.body?.cancel();
      return Response.json({
        error: 'Tautan ini tidak menyertakan koordinat yang dapat dibaca. Gunakan tautan panjang Google Maps yang memuat koordinat pin atau pusat peta.',
      }, { status: 422 });
    }

    const location = response.headers.get('location');
    await response.body?.cancel();
    if (!location) {
      return Response.json({ error: 'Google Maps tidak memberikan alamat tujuan tautan.' }, { status: 502 });
    }

    try {
      currentUrl = new URL(location, currentUrl);
    } catch {
      return Response.json({ error: 'Google Maps memberikan alamat tujuan yang tidak valid.' }, { status: 502 });
    }

    if (currentUrl.protocol === 'http:') currentUrl.protocol = 'https:';
    if (!isSafeGoogleMapsUrl(currentUrl)) {
      return Response.json({ error: 'Tautan Maps mengarah ke alamat yang tidak diizinkan.' }, { status: 400 });
    }
  }

  return Response.json({ error: 'Tautan Google Maps memiliki terlalu banyak pengalihan.' }, { status: 502 });
}
