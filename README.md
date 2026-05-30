# Cryptocurrency Price Prediction using Geometric Brownian Motion

A Python-based project that applies **Geometric Brownian Motion (GBM)** — a stochastic process widely used in quantitative finance — to simulate and predict future cryptocurrency price movements.

---

## Overview

Geometric Brownian Motion models the continuous-time evolution of asset prices by assuming log-normally distributed returns. This project implements GBM simulations on historical cryptocurrency data to generate Monte Carlo price path forecasts, visualize potential price ranges, and assess statistical properties of predicted outcomes.

---

## Features

- Fetch and process historical cryptocurrency price data
- Estimate GBM parameters (drift `μ` and volatility `σ`) from historical returns
- Run Monte Carlo simulations to generate multiple price path scenarios
- Visualize simulated price trajectories alongside historical data
- Summarize prediction statistics (mean, confidence intervals, percentiles)

---

## Mathematical Background

GBM models a price `S(t)` using the stochastic differential equation:

```
dS = μS dt + σS dW
```

Where:
- `μ` — drift (expected return)
- `σ` — volatility (standard deviation of returns)
- `dW` — Wiener process (random Brownian increment)

The discrete-time simulation formula used is:

```
S(t+1) = S(t) × exp((μ - σ²/2)Δt + σ√Δt × Z)
```

Where `Z ~ N(0,1)` is a standard normal random variable.

---

## Tech Stack

- **Python 3**
- **Jupyter Notebook**
- **pandas** — data manipulation
- **NumPy** — numerical computation
- **Matplotlib / Seaborn** — visualization
- **yfinance / CoinGecko API** *(or similar)* — historical price data

---

## Getting Started

### Prerequisites

```bash
pip install numpy pandas matplotlib seaborn yfinance jupyter
```

### Run the Notebook

```bash
git clone https://github.com/Skyborg141/Cryptocurrency-Price-Prediction-using-Geometric-Brownian-Motion.git
cd Cryptocurrency-Price-Prediction-using-Geometric-Brownian-Motion
jupyter notebook Cryptocurrency_Price_Prediction_Using_Geometric_Brownian_Motion.ipynb
```

---

## Project Structure

```
├── Cryptocurrency_Price_Prediction_Using_Geometric_Brownian_Motion.ipynb
├── README.md
└── LICENSE
```

---

## Limitations

- GBM assumes constant drift and volatility, which may not reflect the high volatility and regime changes common in crypto markets.
- Simulations are probabilistic — not financial advice.
- Does not account for external factors such as market sentiment, regulations, or macroeconomic events.

---

## License

This project is licensed under the [MIT License](LICENSE).
