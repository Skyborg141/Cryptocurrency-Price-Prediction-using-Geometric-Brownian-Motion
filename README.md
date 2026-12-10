# Stochastoshi

Crypto price paths with geometric Brownian motion, in the browser.

A Monte Carlo simulator for cryptocurrency prices, with backtests against real data. Plain HTML, CSS and JavaScript: no build step and no backend.

**Live site:** https://stochastoshi.vercel.app

## What it does

**Simulate**
- Loads a year of daily prices for 7 coins (CoinGecko, with Coinbase as a fallback) and estimates every input from the selected history
- Six models: GBM with an Euler step, exact log-normal GBM, fat tails (Student-t), jump diffusion (Merton), changing volatility (GARCH(1,1)) and a historical bootstrap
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
- Amounts in any of about 160 world currencies, with daily exchange rates from ExchangeRate-API (fallback: the open-source fawazahmed0 currency API); the rate can be edited
- Compare two coins in percent terms

**Share**
- Every input is saved in the address, so a copied link opens the same simulation
- Download the chart as PNG or every path as CSV
- One path laid out step by step: `RAND()` → `NORMINV` → price change → price

## How the models work

### Notation

| Symbol | Meaning |
|---|---|
| $S_t$ | Simulated price on day $t$, starting from $S_0$ |
| $\Delta t$ | Time step, one day |
| $\mu$ | Daily drift (expected growth of the price) |
| $\sigma$ | Daily volatility (standard deviation of daily log returns) |
| $Z_t$ | Standard normal shock, $Z_t \sim N(0, 1)$, independent from day to day |
| $N$, $M$ | Days ahead and number of simulated paths |

Shocks come from a seeded Mulberry32 generator: a uniform draw $U$ is turned into $Z = \Phi^{-1}(U)$ with Acklam's inverse-normal approximation, the same quantity as Excel's `NORMINV(U, 0, 1)` or `scipy.stats.norm.ppf(U)`. The same seed and inputs always give the same paths.

### Estimating the inputs

From daily closing prices $P_t$ over the selected window (90, 180 or 365 days), the daily log returns are

$$r_t = \ln\frac{P_t}{P_{t-1}}$$

and, with $\bar r$ their mean,

$$\hat\sigma = \sqrt{\frac{1}{n-1}\sum_t (r_t - \bar r)^2}, \qquad \hat\mu = \bar r + \frac{\hat\sigma^2}{2}$$

The $\hat\sigma^2/2$ term converts the mean log return into the drift of the price itself (the Itô correction). The starting price $S_0$ is the last close in the window. Every estimate can be overwritten in the form.

### 1. Geometric Brownian motion

The price follows the stochastic differential equation

$$dS_t = \mu S_t\,dt + \sigma S_t\,dW_t$$

**Euler step.** A first-order discretisation, one day at a time. Prices are floored at zero, since a very large negative shock could otherwise push them below it:

$$S_{t+1} = \max\left(0,\; S_t\left(1 + \mu\Delta t + \sigma\sqrt{\Delta t}\,Z_t\right)\right)$$

**Exact step.** Solving the SDE with Itô's lemma gives a log-normal price, so this step has no discretisation error and stays positive:

$$S_{t+1} = S_t \exp\left(\left(\mu - \frac{\sigma^2}{2}\right)\Delta t + \sigma\sqrt{\Delta t}\,Z_t\right)$$

### 2. Fat tails (Student-t shocks)

Same exact step, but the shock is a Student-t variable with $\nu$ degrees of freedom, rescaled to variance 1 so that $\sigma$ keeps its meaning:

$$\varepsilon_t = T_\nu\sqrt{\frac{\nu - 2}{\nu}}, \qquad T_\nu = \frac{Z}{\sqrt{\chi^2_\nu / \nu}}, \qquad S_{t+1} = S_t\exp\left(\mu - \frac{\sigma^2}{2} + \sigma\varepsilon_t\right)$$

The $\chi^2_\nu$ draw is $2\,\mathrm{Gamma}(\nu/2)$, sampled with the Marsaglia–Tsang method. Lower $\nu$ means fatter tails; as $\nu \to \infty$ the model becomes GBM again.

**Fitting $\nu$.** Maximum likelihood over a grid $\nu \in [2.2, 40]$ (steps of 0.1 up to 6, then 0.5), with the location and variance held at the sample values. With $s = \hat\sigma\sqrt{(\nu-2)/\nu}$ and $z_t = (r_t - \bar r)/s$:

$$\ell(\nu) = \sum_t\left[\ln\Gamma\left(\tfrac{\nu+1}{2}\right) - \ln\Gamma\left(\tfrac{\nu}{2}\right) - \tfrac12\ln(\nu\pi) - \ln s - \tfrac{\nu+1}{2}\ln\left(1 + \frac{z_t^2}{\nu}\right)\right]$$

### 3. Jump diffusion (Merton)

GBM plus a compound Poisson jump term:

$$\ln\frac{S_{t+1}}{S_t} = \mu - \frac{\sigma_d^2}{2} - \lambda k + \sigma_d Z_t + \sum_{i=1}^{N_t} Y_i$$

$$N_t \sim \mathrm{Poisson}(\lambda), \qquad Y_i \sim N(\mu_J, \sigma_J^2), \qquad k = e^{\mu_J + \sigma_J^2/2} - 1$$

