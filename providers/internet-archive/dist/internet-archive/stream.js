function isPublicDomainMark(url) {
  const value = String(url || '').toLowerCase();
  return value.includes('creativecommons.org/publicdomain/mark/') ||
    value.includes('creativecommons.org/publicdomain/zero/') ||
    value.includes('creativecommons.org/licenses/publicdomain/');
}

export default {
  async getStream({ link, providerContext }) {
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

    if (!isPublicDomainMark(metadata.licenseurl)) {
      throw new Error('Playback is limited to items marked Public Domain or CC0 by their uploader. Check the item rights before use.');
    }

    const files = Array.isArray(response.data.files) ? response.data.files : [];
    const candidates = files.filter(file =>
      file && typeof file.name === 'string' &&
      file.name.toLowerCase().endsWith('.mp4') &&
      !file.name.toLowerCase().endsWith('_thumb.mp4')
    );
    candidates.sort((a, b) => {
      const aDerived = a.source === 'original' ? 1 : 0;
      const bDerived = b.source === 'original' ? 1 : 0;
      if (aDerived !== bDerived) return aDerived - bDerived;
      const aH264 = /h\.264/i.test(a.format || '') ? 0 : 1;
      const bH264 = /h\.264/i.test(b.format || '') ? 0 : 1;
      return aH264 - bH264;
    });

    const file = candidates[0];
    if (!file) throw new Error('No MP4 playback file is available for this item.');

    return [{
      server: 'Internet Archive',
      link: `https://archive.org/download/${encodeURIComponent(identifier)}/${encodeURIComponent(file.name)}`,
      type: 'video/mp4',
      quality: /h\.264/i.test(file.format || '') ? 'H.264 MP4' : 'MP4',
      sourceUrl: `https://archive.org/details/${encodeURIComponent(identifier)}`,
      licenseUrl: metadata.licenseurl,
    }];
  },
};
