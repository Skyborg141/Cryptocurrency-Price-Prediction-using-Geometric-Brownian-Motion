# Stochastoshi

Crypto price paths with geometric Brownian motion, in the browser.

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
vercel.json    Vercel settings: clean URLs and security headers
.gitignore
```

## Run locally

Open `index.html` in a browser, or serve the folder:

```bash
python -m http.server 8000
# then open http://localhost:8000
```

## Deploy on Vercel

### From GitHub (recommended)
1. Create a new GitHub repo and upload these files to its root, so `index.html` sits at the top level.
2. Sign in at https://vercel.com with GitHub.
3. **Add New → Project**, then **Import** the repo. If it isn't listed, choose **Adjust GitHub App Permissions** and give Vercel access to it.
4. Set **Framework Preset** to **Other**. Leave Build Command, Output Directory and Install Command empty. Root Directory stays `./`
   (or the subfolder name, for example `web`, if you put the site inside the notebook repo).
5. Click **Deploy**. The site goes live at `https://stochastoshi.vercel.app (set the Vercel project name to `stochastoshi`)`.

Every push to the main branch redeploys automatically; other branches get preview URLs.

### From the terminal
```bash
npm i -g vercel
cd path/to/this/folder
vercel          # first run: log in, answer the setup questions, get a preview URL
vercel --prod   # publish to the production URL
```

## Notes

- CoinGecko's free public API is rate limited. If it refuses a request, the site tries Coinbase (up to 300 days of history); if both fail it keeps the values in the form and says so.
- GBM assumes constant drift and volatility and normally distributed returns. Crypto prices have fat tails and volatility clusters, so treat the output as an illustration of uncertainty, not a forecast. Not financial advice.

## License

MIT, same as the notebook.
