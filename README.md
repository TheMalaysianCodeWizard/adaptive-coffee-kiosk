# Adaptive Coffee Kiosk (Brew & Byte)

An AI-based adaptive user interface for a self-service coffee-shop ordering kiosk.
Built for **MSAI-631 Artificial Intelligence for Human-Computer Interaction**, University of the Cumberlands (Fall 2026).

**Author:** Ming Xuan Low · **Live demo:** _add your GitHub Pages / Hugging Face Space URL here_

The interface changes at runtime based on how the customer uses it:

| Adaptation | What the user sees | Technique (`js/model.js`) |
|---|---|---|
| Recommended for you lane | 4 items most likely to be ordered at this time of day | Contextual Thompson-sampling bandit (Beta-Bernoulli, one arm per item per daypart) |
| Pairs well with | Add-on suggestions in the cart | Laplace-smoothed item co-occurrence, P(item \| cart) |
| Your usual / Order again | One-tap reorder banner | Detects identical consecutive orders |
| Learned defaults | Size and milk pre-selected in the item dialog | Per-item frequency of chosen options |
| Category order | Categories the user buys from move up | Exponentially decayed frequency (half-life = 6 orders) |
| Guided vs. compact layout | Descriptions hidden and cards denser once the user is experienced | Order count + hesitation count heuristic |
| Contextual help | Help banner after 12 s of inactivity with an empty cart | Hesitation (idle-time) detection |

**User control and transparency:** an *Adaptation on/off* switch (shows the static baseline), manual layout override,
*What it learned* panel (posterior estimates, usuals, category order), *Event log* (every interaction pushed to a
Google Tag Manager-style `window.dataLayer`), reason chips/tooltips on every recommendation, and *Reset learning*.
All learning stays in the browser's `localStorage`; nothing is sent to a server.

## Run it

No build step and no dependencies. Open `index.html` in a browser, or serve the folder:

```bash
python3 -m http.server 8000   # then visit http://localhost:8000
```

Use the **Time of day** selector to simulate morning/afternoon/evening visits.

## Tests and evaluation

```bash
node --test tests/model.test.js   # 9 unit tests for the learning engine
node sim/simulate.js              # offline simulation -> sim/results.csv
```

The simulation compares three policies for the 4-item lane over 900 synthetic customers × 40 visits
(3 personas with hidden time-of-day tastes; customer choices are independent of what is shown):

| Policy | Hit@4, visits 1–5 | Hit@4, visits 31–40 | Overall |
|---|---|---|---|
| Static "house favourites" | 0.35 | 0.35 | 0.35 |
| Time-of-day popularity prior only | 0.59 | 0.59 | 0.59 |
| Adaptive (bandit) | 0.55 | 0.96 | 0.85 |

## Project structure

```
index.html          Page markup
css/style.css       Styles, including compact (expert) layout
js/model.js         Learning engine (browser + Node)
js/app.js           UI, adaptation logic, dataLayer event tracking
tests/              Node unit tests
sim/                Offline simulation and results
```

## Deploy (GitHub Pages)

Push to GitHub → *Settings → Pages* → *Deploy from branch* → `main` / root. The app is fully static.

## AI assistance disclosure

The code was drafted with assistance from Claude (Anthropic) and was reviewed, tested, and modified by the author.
See the project report for details. Menu items and brand ("Brew & Byte") are fictional.

## License

MIT
