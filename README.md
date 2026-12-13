# Suhoor Circle

**Ramadan, kept together, for students living away from family.**

At home, someone wakes you for suhoor, someone sets the table at maghrib, and someone
notices when you haven't read your juz. Away at school, all of that structure disappears
at exactly the moment midterms hit.

Suhoor Circle rebuilds it with the people around you. You join a pod of three to six
friends and the pod wakes each other for suhoor. You tap **I'm up**, you see who else is
awake, and whoever hasn't checked in gets surfaced to the rest of the pod with a one-tap
call button — because a browser notification can't wake a sleeping person at 4 ams, but a
friend calling can.

On the same pod sit the other pieces of the structure that went missing: who's hosting
iftar tonight and who needs a seat, and a shared Quran goal where the pod claims juz and
finishes the khatm together.

**One pod, one prayer-time clock, one month.**

Built for [BuildGood](https://build.launchgood.com/) — Productivity track.

---

## Features

| | |
|---|---|
| **Tonight** | Live countdown to the suhoor window and to fajr, one-tap check-in, pod roster showing who's awake, tap-to-call for anyone still asleep 20 minutes in, and a streak that belongs to the pod rather than the individual |
| **Iftar table** | Open a table with a place, time and seat count; pod members claim seats so nobody breaks their fast alone |
| **Khatm together** | A 30-juz grid the pod claims and completes as one unit, with shared progress |
| **Pod** | Join by 6-character code; step through nights to preview the month |

## Run it

No build step, no dependencies to install.

```bash
git clone <your-repo-url>
cd suhoor-circle
python3 -m http.server 8080      # or: npx serve .
```

Open <http://localhost:8080>.

## Demo mode vs live mode

Out of the box the app runs in **demo mode**: creating a pod seeds three podmates, three
clean nights of history, an open iftar table and a partly claimed khatm, so every screen
is populated and the whole flow is clickable. State saves to `localStorage`.

For **live mode** — real pods shared across real phones:

1. Create a free project at [supabase.com](https://supabase.com).
2. Paste `supabase-schema.sql` into the SQL editor and run it.
3. Put your project URL and anon key into `config.js`.

The app detects the keys and switches stores. No other change.

## Prayer times

Fetched from the [Aladhan API](https://aladhan.com/prayer-times-api) for the Ramadan month
by latitude and longitude, cached in `localStorage`, with a fallback so the app still runs
offline. Nights are keyed by Ramadan day (1–30) rather than calendar date, which keeps the
demo seedable and avoids the midnight-rollover bug where "tonight" spans two dates.

## Design

Portuguese and North African azulejo tilework — deep indigo, saffron, olive and cream,
with hand-drawn SVG tile and motif patterns. Display type is Petit Formal Script; text is
Cormorant Garamond.

## Stack

Vanilla JS, no framework, no bundler. Supabase for the optional backend. Deploys as static
files anywhere.

## Licence

MIT