The $-\lambda k$ term compensates for the average jump, so expected growth is still $\mu$. The diffusion volatility is chosen so the total daily variance still matches $\sigma$:

$$\sigma_d^2 = \max\left(\sigma^2 - \lambda(\sigma_J^2 + \mu_J^2),\; 0.05\,\sigma^2\right)$$

**Fitting.** A robust standard deviation is taken as $1.4826 \times$ the median absolute deviation of the returns. Days more than 3 robust standard deviations from the median count as jumps: $\lambda$ is the share of such days, and $\mu_J$, $\sigma_J$ are the mean (relative to the median) and standard deviation of their returns. With fewer than two jump days the defaults are $\lambda = 0.005$, $\mu_J = 0$ and $\sigma_J = 4$ robust standard deviations.

### 4. Changing volatility (GARCH(1,1))

Volatility responds to the size of recent shocks:

$$\varepsilon_t = \sigma_t Z_t, \qquad \ln\frac{S_{t+1}}{S_t} = \mu - \frac{\sigma_t^2}{2} + \varepsilon_t, \qquad \sigma_{t+1}^2 = \omega + \alpha\,\varepsilon_t^2 + \beta\,\sigma_t^2$$

With variance targeting, $\omega = \sigma^2(1 - \alpha - \beta)$, so the long-run variance is $\sigma^2$. A shock fades by half in about $\ln 0.5 / \ln(\alpha + \beta)$ days.

**Fitting.** Gaussian quasi-maximum likelihood on demeaned returns $e_t$, over a grid $\alpha \in [0.01, 0.30]$ (step 0.01) and $\beta \in [0.50, 0.98]$ (step 0.02) with $\alpha + \beta < 0.998$:

$$\ell(\alpha, \beta) = -\frac12\sum_t\left(\ln\sigma_t^2 + \frac{e_t^2}{\sigma_t^2}\right)$$

The recursion starts at the sample variance. Simulations start from the fitted next-day variance, so they begin in today's volatility regime.

### 5. Historical bootstrap

No distribution is assumed. Each simulated day draws one real daily log return $r_J$ at random, with replacement, from the selected window. The draw is recentred so the drift input still applies, with $s^2$ the sample variance of the window:

$$\ln\frac{S_{t+1}}{S_t} = r_J - \bar r + \mu - \frac{s^2}{2}$$

This keeps the real skew and fat tails, but treats days as independent and ignores the volatility input.

### Summary statistics and risk measures

- **Bands.** For every day, the 1st, 5th, 25th, 50th, 75th, 95th and 99th percentiles across all $M$ paths, with linear interpolation.
- **Value at risk (95%).** $\mathrm{VaR}_{95} = -\left(q_{0.05}(S_N)/S_0 - 1\right)$, the loss exceeded by only 1 path in 20.
- **Expected shortfall (95%).** The average loss across the worst 5% of paths.
- **Biggest drop on the way.** The maximum drawdown of each path, $\max_t\left(1 - S_t / \max_{u \le t} S_u\right)$, summarised by its median and 95th percentile.
- **Price target.** The chance of touching a target $K$ is the share of paths whose maximum (or, below the start, minimum) reaches $K$ at any point. The chance of finishing beyond $K$ uses $S_N$ only.

### Backtests (track record)

1. Start dates are spread across the price history, about 45 of them.
2. At each start date, every model is fitted on the previous $W$ days, where $W$ is the selected window capped at 120 days (and shortened if the history is too short), then simulated with 400 paths for $N$ days.
3. The real price $N$ days later is compared with the simulated distribution: inside the 5th–95th percentiles, inside the 25th–75th, and its percentile rank.

**Coverage** is the share of start dates where the real outcome fell inside each band. A well-calibrated model scores about 90% and 50%; lower scores mean the model is overconfident. With one year of data, backtests need a horizon of about $N \le 279$ days.

### Normality check

On the returns in the selected window: skewness $S$, excess kurtosis $K$, and the count of days beyond $3\hat\sigma$ against the $0.27\%$ a normal distribution expects. The Jarque–Bera statistic and its p-value (chi-squared with 2 degrees of freedom) are

$$JB = \frac{n}{6}\left(S^2 + \frac{K^2}{4}\right), \qquad p = e^{-JB/2}$$

The Q-Q plot sets the sorted returns against the normal quantiles $\bar r + \hat\sigma\,\Phi^{-1}\left((i + 0.5)/n\right)$.

### Exchange rates

All calculations are in US dollars. Amounts are converted for display with daily mid-market rates from the [ExchangeRate-API](https://www.exchangerate-api.com) open endpoint, with the [fawazahmed0 currency API](https://github.com/fawazahmed0/exchange-api) as a fallback. Rates can be typed in by hand.

### Limitations

- Parameters are constant within a run, except GARCH volatility, and days are independent, except under GARCH.
- The free CoinGecko API gives one year of daily prices, which limits the estimation window and the backtests.
- No model here uses news, sentiment, order books or links between coins. The output shows the range of outcomes under each model's assumptions, not a forecast.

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
   (or the subfolder name, for example `web`, if the site sits in a subfolder).
5. Click **Deploy**. With the project name `stochastoshi`, the site goes live at `https://stochastoshi.vercel.app`.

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
- Not financial advice.

## License

MIT.
