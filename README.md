# KhataFlow

A Round 2 prototype for voice-led bookkeeping by Indian merchants. Speak a sale or payment, review and correct the draft, and explicitly confirm before it enters a local ledger. Seeded sample data is provided for demonstration.

## Start with Docker

```sh
docker compose up --build
```

Open **http://localhost:8000**. No API key or `.env` is needed. SQLite data persists in the `ledger_data` Docker volume. The application uses port 8000. The optional `.env.example` documents configuration; Compose itself provides defaults.

## Run without Docker

Requires Python 3.10 or newer; no external Python packages are needed.

```sh
python3 server.py
```

Open http://localhost:8000. To keep local data somewhere else, set `DATA_DIR` before starting; `PORT` changes the server port, and `HOST` defaults to `127.0.0.1`. Compose sets `HOST=0.0.0.0` inside the container and publishes port 8000. This prototype is intended to run locally; it has no authentication and should not be exposed as a multi-user production service.

## Voice: Wispr Flow first

KhataFlow is built to be spoken to through **Wispr Flow**. Open the Assistant page and the dictation field is already focused.

1. Hold your Flow shortcut (Fn on Mac, Ctrl + Win on Windows, the Flow keyboard or bubble on mobile) and speak.
2. KhataFlow recognises the dictated text (a paste or machine-speed burst, never ordinary typing) and sends it after a short, visible countdown. Press **Esc**, tap **Edit first**, or keep typing to stop it; untick *Auto-send after dictation* to always press Enter yourself.
3. With a draft open, keep talking: “nahi, 6000 aaye the”, “Friday tak”, “Sharma wale”, then “haan” to save or “cancel” to discard.

If Flow fires while nothing is focused, KhataFlow catches the text and puts it in the field. The browser microphone (Web Speech API, `hi-IN`) remains as an alternative input.

## Six languages

Pick **Hinglish, English, हिन्दी, ગુજરાતી, বাংলা or தமிழ்** from the switcher in the top bar (or open `/?lang=bn`). The whole interface, the assistant's spoken replies, the browser microphone's language, dates and the WhatsApp message to the supplier all follow. The offline engine understands dictation in every one of them: native digits (১২,৫০০ / ૧૨,૫૦૦), regional words for sale, payment, baaki, currency and units, and case endings on names (রমেশকে, રમેશને, ரமேஷுக்கு all resolve to *Ramesh Sharma*). Translations live in `i18n.js`; `tests/i18n.test.js` checks every language has every string.

## Understanding without an API key

`parser.js` is KhataFlow's offline understanding engine. It runs in the browser, needs no key or network, and handles:

- **Amounts in any form:** `12,500`, `1,25,000`, `₹5000/-`, `2.5k`, `15 hazaar`, `saat hazar`, `बारह हजार पाँच सौ`, `साढ़े बारह हज़ार`, `dedh lakh`, `paune do sau`, `twelve thousand five hundred`.
- **Who paid whom:** “Ramesh *ko* maal diya” (sale), “Ramesh *ne* 5000 diye” (payment received), “Ramesh *ko* 5000 payment ki” (outgoing, so not recorded as a receipt), rent and other expenses.
- **Every amount's role** from the words around it: sale, received (including “2000 cash aur 3000 UPI”), *baaki* (derives or cross-checks the balance), “poora payment”, “aadha cash”, “udhaar”.
- **Customers:** transliteration-aware matching (रमेश ≈ Ramesh), honorifics (bhai, ji, seth), surnames (“Sharma ji”), ambiguous first names (asks which one), and new customers.
- **Items:** “3 peti chai aur 5 kg cheeni” is mapped to stock items (chai → Tea, cheeni → Sugar), so stock is deducted on save.
- **Dates:** “Friday tak”, “5 tarikh tak”, “agle hafte”, “10 din mein” (due dates); “kal … diya tha”, “3 din pehle” (transaction date).

It never guesses. Conflicting amounts (“5000 thi ya 15000”), negative or sub-paise values, and amounts with no clear role are left blank and the assistant asks. Every filled field records the words it came from; the Insights page shows this trace. With `INCEPTION_API_KEY` set, Mercury 2 interprets intent and amounts, and the offline engine still supplies dates and stock mapping, or takes over if Mercury is unavailable.

Speech recognition accuracy depends on Flow or the browser. Every draft is reviewed before it is saved.

## Financial behaviour

Amounts are stored in integer paise. Sales and payments contribute separately to outstanding balances and today's collections. The server validates requests and prevents duplicate submissions using an idempotency key. Demo data is synthetic. This is not a production accounting system; it has no user accounts, backup or access controls.

## Files

- `server.py`: HTTP API, validation and SQLite persistence.
- `index.html`, `styles.css`, `app.js`: interface, Wispr Flow dictation and browser interaction.
- `parser.js`: offline understanding engine (no API key), six languages.
- `i18n.js`: interface strings for all six languages.
- `Dockerfile`, `docker-compose.yml`: self-contained launch configuration.

## Expanded intelligence lab

- Set `INCEPTION_API_KEY` in a local `.env` file (see `.env.example`) to use Inception Mercury 2 in the main assistant. The utterance and most recently confirmed customer name are sent to Inception for interpretation; the key remains on the server. Model-generated drafts require review and confirmation and can be wrong.
- Without a key, the app runs entirely on the offline engine described above. If Mercury is configured but unavailable, the offline engine answers instead.
- Customer candidate lookup and receipt-text matching are explainable heuristics, not machine learning. Receipt text is pasted manually; there is no OCR or payment verification. They do not modify the ledger.
- The speech lab inspects typed transcripts; it does not measure microphone recognition accuracy. Cash-flow what-ifs use recorded balances and unambiguous dates; they are not AI forecasts. Synthetic demo data does not demonstrate real-world performance.

## Business dashboard and data quality

The dashboard shows recorded sales, collections, sale-entry counts, day and rolling-week comparisons, 14 days of activity, weekday averages across days with entries, and comparisons for an explicitly selected festival window. Today is partial; missing entries are not proof of no business. No profit, actual order count, forecast or causal festival effect is calculated. Business date can be corrected in the review before saving; earlier entries without a date fall back to their creation day in India.

The default store contains labelled synthetic demo records. To create an empty ledger on first startup, run `DEMO_DATA=0 docker compose up --build`. This setting does not delete or change an existing volume. Cross-origin checks are not authentication: do not put real merchant data into this prototype or expose it publicly. Post-save corrections and backups are not implemented.

## Stock and supplier drafts

Add stock items with a current whole-unit count, a low-stock threshold and a target. Saving a matching item name updates its values. A reorder draft includes items at or below their threshold, with quantity equal to target minus current stock. Itemised sales reduce the selected stock quantities atomically when the sale is confirmed. Sales without item details leave stock unchanged; unmatched or unspecified products require selection. Use the same microphone to say “supplier order” or use the reorder button. Enter a WhatsApp number with country code and review the editable message before opening WhatsApp. The merchant must send it there; the prototype does not send or confirm delivery. No supplier number is stored.

Open the app through the Python or Docker server rather than opening the HTML file directly: the app needs its API to load ledger and stock data. The stylesheet and scripts are packaged alongside the HTML.

## Sample data

A fresh default demo store is populated with synthetic sales over approximately eight weeks and example stock. Customers and transactions marked “Demo” are fictitious. Existing non-demo ledgers are never automatically populated. `python3 seed_demo.py` explicitly adds sample history without replacing existing records; use only in a demo database. Existing user-entered records are not automatically corrected or reversed. Recent ledger entries show at most 100 records; analytics uses the full ledger.
