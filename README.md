# Stochastoshi

Crypto price paths with geometric Brownian motion, in the browser.

A static web version of
[Cryptocurrency Price Prediction using Geometric Brownian Motion](https://github.com/Skyborg141/Cryptocurrency-Price-Prediction-using-Geometric-Brownian-Motion).
Everything the notebook does runs in the browser, so there is no build step and no backend.

## What it does

**Simulate**
- Loads a year of daily prices for 7 coins (CoinGecko, with Coinbase as a fallback) and estimates every input from the selected history
- Six models: the notebook's GBM Euler step, exact log-normal GBM, fat tails (Student-t), jump diffusion (Merton), changing volatility (GARCH(1,1)) and a historical bootstrap
- Overlay a second model on the same chart to compare them
- Fan chart with real price history before the start, 50% and 90% bands, median and hover values
- Up to 5,000 paths over 1–365 days, seeded so runs are reproducible; simulations run in a Web Worker

**Test the model**
- Backtest mode: start the simulation from any past date and see what the price really did, with its percentile among the simulated paths
- Track record: rolling backtests across the year report how often real outcomes landed inside the 50% and 90% bands
- Normality check: histogram of real daily returns against the normal curve, a Q-Q plot, skew, excess kurtosis, 3σ days and a Jarque–Bera test

**Answer practical questions**
- Chance of reaching a target price at any time before the horizon, and of being beyond it at the end
- Investment view: median value, profit or loss, value at risk, expected shortfall and biggest drop along the way
- Amounts in US dollars or Bangladeshi taka (live rate, editable)
- Compare two coins in percent terms

**Share**
- Every input is saved in the address, so a copied link opens the same simulation
- Download the chart as PNG or every path as CSV
- One path laid out step by step like the notebook's table: `RAND()` → `NORMINV` → price change → price

## Files

```
index.html     page
styles.css     styles (light and dark)
engine.js      models, fitting, simulation, backtests
worker.js      runs engine.js in the background
app.js         page logic, charts, data loading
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
