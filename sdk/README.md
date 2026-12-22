# TeraDrive + Build Studio integration

Build Studio-র প্রতিটি ইউজারের জন্য **অটোমেটিক একটা TeraDrive free account** তৈরি হবে
(তার Build Studio ইমেইল/Gmail দিয়েই), আর সেই ইউজারের সাইটের সব image / video / file
TeraDrive-এ সেভ হবে। ইউজার নিজেই চাইলে ওই একই ইমেইল দিয়ে TeraDrive-এ লগইন করে তার
ড্যাশবোর্ড দেখতে পারবে।

This folder contains everything Build Studio needs:

| File | Purpose |
| --- | --- |
| `teradrive.ts` | Universal client — `TeraDriveClient` (upload/list/delete/quota) + `TeraDrivePartner` (server-side provisioning). No dependencies, works in browser **and** Node 18+. |
| `TeraDriveMediaManager.tsx` | Drop-in React media library (drag & drop, gallery, quota bar, delete). |
| `README.md` | This guide. |

---

## How it works

```
Build Studio user (Gmail)
        │  clicks "Enable storage"
        ▼
Build Studio backend ──(X-Partner-Key)──▶ TeraDrive  /api/partner/provision
        │                                   creates Supabase account + free plan + API key
        ▼
stores { teradriveUid, apiKey } in Build Studio DB
        │
        ▼
Browser uploads files ──(X-API-Key)──▶ TeraDrive  /api/v1/upload
        │                                   returns permanent cdnUrl
        ▼
page embeds  <img src={cdnUrl}> / <video src={cdnUrl}>
```

The per-user `td_live_...` key lives **only on your Build Studio backend**. The
browser never sees the partner secret, and each user only ever gets their own key.

---

## 1. TeraDrive side (one-time setup)

TeraDrive is already built — you just enable the partner API and read one value off
it.

1. **Set two environment variables** on TeraDrive (Render → your service → Environment):

   | Variable | Value |
   | --- | --- |
   | `PARTNER_API_SECRET` | a long random string you generate, e.g. `openssl rand -hex 32`. This is the key Build Studio's backend will send. |
   | `SUPABASE_SERVICE_ROLE_KEY` | already required by TeraDrive (used to create the user accounts). |

2. Restart the TeraDrive service (env changes need a restart).

3. Note your TeraDrive URL — e.g. `https://teradrive.onrender.com`. That is
   `TERADRIVE_BASE_URL` for Build Studio.

> Without `PARTNER_API_SECRET` the `/api/partner/*` endpoints stay **disabled (503)**,
> so nothing can be provisioned by accident.

---

## 2. Build Studio backend (provision on "Enable")

Copy `sdk/teradrive.ts` into Build Studio (e.g. `src/lib/teradrive.ts`). On your
server (Node/Express/Fastify/etc.):

```ts
import { TeraDrivePartner } from './lib/teradrive';

const partner = new TeraDrivePartner({
  baseUrl: process.env.TERADRIVE_BASE_URL!,      // https://teradrive.onrender.com
  partnerKey: process.env.TERADRIVE_PARTNER_KEY!, // == PARTNER_API_SECRET on TeraDrive
});

// One endpoint your "Enable storage" button hits.
app.post('/api/storage/enable', requireBuildStudioLogin, async (req, res) => {
  const user = req.user; // your Build Studio user (must have an email)

  // Idempotent: if this user already has a key, don't create a second one.
  const saved = await db.getTeradrive(user.id);
  if (saved) return res.json({ connected: true, quotaBytes: saved.quotaBytes });

  const result = await partner.provision({
    email: user.email,
    name: user.name,
    partner: 'build-studio',
    origins: ['https://your-build-studio.com'], // browser origins allowed to use the key
    scopes: ['upload', 'read', 'delete'],        // drop "delete" if you don't need it
  });

  // Persist these on YOUR server. result.apiKey is shown only once.
  await db.saveTeradrive(user.id, {
    uid: result.account.uid,
    apiKey: result.apiKey,
    quotaBytes: result.quota.quotaBytes,
  });

  res.json({ connected: true, quotaBytes: result.quota.quotaBytes });
});

// Hand the key to the logged-in user's browser (their own key only).
// Proxying uploads through this endpoint instead is even safer, see §Security.
app.get('/api/storage/key', requireBuildStudioLogin, async (req, res) => {
  const saved = await db.getTeradrive(req.user.id);
  if (!saved) return res.status(404).json({ error: 'Storage not enabled yet' });
  res.json({ apiKey: saved.apiKey, baseUrl: process.env.TERADRIVE_BASE_URL });
});

// Optional: billing / status
app.get('/api/storage/status', requireBuildStudioLogin, async (req, res) => {
  const saved = await db.getTeradrive(req.user.id);
  if (!saved) return res.json({ connected: false });
  res.json(await partner.account(req.user.email));
});
```

---

## 3. Build Studio frontend (upload & embed)

### Option A — the ready-made component

