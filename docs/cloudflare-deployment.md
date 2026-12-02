# Cloudflare Pages deployment

NepoFlix uses Cloudflare Pages for the static Vite frontend and Pages Functions for its server endpoints.

## Pages project settings

- Framework preset: **None**
- Production branch: **nepoflix-updates** while testing. Switch to \`main\` only when intentionally releasing.
- Build command: \`npm run build\`
- Build output directory: \`dist\`
- Root directory: repository root

The root-level \`functions/\` directory is deployed automatically by Cloudflare Pages. Do not move it into \`dist/functions\`.

## Environment variables

Configure these in the Pages project under **Settings → Variables and Secrets**, separately for Preview and Production as needed.

- \`TMDB_READ_ACCESS_TOKEN\` — secret containing the TMDB API Read Access Token. Store the raw token; the function adds the Bearer scheme.
- \`MEDIA_PROXY_ALLOWED_HOSTS\` — optional comma-separated list of additional media hostnames. Defaults are \`hianime.nz\`, \`zenime.site\`, and \`megaplay.buzz\`. Add only trusted provider/CDN hostnames you actually use.

The media proxy restricts destinations to this allowlist, including HLS playlist resources and redirects. A provider may resolve metadata while its media host remains blocked until that host is explicitly added. Do not add arbitrary user-controlled domains.

## Routes

- \`/api/tmdb\` — TMDB metadata proxy.
- \`/api/proxy\` — provider GET request bridge.
- \`/api/m3u8proxy\` — HLS playlist and segment proxy.
- \`/m3u8proxy/m3u8-proxy\` — legacy HLS proxy URL retained for existing links.

\`public/_routes.json\` is copied into the Vite build output and limits Pages Function execution to backend paths. Other routes remain static and use Pages' SPA fallback.

## Local testing

\`\`\`sh
npm install
npm run build
npx wrangler pages dev dist
\`\`\`

Test SPA route fallback and every API endpoint in the Pages environment before changing the production domain.

## Deployment notes

The original \`api/\` handlers remain for the existing Vercel deployment. Cloudflare Pages uses the separate \`functions/\` handlers. Keep their validation and response behavior aligned when changing either implementation.

The media proxy is not a general-purpose open proxy. Hostname allowlisting does not fully guarantee DNS-rebinding protection; use a narrow allowlist and trusted upstreams. Cloudflare deployment and real-provider playback still need live testing.
