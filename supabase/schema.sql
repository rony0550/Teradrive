-- TeraDrive — Supabase schema (Firebase / Firestore replacement)
-- Run this once in the Supabase SQL Editor (Dashboard -> SQL Editor -> New query).
-- Column names intentionally keep the original camelCase field names so the
-- client data layer needs no field mapping. Always quote them in SQL.

-- ─────────────────────────────────────────────────────────────────────────────
-- Tables
-- ─────────────────────────────────────────────────────────────────────────────

create table if not exists public."userProfiles" (
  "uid"          text primary key,
  "email"        text not null default '',
  "displayName"  text not null default 'User',
  "photoURL"     text not null default '',
  "quotaBytes"   bigint not null default 1073741824,
  "usedBytes"    bigint not null default 0,
  "language"     text not null default 'en',
  "theme"        text not null default 'light',
  "isSuspended"  boolean,
  "createdAt"    timestamptz not null default now(),
  "updatedAt"    timestamptz not null default now()
);

create table if not exists public."folders" (
  "id"         text primary key,
  "name"       text not null,
  "parentId"   text not null default 'root',
  "ownerId"    text not null,
  "color"      text not null default 'blue',
  "isStarred"  boolean not null default false,
  "isTrashed"  boolean not null default false,
  "trashedAt"  timestamptz,
  "createdAt"  timestamptz not null default now(),
  "updatedAt"  timestamptz not null default now()
);

create table if not exists public."files" (
  "id"              text primary key,
  "name"            text not null,
  "originalName"    text not null default '',
  "folderId"        text not null default 'root',
  "ownerId"         text not null,
  "mimeType"        text not null default '',
  "category"        text not null default 'other',
  "sizeBytes"       bigint not null default 0,
  "storageKey"      text not null default '',
  "isStarred"       boolean not null default false,
  "isTrashed"       boolean not null default false,
  "hasActiveShare"  boolean not null default false,
  "trashedAt"       timestamptz,
  "lastViewedAt"    timestamptz,
  "createdAt"       timestamptz not null default now(),
  "updatedAt"       timestamptz not null default now()
);

create table if not exists public."shareLinks" (
  "shareCode"     text primary key,
  "fileId"        text not null,
  "storageKey"    text not null default '',
  "ownerId"       text not null,
  "ownerName"     text not null default '',
  "fileName"      text not null default '',
  "mimeType"      text not null default '',
  "category"      text not null default 'other',
  "sizeBytes"     bigint not null default 0,
  "hasPassword"   boolean not null default false,
  "allowDownload" boolean not null default true,
  "expiresAt"     timestamptz,
  "isActive"      boolean not null default true,
  "createdAt"     timestamptz not null default now(),
  "updatedAt"     timestamptz not null default now()
);

create table if not exists public."folderShares" (
  "shareCode"     text primary key,
  "folderId"      text not null,
  "ownerId"       text not null,
  "ownerName"     text not null default '',
  "folderName"    text not null default '',
  "fileCount"     bigint not null default 0,
  "totalBytes"    bigint not null default 0,
  "hasPassword"   boolean not null default false,
  "allowDownload" boolean not null default true,
  "expiresAt"     timestamptz,
  "isActive"      boolean not null default true,
  "createdAt"     timestamptz not null default now(),
  "updatedAt"     timestamptz not null default now()
);

create table if not exists public."collaborators" (
  "id"          text primary key,
  "fileId"      text not null,
  "storageKey"  text not null default '',
  "ownerId"     text not null,
  "ownerName"   text not null default '',
  "targetEmail" text not null default '',
  "role"        text not null default 'viewer',
  "fileName"    text not null default '',
  "mimeType"    text not null default '',
  "category"    text not null default 'other',
  "sizeBytes"   bigint not null default 0,
  "createdAt"   timestamptz not null default now(),
  "updatedAt"   timestamptz not null default now()
);

create table if not exists public."upgradeRequests" (
  "id"             text primary key,
  "ownerId"        text not null,
  "ownerEmail"     text not null default '',
  "ownerName"      text not null default '',
  "planId"         text not null default '',
  "billingCycle"   text not null default 'monthly',
  "paymentMethod"  text not null default 'payoza',
  "amountBdt"      numeric not null default 0,
  "amountUsd"      numeric not null default 0,
  "note"           text not null default '',
  "payozaOrderId"  text,
  "adminNote"      text,
  "reviewedBy"     text,
  "reviewedAt"     timestamptz,
  "status"         text not null default 'pending',
  "createdAt"      timestamptz not null default now(),
  "updatedAt"      timestamptz not null default now()
);