```tsx
import { useEffect, useState } from 'react';
import { TeraDriveMediaManager } from './sdk/TeraDriveMediaManager';

export function ProjectMedia({ projectId }: { projectId: string }) {
  const [access, setAccess] = useState<{ apiKey: string; baseUrl: string } | null>(null);

  useEffect(() => {
    fetch('/api/storage/key')
      .then((r) => (r.ok ? r.json() : null))
      .then(setAccess);
  }, []);

  if (!access) return <button onClick={() => fetch('/api/storage/enable', { method: 'POST' })}>Enable storage</button>;

  return (
    <TeraDriveMediaManager
      apiKey={access.apiKey}
      baseUrl={access.baseUrl}
      folder={`project-${projectId}`}
      onUploaded={(file) => console.log('Embed this URL:', file.cdnUrl)}
    />
  );
}
```

### Option B — plain client calls (no UI)

```ts
import { TeraDriveClient } from './sdk/teradrive';

const client = new TeraDriveClient({ baseUrl, apiKey });

const { file, url } = await client.uploadProjectMedia(`project-${projectId}`, pickedFile, {
  onProgress: (p) => console.log(p, '%'),
});
// url is the permanent public URL: use it in <img src={url}> / <video src={url}>
```

**Tip:** upload with `public: true` (the default) to get a permanent `cdnUrl` you can
embed in a user's published website. `public: false` returns short-lived signed URLs
instead (good for private drafts).

---

## API reference

### `TeraDriveClient` (browser / server, uses the user's `td_live_` key)

| Method | Description |
| --- | --- |
| `upload(file, { folder, public, onProgress, signal })` | Upload a `File`/`Blob`. Returns `TeraDriveFile`. |
| `uploadProjectMedia(projectId, file, opts)` | Upload into a project folder, returns `{ file, url }`. |
| `list({ folder, category, q, limit })` | List uploaded files (newest first). |
| `get(fileId)` | Fetch one file record. |
| `remove(fileId)` | Delete a file (needs the `delete` scope). |
| `quota()` | Usage + plan limits. |
| `cdnUrl(fileId)` | Permanent public URL for a public file. |

`TeraDriveFile` = `{ id, name, mimeType, category, sizeBytes, storageBackend, folder, publicAccess, streamUrl, downloadUrl, cdnUrl, createdAt }`.

### `TeraDrivePartner` (server only, uses the partner secret)

| Method | Description |
| --- | --- |
| `provision({ email, name?, partner?, origins?, scopes? })` | Create/find the TeraDrive account + return a fresh API key. |
| `rotateKey({ email, ... })` | Issue a new key for an existing account (old key is revoked). |
| `account(email)` | Account status + quota + key summary. |
| `deprovision(email)` | Revoke the account's key (the account and its files are kept). |

### Underlying TeraDrive REST API

| Endpoint | Auth | Notes |
| --- | --- | --- |
| `POST /api/v1/upload` | `X-API-Key` | `multipart/form-data` with `file`, `folder`, `public` — or raw binary body. |
| `GET /api/v1/files` | `X-API-Key` | `?folder=&category=&q=&limit=` |
| `GET /api/v1/files/:id` | `X-API-Key` | Single file record. |
| `GET /api/v1/files/:id/stream` · `/download` | key or signed token | Inline / forced download. |
| `DELETE /api/v1/files/:id` | `X-API-Key` (`delete` scope) | Delete one file. |
| `GET /api/v1/quota` | `X-API-Key` | Usage + limits. |
| `GET /api/cdn/:id` | public | Permanent URL for `public: true` files. |
| `POST /api/partner/provision` · `/rotate-key` · `/deprovision` | `X-Partner-Key` | Account provisioning. |
| `GET /api/partner/account?email=` | `X-Partner-Key` | Account status. |

Rate limit: **120 requests/min** per key (and 20 provisions/min per IP).

---

## Security notes

- **Keep the partner secret on your server.** `TeraDrivePartner` must only run in
  Build Studio's backend. Never ship `PARTNER_API_SECRET` to the browser.
- **Each user gets their own key.** During provisioning TeraDrive creates a fresh
  `td_live_...` key scoped to that one user's storage. If it ever leaks, only that
  user's own quota is at risk.
- **Restrict the key's `origin`.** Pass `origins: ['https://your-build-studio.com']`
  at provision time; TeraDrive then rejects browser calls from any other site.
- **Least privilege.** Only request the `delete` scope if you actually need delete
  in the UI. Otherwise use `['upload', 'read']`.
- **Even safer (recommended for a public product):** don't hand the key to the
  browser at all. Proxy the upload through your own backend (your server holds the
  key, streams the file to TeraDrive) — then users can never see any key.
- **Claiming the dashboard.** The auto-created account has a random password. The
  user can claim their TeraDrive login anytime with *Forgot password* using the same
  email.

---

## Free plan

Every provisioned account starts on TeraDrive's **free plan** (quota comes from
TeraDrive's own plan config, e.g. 1 GB). When a user needs more, they can upgrade on
TeraDrive directly — the upgraded quota applies to API uploads automatically.
