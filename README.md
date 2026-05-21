# In-Hand Salary Calculator — India

> **Live site → [in-hand-salary.com](https://in-hand-salary.com)**

A free, privacy-first Indian salary calculator for FY 2026-27. Enter your CTC and get a full breakdown — in-hand pay, tax, EPF, savings projection, and a 12-month calendar — instantly, with no sign-up required.

---

## What it does

- Calculates monthly in-hand salary from CTC for both **New and Old tax regimes**
- Breaks down EPF, professional tax, NPS, VPF, HRA, gratuity, and custom allowances
- Shows **income tax computation** slab-by-slab with Section 87A rebate and 4% cess
- Generates a **12-month salary calendar** showing bonus months
- Projects **savings potential** and wealth velocity
- Fully anonymous — no login, no tracking, no personal data stored

## Tech stack

| Layer | What |
|---|---|
| Frontend | Vanilla HTML/CSS/JS + Tailwind CSS |
| Charts | Chart.js 4.4.1 |
| Backend | Netlify Functions (Node.js) |
| Database | Supabase (anonymous feedback + visitor counter) |
| Hosting | Netlify |

## Project structure

```
├── index.html           # Landing page
├── calculate.html       # Salary calculator
├── insights.html        # Full insights dashboard
├── privacy.html         # Privacy policy
├── terms.html           # Terms of use
├── disclaimer.html      # Disclaimer
├── transparency.html    # How the calculator works
├── netlify.toml         # Netlify config, redirects, security headers
└── netlify/
    └── functions/
        ├── analytics.js # Visitor counter proxy (Supabase)
        ├── feedback.js  # Anonymous feedback proxy (Supabase)
        └── log-calc.js  # Anonymous CTC log proxy (Supabase)
```

## Running locally

No build step needed — it's plain HTML.

```bash
# Option 1: Netlify CLI (recommended — runs functions locally too)
npm install -g netlify-cli
netlify dev

# Option 2: Any static server
npx serve .
```

For Netlify Functions to work locally, create a `.env` file:

```
SUPABASE_URL=your_supabase_project_url
SUPABASE_ANON_KEY=your_supabase_anon_key
SITE_ID=your_netlify_site_id
```

## Deploying

Connects directly to Netlify via GitHub. Push to `main` → auto-deploy.

Set these environment variables in **Netlify → Site settings → Environment variables**:
- `SUPABASE_URL`
- `SUPABASE_ANON_KEY`
- `SITE_ID`

## Privacy

- No user accounts, no cookies, no fingerprinting
- Salary data never leaves your browser (calculated client-side)
- Only an anonymous visitor count increment is sent to the server
- Feedback is fully anonymous — no IP or user-agent stored

---

Built by [Sarfaraz Shaikh](https://sarfaraz.pro)