create table if not exists public."appSettings" (
  "id"              text primary key,
  "payozaWebsiteId" text not null default '',
  "payozaBaseUrl"   text not null default '',
  "instructionsBn"  text not null default '',
  "instructionsEn"  text not null default '',
  "updatedAt"       timestamptz not null default now()
);

create table if not exists public."publicConfig" (
  "id"         text primary key,
  "plansJson"  text not null default '[]',
  "updatedBy"  text,
  "updatedAt"  timestamptz not null default now()
);

-- Helpful indexes for the row-level security predicates.
create index if not exists "files_ownerId_idx" on public."files" ("ownerId");
create index if not exists "folders_ownerId_idx" on public."folders" ("ownerId");
create index if not exists "shareLinks_ownerId_idx" on public."shareLinks" ("ownerId");
create index if not exists "folderShares_ownerId_idx" on public."folderShares" ("ownerId");
create index if not exists "collaborators_ownerId_idx" on public."collaborators" ("ownerId");
create index if not exists "collaborators_targetEmail_idx" on public."collaborators" ("targetEmail");
create index if not exists "upgradeRequests_ownerId_idx" on public."upgradeRequests" ("ownerId");

-- ─────────────────────────────────────────────────────────────────────────────
-- Row Level Security
--   Admin access is proven by the service-role-only `app_metadata.role` claim,
--   never by email. A user cannot write their own app_metadata, so the claim
--   cannot be forged — this closes the "register the admin email" hole.
--   After your admin account has signed up once, grant it the role by running
--   the one-time statement at the bottom of this file, then sign out and back in
--   (the client only sees the new claim on a freshly issued token).
-- ─────────────────────────────────────────────────────────────────────────────

create or replace function public.is_admin() returns boolean
language sql stable as $$
  select coalesce((auth.jwt() -> 'app_metadata' ->> 'role') = 'admin', false);
$$;

alter table public."userProfiles"    enable row level security;
alter table public."folders"         enable row level security;
alter table public."files"           enable row level security;
alter table public."shareLinks"      enable row level security;
alter table public."folderShares"    enable row level security;
alter table public."collaborators"   enable row level security;
alter table public."upgradeRequests" enable row level security;
alter table public."appSettings"     enable row level security;
alter table public."publicConfig"    enable row level security;

-- userProfiles: owner-only access, plus admin quota/administration.
drop policy if exists "userProfiles_select" on public."userProfiles";
create policy "userProfiles_select" on public."userProfiles" for select
  using ("uid" = auth.uid()::text or public.is_admin());
drop policy if exists "userProfiles_insert" on public."userProfiles";
create policy "userProfiles_insert" on public."userProfiles" for insert
  with check ("uid" = auth.uid()::text);
drop policy if exists "userProfiles_update" on public."userProfiles";
create policy "userProfiles_update" on public."userProfiles" for update
  using ("uid" = auth.uid()::text or public.is_admin())
  with check ("uid" = auth.uid()::text or public.is_admin());

-- folders / files: strict owner scoping.
drop policy if exists "folders_all" on public."folders";
create policy "folders_all" on public."folders" for all
  using ("ownerId" = auth.uid()::text or public.is_admin())
  with check ("ownerId" = auth.uid()::text);

drop policy if exists "files_all" on public."files";
create policy "files_all" on public."files" for all
  using ("ownerId" = auth.uid()::text or public.is_admin())
  with check ("ownerId" = auth.uid()::text);

-- shareLinks / folderShares: public read when active, owner-only writes.
drop policy if exists "shareLinks_select" on public."shareLinks";
create policy "shareLinks_select" on public."shareLinks" for select
  using ("isActive" = true or "ownerId" = auth.uid()::text or public.is_admin());
drop policy if exists "shareLinks_write" on public."shareLinks";
create policy "shareLinks_write" on public."shareLinks" for all
  using ("ownerId" = auth.uid()::text)
  with check ("ownerId" = auth.uid()::text);

drop policy if exists "folderShares_select" on public."folderShares";
create policy "folderShares_select" on public."folderShares" for select
  using ("isActive" = true or "ownerId" = auth.uid()::text or public.is_admin());
