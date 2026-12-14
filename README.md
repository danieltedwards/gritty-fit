# GRIT — coaching & fitness tracker

A phone-first coaching app. Clients install it to their home screen (no App Store), follow the
training plans you publish, and log food, workouts, weigh-ins, habits and check-ins. You see
everyone from the **Coach dashboard**. It works offline; everything syncs when online.

- **Coach setup (one time):** see [Coach setup](#coach-setup-one-time) below.
- Without signing in, GRIT still works as a private, on-device tracker.

## What's in it

| Tab | What you do there |
| --- | --- |
| **Today** | Dashboard: quick-add buttons, a backup reminder when one is due, your week-so-far score, daily accountability checklist (with streaks), calories vs. target, workouts this week, weight trend and distance to goal, active goals with countdowns, and a journal prompt. |
| **Food** | **GRIT Nutrition plan**: enter your stats once (Food → Start) and pick **Cut / Maintain / Build**. Every day you get calories, protein, carbs and fat for that day's training (**Rest / Light / Moderate / Heavy**, from your weekly schedule; change any day with one tap) and a meal-by-meal plan built around **when you train** (pre-workout, workout shake, post-workout), with exact amounts of the foods you like. Per meal: **Log suggestion**, **Swap**, **📖 Choose a meal** (your saved meals + your coach's recipes, ranked by how well they fit that meal and scaled to its protein), **+ Food**, and **⭐ Save as meal**. Plus food search, barcode scanning, one-tap re-add, 14-day chart. |
| **Train** | **Coach programs**: choose a plan (Training → Choose a plan), see where you are (week, effort target, deload), and run each day set by set: prescribed sets × reps, tempo, rest and cues, last session's numbers pre-filled, double-progression hints ("all sets hit 8 → add weight"), lower-body primer checklist, supersets, automatic rest timer, resume after closing the app. Weekly cardio target. Plus free-form workouts, one-tap **Repeat**, and **Lifts & PRs** with estimated 1-rep max charts. |
| **Body** | Weigh-ins plus body fat %, muscle mass, and tape measurements (waist, chest, hips, arm, thigh, neck), all with trend charts. **Progress photos**: take or upload, then tap any two to compare side by side with the weight on each date. |
| **Goals → Week** | Weekly accountability review: a score for the week (calories on target, workouts vs. goal, habits, journal), weight change, PRs, your wins, and the "tomorrow I will…" commitments you made, so you can check yourself. Step back through past weeks. |
| **Goals** | Daily journal check-in (mood, energy, hunger, one win, honest notes, tomorrow's commitment), goals with target dates and your "why", and the daily habits that drive the Today checklist. |
| **⚙ Settings** | Name, lb/kg (switching converts existing entries), calorie/protein/workout targets (or **calculate them** from height, age, weight, activity and how fast you want to lose or gain), goal weight, **backup export/import**, erase., **Import from Apple Health**. |

## Coach setup (one time)

GRIT uses **Supabase** (free tier) for accounts and sync. The project URL and publishable key are
in `config.js`. You do these steps once, in the Supabase dashboard (supabase.com → your project):

**1. Create the database.** Left menu **SQL Editor** → **New query** → paste the whole of
[`supabase/schema.sql`](supabase/schema.sql) → **Run**. You should see "Success. No rows returned".
(Safe to run again later; it only adds what's missing.)

> **Updating:** when a new GRIT version adds database features, paste `supabase/schema.sql` into the SQL
> Editor and Run it again. It's safe to repeat. (Nutrition plans + photo sharing need the version from
> Nov 3, 2026.)

**2. Tell Supabase where the app lives.** **Authentication → URL Configuration**:
- **Site URL**: `https://danieltedwards.github.io/gritty-fit/`
- **Redirect URLs** → **Add URL**: `https://danieltedwards.github.io/gritty-fit/`

**3. Put a sign-in code in the emails.** Phones open email links in the browser, not in the
installed app, so GRIT signs people in with a code. **Authentication → Emails** (Templates):
in **both** "Magic Link" and "Confirm signup", replace the message body with:

```html
<h2>Your GRIT sign-in code</h2>
<p>Enter this code in the app:</p>
<p style="font-size:28px;font-weight:bold;letter-spacing:4px">{{ .Token }}</p>
<p>Or open this link on this device: <a href="{{ .ConfirmationURL }}">Sign in to GRIT</a></p>
```
Subject: `Your GRIT sign-in code`. Save each.

**4. Become the coach.** On your phone open GRIT → ⚙ Settings → **Sign in with email** → enter the
code → in Settings → Account tap **Set up this account as the coach** (works once, for the first
account only). Then **Coach dashboard** → **Plan library** → **Add** next to the built-in plan.

**5. Before inviting clients: connect an email service.** Supabase's built-in sender only emails
members of your Supabase team, about 2 emails an hour: fine for testing with your own address, not
for clients. **Authentication → Emails → SMTP Settings** → enable custom SMTP using a free provider:
- **Resend** (3,000 emails/month free; needs a domain you own, e.g. gritcoaching.com), or
- **Brevo** (300 emails/day free; can send from a verified address).
Then **Authentication → Rate Limits** → raise "emails sent per hour" (e.g. 30).

**6. Invite a client.** Coach dashboard → **Invite client** → **Share invite**. They open the link on
their phone, add GRIT to the home screen, and sign in with their email. They appear in your client
list (they can also type the code in Settings → Account → Enter invite code).

### What the coach dashboard does
- **Clients**: last active (red if 3+ days quiet), workouts / food-logging days / journal days in the
  last 7 days, latest weight and change vs a week ago, current plan, unread messages.
- **Open**: see the client's whole app (Today, Food, Train, Body, Goals) read-only.
- **Message**: send notes; they appear on the client's Today screen until they tap "Got it".
- **Targets**: set calories, protein, carbs, fat, workouts/week; applied on their next sync.
- **Plans**: choose which "Selected clients" plans each client may pick.
- **Plan library**: add plans, set each to **All clients** or **Selected clients**, hide/publish.
- **Recipe library**: **+ New** (ingredients from the food search; macros per serving are calculated),
  tags (breakfast, post-workout, …), instructions, hide/publish, or **Upload** a recipe file (JSON). Clients
  see published recipes under **Choose a meal**, scaled to each meal's targets.

### Writing and editing plans
Coach dashboard → **Plan library**:
- **✏️ Edit** any plan: details, week-by-week guide (effort, deload), days (add, remove, reorder,
  rename, focus, body region, warm-up, optional), blocks and supersets, exercises (sets, reps, tempo,
  rest, type, effort, cue, each side, bodyweight), warm-ups, weekly cardio target, **weekly extras**
  (Pilates, yoga, CrossFit, classes…) and your coaching notes. **Save as new plan** duplicates it.
- **+ New** starts a blank plan (hidden from clients until you tap **Publish**).
- **Select** (Plan library or Recipe library header) turns on checkboxes: filter by name or tag, **Select all shown**, then
  **Delete** or **✏️ Edit** them all at once. Plan edits: publish/hide, who sees it, a warm-up on every (lower/upper/full-body)
  day, text added to every day's instructions, a coaching note, weekly cardio, tags, coach name, load jumps. Recipe edits:
  show/hide, tags, prep time, source, a line added to the instructions. The last bulk change has an **Undo** button.
- **Customize** (on a client) creates that client's own copy of their current plan and opens it in
  the editor. Only they see it; their app switches to it on the next sync and keeps their start date,
  logged numbers and PRs (history follows the exercise, so keep exercise names/ids for swaps you want
  to count as "the same lift").

### Privacy
Every table has row-level security: clients can only read and write their own data; the coach can
read (not edit) data of clients on their roster; nobody else can read anything. The publishable key
in `config.js` is meant to be public. Never put the `service_role` key or database password in the
app. Health information is sensitive: keep medical details to short notes, and check what rules
apply to your coaching business.

## GRIT Nutrition (how the numbers work)

One method that combines **RP** (calories first, protein by bodyweight, carbs scaled to training,
nutrients timed around training), the **Vertical Diet** (easy-to-digest, nutrient-dense staples;
adjust carbs first) and the **Zone** (blocks / hand portions so you can eat without a scale).

- **Maintenance**: Mifflin–St Jeor (or Katch–McArdle when body-fat % is known) × daily activity, plus
  training: light +2, moderate +4, heavy +6.5 kcal per lb of bodyweight.
- **Goal**: cut 0.4 / 0.6 / 0.9 % of bodyweight per week (gentle / standard / aggressive); build
  0.2 / 0.35 / 0.5 %; never below a safe floor (1,200 F / 1,500 M, or 90% of BMR).
- **Protein** 1.0 g/lb on a cut, 0.9 g/lb otherwise (×0.8 at higher body fat). **Fat** steady every day
  (≥ 0.3 g/lb; 25–30% of rest-day calories). **Carbs** fill the rest, so they rise with training.
- **Meals**: carbs and fat are weighted around training (pre 1.5×, shake 2×, post 2.5× carbs; little fat
  near training); suggested amounts use the client's preferred staples.
- A health question flags pregnancy, medical conditions affecting diet, or eating-disorder history:
  those clients start at maintenance and are marked for coach review.
- Coach → client → **Targets**: calories ± per day and protein override, applied on their next sync.

## Where the food data comes from

| Source | What | Needs internet? |
| --- | --- | --- |
| **Built-in database** (`foods.json`) | ~7,300 common foods (meats, eggs, grains, fruit, veg, dairy, restaurant items) from the **USDA FoodData Central** SR Legacy dataset, with real portion sizes. Everyday foods are boosted so "eggs", "rice", "steak" or "beer" find the obvious thing first. | No. Loaded on the first search, then cached |
| **Open Food Facts** | Packaged and brand-name foods by search or barcode. Free, crowd-sourced, no account or API key. Coverage of US products is good but not complete; if a barcode isn't found, enter the label once and it shows under *Recent* after that. | Yes |
| **Your own log** | Anything you've logged before, with your numbers. | No |

Barcode scanning uses the phone's camera. Android Chrome has a scanner built in; on iPhone the app
loads a small open-source scanner (`barcode-detector`, from jsDelivr) the first time you tap **Scan**.
You'll be asked for camera permission once.

To rebuild `foods.json` from a newer USDA release, see `tools/` (not needed for normal use).

## Apple Watch / Apple Health

Web apps can't read Apple Health directly (Apple only allows that for App Store apps), so a free
**Apple Shortcut** reads it and copies a short summary, and GRIT pastes it in.
Steps, active calories, exercise minutes, sleep, resting heart rate and weight/body fat come in.
Habits like "10,000 steps" and "7+ hours sleep" tick themselves, and duplicates are skipped.

### Build the Shortcut (one time, ~5 minutes)

Open the **Shortcuts** app → **+** → name it **GRIT Health**. Add these actions in order
(search for each name in the action search bar). Tip: after each **Find Health Samples**, tap the
filter rows to set them exactly as listed.

**1. Steps**
- **Find Health Samples** → *Type* is **Steps**, *Start Date* is **today**, *Group By* **Day**
- **Set Variable** → name it `Steps`

**2. Active calories**
- **Find Health Samples** → *Type* is **Active Energy**, *Start Date* is **today**, *Group By* **Day**
- **Set Variable** → `Active`

**3. Resting heart rate**
- **Find Health Samples** → *Type* is **Resting Heart Rate**, *Sort by* **Start Date**, *Order* **Latest First**, *Limit* **1**
- **Set Variable** → `RHR`

**4. Weight** (skip if you weigh in by hand in GRIT)
- **Find Health Samples** → *Type* is **Weight**, *Sort by* **Start Date**, **Latest First**, *Limit* **1**
- **Set Variable** → `Weight`
- Optional, same again with *Type* **Body Fat Percentage** → **Set Variable** `BodyFat`

**5. Sleep** (optional)
- **Find Health Samples** → *Type* is **Sleep Analysis**, *Start Date* is **in the last 1 days**,
  add filters *Value* is not **Awake** and *Value* is not **In Bed**
- **Get Details of Health Samples** → **Duration**
- **Calculate Statistics** → **Sum**
- **Set Variable** → `Sleep`

**6. Exercise minutes** (your green Exercise ring)
- **Find Health Samples** → *Type* is **Exercise Minutes** (may be listed as *Exercise Time*), *Start Date* is **today**, *Group By* **Day**
- **Set Variable** → `Exercise`

> **Workouts:** Apple's Shortcuts can't read individual watch workouts (there's no *Workouts* type
> in Find Health Samples), so log sessions in the **Train** tab — that's where your sets and PRs go
> anyway. Calories burned in workouts are already included in **Active**. If a future iOS adds a
> workouts option, the app still accepts a `Workouts:` section (one line per workout:
> `name ; start date ; duration ; calories`).

**7. Build the summary** — add a **Text** action and type exactly this, inserting each variable
where shown (tap the variable bar above the keyboard):

```
GRITTYFIT
Steps: [Steps]
Active: [Active]
Exercise: [Exercise]
Sleep: [Sleep]
Resting HR: [RHR]
Weight: [Weight]
Body Fat: [BodyFat]
```
Leave out any lines for sections you skipped.

**8. Finish**
- **Copy to Clipboard** (input: the Text from step 7)
- **Show Notification** → "Health copied — open GRIT and tap Paste"

Tap **▶︎** once to run it. iPhone asks which Health data the Shortcut may read: **Turn On All** → **Allow**.

### Use it

1. Run **GRIT Health** (from the Shortcuts app, a home-screen icon, a widget, or Siri: "GRIT Health").
2. Open GRIT → **Update from Apple Health** on Today (first time: **⚙ Settings → Import from Apple Health**).
3. Tap **Paste from Shortcut** → iPhone shows a small **Paste** bubble, tap it → check the preview → **Import**.

### Make it automatic (optional)

Shortcuts → **Automation** → **+** → **Time of Day** → e.g. 9:00 PM, Daily → **Run Immediately** →
pick **GRIT Health**. Each evening you'll get the notification; open GRIT and tap Paste.

### Troubleshooting

- **"That doesn't look like the Shortcut's output"**: the text must start with `GRITTYFIT`. Run the Shortcut again right before pasting (copying anything else replaces it).
- **A number is missing**: open the Shortcut and check that section's filters; an empty line just means Health had no data for it.
- Everything is shown before it's saved, so you can untick anything that looks wrong.

## Where your data lives

Everything is saved on the phone first (IndexedDB), so the app is fast and works offline.
When signed in, every change syncs to the GRIT database (Supabase) and to your other devices; the
coach can read it. Signed out, data stays only on that device (use **Settings → Export backup**).
Progress photos stay on the phone unless the client opens a photo and turns on **Share with my
coach** (or **Share all**). Shared photos go to a private storage bucket that only that client and their
coach can open; unsharing deletes the coach's copy.

## Put it on your phone (free)

It's a folder of static files (HTML, CSS, JS). Any free static host works. Pick one:

**Option A: Cloudflare Pages (recommended; free, no expiry)**
1. Make a free account at <https://pages.cloudflare.com>.
2. *Create a project → Direct Upload*, then drag this whole folder in.
3. Open the `*.pages.dev` URL it gives you on your phone.

**Option B: Netlify Drop**: drag this folder onto <https://app.netlify.com/drop>
(sign up free so the site doesn't expire).

**Option C: GitHub Pages**: put these files in their own repo and enable Pages
(Settings → Pages → Deploy from a branch → `/ (root)`). Public is fine: the code has no personal
data in it, since your data never leaves your phone. (Pages on private repos needs a paid GitHub plan.)

Then **add it to your home screen**:
- **iPhone (Safari):** Share button → *Add to Home Screen*.
- **Android (Chrome):** ⋮ menu → *Install app* / *Add to Home screen*.

It then opens full-screen with its own icon and keeps working without signal.

> Use the same URL every time. Each web address has its own separate storage.

## Run it locally

```bash
python3 -m http.server 8080   # then open http://localhost:8080
```

## Updating the app

After changing any file, bump `VERSION` in `sw.js` (e.g. `gritty-fit-v2`) and re-upload.
Phones pick up the new version the next time the app opens with a connection. Your data is untouched.

## Files

```
index.html            page shell + bottom tab bar
app.css               styles (light + dark mode follow the phone setting)
app.js                all screens, forms, and logic
food-lookup.js        food search, Open Food Facts, barcode scanning
health.js             parses the Apple Health Shortcut's summary
cloud.js              sign-in, sync, coach dashboard, invites, messages, targets
editor.js             plan editor (templates and client versions)
recipes.js            coach recipe library (editor, upload)
config.js             Supabase URL + publishable key
vendor/supabase.js    Supabase client library (v2.117.3), bundled for offline use
supabase/schema.sql   database tables + row-level security (run once in Supabase)
nutrition.js          GRIT Nutrition: targets by day type, meal plan (simple/precise), setup
training.js           plans, program guide, workout logger, rest timer
plans/                training plans (JSON) — see plans/README.md
foods.json            built-in USDA food database (per 100 g + portions)
db.js                 on-device storage (IndexedDB)
charts.js             small SVG charts (no libraries)
sw.js                 offline cache
manifest.webmanifest  install-to-home-screen metadata
icon*.{svg,png}       app icons
```

No build step and no dependencies.
