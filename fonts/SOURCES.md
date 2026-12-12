# Font sources

IBM Plex, licensed under the SIL Open Font License 1.1 (see `OFL.txt`).
Downloaded once on 2026-12-11 from the official IBM packages on the npm registry.
The tarballs' sha512 matched the registry's published `dist.integrity`.

We use IBM's own pre-made "Latin1" subsets from the packages' `fonts/split/woff2/`
folder. They cover basic Latin, Latin-1 accents, curly quotes, en/em dashes, the
middle dot and the ellipsis, which is everything the page prints. No subsetting was
done by us.

| File | Package | Path in package | sha256 |
|---|---|---|---|
| IBMPlexSans-SemiBold-Latin1.woff2 | https://registry.npmjs.org/@ibm/plex-sans/-/plex-sans-2.0.0.tgz | package/fonts/split/woff2/ | 8251b7fc61b580c2f52550fa69b3c49fb94fc333815ad301ca6b1f6d15420f85 |
| IBMPlexMono-Regular-Latin1.woff2 | https://registry.npmjs.org/@ibm/plex-mono/-/plex-mono-2.5.0.tgz | package/fonts/split/woff2/ | e8993d946649b9d01abb1ed06d574b19d8ea3e66b5c3948602db335c44c18e56 |
| IBMPlexMono-Medium-Latin1.woff2 | https://registry.npmjs.org/@ibm/plex-mono/-/plex-mono-2.5.0.tgz | package/fonts/split/woff2/ | 41201b658a328b9d00368215c2f1102770f80b15952ab82631e4006255e6365d |
| OFL.txt | both packages (identical `package/LICENSE.txt`) | package/LICENSE.txt | 7e6b2818edbd8f6a01ae80641cc8f16a51080d08fb4e532be3a0b6f74adb07da |

Tarball sha512 (base64, matches npm `dist.integrity`):
- plex-sans-2.0.0.tgz: `iGvuyYd1nBw5ojlspC+uMKvQNd1rlbPR4LX9bzn6KsnXULPemANYmHyZPlrDGDBWaJb84crU/A4rNoH5dl3/Wg==`
- plex-mono-2.5.0.tgz: `STBJIPxPomOYPmBMO7z5TKPJUotAF9u3gAUumTqVgwgrAO+K4FRNh0MlhsoJjKhJKsMbBJR10/bk4inkj/wc1w==`

The CLI reads these four `.woff2` files and inlines them as base64 in `wrapped.html`.
Nothing is fetched at run time.
