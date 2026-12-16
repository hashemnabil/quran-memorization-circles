# Domain and search setup

The production website uses `https://quranschoolps.com`. The frontend build reads `VITE_SITE_URL` for its canonical URL, structured organization data, generated sitemap, public sharing links, and Android App Links.

The production API is `https://api.quranschoolps.com`; frontend builds should use:

- `VITE_API_URL=https://api.quranschoolps.com/api`
- `VITE_SOCKET_URL=https://api.quranschoolps.com`
- `VITE_SITE_URL=https://quranschoolps.com`

## Connect and verify the domain

1. Configure `quranschoolps.com` as the frontend service's custom domain and point its DNS records to the hosting provider.
2. Configure `api.quranschoolps.com` as the backend service's custom domain and verify TLS.
3. Set the three production environment variables above on the frontend service, then redeploy it.
4. Ensure `https://quranschoolps.com/.well-known/assetlinks.json` is publicly reachable with the Android App Links JSON and the correct signing-certificate SHA-256 fingerprints.
5. Add the domain to Google Search Console, verify ownership with Google's TXT record, and submit `/sitemap.xml`.

The Android application ID remains `com.abdullahschool.myapp`; do not change the application ID or signing keys when preparing an update for existing installations.
