const SHORT_LINK_HOSTS = new Set(['maps.app.goo.gl', 'goo.gl']);
const GOOGLE_MAPS_HOSTS = new Set(['google.com', 'www.google.com', 'google.co.id', 'www.google.co.id']);

export const isGoogleMapsUrl = (url) => {
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return false;

  const hostname = url.hostname.toLowerCase();
  if (SHORT_LINK_HOSTS.has(hostname) || hostname === 'maps.google.com') return true;
  return GOOGLE_MAPS_HOSTS.has(hostname) && /^\/maps(?:\/|$)/.test(url.pathname);
};

export const getMapCoordinates = (url) => {
  const googleCoordinates = url.href.match(/!3d(-?\d+(?:\.\d+)?)!4d(-?\d+(?:\.\d+)?)/);
  const candidates = [
    googleCoordinates ? `${googleCoordinates[1]},${googleCoordinates[2]}` : null,
    url.searchParams.get('q'),
    url.searchParams.get('query'),
    url.searchParams.get('mlat') && url.searchParams.get('mlon')
      ? `${url.searchParams.get('mlat')},${url.searchParams.get('mlon')}`
      : null,
  ];

  for (const candidate of candidates) {
    const match = candidate?.match(/(-?\d{1,2}(?:\.\d+)?)\s*,\s*(-?\d{1,3}(?:\.\d+)?)/);
    if (!match) continue;

    const latitude = Number(match[1]);
    const longitude = Number(match[2]);
    if (Math.abs(latitude) <= 90 && Math.abs(longitude) <= 180) {
      return { latitude, longitude };
    }
  }

  return null;
};
