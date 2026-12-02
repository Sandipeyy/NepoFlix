function plainText(value) {
  if (Array.isArray(value)) return value.map(plainText).filter(Boolean).join(', ');
  if (typeof value !== 'string') return '';
  return value.replace(/<[^>]*>/g, ' ').replace(/&nbsp;/gi, ' ').replace(/&amp;/gi, '&')
    .replace(/\s+/g, ' ').trim().slice(0, 5000);
}

export default {
  async getMeta({ link, providerContext }) {
    const match = String(link || '').match(/archive\.org\/(?:details|download)\/([^/?#]+)/i);
    const identifier = match?.[1] ? decodeURIComponent(match[1]) : '';
    if (!/^[a-zA-Z0-9._-]{1,200}$/.test(identifier)) {
      throw new Error('This is not a valid Internet Archive item.');
    }

    const response = await providerContext.axios.get(
      `https://archive.org/metadata/${encodeURIComponent(identifier)}`
    );
    const metadata = response?.data?.metadata;
    if (!metadata) throw new Error('Internet Archive item metadata was not found.');

    return {
      id: identifier,
      title: plainText(metadata.title) || identifier,
      synopsis: plainText(metadata.description) || 'No description supplied by the uploader.',
      image: `https://archive.org/services/img/${encodeURIComponent(identifier)}`,
      type: 'movie',
      year: String(metadata.year || metadata.date || ''),
      creator: plainText(metadata.creator),
      licenseUrl: typeof metadata.licenseurl === 'string' ? metadata.licenseurl : '',
      sourceUrl: `https://archive.org/details/${encodeURIComponent(identifier)}`,
      rightsNotice: 'Rights information is supplied by the uploader and is not independently verified by Internet Archive. Check the item page and licence before reuse.',
    };
  },
};
