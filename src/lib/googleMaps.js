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
  const mapCenter = url.href.match(/@(-?\d{1,2}(?:\.\d+)?),\s*(-?\d{1,3}(?:\.\d+)?)/);
  const candidates = [
    {
      value: googleCoordinates ? `${googleCoordinates[1]},${googleCoordinates[2]}` : null,
      source: 'pin',
    },
    { value: url.searchParams.get('q'), source: 'pin' },
    { value: url.searchParams.get('query'), source: 'pin' },
    {
      value: url.searchParams.get('mlat') && url.searchParams.get('mlon')
        ? `${url.searchParams.get('mlat')},${url.searchParams.get('mlon')}`
        : null,
      source: 'pin',
    },
    {
      value: mapCenter ? `${mapCenter[1]},${mapCenter[2]}` : url.searchParams.get('center'),
      source: 'map-center',
    },
  ];

  for (const candidate of candidates) {
    const match = candidate.value?.match(/(-?\d{1,2}(?:\.\d+)?)\s*,\s*(-?\d{1,3}(?:\.\d+)?)/);
    if (!match) continue;

    const latitude = Number(match[1]);
    const longitude = Number(match[2]);
    if (Math.abs(latitude) <= 90 && Math.abs(longitude) <= 180) {
      return { latitude, longitude, source: candidate.source };
    }
  }

  return null;
};

export const getOpenStreetMapTileGrid = (latitude, longitude, zoom = 17) => {
  const tileCount = 2 ** zoom;
  const clampedLatitude = Math.max(-85.05112878, Math.min(85.05112878, latitude));
  const latitudeRadians = (clampedLatitude * Math.PI) / 180;
  const mapX = ((longitude + 180) / 360) * tileCount;
  const mapY = ((1 - Math.asinh(Math.tan(latitudeRadians)) / Math.PI) / 2) * tileCount;
  const tileX = Math.floor(mapX);
  const tileY = Math.floor(mapY);
  const tiles = [];

  for (let offsetY = -1; offsetY <= 1; offsetY += 1) {
    const y = tileY + offsetY;
    if (y < 0 || y >= tileCount) continue;

    for (let offsetX = -1; offsetX <= 1; offsetX += 1) {
      const x = ((tileX + offsetX) % tileCount + tileCount) % tileCount;
      tiles.push({
        url: `https://tile.openstreetmap.org/${zoom}/${x}/${y}.png`,
        offsetX,
        offsetY,
      });
    }
  }

  return {
    tiles,
    pixelX: (mapX - tileX) * 256,
    pixelY: (mapY - tileY) * 256,
  };
};
