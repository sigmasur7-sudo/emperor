# EMPEROR private files gateway: pilot runbook

Scope of this phase: 5 legacy photos copied to R2 + one new test upload (original and compressed) + authorization tests.
Not in this phase: the remaining 31 photos, the new upload in the app, deleting or editing any Firebase data.

## 0. What the pilot changes

| Thing | Before | After pilot |
|---|---|---|
| Firebase `photos/{id}` (old docs) | base64 in `data` | unchanged |
| Firebase `photos/m_{id}` (new) | none | 5 docs, `quality: legacy_compressed`, `hasOriginal: false` |
| Firebase `photos/p_{id}` (new) | none | 1 test doc with original + compressed |
| Firebase `audit` | existing | new rows only (append-only) |
| R2 bucket `emperor-files-private` | none | 5 display objects + 2 test objects |
| App | unchanged | unchanged |

## 1. Prerequisites (owner)

Cloudflare
1. Account in the name you chose (currently personal). Turn on 2-step verification.
2. Enable R2 in the dashboard (accept terms; it may ask for a payment method. Free tier: 10 GB storage).
3. Do not enable the public `r2.dev` URL or attach any custom domain to the bucket.

Firebase / Google Cloud (project `emperor-72de6`)
1. Service account dedicated to the Worker, with role **Cloud Datastore User** only (`roles/datastore.user`). Download its JSON key, store it outside the repo (for example `~/secrets/emperor-sa.json`), and delete it after step 4.
2. Identity Toolkit API enabled (normally on by default for Firebase Auth).
3. Test accounts in Authentication (email + password), each with a Firestore `users/{uid}` document:
   - engineer: an existing engineer email (`role: "eng"`)
   - foreman in scope: `role: "fore"`, `active: true`, `buildings: ["C2"]`, `perms: {photos: true, inspect: true}`
   - foreman out of scope: `role: "fore"`, `buildings: ["C4"]` (so it cannot see C6 test items)
   - manager: `role: "mgr"`, `active: true`, `buildings: []`

Local machine
1. Node.js 18 or newer. On Windows use Git Bash. (The scripts were only syntax-checked here, not run against Cloudflare.)
2. This folder: `cd /home/claude/emperor/worker`

## 2. Deploy (step by step)

```bash
# 2.1 log in to Cloudflare (opens a browser window)
npx wrangler login

# 2.2 create the private bucket (no public access)
npx wrangler r2 bucket create emperor-files-private

# 2.3 store the service account JSON as a Worker secret (from a file, not pasted in a terminal history)
npx wrangler secret put FIREBASE_SA < ~/secrets/emperor-sa.json

# 2.4 deploy the Worker
npx wrangler deploy
# Copy the printed URL, for example https://emperor-files.<your-subdomain>.workers.dev
export WORKER_URL="https://emperor-files.<your-subdomain>.workers.dev"

# 2.5 health check (expects {"ok":true})
curl -s "$WORKER_URL/api/health"

# 2.6 delete the local key file now
rm -f ~/secrets/emperor-sa.json
```

## 3. Get test tokens (run right before testing; tokens last 1 hour)

```bash
API_KEY=$(grep -o 'apiKey: *"[^"]*"' ../config.js | head -1 | sed -E 's/.*"([^"]*)"/\1/')

get_token() {  # usage: get_token email   (prompts for the password, never stored)
  read -r -s -p "password for $1: " PW; echo
  curl -s "https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=$API_KEY" \
    -H 'Content-Type: application/json' \
    -d "{\"email\":\"$1\",\"password\":\"$PW\",\"returnSecureToken\":true}" \
  | node -pe 'JSON.parse(require("fs").readFileSync(0)).idToken'
  unset PW
}

export TOK_ENG=$(get_token "engineer@example.com")
export TOK_FORE_IN=$(get_token "fore.in@example.com")
export TOK_FORE_OUT=$(get_token "fore.out@example.com")
export TOK_MGR=$(get_token "manager@example.com")
```

## 4. Migrate the 5 legacy photos

Create `pilot-items.json` (keep it out of git; it is ignored by `.gitignore`):

```json
{"items":[
  {"photoId":"REPLACE_1","building":"C2","floor":0,"apt":1,"section":"..."},
  {"photoId":"REPLACE_2","building":"C2","floor":0,"apt":2,"section":"..."},
  {"photoId":"REPLACE_3","building":"C2","floor":1,"apt":1,"section":"..."},
  {"photoId":"REPLACE_4","building":"C2","floor":1,"apt":2,"section":"..."},
  {"photoId":"REPLACE_5","building":"C2","floor":2,"apt":1,"section":"..."}
]}
```

```bash
curl -s -X POST "$WORKER_URL/api/admin/pilot-migrate" \
  -H "Authorization: Bearer $TOK_ENG" -H 'Content-Type: application/json' \
  --data @pilot-items.json > pilot-migrate-report.json
cat pilot-migrate-report.json
```

Each row shows `ok`, `newId`, `size`, `sha256`. A failed row shows `error` and nothing else was written for it.

## 5. Run the tests

```bash
export IN_BUILDING=C2 OUT_BUILDING=C6
export TOK_EXPIRED="<an old token, if you have one; optional>"
node scripts/pilot-test.mjs
```

The script exits with code 0 only if every check passes. It writes `pilot-report.md` with:
- every check, pass or fail, and its details
- the migration table (legacy compressed, with no original)
- the bytes uploaded in this run

Check R2 usage in the dashboard (R2 > bucket > Metrics) and paste the storage number into the report.

## 6. Rollback (if the pilot fails or you want it removed)

The pilot only adds new objects and new documents. The app still reads the old base64 photos, so the app is not affected by a rollback.

```bash
# 6.1 delete the R2 objects listed in the report (key field in pilot-migrate-report.json,
#     and origKey/dispKey of the test upload shown in pilot-report.md)
npx wrangler r2 object delete "emperor-files-private/<key>"

# 6.2 delete the new Firestore documents in the console: photos/m_* (5 docs) and photos/p_* (test doc)
#     Console: https://console.firebase.google.com/project/emperor-72de6/firestore

# 6.3 optional: remove the Worker
npx wrangler delete
```

Audit rows written by the pilot stay in `audit` on purpose (the collection is append-only).
Old `photos/*` documents are never modified by this runbook.

## 7. What is intentionally not tested here
- Expired signed links: this phase uses headers, not links. Tested in the session/video phase.
- Android WebView and browser rendering through a cookie: session phase.
- Remaining 31 photos and the app's new upload path: after the pilot report is approved.
