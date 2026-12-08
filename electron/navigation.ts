export function addressToUrl(input: string): string {
  const text = input.trim();
  if (!text || text.length > 8192) throw new Error('Saisissez une adresse ou une recherche.');
  const looksLikeAddress = /^https?:\/\//i.test(text) ||
    /^(localhost|(?:[a-z0-9-]+\.)+[a-z]{2,}|(?:\d{1,3}\.){3}\d{1,3})(:\d+)?(?:[/?#]|$)/i.test(text);
  if (!looksLikeAddress && /^[a-z][a-z0-9+.-]*:/i.test(text)) {
    throw new Error('Seules les adresses HTTP et HTTPS sont acceptées.');
  }
  if (!looksLikeAddress) return `https://www.google.com/search?q=${encodeURIComponent(text)}`;
  let url: URL;
  try {
    url = new URL(/^https?:\/\//i.test(text) ? text : `https://${text}`);
  } catch {
    throw new Error('Cette adresse ne semble pas valide.');
  }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
    throw new Error('Cette adresse ne peut pas être ouverte.');
  }
  return url.href;
}

export function isWebUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return ['http:', 'https:'].includes(url.protocol);
  } catch {
    return false;
  }
}
