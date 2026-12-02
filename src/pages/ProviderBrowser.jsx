import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Film, Layers, LoaderCircle, Play, Search, X } from 'lucide-react';
import { toast } from 'sonner';
import Header from '../components/Header.jsx';
import Footer from '../components/Footer.jsx';
import VideoPlayer from '../components/player/main.jsx';
import { providerManager, providerRuntime } from '../providers/index.js';

const text = (value, fallback = '') => typeof value === 'string' ? value : fallback;
const titleOf = item => text(item?.title || item?.name || item?.original_title || item?.original_name, 'Untitled');
const imageOf = item => text(item?.image || item?.poster || item?.posterUrl || item?.thumbnail || item?.cover, '');
const linkOf = item => text(item?.link || item?.url || item?.href, '');
const keyOf = provider => provider?.source?.author && provider?.value ? `${provider.source.author}::${provider.value}` : '';

function normalizePost(post, index) {
  if (!post || typeof post !== 'object') return null;
  const link = linkOf(post);
  if (!link) return null;
  return {
    ...post,
    link,
    title: titleOf(post),
    image: imageOf(post),
    synopsis: text(post.synopsis || post.description || post.overview, ''),
    id: text(post.id, link || String(index)),
  };
}

function normalizeStream(stream) {
  if (typeof stream === 'string') return { link: stream, server: 'Provider' };
  if (!stream || typeof stream !== 'object') return null;
  const link = text(stream.link || stream.url || stream.file, '');
  return link ? { ...stream, link, server: text(stream.server || stream.name, 'Provider') } : null;
}

