import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Header from '../components/Header.jsx';
import Footer from '../components/Footer.jsx';
import {
  AlertCircle,
  Check,
  Download,
  ExternalLink,
  LoaderCircle,
  Plus,
  Puzzle,
  RefreshCw,
  ShieldCheck,
  Trash2,
  Unplug,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import { providerManager } from '../providers/index.js';

const buttonClass = 'inline-flex items-center justify-center gap-2 rounded-lg px-3 py-2 text-sm font-medium transition disabled:cursor-not-allowed disabled:opacity-50';
const secondaryButton = `${buttonClass} border border-white/10 bg-white/[0.06] text-zinc-200 hover:bg-white/10`;
const primaryButton = `${buttonClass} bg-white text-zinc-950 hover:bg-zinc-200`;

function providerKey(provider) {
  return `${provider.source.author}::${provider.value}`;
}

function formatDate(value) {
  if (!value) return 'Not checked yet';
  return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(value);
}

const Extensions = () => {
  const [sources, setSources] = useState([]);
  const [installed, setInstalled] = useState([]);
  const [catalogs, setCatalogs] = useState({});
  const [repositoryUrl, setRepositoryUrl] = useState('');
  const [loading, setLoading] = useState(true);
  const [adding, setAdding] = useState(false);
  const [busy, setBusy] = useState({});
  const [expanded, setExpanded] = useState({});
  const [permissionDrafts, setPermissionDrafts] = useState({});
  const [errors, setErrors] = useState({});

  const syncLocalState = useCallback(() => {
    setSources(providerManager.listSources());
    setInstalled(providerManager.listInstalled());
  }, []);

  const refreshSource = useCallback(async (author, quiet = false) => {
    try {
      const providers = await providerManager.refreshSource(author);
      setCatalogs(current => ({ ...current, [author]: providers }));
      syncLocalState();
      return providers;
    } catch (error) {
      if (!quiet) toast.error(error.message || 'Could not refresh this repository.');
      throw error;
    }
  }, [syncLocalState]);

  useEffect(() => {
    let active = true;
    const load = async () => {
      setLoading(true);
      const savedSources = providerManager.listSources();
      if (active) {
        setSources(savedSources);
        setInstalled(providerManager.listInstalled());
      }
      const results = await Promise.allSettled(
        savedSources.map(source => providerManager.refreshSource(source.author))
      );
      if (!active) return;
      const nextCatalogs = {};
      results.forEach((result, index) => {
        if (result.status === 'fulfilled') {
          nextCatalogs[savedSources[index].author] = result.value;
        } else {
          nextCatalogs[savedSources[index].author] = [];
        }
      });
      setCatalogs(nextCatalogs);
      syncLocalState();
      setLoading(false);
    };
    load();
    return () => { active = false; };
  }, [syncLocalState]);

  const availableProviders = useMemo(() => {
    return sources.flatMap(source => (catalogs[source.author] || []).map(provider => ({
      ...provider,
      source: { author: source.author, url: source.url },
    })));
  }, [sources, catalogs]);

  const installedKeys = useMemo(
    () => new Set(installed.map(providerKey)),
    [installed]
  );

  const runProviderAction = async (key, action) => {
    setBusy(current => ({ ...current, [key]: true }));
    setErrors(current => ({ ...current, [key]: '' }));
    try {
      await action();
      syncLocalState();
    } catch (error) {
      const message = error.message || 'The operation could not be completed.';
      setErrors(current => ({ ...current, [key]: message }));
      toast.error(message);
    } finally {
      setBusy(current => ({ ...current, [key]: false }));
    }
  };

  const addRepository = async event => {
    event.preventDefault();
    if (!repositoryUrl.trim()) return;
    setAdding(true);
    try {
      const result = await providerManager.addSource(repositoryUrl.trim());
      setRepositoryUrl('');
      setCatalogs(current => ({ ...current, [result.source.author]: result.providers }));
      syncLocalState();
      toast.success(`Added ${result.source.author}`);
    } catch (error) {
      toast.error(error.message || 'Could not add this repository.');
    } finally {
      setAdding(false);
    }
  };

  const togglePermission = (provider, host, checked) => {
    const key = providerKey(provider);
    const current = permissionDrafts[key] ?? provider.approvedHosts ?? [];
    const next = checked ? [...current, host] : current.filter(item => item !== host);
    setPermissionDrafts(state => ({ ...state, [key]: next }));
  };

  const savePermissions = provider => {
    const key = providerKey(provider);
    const selected = permissionDrafts[key] ?? provider.approvedHosts ?? [];
    try {
      providerManager.approveHostPermissions(provider.source.author, provider.value, selected);
      setPermissionDrafts(state => ({ ...state, [key]: selected }));
      syncLocalState();
      toast.success('Network permissions saved.');
    } catch (error) {
      toast.error(error.message || 'Could not save permissions.');
    }
  };

  const removeRepository = async source => {
    const confirmed = window.confirm(
      `Remove ${source.author}? This also uninstalls every provider from this repository.`
    );
    if (!confirmed) return;
    setBusy(current => ({ ...current, [source.author]: true }));
    try {
      await providerManager.removeSource(source.author);
      setCatalogs(current => {
        const next = { ...current };
        delete next[source.author];
        return next;
      });
      syncLocalState();
      toast.success('Repository removed.');
    } catch (error) {
      toast.error(error.message || 'Could not remove repository.');
    } finally {
      setBusy(current => ({ ...current, [source.author]: false }));
    }
  };

  const installedProviders = installed;
  const installedCount = installedProviders.length;
  const enabledCount = installedProviders.filter(provider => provider.enabled).length;

  return (
    <div className="min-h-screen bg-[#090a0a] pb-12 text-white md:pb-0">
      <Header />
      <main className="mx-auto max-w-6xl px-5 pb-12 pt-10 md:px-8 md:pt-28">
        <div className="mb-8 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <div className="mb-3 flex items-center gap-2 text-sm text-zinc-400">
              <Puzzle className="h-4 w-4" />
              NepoFlix extensions
            </div>
            <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">Extensions</h1>
            <p className="mt-2 max-w-2xl text-sm leading-6 text-zinc-400">
              Add provider repositories and manage the extensions that supply catalogue and playback data.
              NepoFlix's existing browsing and player interface stays unchanged.
            </p>
          </div>
          <div className="flex gap-3 text-sm">
            <div className="rounded-xl border border-white/10 bg-white/[0.04] px-4 py-3">
              <div className="text-xl font-semibold">{installedCount}</div>
              <div className="text-xs text-zinc-500">Installed</div>
            </div>
            <div className="rounded-xl border border-white/10 bg-white/[0.04] px-4 py-3">
              <div className="text-xl font-semibold">{enabledCount}</div>
              <div className="text-xs text-zinc-500">Enabled</div>
            </div>
          </div>
        </div>

        <section className="mb-10 rounded-2xl border border-white/10 bg-[#111313] p-5 sm:p-6">
          <div className="mb-4 flex items-center gap-3">
            <div className="rounded-xl bg-white/10 p-2.5"><Plus className="h-5 w-5" /></div>
            <div>
              <h2 className="font-semibold">Add repository</h2>
              <p className="mt-1 text-sm text-zinc-500">Use a supported GitHub repository or HTTPS manifest URL.</p>
            </div>
          </div>
          <form onSubmit={addRepository} className="flex flex-col gap-3 sm:flex-row">
            <input
              value={repositoryUrl}
              onChange={event => setRepositoryUrl(event.target.value)}
              type="url"
              inputMode="url"
              autoComplete="url"
              placeholder="https://github.com/owner/provider-repository"
              className="min-w-0 flex-1 rounded-lg border border-white/10 bg-black/30 px-4 py-3 text-sm text-white outline-none transition placeholder:text-zinc-600 focus:border-white/30"
              aria-label="Provider repository URL"
            />
            <button type="submit" disabled={adding || !repositoryUrl.trim()} className={primaryButton}>
              {adding ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}
              Add repository
            </button>
          </form>
          <p className="mt-3 text-xs leading-5 text-zinc-500">
            Only add repositories you trust. Provider code is third-party software and may request access to external hosts.
          </p>
        </section>

        <section className="mb-10">
          <div className="mb-4 flex items-center justify-between">
            <div>
              <h2 className="text-xl font-semibold">Installed providers</h2>
              <p className="mt-1 text-sm text-zinc-500">Control which providers are available to NepoFlix.</p>
            </div>
          </div>
          {installedProviders.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-white/10 px-5 py-10 text-center">
              <Puzzle className="mx-auto mb-3 h-7 w-7 text-zinc-600" />
              <p className="font-medium text-zinc-300">No providers installed</p>
              <p className="mt-1 text-sm text-zinc-500">Add a repository, then install a provider from its catalogue.</p>
            </div>
          ) : (
            <div className="grid gap-3">
              {installedProviders.map(provider => {
                const key = providerKey(provider);
                const draft = permissionDrafts[key] ?? provider.approvedHosts ?? [];
                const isExpanded = expanded[key] === true;
                const isBusy = busy[key] === true;
                return (
                  <article key={key} className="rounded-2xl border border-white/10 bg-[#111313] p-4 sm:p-5">
                    <div className="flex flex-col gap-4 sm:flex-row sm:items-center">
                      <div className="flex min-w-0 flex-1 items-center gap-3">
                        {provider.icon ? (
                          <img src={provider.icon} alt="" loading="lazy" className="h-11 w-11 rounded-xl bg-white/5 object-cover" />
                        ) : (
                          <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-white/10"><Puzzle className="h-5 w-5 text-zinc-300" /></div>
                        )}
                        <div className="min-w-0">
                          <h3 className="truncate font-medium">{provider.display_name}</h3>
                          <p className="mt-1 truncate text-xs text-zinc-500">{provider.source.author} · v{provider.version}</p>
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className={`rounded-full px-2.5 py-1 text-xs ${provider.enabled ? 'bg-emerald-400/10 text-emerald-300' : 'bg-zinc-700/40 text-zinc-400'}`}>
                          {provider.enabled ? 'Enabled' : 'Disabled'}
                        </span>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => runProviderAction(key, async () => {
                            providerManager.setEnabled(provider.source.author, provider.value, !provider.enabled);
                          })}
                          className={secondaryButton}
                        >
                          <Unplug className="h-4 w-4" /> {provider.enabled ? 'Disable' : 'Enable'}
                        </button>
                        <button type="button" onClick={() => setExpanded(state => ({ ...state, [key]: !isExpanded }))} className={secondaryButton}>
                          <ShieldCheck className="h-4 w-4" /> Permissions
                        </button>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => runProviderAction(key, () => providerManager.removeProvider(provider.source.author, provider.value))}
                          className={`${secondaryButton} text-red-300 hover:border-red-400/20 hover:bg-red-400/10`}
                        >
                          <Trash2 className="h-4 w-4" /> Remove
                        </button>
                      </div>
                    </div>
                    {provider.updateAvailable && (
                      <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-blue-400/15 bg-blue-400/[0.06] p-3">
                        <p className="text-sm text-blue-100">Version {provider.availableVersion} is available.</p>
                        <button type="button" disabled={isBusy} onClick={() => runProviderAction(key, () => providerManager.updateProvider(provider.source.author, provider.value))} className={secondaryButton}>
                          <Download className="h-4 w-4" /> Update
                        </button>
                      </div>
                    )}
                    {isExpanded && (
                      <div className="mt-4 border-t border-white/10 pt-4">
                        <div className="mb-3">
                          <h4 className="text-sm font-medium">Network permissions</h4>
                          <p className="mt-1 text-xs leading-5 text-zinc-500">Choose which hosts this provider may request. Unchecked hosts remain blocked.</p>
                        </div>
                        {(provider.permissions?.hosts || []).length === 0 ? (
                          <p className="text-sm text-zinc-500">This provider declares no network hosts.</p>
                        ) : (
                          <div className="grid gap-2 sm:grid-cols-2">
                            {provider.permissions.hosts.map(host => (
                              <label key={host} className="flex cursor-pointer items-center gap-3 rounded-lg border border-white/5 bg-black/20 px-3 py-2.5 text-sm text-zinc-300">
                                <input
                                  type="checkbox"
                                  checked={draft.includes(host)}
                                  onChange={event => togglePermission(provider, host, event.target.checked)}
                                  className="h-4 w-4 accent-white"
                                />
                                <span className="break-all">{host}</span>
                              </label>
                            ))}
                          </div>
                        )}
                        <button type="button" onClick={() => savePermissions(provider)} className={`${primaryButton} mt-4`}>
                          <Check className="h-4 w-4" /> Save permissions
                        </button>
                      </div>
                    )}
                    {errors[key] && <p className="mt-3 flex items-center gap-2 text-sm text-red-300"><AlertCircle className="h-4 w-4" />{errors[key]}</p>}
                  </article>
                );
              })}
            </div>
          )}
        </section>

        <section className="mb-10">
          <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
            <div>
              <h2 className="text-xl font-semibold">Provider catalogue</h2>
              <p className="mt-1 text-sm text-zinc-500">Browse extensions published by your added repositories.</p>
            </div>
            <button
              type="button"
              disabled={loading || sources.length === 0}
              onClick={async () => {
                setLoading(true);
                await Promise.allSettled(sources.map(source => refreshSource(source.author, true)));
                setLoading(false);
              }}
              className={secondaryButton}
            >
              {loading ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
              Refresh all
            </button>
          </div>
          {sources.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-white/10 px-5 py-8 text-center text-sm text-zinc-500">
              Your repository list is empty.
            </div>
          ) : (
            <div className="mb-5 space-y-3">
              {sources.map(source => (
                <div key={source.author} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-white/10 bg-white/[0.03] px-4 py-3">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium">{source.author}</p>
                    <a href={source.url} target="_blank" rel="noreferrer" className="mt-1 inline-flex max-w-full items-center gap-1 truncate text-xs text-zinc-500 hover:text-zinc-300">
                      <span className="truncate">{source.url}</span><ExternalLink className="h-3 w-3 shrink-0" />
                    </a>
                    <p className="mt-1 text-[11px] text-zinc-600">Last checked: {formatDate(source.checkedAt)}</p>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="text-xs text-zinc-500">{source.providerCount ?? 0} providers</span>
                    <button type="button" disabled={busy[source.author]} onClick={() => runProviderAction(source.author, () => refreshSource(source.author, true))} className={secondaryButton} aria-label={`Refresh ${source.author}`}>
                      <RefreshCw className="h-4 w-4" />
                    </button>
                    <button type="button" disabled={busy[source.author]} onClick={() => removeRepository(source)} className={`${secondaryButton} text-red-300`} aria-label={`Remove ${source.author}`}>
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
          {loading ? (
            <div className="flex items-center justify-center gap-2 py-10 text-sm text-zinc-500"><LoaderCircle className="h-4 w-4 animate-spin" />Loading provider catalogues…</div>
          ) : availableProviders.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-white/10 px-5 py-8 text-center text-sm text-zinc-500">
              No provider entries were found. Check that your repository contains a valid manifest.json.
            </div>
          ) : (
            <div className="grid gap-3 md:grid-cols-2">
              {availableProviders.map(provider => {
                const key = providerKey(provider);
                const isInstalled = installedKeys.has(key);
                const isBusy = busy[key] === true;
                return (
                  <article key={key} className="rounded-2xl border border-white/10 bg-[#111313] p-4">
                    <div className="flex items-start gap-3">
                      {provider.icon ? (
                        <img src={provider.icon} alt="" loading="lazy" className="h-10 w-10 rounded-lg bg-white/5 object-cover" />
                      ) : (
                        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-white/10"><Puzzle className="h-5 w-5 text-zinc-300" /></div>
                      )}
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <h3 className="truncate text-sm font-medium">{provider.display_name}</h3>
                          {provider.disabled && <span className="rounded bg-red-400/10 px-2 py-0.5 text-[10px] text-red-300">Publisher disabled</span>}
                        </div>
                        <p className="mt-1 text-xs text-zinc-500">{provider.source.author} · v{provider.version}</p>
                        <p className="mt-2 text-xs text-zinc-500">{provider.permissions?.hosts?.length || 0} declared network hosts</p>
                      </div>
                    </div>
                    <div className="mt-4 flex items-center justify-between gap-3">
                      <span className="text-xs text-zinc-500">{isInstalled ? 'Already installed' : provider.type}</span>
                      <button
                        type="button"
                        disabled={isInstalled || provider.disabled || isBusy}
                        onClick={() => runProviderAction(key, () => providerManager.installProvider(provider.source.author, provider.value))}
                        className={isInstalled ? secondaryButton : primaryButton}
                      >
                        {isBusy ? <LoaderCircle className="h-4 w-4 animate-spin" /> : isInstalled ? <Check className="h-4 w-4" /> : <Download className="h-4 w-4" />}
                        {isInstalled ? 'Installed' : 'Install'}
                      </button>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </section>

        <div className="flex items-start gap-3 rounded-xl border border-amber-300/10 bg-amber-300/[0.04] p-4 text-xs leading-5 text-zinc-400">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-200" />
          <p>Only install providers from sources you trust. Installation downloads code but does not guarantee a provider is compatible, safe, ad-free, or authorized to distribute its listed content. Provider playback integration is a separate milestone.</p>
        </div>
      </main>
      <Footer />
    </div>
  );
};

export default Extensions;