drop policy if exists "folderShares_write" on public."folderShares";
create policy "folderShares_write" on public."folderShares" for all
  using ("ownerId" = auth.uid()::text)
  with check ("ownerId" = auth.uid()::text);

-- collaborators: owner or the invited target email.
drop policy if exists "collaborators_select" on public."collaborators";
create policy "collaborators_select" on public."collaborators" for select
  using (
    "ownerId" = auth.uid()::text
    or lower("targetEmail") = lower(auth.jwt() ->> 'email')
    or public.is_admin()
  );
drop policy if exists "collaborators_insert" on public."collaborators";
create policy "collaborators_insert" on public."collaborators" for insert
  with check ("ownerId" = auth.uid()::text);
drop policy if exists "collaborators_update" on public."collaborators";
create policy "collaborators_update" on public."collaborators" for update
  using ("ownerId" = auth.uid()::text or lower("targetEmail") = lower(auth.jwt() ->> 'email'))
  with check ("ownerId" = auth.uid()::text or lower("targetEmail") = lower(auth.jwt() ->> 'email'));
drop policy if exists "collaborators_delete" on public."collaborators";
create policy "collaborators_delete" on public."collaborators" for delete
  using ("ownerId" = auth.uid()::text or public.is_admin());

-- upgradeRequests: owner read/create, admin review.
drop policy if exists "upgradeRequests_select" on public."upgradeRequests";
create policy "upgradeRequests_select" on public."upgradeRequests" for select
  using ("ownerId" = auth.uid()::text or public.is_admin());
drop policy if exists "upgradeRequests_insert" on public."upgradeRequests";
create policy "upgradeRequests_insert" on public."upgradeRequests" for insert
  with check ("ownerId" = auth.uid()::text);
drop policy if exists "upgradeRequests_update" on public."upgradeRequests";
create policy "upgradeRequests_update" on public."upgradeRequests" for update
  using (public.is_admin())
  with check (public.is_admin());
drop policy if exists "upgradeRequests_delete" on public."upgradeRequests";
create policy "upgradeRequests_delete" on public."upgradeRequests" for delete
  using ("ownerId" = auth.uid()::text or public.is_admin());

-- appSettings: readable by signed-in users, writable by admin only.
drop policy if exists "appSettings_select" on public."appSettings";
create policy "appSettings_select" on public."appSettings" for select
  using (auth.role() = 'authenticated');
drop policy if exists "appSettings_write" on public."appSettings";
create policy "appSettings_write" on public."appSettings" for all
  using (public.is_admin())
  with check (public.is_admin());

-- publicConfig: public pricing catalog, admin-only writes.
drop policy if exists "publicConfig_select" on public."publicConfig";
create policy "publicConfig_select" on public."publicConfig" for select
  using (true);
drop policy if exists "publicConfig_write" on public."publicConfig";
create policy "publicConfig_write" on public."publicConfig" for all
  using (public.is_admin())
  with check (public.is_admin());

-- ─────────────────────────────────────────────────────────────────────────────
-- Realtime (drives onSnapshot live updates)
-- Idempotent: only adds tables that are not already in the publication, so this
-- whole file can be re-run safely.
-- ─────────────────────────────────────────────────────────────────────────────

do $$
declare
  tbl text;
begin
  foreach tbl in array array[
    'userProfiles', 'folders', 'files', 'shareLinks',
    'folderShares', 'collaborators', 'upgradeRequests'
  ]
  loop
    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = tbl
    ) then
      execute format('alter publication supabase_realtime add table public.%I', tbl);
    end if;
  end loop;
end $$;

-- ─────────────────────────────────────────────────────────────────────────────
-- Grant admin (one-time, run manually — NOT part of the idempotent schema)
--   app_metadata can only be written by the service role / Dashboard, never by a
--   user, so the admin identity is tamper-proof. Replace the email with your own
--   admin address. After running this, sign out and back in so a fresh JWT that
--   carries `app_metadata.role = "admin"` is issued to the client.
-- ─────────────────────────────────────────────────────────────────────────────
-- update auth.users
-- set raw_app_meta_data = coalesce(raw_app_meta_data, '{}'::jsonb) || '{"role":"admin"}'::jsonb
-- where lower(email) = lower('ronyhossain16256@gmail.com');