const ProviderBrowser = () => {
  const [providers, setProviders] = useState([]);
  const [activeKey, setActiveKey] = useState('');
  const [catalog, setCatalog] = useState([]);
  const [posts, setPosts] = useState([]);
  const [selectedPost, setSelectedPost] = useState(null);
  const [details, setDetails] = useState(null);
  const [streams, setStreams] = useState([]);
  const [episodeGroups, setEpisodeGroups] = useState([]);
  const [episodes, setEpisodes] = useState([]);
  const [selectedEpisode, setSelectedEpisode] = useState(null);
  const [loadingEpisodes, setLoadingEpisodes] = useState(false);
  const [activeStream, setActiveStream] = useState(null);
  const [availableSubtitles, setAvailableSubtitles] = useState([]);
  const [selectedSubtitle, setSelectedSubtitle] = useState(null);
  const [subtitlesEnabled, setSubtitlesEnabled] = useState(false);
  const [showCaptionsPopup, setShowCaptionsPopup] = useState(false);
  const [search, setSearch] = useState('');
  const [loadingCatalog, setLoadingCatalog] = useState(false);
  const [loadingPosts, setLoadingPosts] = useState(false);
  const [loadingDetails, setLoadingDetails] = useState(false);
  const [loadingStreams, setLoadingStreams] = useState(false);
  const [error, setError] = useState('');

  const activeProvider = useMemo(() => providers.find(item => keyOf(item) === activeKey) || null, [providers, activeKey]);

  const refreshInstalled = useCallback(() => {
    const list = providerManager.listInstalled().filter(item => item.enabled);
    setProviders(list);
    setActiveKey(current => list.some(item => keyOf(item) === current) ? current : keyOf(list[0] || {}));
  }, []);

  useEffect(() => { refreshInstalled(); }, [refreshInstalled]);

  const loadCatalog = useCallback(async provider => {
    if (!provider) return;
    setLoadingCatalog(true);
    setError('');
    setCatalog([]);
    setPosts([]);
    setSelectedPost(null);
    setDetails(null);
    try {
      const result = await providerRuntime.getCatalog(provider.source.author, provider.value);
      const entries = [...(result.catalog || []), ...(result.genres || [])];
      setCatalog(entries.filter(item => item && typeof item === 'object' && typeof item.filter === 'string'));
      if (entries.length === 0) setError('This provider has no usable catalog entries.');
    } catch (err) {
      setError(err.message || 'Could not load this provider catalog.');
    } finally {
      setLoadingCatalog(false);
    }
  }, []);

  useEffect(() => { if (activeProvider) loadCatalog(activeProvider); }, [activeProvider, loadCatalog]);

  const loadPosts = async (entry, query = '') => {
    if (!activeProvider) return;
    setLoadingPosts(true);
    setError('');
    setPosts([]);
    setSelectedPost(null);
    setDetails(null);
    try {
      const args = { filter: entry?.filter || '', page: 1, providerValue: activeProvider.value };
      const result = query.trim()
        ? await providerRuntime.getSearchPosts(activeProvider.source.author, activeProvider.value, { searchQuery: query.trim(), page: 1, providerValue: activeProvider.value })
        : await providerRuntime.getPosts(activeProvider.source.author, activeProvider.value, args);
      if (!Array.isArray(result)) throw new Error('Provider returned an invalid post list.');
      setPosts(result.map(normalizePost).filter(Boolean));
      if (!result.length) setError('No titles were returned for this category.');
    } catch (err) {
      setError(err.message || 'Could not load titles from this provider.');
    } finally {
      setLoadingPosts(false);
    }
  };

  const openPost = async post => {
    setSelectedPost(post);
    setDetails(null);
    setStreams([]);
    setEpisodeGroups([]);
    setEpisodes([]);
    setSelectedEpisode(null);
    setActiveStream(null);
    setLoadingDetails(true);
    setError('');
    try {
      const result = await providerRuntime.getMeta(activeProvider.source.author, activeProvider.value, { link: post.link });
      if (!result || typeof result !== 'object') throw new Error('Provider returned invalid title details.');
      setDetails(result);
      const groups = Array.isArray(result.linkList) ? result.linkList.filter(group => typeof group?.episodesLink === 'string' && group.episodesLink) : [];
      setEpisodeGroups(groups);
    } catch (err) {
      setError(err.message || 'Could not load title details.');
    } finally {
      setLoadingDetails(false);
    }
  };

  const loadEpisodes = async group => {
    if (!activeProvider || !group?.episodesLink) return;
    setLoadingEpisodes(true);
    setEpisodes([]);
    setSelectedEpisode(null);
    setStreams([]);
    setError('');
    try {
      const result = await providerRuntime.getEpisodes(activeProvider.source.author, activeProvider.value, { url: group.episodesLink });
      const list = Array.isArray(result) ? result : Array.isArray(result?.episodes) ? result.episodes : [];
      const normalized = list.map((episode, index) => {
        if (typeof episode === 'string') return { title: `Episode ${index + 1}`, link: episode };
        if (!episode || typeof episode !== 'object') return null;
        const link = linkOf(episode);
        return link ? { ...episode, link, title: titleOf(episode) === 'Untitled' ? `Episode ${index + 1}` : titleOf(episode) } : null;
      }).filter(Boolean);
      setEpisodes(normalized);
      if (!normalized.length) setError('This provider did not return any episodes for this season.');
    } catch (err) {
      setError(err.message || 'Could not load episodes. This provider may not implement episode support.');
    } finally {
      setLoadingEpisodes(false);
    }
  };

  const loadStreams = async (link, mediaType = 'movie') => {
    if (!link || !activeProvider) return;
    setLoadingStreams(true);
    setError('');
    try {
      const result = await providerRuntime.getStream(activeProvider.source.author, activeProvider.value, { link, type: mediaType });
      const streamList = Array.isArray(result) ? result : Array.isArray(result?.streams) ? result.streams : result ? [result] : [];
      const normalized = streamList.map(normalizeStream).filter(Boolean);
      setStreams(normalized);
      if (!normalized.length) setError('This provider did not return a playable stream.');
    } catch (err) {
      setError(err.message || 'Could not resolve a stream.');
    } finally {
      setLoadingStreams(false);
    }
  };

  const handlePlay = stream => {
    const url = stream.link;
    const subtitleList = Array.isArray(stream.subtitles) ? stream.subtitles : Array.isArray(stream.tracks) ? stream.tracks.filter(track => track.kind === 'captions' || track.kind === 'subtitles') : [];
    const normalizedSubtitles = subtitleList.map((subtitle, index) => {
      if (!subtitle || typeof subtitle !== 'object') return null;
      const subtitleUrl = text(subtitle.url || subtitle.file || subtitle.link, '');
      if (!/^https:\/\//i.test(subtitleUrl)) return null;
      return {
        id: text(subtitle.id, `${index}-${subtitleUrl}`),
        url: subtitleUrl,
        language: text(subtitle.language || subtitle.lang, 'und'),
        display: text(subtitle.display || subtitle.label || subtitle.language || subtitle.lang, `Subtitle ${index + 1}`),
        format: text(subtitle.format || subtitle.type, subtitleUrl.split('?')[0].split('.').pop()?.toLowerCase() || 'vtt'),
        isHearingImpaired: Boolean(subtitle.isHearingImpaired || subtitle.hearingImpaired),
      };
    }).filter(Boolean);
    setAvailableSubtitles(normalizedSubtitles);
    setSelectedSubtitle(null);
    setSubtitlesEnabled(false);
    if (!/^https:\/\//i.test(url)) {
      toast.error('This stream uses an unsupported URL.');
      return;
    }
    if (/\.(m3u8|mp4|mpd|webm)(?:$|\?)/i.test(url) || /mpegurl|mp4|dash/i.test(stream.type || stream.mimeType || '')) {
      setActiveStream(stream);
      return;
    }
    window.open(url, '_blank', 'noopener,noreferrer');
    toast('Opened provider playback link in a new tab.');
  };

  const searchTitles = async event => {
    event.preventDefault();
    if (!search.trim()) return;
    await loadPosts(null, search);
  };

  const linkList = Array.isArray(details?.linkList) ? details.linkList : [];
  const directLinks = linkList.flatMap(group => Array.isArray(group?.directLinks) ? group.directLinks : []);
  const hasEpisodeGroups = episodeGroups.length > 0;

  return (
    <div className="min-h-screen bg-[#090a0a] pb-12 md:pb-0 text-white">
      <Header />
      <main className="mx-auto max-w-7xl px-4 pt-24 pb-12 md:px-8">
        <div className="mb-8 flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="mb-2 text-xs font-semibold uppercase tracking-[0.2em] text-zinc-500">NepoFlix sources</p>
            <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">Browse providers</h1>
            <p className="mt-2 max-w-xl text-sm text-zinc-400">Explore content from the extensions you've installed.</p>
          </div>
          <a href="/extensions" className="rounded-lg border border-white/10 px-4 py-2 text-sm text-zinc-300 hover:bg-white/5">Manage extensions</a>
        </div>

        {providers.length === 0 ? (
          <section className="rounded-2xl border border-white/10 bg-white/[0.03] p-8 text-center">
            <Layers className="mx-auto mb-3 h-8 w-8 text-zinc-500" />
            <h2 className="text-lg font-medium">No enabled providers</h2>
            <p className="mt-2 text-sm text-zinc-500">Install and enable a provider in Extensions to browse its catalog here.</p>
            <a href="/extensions" className="mt-5 inline-flex rounded-lg bg-white px-4 py-2 text-sm font-medium text-black">Open Extensions</a>
          </section>
        ) : (
          <>
            <div className="mb-6 flex gap-2 overflow-x-auto pb-2">
              {providers.map(provider => (
                <button key={keyOf(provider)} onClick={() => { setActiveKey(keyOf(provider)); setSearch(''); }} className={`shrink-0 rounded-xl border px-4 py-3 text-left transition ${activeKey === keyOf(provider) ? 'border-white/30 bg-white/10' : 'border-white/10 bg-white/[0.03] hover:bg-white/[0.07]'}`}>
                  <span className="block text-sm font-medium">{provider.display_name}</span>
                  <span className="mt-1 block text-xs text-zinc-500">{provider.source.author}</span>
                </button>
              ))}
            </div>

            {activeProvider && (
              <>
                <div className="mb-5 flex flex-col gap-3 sm:flex-row">
                  <form onSubmit={searchTitles} className="flex min-w-0 flex-1 gap-2">
                    <div className="flex flex-1 items-center gap-2 rounded-xl border border-white/10 bg-white/[0.04] px-3">
                      <Search className="h-4 w-4 text-zinc-500" />
                      <input value={search} onChange={event => setSearch(event.target.value)} placeholder="Search this provider" className="w-full bg-transparent py-3 text-sm outline-none placeholder:text-zinc-600" />
                    </div>
                    <button className="rounded-xl bg-white px-4 text-sm font-medium text-black">Search</button>
                  </form>
                  <button onClick={() => loadCatalog(activeProvider)} className="rounded-xl border border-white/10 px-4 py-3 text-sm text-zinc-300">Refresh catalog</button>
                </div>

                {loadingCatalog ? <div className="flex items-center gap-2 py-8 text-sm text-zinc-400"><LoaderCircle className="h-4 w-4 animate-spin" /> Loading catalog…</div> : (
                  <div className="mb-6 flex flex-wrap gap-2">
                    {catalog.map((entry, index) => (
                      <button key={`${entry.filter}-${index}`} onClick={() => loadPosts(entry)} className="rounded-full border border-white/10 bg-white/[0.04] px-4 py-2 text-sm text-zinc-300 hover:bg-white/10">{entry.title || entry.name || entry.filter}</button>
                    ))}
                  </div>
                )}

                {error && <div className="mb-5 rounded-xl border border-amber-400/20 bg-amber-400/[0.06] px-4 py-3 text-sm text-amber-100">{error}</div>}

                {loadingPosts ? <div className="flex items-center gap-2 py-8 text-sm text-zinc-400"><LoaderCircle className="h-4 w-4 animate-spin" /> Loading titles…</div> : (
                  <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
                    {posts.map(post => (
                      <button key={post.id} onClick={() => openPost(post)} className="group min-w-0 text-left">
                        <div className="relative aspect-[2/3] overflow-hidden rounded-xl bg-zinc-900">
                          {post.image ? <img src={post.image} alt="" loading="lazy" className="h-full w-full object-cover transition duration-300 group-hover:scale-[1.03]" /> : <div className="flex h-full items-center justify-center"><Film className="h-8 w-8 text-zinc-700" /></div>}
                        </div>
                        <p className="mt-2 line-clamp-2 text-sm font-medium text-zinc-200">{post.title}</p>
                        <p className="mt-1 text-xs text-zinc-500">{post.type || 'Provider title'}</p>
                      </button>
                    ))}
                  </div>
                )}
              </>
            )}
          </>
        )}
      </main>

      {selectedPost && (
        <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/85 p-4" role="dialog" aria-modal="true" aria-label="Provider title details">
          <div className="max-h-[90vh] w-full max-w-3xl overflow-y-auto rounded-2xl border border-white/10 bg-[#111313] p-5 sm:p-7">
            <div className="mb-5 flex items-start justify-between gap-4">
              <div><p className="text-xs uppercase tracking-widest text-zinc-500">{activeProvider?.display_name}</p><h2 className="mt-2 text-2xl font-semibold">{titleOf(details || selectedPost)}</h2></div>
              <button onClick={() => { setSelectedPost(null); setDetails(null); setStreams([]); }} className="rounded-full p-2 text-zinc-400 hover:bg-white/10" aria-label="Close details"><X className="h-5 w-5" /></button>
            </div>
            {loadingDetails ? <div className="flex items-center gap-2 py-8 text-sm text-zinc-400"><LoaderCircle className="h-4 w-4 animate-spin" /> Loading details…</div> : (
              <>
                {(details?.image || selectedPost.image) && <img src={details?.image || selectedPost.image} alt="" className="mb-5 max-h-64 w-full rounded-xl object-cover" />}
                <p className="whitespace-pre-line text-sm leading-6 text-zinc-300">{details?.synopsis || details?.description || selectedPost.synopsis || 'No description provided by this source.'}</p>
                {(details?.rightsNotice || details?.sourceUrl || details?.licenseUrl) && (
                  <div className="mt-4 rounded-xl border border-white/10 bg-white/[0.03] p-4">
                    {details.rightsNotice && <p className="text-xs leading-5 text-zinc-400">{details.rightsNotice}</p>}
                    <div className="mt-3 flex flex-wrap gap-4 text-xs">
                      {typeof details.sourceUrl === 'string' && /^https:\/\//i.test(details.sourceUrl) && (
                        <a href={details.sourceUrl} target="_blank" rel="noopener noreferrer" className="text-zinc-200 underline underline-offset-4 hover:text-white">View original source</a>
                      )}
                      {typeof details.licenseUrl === 'string' && /^https:\/\//i.test(details.licenseUrl) && (
                        <a href={details.licenseUrl} target="_blank" rel="noopener noreferrer" className="text-zinc-200 underline underline-offset-4 hover:text-white">View uploader licence</a>
                      )}
                    </div>
                  </div>
                )}
                <div className="mt-6 space-y-3">
                  {directLinks.map((item, index) => (
                    <div key={`${item.link}-${index}`} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-white/10 p-3">
                      <div><p className="text-sm font-medium">{item.title || `Link ${index + 1}`}</p><p className="text-xs text-zinc-500">{item.type || 'Media'}</p></div>
                      <button onClick={() => loadStreams(item.link, details?.type || selectedPost?.type || 'movie')} className="rounded-lg bg-white px-4 py-2 text-sm font-medium text-black">Get streams</button>
                    </div>
                  ))}
                  {!directLinks.length && !hasEpisodeGroups && (
                    <button onClick={() => loadStreams(selectedPost.link, details?.type || selectedPost?.type || 'movie')} className="rounded-lg bg-white px-4 py-2 text-sm font-medium text-black">Find streams</button>
                  )}
                  {hasEpisodeGroups && (
                    <section className="space-y-3 rounded-xl border border-white/10 p-4">
                      <h3 className="text-sm font-semibold text-zinc-200">Seasons and episodes</h3>
                      <div className="flex flex-wrap gap-2">
                        {episodeGroups.map((group, index) => (
                          <button key={`${group.episodesLink}-${index}`} onClick={() => loadEpisodes(group)} className="rounded-lg border border-white/10 bg-white/[0.04] px-3 py-2 text-sm text-zinc-300 hover:bg-white/10">{group.title || group.name || `Season ${index + 1}`}</button>
                        ))}
                      </div>
                      {loadingEpisodes && <p className="flex items-center gap-2 text-sm text-zinc-400"><LoaderCircle className="h-4 w-4 animate-spin" /> Loading episodes…</p>}
                      {episodes.length > 0 && <div className="grid gap-2 sm:grid-cols-2">
                        {episodes.map((episode, index) => (
                          <button key={`${episode.link}-${index}`} onClick={() => { setSelectedEpisode(episode); loadStreams(episode.link, 'tv'); }} className={`rounded-lg border px-3 py-3 text-left transition ${selectedEpisode?.link === episode.link ? 'border-white/30 bg-white/10' : 'border-white/10 bg-white/[0.03] hover:bg-white/[0.07]'}`}>
                            <span className="block text-sm font-medium text-zinc-200">{episode.title}</span>
                            {episode.description && <span className="mt-1 block line-clamp-2 text-xs text-zinc-500">{episode.description}</span>}
                          </button>
                        ))}
                      </div>}
                    </section>
                  )}
                </div>
                {loadingStreams && <p className="mt-4 flex items-center gap-2 text-sm text-zinc-400"><LoaderCircle className="h-4 w-4 animate-spin" /> Resolving streams…</p>}
                {streams.map((stream, index) => (
                  <div key={`${stream.link}-${index}`} className="mt-3 flex items-center justify-between gap-3 rounded-xl border border-white/10 p-3">
                    <div><p className="text-sm font-medium">{stream.server}</p><p className="text-xs text-zinc-500">{stream.quality || stream.type || 'Stream'}</p></div>
                    <button onClick={() => handlePlay(stream)} className="inline-flex items-center gap-2 rounded-lg bg-white px-4 py-2 text-sm font-medium text-black"><Play className="h-4 w-4" /> Play</button>
                  </div>
                ))}
              </>
            )}
          </div>
        </div>
      )}

      {activeStream && (
        <div className="fixed inset-0 z-[80] bg-black">
          <div className="absolute right-4 top-4 z-10"><button onClick={() => setActiveStream(null)} className="rounded-full bg-white/10 p-3 text-white"><X className="h-5 w-5" /></button></div>
          <div className="flex h-full items-center justify-center">
            <div className="w-full"><VideoPlayer videoUrl={activeStream.link} onError={message => toast.error(message || 'Playback failed')} availableSubtitles={availableSubtitles} selectedSubtitle={selectedSubtitle} subtitlesEnabled={subtitlesEnabled} showCaptionsPopup={showCaptionsPopup} setShowCaptionsPopup={setShowCaptionsPopup} onSelectSubtitle={subtitle => { setSelectedSubtitle(subtitle); setSubtitlesEnabled(Boolean(subtitle)); }} mediaId={selectedPost?.id || 'provider'} mediaType={details?.type === 'tv' || selectedPost?.type === 'tv' || selectedEpisode ? 'tv' : 'movie'} season={selectedEpisode?.season_number || 0} episode={selectedEpisode?.episode_number || 0} sourceIndex={0} /></div>
          </div>
        </div>
      )}
      <Footer />
    </div>
  );
};

export default ProviderBrowser;
