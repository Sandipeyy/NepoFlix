# NepoFlix provider system

NepoFlix uses a Vega-style provider repository manifest while keeping its application UI and provider runtime independently implemented.

## Repository layout

```
manifest.json
dist/
  provider-id/
    catalog.js
    posts.js
    meta.js
    stream.js
    episodes.js   # optional
    settings.js   # optional
```

Example manifest:

```json
[
  {
    "display_name": "Example provider",
    "value": "example",
    "version": "1.0",
    "icon": "",
    "type": "global",
    "disabled": false,
    "permissions": {
      "hosts": ["api.example.org", "*.media.example.org"]
    }
  }
]
```

The optional `path` property points to a provider folder other than `dist/{value}`. Paths must be relative and cannot traverse outside the repository.

## Provider module contract

Each module is an ES module. It must export a default object or named functions. The runtime calls the requested method with the supplied arguments followed by the host API.

```js
export default {
  async search(query, api) {
    const response = await api.request('https://api.example.org/search?q=' + encodeURIComponent(query));
    return JSON.parse(response.text);
  }
};
```

The module names are `catalog`, `posts`, `meta`, `stream`, `episodes` and `settings`. The first four are required for installation; the last two are optional.

## Sandbox and host API

Provider modules execute in a fresh opaque-origin iframe with scripts enabled but network connections, nested frames, workers, forms, plugins and top-level navigation blocked by Content Security Policy and iframe sandbox restrictions. Provider code is never imported into the NepoFlix application window.

The only host APIs exposed are:

- `api.request(url, options)`: HTTPS GET through NepoFlix's server proxy. The hostname must be declared in `permissions.hosts`, explicitly approved by the user for that installed provider, and also allowed by the deployment's `MEDIA_PROXY_ALLOWED_HOSTS` configuration.

Declared network permissions are not automatically trusted. New installs start with no approved hosts. The app must obtain explicit user approval through `providerManager.approveHostPermissions(author, value, hosts)` before a provider can make network requests.
- `api.storage.get(key)`, `api.storage.set(key, value)`, `api.storage.remove(key)`: provider-scoped IndexedDB values.
- `api.log(level, message)`: limited diagnostic messages.

Runtime limits include a 30-second execution deadline, 20 host RPC calls per execution, 10-second network timeouts, 2 MiB response caps, 64 KiB per stored value and 128 KiB invocation arguments. Only GET is currently supported by the network bridge.

The iframe is a browser sandbox, not a QuickJS/WASM virtual machine. It substantially separates provider code from the app's DOM and origin, but it is not a substitute for a hardened native/VM sandbox. Network access is mediated by the existing proxy, whose hostname allowlist must be configured for the providers in use. The proxy's DNS-resolution limitation also remains.

## Current scope

Repository management, manifest validation, install/update/enable/disable/remove, IndexedDB module storage and the isolated execution bridge are implemented. Provider execution does not automatically make any provider a verified content source: each provider still needs compatibility, playback, and source-legitimacy testing before being selected for production use.


## Vega provider compatibility

NepoFlix supports a deliberately limited subset of the Vega provider module layout.

| Vega module | NepoFlix entry point | Status |
| --- | --- | --- |
| `catalog.js` | `providerRuntime.getCatalog()` | Static `catalog` and optional `genres` exports |
| `posts.js` | `getPosts()`, `getSearchPosts()` | Object argument with `providerContext` |
| `meta.js` | `getMeta()` | Object argument with `providerContext` |
| `stream.js` | `getStream()` | Object argument with `providerContext` |
| `episodes.js` | `getEpisodes()` | Optional; object argument with `providerContext` |

The sandbox can load the CommonJS output format produced by the official Vega template's build script. It exposes `providerContext.request`, `providerContext.storage`,
`providerContext.log`, and a small GET-only `providerContext.axios.get`
compatibility helper. The Axios helper returns `{ data, status, headers }`;
JSON responses are parsed when the upstream content type identifies JSON.

This is not full Vega compatibility. Cheerio, interactive `openWebView`, full Axios semantics (interceptors, POST, etc.),
POST requests, relative imports, and provider-specific native dependencies
are not implemented. Providers that depend on those features must be ported
or bundled with a compatible, reviewed implementation before installation.
The catalogue bridge returns only serializable `catalog` and `genres` data.

Vega's published provider template documents the module names and exported
function signatures, but it does not define NepoFlix's host-permission
extension. NepoFlix therefore still requires declared and explicitly approved
HTTPS hosts. A provider that does not declare its required hosts cannot make
network requests until its manifest is updated to declare them.

No third-party provider is considered verified merely because its manifest
installs. Validate its source, permissions, output shape, and rights to the
content it exposes before using it in the NepoFlix catalogue or player.

## First-party Internet Archive provider

The repository root includes a sample provider repository manifest. To add it in NepoFlix, use the GitHub branch URL:

`https://github.com/Sandipeyy/NepoFlix/tree/nepoflix-updates`

The provider searches Internet Archive movie records whose uploader-supplied `licenseurl` contains `publicdomain`, and offers a Prelinger collection filter. It reads item metadata and selects an available MP4 derivative for playback.

**Rights warning:** Internet Archive states that it cannot guarantee the accuracy of uploader-provided licence information. The provider displays the item page and licence URL, and playback is restricted to records marked with a Public Domain Mark, CC0, or the older public-domain licence URL pattern. This is a conservative metadata filter, not independent legal verification. Check the source item and applicable law before relying on a rights claim. The provider does not grant redistribution rights or make copyrighted material public domain.

The provider requests only `archive.org`. The proxy deployment allowlists this host by default. Internet Archive video files may redirect to Archive subdomains; the proxy host validator permits subdomains of the configured `archive.org` entry.
