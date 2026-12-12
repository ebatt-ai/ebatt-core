# Vendored web fonts

These two files exist so that `opennextjs-cloudflare build` never touches the
network. Before #635 the build loaded both families through `next/font/google`,
which fetches from `fonts.gstatic.com` at build time — a CDN blip on the runner
failed the build outright and produced 74 spurious `ECONNREFUSED` E2E rows
([run 31550862202](https://github.com/ebatt-ai/ebatt/actions/runs/31550862202)).
The same blip landing on `e2e-runtime-acceptance` would red the **required**
`ebatt-269-runtime` context and stall merges for a reason unrelated to the
change under test.

## What is here

| File | Family | Upstream version | Subset | Axes |
|------|--------|------------------|--------|------|
| `Newsreader-latin.woff2` | Newsreader | `v26` | `latin` | variable (`wght`, `opsz`) |
| `JetBrainsMono-latin.woff2` | JetBrains Mono | `v24` | `latin` | variable (`wght`) |

Each is the single variable file Google serves for **all** the weights
`src/app/layout.tsx` previously requested — the same URL comes back for
Newsreader 400/500/600 and for JetBrains Mono 400/500/600/700 — so no glyphs
were re-rendered or re-subset on the way in.

```
Newsreader-latin.woff2      sha256 62981321d9a3cc7a61a73792729043703fd6112da86e8ec848bb57f088578757
JetBrainsMono-latin.woff2   sha256 83c005d49d8a6a50474c73a5a36ac0468076e9c4a29da7bdb14995d80560a5be
```

They are **not** byte-identical to the files production served before this
change (`558ca1a6…` 58,152 B and `5611c554…` 31,340 B, against 58,084 B and
31,432 B here). Google recompresses its `woff2` payloads between builds, so two
fetches months apart differ in bytes for the same family and version. What was
checked is the property that actually matters — they are **pixel-identical**
when rendered: 0 differing pixels against production's own files at display
400/500/600 and mono 400/700 (96 px, mixed-glyph string), with a 400-vs-600
control differing in 45,896 pixels to prove the comparison was not vacuous.

Only the `latin` subset is vendored because `layout.tsx` only ever requested
`subsets: ["latin"]`. Adding a subset means adding a file here **and** a second
`src` entry with the matching `unicodeRange`.

## Licence

Both families are licensed under the SIL Open Font License 1.1:

- Newsreader — <https://github.com/productiontype/Newsreader/blob/master/OFL.txt>
- JetBrains Mono — <https://github.com/JetBrains/JetBrainsMono/blob/master/OFL.txt>

The OFL permits redistribution of the font files, bundled or standalone, so
long as they are not sold on their own and the licence travels with them.

## Refreshing

Only needed when a family should be upgraded upstream. `curl` the CSS with a
browser user-agent (Google serves `woff2` only to modern UAs), take the URL from
the `latin` block, and download it:

```bash
UA='Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
curl -sS -A "$UA" 'https://fonts.googleapis.com/css2?family=Newsreader:wght@400;500;600&display=swap'
curl -sS -A "$UA" 'https://fonts.googleapis.com/css2?family=JetBrains+Mono:wght@400;500;600;700&display=swap'
```

Update the version, subset, and sha256 rows above when you do, and re-check that
the same URL is still served for every requested weight — if it is not, the
family has stopped shipping as a variable font and the weight ranges in
`layout.tsx` need to become discrete `src` entries.
