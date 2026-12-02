# NepoFlix provider system

The provider repository format follows the public Vega provider manifest convention while keeping NepoFlix's runtime and UI independent.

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

A manifest is a JSON array:

```json
[
  {
    "display_name": "Example provider",
    "value": "example",
    "version": "1.0",
    "icon": "",
    "type": "global",
    "disabled": false
  }
]
```

The manifest may include `path` to point at a provider folder other than `dist/{value}`. Paths must be relative and cannot traverse outside the source.

## Current implementation

- Add HTTPS GitHub repositories or direct HTTPS manifest/folder URLs.
- Fetch and validate the Vega-style manifest.
- Store source and installed-provider metadata locally.
- Install, update, enable, disable and remove provider module bundles.
- Store module source in IndexedDB, not localStorage.
- Enforce manifest, module and aggregate download size limits and request timeouts.
- Treat provider code as untrusted data.

## Runtime boundary

Downloaded JavaScript is **not executed yet**. This is deliberate: running repository code in the page's JavaScript context would give it access to the user's app origin and browser capabilities. The next runtime milestone must add a real isolated QuickJS/WASM sandbox with a narrow RPC bridge, execution deadlines, request limits, scoped key-value storage and explicit network permissions. Until that is implemented, installing a provider only downloads and stores its modules; it does not make it a playable content source.
