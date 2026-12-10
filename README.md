# Crypto price paths with geometric Brownian motion — website

A static web version of
[Cryptocurrency Price Prediction using Geometric Brownian Motion](https://github.com/Skyborg141/Cryptocurrency-Price-Prediction-using-Geometric-Brownian-Motion).
Everything the notebook does runs in the browser, so there is no build step and no backend.

## What it does

- Loads recent daily prices for a coin (CoinGecko, with Coinbase as a fallback) and estimates daily drift μ and volatility σ from log returns
- Simulates up to 5,000 price paths over 1–365 days with a seeded random generator, so results are reproducible
- Offers two update rules: the notebook's Euler step `S(t+1) = S(t)·(1 + μΔt + σ√Δt·Z)` and the exact log-normal step `S(t+1) = S(t)·exp((μ − σ²/2)Δt + σ√Δt·Z)`
- Draws a fan chart (paths, 50% and 90% bands, median), a histogram of end prices and a summary table
- Shows the first path step by step, like the notebook's table: `RAND()` → `NORMINV(u, 0, σ)` → price change → price
- Exports all paths as CSV
- "Use notebook values" restores the original inputs: S0 = 21,500, μ = 0, σ = 0.00965817443, 30 days, 100 paths

## Files

```
index.html     page
styles.css     styles (light and dark)
app.js         simulation, charts, data loading
favicon.svg
vercel.json    Vercel settings (optional)
netlify.toml   Netlify settings (optional)
```

## Run locally

Open `index.html` in a browser, or serve the folder:

```bash
python -m http.server 8000
# then open http://localhost:8000
```

## Deploy

### Vercel
1. Push this folder to a GitHub repo (its own repo, or a `web/` folder inside the notebook repo).
2. On vercel.com: **Add New → Project**, import the repo.
3. Framework preset: **Other**. Leave the build command and output directory empty.
   If the site is in a subfolder, set **Root Directory** to that folder (for example `web`).
4. Deploy.

Or from the terminal: `npm i -g vercel` then `vercel` inside this folder.

### Netlify
1. On app.netlify.com: **Add new site → Import an existing project**, pick the repo.
2. Base directory: empty, or the subfolder (for example `web`). Build command: empty. Publish directory: `.` (already set in `netlify.toml`).
3. Deploy.

Or drag and drop this folder onto https://app.netlify.com/drop.

### GitHub Pages also works
Settings → Pages → deploy from branch, pick the folder that holds `index.html`.

## Notes

- CoinGecko's free public API is rate limited. If it refuses a request, the site tries Coinbase (up to 300 days of history); if both fail it keeps the values in the form and says so.
- GBM assumes constant drift and volatility and normally distributed returns. Crypto prices have fat tails and volatility clusters, so treat the output as an illustration of uncertainty, not a forecast. Not financial advice.

## License

MIT, same as the notebook.
