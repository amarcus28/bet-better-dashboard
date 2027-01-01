# Bet Better results

Static dashboard for placed-bet results. The betting bot stays in its private
repository and writes each placed bet to Supabase. This site reads that
database in the browser. GitHub Pages serves the page from `docs/`.

The page rebuilds the pivots in the browser:

- profit, stake, ROI, and record
- league × book, market × book, and month × book
- the bet log

There is no live link to the spreadsheet. Order ids are not readable from
this page.

`bovada.html` shows Bovada parlay boosts, kept apart from the main results. The
Bovada booster bot copies them from its sheet to the `bovada_picks` table after
each run, and the page reads the `dashboard_bovada_picks` view. Stakes and results
entered on the page are saved through the `save_bovada_bet` function, and the bot's
next run copies them to the sheet. It has its own
stylesheet, `bovada.css`, in the same look as the other pages.

`missed.html` shows the bets the bot didn't place, and why. It shares its look
(`site.css`) and most of its code (`shared.js`) with the results page.

Site: https://amarcus28.github.io/bet-better-dashboard/

## Local preview

```sh
python3 -m http.server 8000 --directory docs
```

Open `http://127.0.0.1:8000`.
