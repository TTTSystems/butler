-- Butler-Demo: Datenbank für den Browser (PGlite). Erfundene Beispieldaten.
create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
create schema auth; create schema extensions; create schema storage; create schema cron; create schema net;
create extension pgcrypto with schema extensions;
create table auth.users(instance_id uuid, id uuid primary key, aud text, role text, email text unique, encrypted_password text,
 email_confirmed_at timestamptz, raw_app_meta_data jsonb, raw_user_meta_data jsonb, created_at timestamptz, updated_at timestamptz,
 confirmation_token text, recovery_token text, email_change_token_new text, email_change text, last_sign_in_at timestamptz, is_anonymous boolean default false);
create table auth.identities(id uuid primary key, user_id uuid references auth.users on delete cascade, provider_id text, identity_data jsonb, provider text, last_sign_in_at timestamptz, created_at timestamptz, updated_at timestamptz);
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true),'')::uuid $$;
create function auth.jwt() returns jsonb language sql stable as $$ select coalesce(nullif(current_setting('request.jwt.claims', true),''),'{}')::jsonb $$;
create function auth.role() returns text language sql stable as $$ select nullif(current_setting('request.jwt.claim.role', true),'') $$;
grant usage on schema auth, extensions, storage to anon, authenticated, service_role;
grant execute on all functions in schema auth to anon, authenticated, service_role;
create table storage.buckets(id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
create table storage.objects(id uuid primary key default gen_random_uuid(), bucket_id text, name text, owner uuid, owner_id text, created_at timestamptz default now());
alter table storage.objects enable row level security;
create function storage.foldername(name text) returns text[] language sql immutable as $$ select (string_to_array(name,'/'))[1:array_length(string_to_array(name,'/'),1)-1] $$;
grant all on storage.objects to authenticated;
create table cron.job(jobid serial, jobname text unique, schedule text, command text);
create function cron.schedule(n text, s text, c text) returns bigint language sql as $$ insert into cron.job(jobname,schedule,command) values(n,s,c) on conflict (jobname) do update set schedule=excluded.schedule, command=excluded.command returning jobid $$;
create function cron.unschedule(n text) returns boolean language sql as $$ delete from cron.job where jobname=n returning true $$;
create function net.http_post(url text, body jsonb default '{}', params jsonb default '{}', headers jsonb default '{}', timeout_milliseconds int default 5000) returns bigint language sql as $$ select 1::bigint $$;
create publication supabase_realtime;
-- =====================================================================
-- Butler (mehrere Familien) – Teil 1: Familien und "Wer bin ich?"
-- =====================================================================
create extension if not exists pgcrypto with schema extensions;

create table if not exists public.families (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,                    -- Familien-ID zum Anmelden, z. B. "K7RM"
  name text not null check (length(name) between 2 and 60),
  status text not null default 'unbestaetigt'
    check (status in ('vorlage','unbestaetigt','wartet','aktiv','abgelehnt','gesperrt')),
  contact_email text,
  confirm_token text unique,
  confirm_until timestamptz,
  created_by uuid,                              -- Anmelde-Konto (auth.users) des ersten Admins
  created_at timestamptz not null default now(),
  confirmed_at timestamptz,
  decided_at timestamptz
);
-- Vorlage: Startdaten (Kacheln, Produkte, Einstellungen …) für jede neue Familie
insert into public.families(id, code, name, status)
values ('00000000-0000-0000-0000-000000000001', 'VORLAGE', 'Vorlage', 'vorlage')
on conflict (id) do nothing;

-- angemeldetes Konto (wie auth.uid(), aber ohne Zugriff auf das auth-Schema)
create or replace function public.uid() returns uuid
language sql stable as $$
  select nullif(coalesce(nullif(current_setting('request.jwt.claim.sub', true), ''),
                         (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub')), '')::uuid
$$;

-- Welche Familie ist gerade gemeint?
-- App: Kopfzeile "x-family" (bei jeder Anfrage), Live-Meldungen: user_metadata.fam.
-- Immer geprüft: nur Familien, in denen das Konto ein Profil hat und die freigegeben sind.
-- Ohne Anmeldung (Zeitplan, Push-Funktion): Wert "butler.family", den nur Butler-Funktionen setzen.
create or replace function public.my_family() returns uuid
language plpgsql stable security definer set search_path = public as $$
declare u uuid := public.uid(); h text; f uuid;
begin
  if u is null then
    return nullif(current_setting('butler.family', true), '')::uuid;
  end if;
  begin
    h := nullif(current_setting('request.headers', true), '')::json ->> 'x-family';
  exception when others then h := null; end;
  if h is null then
    h := nullif(current_setting('request.jwt.claims', true), '')::jsonb -> 'user_metadata' ->> 'fam';
  end if;
  if h is null or h !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then return null; end if;
  select p.family_id into f from public.profiles p join public.families fa on fa.id = p.family_id
   where p.user_id = u and p.family_id = h::uuid and fa.status = 'aktiv';
  return f;
end $$;

-- Profil der angemeldeten Person in der aktuellen Familie (ersetzt auth.uid())
create or replace function public.me() returns uuid
language plpgsql stable security definer set search_path = public as $$
declare r uuid;
begin
  select id into r from public.profiles where user_id = public.uid() and family_id = public.my_family();
  return r;
end $$;

-- Dateipfad ohne den Familien-Ordner: "<familie>/fotos/x.jpg" -> "fotos/x.jpg"
create or replace function public.sname(n text) returns text
language sql immutable as $$ select substr(n, position('/' in n) + 1) $$;

-- Home Assistant aufrufen (pg_net), nur für Butler-Funktionen
create or replace function public.net_post(p_url text, p_body jsonb) returns void
language plpgsql security definer set search_path = public as $$
begin
  execute 'select net.http_post(url := $1, body := $2, headers := ''{"Content-Type":"application/json"}''::jsonb)' using p_url, p_body;
end $$;

-- Während der Einrichtung landen alle Startdaten in der Vorlage
select set_config('butler.family', '00000000-0000-0000-0000-000000000001', false);
-- =====================================================================
-- Butler: Datenbank-Bauplan (Version 1)
-- Einmal komplett im Supabase "SQL Editor" ausführen.
-- Darf auch mehrfach ausgeführt werden (ändert nichts doppelt).
-- =====================================================================

create extension if not exists pgcrypto with schema extensions;

-- ---------- Tabellen ----------

create table if not exists public.groups (
  family_id uuid not null default public.my_family() references public.families(id) on delete cascade, 
  id bigint generated always as identity primary key,
  name text not null,
  unique (family_id, name),
  kind text not null default 'gruppe' check (kind in ('familie','gruppe')),
  created_at timestamptz not null default now()
);

create table if not exists public.profiles (
  family_id uuid not null default public.my_family() references public.families(id) on delete cascade, 
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  username text not null,
  unique (family_id, username), unique (family_id, user_id),
  display_name text not null,
  role text not null default 'helfer' check (role in ('eltern','helfer','admin')),
  has_license boolean not null default false,
  phone text,
  avatar text,
  active boolean not null default true,
  created_at timestamptz not null default now()
);

create table if not exists public.profile_groups (
  family_id uuid not null default public.my_family() references public.families(id) on delete cascade, 
  profile_id uuid not null references public.profiles(id) on delete cascade,
  group_id bigint not null references public.groups(id) on delete cascade,
  primary key (profile_id, group_id)
);

create table if not exists public.products (
  family_id uuid not null default public.my_family() references public.families(id) on delete cascade, 
  id text not null, primary key (family_id, id),
  name text not null,
  size text not null default '',
  category text not null,
  shape text not null default 'custom',
  color text not null default '#8593A3',
  color2 text not null default '#8593A3',
  label text not null default '',
  stores text not null default 'ae',
  alcohol boolean not null default false,
  image_url text,
  barcode text,
  active boolean not null default true,
  sort int not null default 1000,
  created_at timestamptz not null default now()
);

create table if not exists public.requests (
  family_id uuid not null default public.my_family() references public.families(id) on delete cascade, 
  id bigint generated always as identity primary key,
  type text not null check (type in ('einkauf','fahrt','arzt','technik','defekt','besuch','sonst')),
  title text not null,
  note text not null default '',
  status text not null default 'offen'
    check (status in ('entwurf','offen','uebernommen','erledigt','storniert')),
  created_by uuid not null default public.me() references public.profiles(id),
  assignee uuid references public.profiles(id) on delete set null,
  due_kind text not null default 'woche' check (due_kind in ('heute','woche','irgendwann','datum')),
  due_date date,
  depart_at timestamptz,
  store text,
  needs_license boolean not null default false,
  points int not null default 0,
  given_back_count int not null default 0,
  created_at timestamptz not null default now(),
  sent_at timestamptz,
  taken_at timestamptz,
  done_at timestamptz,
  canceled_at timestamptz
);
create index if not exists requests_status_idx on public.requests(status);

create table if not exists public.shopping_items (
  family_id uuid not null default public.my_family() references public.families(id) on delete cascade, 
  id bigint generated always as identity primary key,
  request_id bigint not null references public.requests(id) on delete cascade,
  product_id text,
  custom_name text,
  qty int not null default 1 check (qty between 1 and 99),
  note text not null default '',
  bought boolean not null default false,
  created_at timestamptz not null default now(),
  unique (request_id, product_id)
);

create table if not exists public.comments (
  family_id uuid not null default public.my_family() references public.families(id) on delete cascade, 
  id bigint generated always as identity primary key,
  request_id bigint not null references public.requests(id) on delete cascade,
  author uuid not null default public.me() references public.profiles(id) on delete cascade,
  body text not null check (length(body) between 1 and 2000),
  created_at timestamptz not null default now()
);

create table if not exists public.points_log (
  family_id uuid not null default public.my_family() references public.families(id) on delete cascade, 
  id bigint generated always as identity primary key,
  profile_id uuid not null references public.profiles(id) on delete cascade,
  request_id bigint references public.requests(id) on delete set null,
  points int not null,
  reason text not null,
  created_at timestamptz not null default now()
);

create table if not exists public.push_subscriptions (
  family_id uuid not null default public.my_family() references public.families(id) on delete cascade, 
  id bigint generated always as identity primary key,
  profile_id uuid not null default public.me() references public.profiles(id) on delete cascade,
  endpoint text not null,
  p256dh text not null,
  auth text not null,
  device text,
  created_at timestamptz not null default now(),
  unique (profile_id, endpoint)
);

-- Postausgang für Push-Nachrichten. Ein Supabase-Webhook schickt jede neue Zeile ab.
create table if not exists public.notifications (
  family_id uuid not null default public.my_family() references public.families(id) on delete cascade, 
  id bigint generated always as identity primary key,
  recipient uuid references public.profiles(id) on delete cascade,  -- leer = alle Helfer
  only_license boolean not null default false,
  exclude uuid,
  title text not null,
  body text not null,
  url text not null default './',
  created_at timestamptz not null default now()
);

create table if not exists public.settings (
  family_id uuid not null default public.my_family() references public.families(id) on delete cascade, 
  key text not null, primary key (family_id, key),
  value jsonb not null
);
insert into public.settings(key, value) values
  ('points_only_grandkids', 'true'),
  ('vapid_public_key', '""')
on conflict (family_id, key) do nothing;

-- ---------- Hilfsfunktionen ----------

create or replace function public.my_role() returns text
language sql stable security definer set search_path = public as
$$ select role from public.profiles where id = public.me() and active $$;

create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = public as
$$ select coalesce(public.my_role() = 'admin', false) $$;

create or replace function public.is_eltern() returns boolean
language sql stable security definer set search_path = public as
$$ select coalesce(public.my_role() = 'eltern', false) $$;

create or replace function public.display_name(p uuid) returns text
language sql stable security definer set search_path = public as
$$ select display_name from public.profiles where id = p $$;

-- Benutzername -> interne Anmelde-Adresse (Supabase braucht eine E-Mail-Form)
create or replace function public.login_email(p_username text) returns text
language sql immutable as
$$ select lower(trim(p_username)) || '@butler.app' $$;

-- Jeder neue Anmelde-Benutzer bekommt automatisch ein Profil.
-- Der allererste Benutzer wird Admin.
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_role text := coalesce(new.raw_user_meta_data->>'role', 'helfer');
  v_user text := coalesce(new.raw_user_meta_data->>'username', split_part(new.email, '@', 1));
begin
  if not exists (select 1 from public.profiles where role = 'admin') then
    v_role := 'admin';
  end if;
  insert into public.profiles(id, username, display_name, role, has_license)
  values (new.id, lower(v_user),
          coalesce(new.raw_user_meta_data->>'display_name', initcap(v_user)),
          v_role,
          coalesce((new.raw_user_meta_data->>'has_license')::boolean, false))
  on conflict (id) do nothing;
  return new;
end $$;

-- (Mandanten: Profile entstehen über Einladung/Anmeldung, nicht per Trigger)

-- Postausgang füllen
create or replace function public.notify(p_recipient uuid, p_title text, p_body text,
  p_url text default './', p_only_license boolean default false, p_exclude uuid default null)
returns void language sql security definer set search_path = public as
$$ insert into public.notifications(recipient, title, body, url, only_license, exclude)
   values (p_recipient, p_title, p_body, p_url, p_only_license, p_exclude) $$;

-- Punkte je Aufgabenart
create or replace function public.base_points(p_type text) returns int
language sql immutable as $$
  select case p_type
    when 'fahrt' then 40 when 'einkauf' then 30 when 'besuch' then 25
    when 'defekt' then 25 when 'arzt' then 20 when 'technik' then 20 else 15 end
$$;

-- ---------- Aktionen (nur über diese Funktionen ändern sich Aufgaben) ----------

-- Aufgabe anlegen (Oma, Opa, Admin oder Helfer)
create or replace function public.create_request(p_type text, p_title text, p_note text,
  p_due_kind text, p_due_date date default null, p_depart_at timestamptz default null,
  p_store text default null)
returns public.requests language plpgsql security definer set search_path = public as $$
declare r public.requests; who text;
begin
  if public.my_role() is null then raise exception 'Nicht angemeldet'; end if;
  insert into public.requests(type, title, note, due_kind, due_date, depart_at, store,
    needs_license, points, sent_at, created_by)
  values (p_type, p_title, coalesce(p_note,''), coalesce(p_due_kind,'woche'), p_due_date,
    p_depart_at, p_store, p_type = 'fahrt', public.base_points(p_type), now(), public.me())
  returning * into r;
  who := public.display_name(public.me());
  perform public.notify(null, who || ' braucht Hilfe', r.title, './#/aufgabe/' || r.id,
    r.needs_license, public.me());
  return r;
end $$;

-- Einkaufszettel: der aktuelle Entwurf des angemeldeten Elternteils (wird bei Bedarf angelegt)
create or replace function public.current_shopping_list() returns public.requests
language plpgsql security definer set search_path = public as $$
declare r public.requests;
begin
  if public.my_role() is null then raise exception 'Nicht angemeldet'; end if;
  -- Oma und Opa teilen sich einen Einkaufszettel
  select * into r from public.requests
   where type = 'einkauf' and status in ('entwurf','offen','uebernommen')
     and (created_by = public.me()
          or (public.is_eltern() and created_by in (select id from public.profiles where role='eltern')))
   order by (status = 'entwurf') desc, created_at desc limit 1;
  if r.id is null then
    insert into public.requests(type, title, status, created_by, points)
    values ('einkauf', 'Einkauf', 'entwurf', public.me(), public.base_points('einkauf'))
    returning * into r;
  end if;
  return r;
end $$;

-- Einkaufszettel abschicken
create or replace function public.send_shopping_list(p_id bigint, p_due_kind text,
  p_due_date date default null, p_store text default null, p_note text default '')
returns public.requests language plpgsql security definer set search_path = public as $$
declare r public.requests; n int; who text;
begin
  select * into r from public.requests where id = p_id for update;
  if r.id is null or r.type <> 'einkauf' then raise exception 'Einkauf nicht gefunden'; end if;
  if r.status in ('erledigt','storniert') then raise exception 'Dieser Einkauf ist schon abgeschlossen'; end if;
  select count(*) into n from public.shopping_items where request_id = p_id;
  if n = 0 then raise exception 'Der Einkaufszettel ist noch leer'; end if;
  who := public.display_name(public.me());
  update public.requests set
     due_kind = coalesce(p_due_kind, due_kind), due_date = p_due_date,
     store = p_store, note = coalesce(p_note, ''),
     title = 'Einkauf: ' || n || case when n = 1 then ' Artikel' else ' Artikel' end,
     status = case when status = 'entwurf' then 'offen' else status end,
     sent_at = coalesce(sent_at, now())
   where id = p_id returning * into r;
  if r.assignee is null then
    perform public.notify(null, who || ' braucht einen Einkauf', r.title, './#/aufgabe/' || r.id, false, public.me());
  else
    perform public.notify(r.assignee, 'Einkaufszettel geändert', who || ' hat den Zettel aktualisiert', './#/aufgabe/' || r.id);
  end if;
  return r;
end $$;

-- Übernehmen
create or replace function public.take_request(p_id bigint) returns public.requests
language plpgsql security definer set search_path = public as $$
declare r public.requests; me public.profiles;
begin
  select * into me from public.profiles where id = public.me() and active;
  if me.id is null or me.role = 'eltern' then raise exception 'Nur Helfer können Aufgaben übernehmen'; end if;
  select * into r from public.requests where id = p_id for update;
  if r.status <> 'offen' then raise exception 'Diese Aufgabe ist nicht mehr frei'; end if;
  if r.needs_license and not me.has_license then raise exception 'Für Fahrdienste braucht man einen Führerschein'; end if;
  update public.requests set status = 'uebernommen', assignee = me.id, taken_at = now()
   where id = p_id returning * into r;
  perform public.notify(r.created_by, me.display_name || ' kümmert sich darum', r.title, './#/aufgabe/' || r.id);
  return r;
end $$;

-- Abgeben (zurück in den Topf)
create or replace function public.give_back_request(p_id bigint, p_reason text default '')
returns public.requests language plpgsql security definer set search_path = public as $$
declare r public.requests; who text;
begin
  select * into r from public.requests where id = p_id for update;
  if r.assignee is distinct from public.me() and not public.is_admin() then raise exception 'Das ist nicht Ihre Aufgabe'; end if;
  if r.status <> 'uebernommen' then raise exception 'Die Aufgabe ist nicht übernommen'; end if;
  who := public.display_name(r.assignee);
  update public.requests set status = 'offen', assignee = null, taken_at = null,
     given_back_count = given_back_count + 1
   where id = p_id returning * into r;
  if coalesce(p_reason,'') <> '' then
    insert into public.comments(request_id, author, body) values (p_id, public.me(), 'Abgegeben: ' || p_reason);
  end if;
  perform public.notify(null, 'Wer springt ein?', who || ' musste abgeben: ' || r.title, './#/aufgabe/' || r.id, r.needs_license, public.me());
  perform public.notify(r.created_by, 'Ihre Anfrage sucht neue Hilfe', r.title, './#/aufgabe/' || r.id);
  return r;
end $$;

-- Erledigt melden (vergibt Punkte)
create or replace function public.complete_request(p_id bigint) returns public.requests
language plpgsql security definer set search_path = public as $$
declare r public.requests; pts int; bonus int := 0; who text; only_kids boolean; is_kid boolean;
begin
  select * into r from public.requests where id = p_id for update;
  if r.assignee is distinct from public.me() and not public.is_admin() then raise exception 'Das ist nicht Ihre Aufgabe'; end if;
  if r.status <> 'uebernommen' then raise exception 'Die Aufgabe ist nicht übernommen'; end if;
  update public.requests set status = 'erledigt', done_at = now() where id = p_id returning * into r;
  -- Punkte: Grundwert + Einspring-Bonus, wenn die Aufgabe abgegeben worden war oder lange offen lag
  if r.given_back_count > 0 or r.taken_at - coalesce(r.sent_at, r.created_at) > interval '24 hours' then
    bonus := 10;
  end if;
  pts := r.points + bonus;
  select coalesce((value)::text::boolean, true) into only_kids from public.settings where key = 'points_only_grandkids';
  select exists (select 1 from public.profile_groups pg join public.groups g on g.id = pg.group_id
                  where pg.profile_id = r.assignee and g.name = 'Enkelkinder') into is_kid;
  if not coalesce(only_kids, true) or is_kid then
    insert into public.points_log(profile_id, request_id, points, reason)
    values (r.assignee, r.id, pts, case when bonus > 0 then 'Erledigt + Einspring-Bonus' else 'Erledigt' end);
  end if;
  who := public.display_name(r.assignee);
  perform public.notify(r.created_by, 'Erledigt!', who || ' hat erledigt: ' || r.title, './#/aufgabe/' || r.id);
  return r;
end $$;

-- Zurückziehen / absagen (Oma, Opa, Ersteller oder Admin)
create or replace function public.cancel_request(p_id bigint) returns public.requests
language plpgsql security definer set search_path = public as $$
declare r public.requests;
begin
  select * into r from public.requests where id = p_id for update;
  if r.id is null then raise exception 'Nicht gefunden'; end if;
  if not (r.created_by = public.me() or public.is_admin()
          or (public.is_eltern() and r.created_by in (select id from public.profiles where role = 'eltern'))) then
    raise exception 'Nur wer die Anfrage gestellt hat, kann sie zurückziehen';
  end if;
  if r.status in ('erledigt','storniert') then raise exception 'Die Anfrage ist schon abgeschlossen'; end if;
  update public.requests set status = 'storniert', canceled_at = now() where id = p_id returning * into r;
  if r.assignee is not null then
    perform public.notify(r.assignee, 'Abgesagt', r.title || ' wird nicht mehr gebraucht', './#/aufgabe/' || r.id);
  end if;
  return r;
end $$;

-- Rangliste: nur die eigenen Familien; Admin sieht alle Familien
create or replace function public.ranking()
returns table(group_name text, profile_id uuid, display_name text, points bigint, done bigint)
language sql stable security definer set search_path = public as $$
  select g.name, p.id, p.display_name,
         coalesce((select sum(points) from public.points_log l where l.profile_id = p.id), 0),
         (select count(*) from public.requests r where r.assignee = p.id and r.status = 'erledigt')
    from public.groups g
    join public.profile_groups pg on pg.group_id = g.id
    join public.profiles p on p.id = pg.profile_id and p.active
   where g.kind = 'familie'
     and (public.is_admin() or g.id in (select group_id from public.profile_groups where profile_id = public.me()))
   order by g.name, 4 desc, p.display_name
$$;

-- ---------- Benutzerverwaltung (nur Admin) ----------

create or replace function public.admin_create_user(p_username text, p_password text,
  p_display_name text, p_role text, p_has_license boolean default false, p_groups bigint[] default '{}')
returns uuid language plpgsql security definer set search_path = public, extensions, auth as $$
declare uid uuid := gen_random_uuid(); mail text := public.login_email(p_username);
begin
  if not public.is_admin() then raise exception 'Nur der Admin darf Benutzer anlegen'; end if;
  if p_username !~ '^[a-zA-Z0-9._-]{2,30}$' then raise exception 'Benutzername: nur Buchstaben, Zahlen, Punkt, Strich (2 bis 30 Zeichen)'; end if;
  if length(p_password) < 6 then raise exception 'Das Passwort braucht mindestens 6 Zeichen'; end if;
  if exists (select 1 from auth.users where email = mail) then raise exception 'Diesen Benutzernamen gibt es schon'; end if;
  insert into auth.users(instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
     raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
     confirmation_token, recovery_token, email_change_token_new, email_change)
  values ('00000000-0000-0000-0000-000000000000', uid, 'authenticated', 'authenticated', mail,
     extensions.crypt(p_password, extensions.gen_salt('bf')), now(),
     '{"provider":"email","providers":["email"]}',
     jsonb_build_object('username', lower(p_username), 'display_name', p_display_name,
                        'role', p_role, 'has_license', p_has_license),
     now(), now(), '', '', '', '');
  insert into auth.identities(id, user_id, provider_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
  values (gen_random_uuid(), uid, uid::text,
     jsonb_build_object('sub', uid::text, 'email', mail, 'email_verified', true),
     'email', now(), now(), now());
  update public.profiles set role = p_role, display_name = p_display_name, has_license = p_has_license where id = uid;
  insert into public.profile_groups(profile_id, group_id) select uid, unnest(p_groups) on conflict do nothing;
  return uid;
end $$;

create or replace function public.admin_update_user(p_id uuid, p_display_name text, p_role text,
  p_has_license boolean, p_active boolean, p_groups bigint[])
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Nur der Admin darf Benutzer ändern'; end if;
  if p_id = public.me() and p_role <> 'admin' then raise exception 'Sie können sich nicht selbst die Admin-Rolle nehmen'; end if;
  update public.profiles set display_name = p_display_name, role = p_role,
     has_license = p_has_license, active = p_active where id = p_id;
  delete from public.profile_groups where profile_id = p_id;
  insert into public.profile_groups(profile_id, group_id) select p_id, unnest(p_groups) on conflict do nothing;
end $$;

create or replace function public.admin_set_password(p_id uuid, p_password text)
returns void language plpgsql security definer set search_path = public, extensions, auth as $$
begin
  if not public.is_admin() then raise exception 'Nur der Admin darf Passwörter setzen'; end if;
  if length(p_password) < 6 then raise exception 'Das Passwort braucht mindestens 6 Zeichen'; end if;
  update auth.users set encrypted_password = extensions.crypt(p_password, extensions.gen_salt('bf')),
     updated_at = now() where id = p_id;
end $$;

create or replace function public.admin_delete_user(p_id uuid)
returns void language plpgsql security definer set search_path = public, auth as $$
begin
  if not public.is_admin() then raise exception 'Nur der Admin darf Benutzer löschen'; end if;
  if p_id = public.me() then raise exception 'Sie können sich nicht selbst löschen'; end if;
  update public.requests set assignee = null, status = 'offen' where assignee = p_id and status = 'uebernommen';
  delete from public.requests where created_by = p_id;
  delete from auth.users where id = p_id;
end $$;

-- ---------- Zugriffsregeln (Row Level Security) ----------

alter table public.groups enable row level security;
alter table public.profiles enable row level security;
alter table public.profile_groups enable row level security;
alter table public.products enable row level security;
alter table public.requests enable row level security;
alter table public.shopping_items enable row level security;
alter table public.comments enable row level security;
alter table public.points_log enable row level security;
alter table public.push_subscriptions enable row level security;
alter table public.notifications enable row level security;
alter table public.settings enable row level security;

-- Zugriff für angemeldete Benutzer freigeben (die Regeln unten schränken ihn wieder ein)
grant usage on schema public to authenticated;
grant select, insert, update, delete on all tables in schema public to authenticated;
grant usage, select on all sequences in schema public to authenticated;
revoke all on all tables in schema public from anon;

do $$ declare t text; p record; begin
  -- alte Regeln entfernen, damit das Skript mehrfach laufen darf
  for p in select policyname, tablename from pg_policies where schemaname = 'public' loop
    execute format('drop policy %I on public.%I', p.policyname, p.tablename);
  end loop;
end $$;

-- Lesen: jeder angemeldete, aktive Benutzer
create policy "lesen" on public.groups for select to authenticated using (public.my_role() is not null);
create policy "lesen" on public.profiles for select to authenticated using (public.my_role() is not null);
create policy "lesen" on public.profile_groups for select to authenticated using (public.my_role() is not null);
create policy "lesen" on public.products for select to authenticated using (public.my_role() is not null);
create policy "lesen" on public.requests for select to authenticated
  using (public.my_role() is not null and (status <> 'entwurf' or created_by = public.me() or public.is_eltern() or public.is_admin()));
create policy "lesen" on public.shopping_items for select to authenticated using (public.my_role() is not null);
create policy "lesen" on public.comments for select to authenticated using (public.my_role() is not null);
create policy "lesen" on public.settings for select to authenticated using (public.my_role() is not null);
create policy "eigene" on public.points_log for select to authenticated using (profile_id = public.me() or public.is_admin());

-- Admin pflegt Gruppen, Produkte, Einstellungen
create policy "admin" on public.groups for all to authenticated using (public.is_admin()) with check (public.is_admin());
create policy "admin" on public.products for all to authenticated using (public.is_admin()) with check (public.is_admin());
create policy "admin" on public.settings for all to authenticated using (public.is_admin()) with check (public.is_admin());

-- Eigenes Profil: Telefonnummer und Bild ändern
create policy "selbst" on public.profiles for update to authenticated using (id = public.me()) with check (id = public.me());
revoke update on public.profiles from authenticated;
grant update (phone, avatar) on public.profiles to authenticated;

-- Einkaufszettel: Artikel ändern, solange der Einkauf nicht abgeschlossen ist
create or replace function public.can_edit_list(p_request bigint) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.requests r where r.id = p_request and r.type = 'einkauf'
     and r.status in ('entwurf','offen','uebernommen')
     and (r.created_by = public.me() or public.is_admin() or r.assignee = public.me()
          or (public.is_eltern() and r.created_by in (select id from public.profiles where role = 'eltern'))))
$$;
create policy "zettel_neu" on public.shopping_items for insert to authenticated with check (public.can_edit_list(request_id));
create policy "zettel_aendern" on public.shopping_items for update to authenticated using (public.can_edit_list(request_id)) with check (public.can_edit_list(request_id));
create policy "zettel_loeschen" on public.shopping_items for delete to authenticated using (public.can_edit_list(request_id));

-- Kommentare: jeder darf schreiben, nur eigene löschen
create policy "schreiben" on public.comments for insert to authenticated
  with check (author = public.me() and public.my_role() is not null);
create policy "loeschen" on public.comments for delete to authenticated using (author = public.me() or public.is_admin());

-- Push-Abos: nur die eigenen
create policy "eigene" on public.push_subscriptions for all to authenticated
  using (profile_id = public.me()) with check (profile_id = public.me());

-- requests, notifications, points_log: Änderungen nur über die Funktionen oben

-- Benachrichtigung beim Kommentar
create or replace function public.on_comment() returns trigger
language plpgsql security definer set search_path = public as $$
declare r public.requests; who text;
begin
  select * into r from public.requests where id = new.request_id;
  who := public.display_name(new.author);
  if r.created_by <> new.author then
    perform public.notify(r.created_by, who || ' schreibt', left(new.body, 120), './#/aufgabe/' || r.id);
  end if;
  if r.assignee is not null and r.assignee <> new.author then
    perform public.notify(r.assignee, who || ' schreibt', left(new.body, 120), './#/aufgabe/' || r.id);
  end if;
  return new;
end $$;
drop trigger if exists comment_notify on public.comments;
create trigger comment_notify after insert on public.comments for each row execute function public.on_comment();

-- Funktionen nur für angemeldete Benutzer
revoke execute on all functions in schema public from public, anon;
grant execute on all functions in schema public to authenticated;
revoke execute on function public.notify(uuid,text,text,text,boolean,uuid) from authenticated;
revoke execute on function public.handle_new_user() from authenticated;

-- ---------- Live-Aktualisierung ----------
do $$ begin
  begin alter publication supabase_realtime add table public.requests; exception when others then null; end;
  begin alter publication supabase_realtime add table public.shopping_items; exception when others then null; end;
  begin alter publication supabase_realtime add table public.comments; exception when others then null; end;
end $$;

-- ---------- Startdaten ----------
insert into public.groups(name, kind) values
  ('Kinder','gruppe'), ('Enkelkinder','gruppe'), ('Partner','gruppe')
on conflict (family_id, name) do nothing;

insert into public.products (id,name,size,category,shape,color,color2,label,stores,alcohol,image_url,sort) values
('ban','Bananen','ca. 1 kg','obst','banana','#f2c230','#f7d74e','','ae',false,null,0),
('apf','Äpfel Elstar','1 kg','obst','apple','#d23a2e','#e35b33','','ae',false,null,1),
('bir','Birnen','1 kg','obst','apple','#b7c64a','#cdd45e','','ae',false,null,2),
('ora','Orangen','1,5 kg','obst','apple','#f28c1a','#f6a13a','','ae',false,null,3),
('zit','Zitronen','500 g','obst','apple','#f4d63a','#f8e36a','','ae',false,null,4),
('wtr','Weintrauben hell','500 g','obst','grapes','#a9c94a','#a9c94a','','ae',false,null,5),
('tom','Rispentomaten','500 g','obst','tomato','#d8332a','#d8332a','','ae',false,'img/tom.jpg',6),
('gur','Salatgurke','1 Stück','obst','cuke','#2f8f3a','#2f8f3a','','ae',false,null,7),
('pap','Paprika Mix','3 Stück','obst','tomato','#f2b01e','#f2b01e','','ae',false,null,8),
('sal','Kopfsalat','1 Stück','obst','lettuce','#7cc35a','#5aa63e','','ae',false,null,9),
('kar','Kartoffeln festkochend','2,5 kg','obst','potato','#c99a5b','#7a5a2e','','ae',false,null,10),
('zwi','Zwiebeln','1 kg','obst','potato','#d9a05a','#8a4a1e','','ae',false,null,11),
('moe','Möhren','1 kg','obst','carrot','#ee7a1f','#ee7a1f','','ae',false,null,12),
('mil','Frische Vollmilch 3,5 %','1 l','kuehl','carton','#ffffff','#2f6fb5','MILCH','ae',false,null,13),
('hmi','H-Vollmilch 3,5 %','1 l','kuehl','carton','#ffffff','#4fa3d9','H-MILCH','ae',false,'img/hmi.jpg',14),
('but','Deutsche Markenbutter','250 g','kuehl','block','#f6d24a','#f9e28a','BUTTER','ae',false,'img/but.jpg',15),
('mar2','Margarine','500 g','kuehl','tub','#fff4c8','#e2a21b','MARGARINE','ae',false,null,16),
('jog','Naturjoghurt 3,5 %','500 g','kuehl','tub','#f4f6f8','#3d8fd1','JOGHURT','ae',false,null,17),
('fjo','Fruchtjoghurt','4 × 150 g','kuehl','tub','#fde6ee','#d6426a','ERDBEER','ae',false,null,18),
('qua','Speisequark 40 %','500 g','kuehl','tub','#f4f6f8','#6a8fb3','QUARK','ae',false,null,19),
('sah','Schlagsahne','200 ml','kuehl','carton','#ffffff','#9a7bd1','SAHNE','ae',false,null,20),
('gou','Gouda in Scheiben','400 g','kuehl','cheese','#f3c64a','#d9a92a','','ae',false,'img/gou.jpg',21),
('emm','Emmentaler am Stück','300 g','kuehl','cheese','#f7dc7a','#e2bf4a','','e',false,null,22),
('eie','Eier Freilandhaltung','10 Stück','kuehl','eggs','#e3d9c6','#f3e7d3','10 EIER','ae',false,'img/eie.jpg',23),
('fri','Frischkäse Kräuter','200 g','kuehl','tub','#e9f3e4','#3a8f4b','KRÄUTER','e',false,null,24),
('hae','Hähnchenbrustfilet','400 g','fleisch','tray','#f2c7b5','#e8a88f','HÄHNCHEN','ae',false,null,25),
('hac','Hackfleisch gemischt','500 g','fleisch','tray','#c8584a','#a8402f','HACK','ae',false,null,26),
('sch','Schweineschnitzel','500 g','fleisch','tray','#e7a08e','#cf7b66','SCHNITZEL','ae',false,null,27),
('koc','Kochschinken','200 g','fleisch','tray','#f2a7a8','#e88a8c','SCHINKEN','ae',false,null,28),
('sami','Salami Scheiben','200 g','fleisch','tray','#b5323a','#e8c2b8','SALAMI','ae',false,null,29),
('brw','Bratwurst grob','5 Stück','fleisch','tray','#c98a5a','#a86a3e','BRATWURST','ae',false,null,30),
('wie','Wiener Würstchen','Glas, 6 Stück','fleisch','jar','#c97a4a','#b3262e','WIENER','ae',false,null,31),
('leb','Leberwurst fein','125 g','fleisch','tub','#e7c9b0','#8a5a2b','LEBERWURST','e',false,null,32),
('brt','Vollkornbrot geschnitten','500 g','brot','loaf','#8a5a2b','#a8743c','','ae',false,'img/brt.jpg',33),
('toa','Buttertoast','500 g','brot','loaf','#f0d9a8','#e8c27a','','ae',false,null,34),
('bro','Brötchen zum Aufbacken','6 Stück','brot','rolls','#c98a3e','#e0a75a','','ae',false,null,35),
('kna','Knäckebrot','250 g','brot','flat','#c9a46a','#e0c08a','KNÄCKE','ae',false,null,36),
('zwb','Zwieback','225 g','brot','box','#e0a75a','#c98a3e','ZWIEBACK','ae',false,null,37),
('hon','Blütenhonig','500 g','brot','jar','#e0a21b','#7a4a12','HONIG','e',false,null,38),
('kon','Erdbeer-Konfitüre','450 g','brot','jar','#c8213a','#ffffff','ERDBEER','ae',false,null,39),
('nus','Nuss-Nougat-Creme','400 g','brot','jar','#5a3418','#ffffff','NOUGAT','ae',false,'img/nus.jpg',40),
('haf','Haferflocken zart','500 g','brot','bag','#d9c08a','#3a8f4b','HAFER','ae',false,null,41),
('mue','Früchte-Müsli','750 g','brot','box','#3a8f4b','#2f7a3a','MÜSLI','ae',false,null,42),
('spa','Spaghetti','500 g','vorrat','box','#2f5fb5','#244a8f','SPAGHETTI','ae',false,'img/spa.jpg',43),
('fus','Fusilli','500 g','vorrat','box','#2f8f8a','#226e6a','FUSILLI','ae',false,null,44),
('rei','Langkornreis','1 kg','vorrat','box','#e8e2d0','#c9b98a','REIS','ae',false,null,45),
('meh','Weizenmehl 405','1 kg','vorrat','bag','#f4f1ea','#2f6fb5','MEHL','ae',false,null,46),
('zuc','Zucker','1 kg','vorrat','bag','#ffffff','#d23a2e','ZUCKER','ae',false,null,47),
('oel','Sonnenblumenöl','1 l','vorrat','bottle','#f2d04a','#2f8f3a','ÖL','ae',false,null,48),
('pas','Tomaten passiert','500 g','vorrat','box','#d8332a','#a8261f','PASSATA','ae',false,null,49),
('erb','Erbsen und Möhren','Dose 400 g','vorrat','can','#3a8f4b','#ee7a1f','GEMÜSE','ae',false,null,50),
('kid','Kidneybohnen','Dose 400 g','vorrat','can','#8a1f2a','#c8584a','BOHNEN','ae',false,null,51),
('sup','Tomatensuppe','Dose 400 ml','vorrat','can','#d8332a','#f2c230','SUPPE','ae',false,null,52),
('thu','Thunfisch in Öl','Dose 185 g','vorrat','can','#2f6fb5','#9fd3ee','THUNFISCH','ae',false,null,53),
('spi','Rahmspinat','450 g','tk','box','#2f7a3a','#1e5a2a','SPINAT','ae',false,null,54),
('tke','Erbsen tiefgekühlt','1 kg','tk','bag','#4fa34a','#9fd3ee','ERBSEN','ae',false,null,55),
('piz','Pizza Salami','2 Stück','tk','flat','#b3262e','#d23a2e','PIZZA','ae',false,null,56),
('fis','Fischstäbchen','15 Stück','tk','box','#2f6fb5','#f2c230','FISCH','ae',false,null,57),
('pom','Pommes frites','1 kg','tk','bag','#f2c230','#d23a2e','POMMES','ae',false,null,58),
('eis','Vanilleeis','1 l','tk','tub','#fff4d8','#8a5a2b','VANILLE','ae',false,null,59),
('vms','Vollmilchschokolade','100 g','suess','bar','#6a3fa0','#ffffff','','ae',false,'img/vms.jpg',60),
('zbs','Zartbitterschokolade','100 g','suess','bar','#3b2a20','#c9a46a','','ae',false,null,61),
('kek','Butterkekse','200 g','suess','box','#f2c230','#d23a2e','KEKSE','ae',false,null,62),
('gum','Fruchtgummi Bärchen','300 g','suess','bag','#f28c1a','#d23a2e','BÄRCHEN','ae',false,null,63),
('sst','Salzstangen','250 g','suess','bag','#2f6fb5','#f2c230','SALZ','ae',false,null,64),
('was','Mineralwasser medium','6 × 1,5 l','getr','six','#9fd3ee','#1f78b4','MEDIUM','ae',false,null,65),
('wst','Mineralwasser still','6 × 1,5 l','getr','six','#cfe9f7','#3a8f4b','STILL','ae',false,null,66),
('asf','Apfelsaft klar','1 l','getr','carton','#ffffff','#3a8f4b','APFEL','ae',false,'img/asf.jpg',67),
('saf','Orangensaft','1 l','getr','carton','#ffffff','#f28c1a','ORANGE','ae',false,'img/saf.jpg',68),
('col','Cola','1,5 l','getr','bottle','#3b1f14','#d23a2e','COLA','ae',false,null,69),
('kaf','Kaffee gemahlen','500 g','getr','bag','#3b2a20','#b3262e','KAFFEE','ae',false,'img/kaf.jpg',70),
('tee','Schwarzer Tee','25 Beutel','getr','box','#2f2a5a','#c9a46a','TEE','ae',false,null,71),
('ktee','Kräutertee','20 Beutel','getr','box','#3a8f4b','#c9a46a','KRÄUTER','ae',false,null,72),
('rot','Rotwein trocken','0,75 l','alk','wine','#4a1622','#2a0a12','ROTWEIN','ae',true,null,73),
('wei','Weißwein halbtrocken','0,75 l','alk','wine','#c9d48a','#e6dfa8','WEISS','ae',true,null,74),
('ros','Roséwein','0,75 l','alk','wine','#e8a0a8','#d07a86','ROSÉ','ae',true,null,75),
('sek','Sekt trocken','0,75 l','alk','sekt','#2f4a2f','#e2c24a','SEKT','ae',true,null,76),
('pil','Pils','0,5 l','alk','beer','#7a4a12','#f2c230','PILS','ae',true,null,77),
('p6','Pils Sixpack','6 × 0,33 l','alk','six','#7a4a12','#f2c230','PILS','ae',true,null,78),
('rad','Radler','0,5 l','alk','beer','#3a8f4b','#f4d63a','RADLER','ae',true,null,79),
('alf','Alkoholfreies Bier','0,5 l','alk','beer','#7a4a12','#9fd3ee','0,0 %','ae',false,null,80),
('eil','Eierlikör','0,5 l','alk','bottle','#f2d04a','#7a4a12','LIKÖR','e',true,null,81),
('toi','Toilettenpapier 3-lagig','8 Rollen','dro','paper','#5aa3d6','#5aa3d6','8 ROLLEN','ae',false,null,82),
('kue','Küchenrolle','4 Rollen','dro','paper','#3a8f4b','#3a8f4b','KÜCHE','ae',false,null,83),
('tas','Taschentücher','10 × 10 Stück','dro','box','#5aa3d6','#2f6fb5','TÜCHER','ae',false,'img/tas.jpg',84),
('spu','Spülmittel','500 ml','dro','squeeze','#2f9e5a','#1d6b3c','SPÜLI','ae',false,null,85),
('wsm','Waschmittel Pulver','20 Wäschen','dro','box','#d23a2e','#2f6fb5','WASCH','ae',false,null,86),
('zah','Zahnpasta','75 ml','dro','flat','#ffffff','#2f6fb5','ZAHNPASTA','ae',false,null,87),
('dus','Duschgel','300 ml','dro','squeeze','#6a8fd1','#2f4a8f','DUSCHE','ae',false,null,88),
('sha','Shampoo','300 ml','dro','squeeze','#d18a2e','#8a5a1e','SHAMPOO','ae',false,null,89),
('sei','Flüssigseife','500 ml','dro','squeeze','#d6426a','#8a1f3a','SEIFE','ae',false,null,90),
('mue2','Müllbeutel 35 l','30 Stück','dro','box','#3b3f4a','#8593A3','MÜLL','ae',false,null,91)
on conflict (family_id, id) do nothing;

-- =====================================================================
-- Butler: Erweiterung Version 2
-- Notfallknopf, Termine mit Abfahrtszeit, Medikamente, automatische Erinnerungen.
-- Nach dem Bauplan (schema.sql) im Supabase "SQL Editor" ausführen.
-- Darf mehrfach ausgeführt werden.
-- =====================================================================

-- ---------- Notfall als neue Aufgabenart ----------
alter table public.requests drop constraint if exists requests_type_check;
alter table public.requests add constraint requests_type_check
  check (type in ('einkauf','fahrt','arzt','technik','defekt','besuch','sonst','notfall'));
alter table public.requests add column if not exists reminded_at timestamptz;
alter table public.requests add column if not exists remind_count int not null default 0;

create or replace function public.base_points(p_type text) returns int
language sql immutable as $$
  select case p_type
    when 'fahrt' then 40 when 'einkauf' then 30 when 'besuch' then 25
    when 'defekt' then 25 when 'arzt' then 20 when 'technik' then 20
    when 'notfall' then 20 else 15 end
$$;

-- Notfallknopf: sofort alle Helfer und den Admin alarmieren
create or replace function public.emergency(p_note text default '') returns public.requests
language plpgsql security definer set search_path = public as $$
declare r public.requests; who text;
begin
  if public.my_role() is null then raise exception 'Nicht angemeldet'; end if;
  who := public.display_name(public.me());
  -- doppeltes Drücken nicht doppelt anlegen
  select * into r from public.requests
   where type = 'notfall' and created_by = public.me() and status in ('offen','uebernommen')
     and created_at > now() - interval '30 minutes'
   order by created_at desc limit 1;
  if r.id is not null then
    perform public.notify(null, '🚨 NOTFALL: ' || who, who || ' braucht immer noch Hilfe!', './#/aufgabe/' || r.id, false, public.me());
    return r;
  end if;
  insert into public.requests(type, title, note, due_kind, points, sent_at, created_by, remind_count)
  values ('notfall', 'NOTFALL: ' || who || ' braucht sofort Hilfe', coalesce(p_note, ''), 'heute',
          public.base_points('notfall'), now(), public.me(), 0)
  returning * into r;
  perform public.notify(null, '🚨 NOTFALL: ' || who, who || ' braucht sofort Hilfe! Bitte melden.', './#/aufgabe/' || r.id, false, public.me());
  return r;
end $$;

-- ---------- Termine (Kalender) ----------
create table if not exists public.appointments (
  family_id uuid not null default public.my_family() references public.families(id) on delete cascade, 
  id bigint generated always as identity primary key,
  person uuid not null references public.profiles(id) on delete cascade,
  title text not null check (length(title) between 1 and 140),
  place text not null default '',
  starts_at timestamptz not null,
  depart_at timestamptz,
  note text not null default '',
  request_id bigint references public.requests(id) on delete set null,
  created_by uuid not null default public.me() references public.profiles(id) on delete cascade,
  canceled_at timestamptz,
  reminded_day_at timestamptz,
  reminded_depart_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists appointments_starts_idx on public.appointments(starts_at);

create or replace function public.create_appointment(p_person uuid, p_title text, p_place text,
  p_starts_at timestamptz, p_depart_at timestamptz default null, p_note text default '',
  p_needs_ride boolean default false)
returns public.appointments language plpgsql security definer set search_path = public as $$
declare a public.appointments; r public.requests; who text; person_name text; local_day date;
begin
  if public.my_role() is null then raise exception 'Nicht angemeldet'; end if;
  if p_person is null then p_person := public.me(); end if;
  if not exists (select 1 from public.profiles where id = p_person and active) then raise exception 'Person nicht gefunden'; end if;
  if p_starts_at < now() - interval '1 hour' then raise exception 'Der Termin liegt in der Vergangenheit'; end if;
  if p_depart_at is not null and p_depart_at > p_starts_at then raise exception 'Die Abfahrt muss vor dem Termin liegen'; end if;
  if p_needs_ride and p_depart_at is null then raise exception 'Für den Fahrdienst bitte eine Abfahrtszeit angeben'; end if;
  insert into public.appointments(person, title, place, starts_at, depart_at, note, created_by)
  values (p_person, p_title, coalesce(p_place, ''), p_starts_at, p_depart_at, coalesce(p_note, ''), public.me())
  returning * into a;
  who := public.display_name(public.me());
  person_name := public.display_name(p_person);
  if p_needs_ride then
    local_day := (p_depart_at at time zone 'Europe/Berlin')::date;
    insert into public.requests(type, title, note, due_kind, due_date, depart_at, needs_license,
      points, sent_at, created_by)
    values ('fahrt', 'Fahrt: ' || p_title,
      concat_ws(E'\n', 'Termin um ' || to_char(p_starts_at at time zone 'Europe/Berlin', 'HH24:MI') || ' Uhr',
                nullif(p_place, ''), nullif(p_note, '')),
      'datum', local_day, p_depart_at, true, public.base_points('fahrt'), now(), p_person)
    returning * into r;
    update public.appointments set request_id = r.id where id = a.id returning * into a;
    perform public.notify(null, person_name || ' braucht eine Fahrt',
      p_title || ', Abfahrt ' || to_char(p_depart_at at time zone 'Europe/Berlin', 'DD.MM. HH24:MI') || ' Uhr',
      './#/aufgabe/' || r.id, true, public.me());
  end if;
  return a;
end $$;

create or replace function public.cancel_appointment(p_id bigint) returns public.appointments
language plpgsql security definer set search_path = public as $$
declare a public.appointments; r public.requests;
begin
  select * into a from public.appointments where id = p_id for update;
  if a.id is null then raise exception 'Termin nicht gefunden'; end if;
  if not (a.created_by = public.me() or a.person = public.me() or public.is_admin() or public.is_eltern()) then
    raise exception 'Diesen Termin können Sie nicht absagen';
  end if;
  update public.appointments set canceled_at = now() where id = p_id returning * into a;
  if a.request_id is not null then
    select * into r from public.requests where id = a.request_id for update;
    if r.status in ('offen','uebernommen') then
      update public.requests set status = 'storniert', canceled_at = now() where id = r.id;
      if r.assignee is not null then
        perform public.notify(r.assignee, 'Fahrt abgesagt', a.title || ' fällt aus', './#/aufgabe/' || r.id);
      end if;
    end if;
  end if;
  return a;
end $$;

-- ---------- Medikamente ----------
create table if not exists public.medications (
  family_id uuid not null default public.my_family() references public.families(id) on delete cascade, 
  id bigint generated always as identity primary key,
  profile_id uuid not null references public.profiles(id) on delete cascade,
  name text not null check (length(name) between 1 and 80),
  dose text not null default '',
  times text[] not null default '{08:00}',
  active boolean not null default true,
  created_at timestamptz not null default now()
);

create table if not exists public.med_log (
  family_id uuid not null default public.my_family() references public.families(id) on delete cascade, 
  medication_id bigint not null references public.medications(id) on delete cascade,
  day date not null,
  slot text not null,
  taken_at timestamptz,
  taken_by uuid references public.profiles(id) on delete set null,
  reminded_at timestamptz,
  escalated_at timestamptz,
  primary key (medication_id, day, slot)
);

-- Wer darf die Medikamente einer Person sehen: sie selbst, Oma/Opa gegenseitig, Admin
create or replace function public.can_see_meds(p_profile uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select p_profile = public.me() or public.is_admin()
      or (public.is_eltern() and exists (select 1 from public.profiles where id = p_profile and role = 'eltern'))
$$;

-- "Genommen" tippen (oder wieder zurücknehmen)
create or replace function public.take_med(p_med bigint, p_slot text, p_taken boolean default true)
returns void language plpgsql security definer set search_path = public as $$
declare m public.medications; today date := (now() at time zone 'Europe/Berlin')::date;
begin
  select * into m from public.medications where id = p_med;
  if m.id is null or not public.can_see_meds(m.profile_id) then raise exception 'Medikament nicht gefunden'; end if;
  if not (p_slot = any(m.times)) then raise exception 'Diese Uhrzeit gibt es nicht'; end if;
  insert into public.med_log(medication_id, day, slot, taken_at, taken_by)
  values (p_med, today, p_slot, case when p_taken then now() end, case when p_taken then public.me() end)
  on conflict (medication_id, day, slot) do update
    set taken_at = excluded.taken_at, taken_by = excluded.taken_by;
end $$;

-- ---------- Automatische Erinnerungen (läuft alle 5 Minuten) ----------
create or replace function public.butler_tick() returns void
language plpgsql security definer set search_path = public as $$
declare
  tz constant text := 'Europe/Berlin';
  loc timestamp := now() at time zone tz;
  today date := (now() at time zone tz)::date;
  quiet boolean := extract(hour from (now() at time zone tz)) >= 22 or extract(hour from (now() at time zone tz)) < 7;
  x record; slot_at timestamptz; adm uuid; who text;
begin
  -- 1) Notfall noch nicht übernommen: alle 5 Minuten erneut alarmieren (höchstens 6-mal)
  for x in select * from public.requests
            where type = 'notfall' and status = 'offen' and remind_count < 6
              and coalesce(reminded_at, sent_at, created_at) < now() - interval '4 minutes' loop
    who := public.display_name(x.created_by);
    perform public.notify(null, '🚨 NOTFALL: ' || who, 'Noch niemand hat sich gemeldet! Bitte übernehmen.', './#/aufgabe/' || x.id, false, x.created_by);
    update public.requests set reminded_at = now(), remind_count = remind_count + 1 where id = x.id;
  end loop;

  -- 2) Aufgabe seit einer Stunde offen: Helfer einmal erinnern (nicht nachts)
  if not quiet then
    for x in select * from public.requests
              where status = 'offen' and type <> 'notfall' and reminded_at is null
                and coalesce(sent_at, created_at) < now() - interval '1 hour'
                and coalesce(sent_at, created_at) > now() - interval '2 days' loop
      perform public.notify(null, 'Wartet noch auf Hilfe', public.display_name(x.created_by) || ': ' || x.title,
        './#/aufgabe/' || x.id, x.needs_license, x.created_by);
      update public.requests set reminded_at = now() where id = x.id;
    end loop;
  end if;

  -- 3) Medikamente: zur Uhrzeit erinnern, nach einer Stunde ohne "Genommen" den Admin informieren
  for x in select m.*, s.slot from public.medications m
             cross join lateral unnest(m.times) as s(slot)
             join public.profiles p on p.id = m.profile_id and p.active
            where m.active and s.slot ~ '^\d{2}:\d{2}$' loop
    slot_at := (today + x.slot::time) at time zone tz;
    if now() >= slot_at and now() < slot_at + interval '30 minutes' then
      insert into public.med_log(medication_id, day, slot, reminded_at)
      values (x.id, today, x.slot, now())
      on conflict (medication_id, day, slot) do nothing;
      if found then
        perform public.notify(x.profile_id, '💊 Zeit für ' || x.name,
          case when x.dose <> '' then x.dose || ' – ' else '' end || 'Bitte danach auf „Genommen“ tippen.', './');
      end if;
    elsif now() >= slot_at + interval '60 minutes' and now() < slot_at + interval '3 hours' then
      insert into public.med_log(medication_id, day, slot) values (x.id, today, x.slot)
      on conflict (medication_id, day, slot) do nothing;
      update public.med_log set escalated_at = now()
       where medication_id = x.id and day = today and slot = x.slot and taken_at is null and escalated_at is null;
      if found then
        for adm in select id from public.profiles where role = 'admin' and active loop
          perform public.notify(adm, 'Medikament nicht bestätigt',
            public.display_name(x.profile_id) || ': ' || x.name || ' (' || x.slot || ' Uhr) noch nicht als genommen markiert.', './#/admin/medikamente');
        end loop;
      end if;
    end if;
  end loop;

  -- 4) Termine: am Vorabend um 18 Uhr und eine Stunde vor der Abfahrt erinnern
  for x in select a.*, r.assignee from public.appointments a
             left join public.requests r on r.id = a.request_id and r.status = 'uebernommen'
            where a.canceled_at is null and a.starts_at > now() and a.starts_at < now() + interval '2 days' loop
    if x.reminded_day_at is null
       and loc >= ((x.starts_at at time zone tz)::date - 1) + time '18:00'
       and loc < (x.starts_at at time zone tz)::date::timestamp
       and x.created_at < (((x.starts_at at time zone tz)::date - 1) + time '18:00') at time zone tz then
      perform public.notify(x.person, '📅 Morgen: ' || x.title,
        to_char(x.starts_at at time zone tz, 'HH24:MI') || ' Uhr'
        || case when x.depart_at is not null then ', Abfahrt ' || to_char(x.depart_at at time zone tz, 'HH24:MI') || ' Uhr' else '' end
        || case when x.assignee is not null then ', es fährt ' || public.display_name(x.assignee) else '' end, './');
      if x.assignee is not null then
        perform public.notify(x.assignee, '🚗 Morgen fährst du', public.display_name(x.person) || ': ' || x.title
          || ', Abfahrt ' || to_char(x.depart_at at time zone tz, 'HH24:MI') || ' Uhr', './#/aufgabe/' || x.request_id);
      end if;
      update public.appointments set reminded_day_at = now() where id = x.id;
    end if;
    if x.reminded_depart_at is null
       and now() >= coalesce(x.depart_at, x.starts_at) - interval '60 minutes'
       and now() < coalesce(x.depart_at, x.starts_at)
       and x.created_at < coalesce(x.depart_at, x.starts_at) - interval '60 minutes' then
      perform public.notify(x.person, '⏰ In einer Stunde: ' || x.title,
        case when x.depart_at is not null then 'Abfahrt um ' || to_char(x.depart_at at time zone tz, 'HH24:MI') || ' Uhr'
             else 'Termin um ' || to_char(x.starts_at at time zone tz, 'HH24:MI') || ' Uhr' end, './');
      if x.assignee is not null then
        perform public.notify(x.assignee, '🚗 In einer Stunde fährst du', public.display_name(x.person) || ': ' || x.title,
          './#/aufgabe/' || x.request_id);
      end if;
      update public.appointments set reminded_depart_at = now() where id = x.id;
    end if;
  end loop;
end $$;

-- ---------- Zugriffsregeln ----------
alter table public.appointments enable row level security;
alter table public.medications enable row level security;
alter table public.med_log enable row level security;
grant select, insert, update, delete on public.appointments, public.medications, public.med_log to authenticated;
grant usage, select on all sequences in schema public to authenticated;
revoke all on public.appointments, public.medications, public.med_log from anon;

drop policy if exists "lesen" on public.appointments;
drop policy if exists "lesen" on public.medications;
drop policy if exists "admin" on public.medications;
drop policy if exists "lesen" on public.med_log;
create policy "lesen" on public.appointments for select to authenticated using (public.my_role() is not null);
create policy "lesen" on public.medications for select to authenticated using (public.can_see_meds(profile_id));
create policy "admin" on public.medications for all to authenticated using (public.is_admin()) with check (public.is_admin());
create policy "lesen" on public.med_log for select to authenticated
  using (exists (select 1 from public.medications m where m.id = medication_id and public.can_see_meds(m.profile_id)));
-- appointments und med_log ändern sich nur über die Funktionen oben

-- Admin darf Telefonnummern eintragen (für den Notfall)
drop policy if exists "admin_telefon" on public.profiles;
create policy "admin_telefon" on public.profiles for update to authenticated using (public.is_admin()) with check (public.is_admin());

revoke execute on all functions in schema public from public, anon;
grant execute on all functions in schema public to authenticated;
revoke execute on function public.notify(uuid,text,text,text,boolean,uuid) from authenticated;
revoke execute on function public.handle_new_user() from authenticated;
revoke execute on function public.butler_tick() from authenticated;

do $$ begin
  begin alter publication supabase_realtime add table public.appointments; exception when others then null; end;
  begin alter publication supabase_realtime add table public.med_log; exception when others then null; end;
end $$;

-- ---------- Zeitplan: alle 5 Minuten butler_tick ----------
-- (pg_cron: in der Demo nicht nötig)
select cron.schedule('butler-tick', '*/5 * * * *', 'select public.butler_tick()');

-- =====================================================================
-- Butler: Erweiterung Version 3
-- Anfragen gezielt an eine Familie, Gruppe oder Person schicken.
-- Nach update-2.sql im Supabase "SQL Editor" ausführen. Darf mehrfach laufen.
-- =====================================================================

alter table public.requests add column if not exists target_group bigint references public.groups(id) on delete set null;
alter table public.requests add column if not exists target_person uuid references public.profiles(id) on delete set null;

-- Ist die Anfrage für diese Person bestimmt? (ohne Ziel: für alle; Admin darf immer)
create or replace function public.is_target(r public.requests, p uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((r.target_group is null and r.target_person is null)
      or r.target_person is not distinct from p and r.target_person is not null
      or exists (select 1 from public.profile_groups where group_id = r.target_group and profile_id = p)
      or exists (select 1 from public.profiles where id = p and role = 'admin'), false)
$$;

-- Benachrichtigung an die Empfänger einer Anfrage
create or replace function public.notify_request(r public.requests, p_title text, p_body text, p_exclude uuid default null)
returns void language plpgsql security definer set search_path = public as $$
declare pid uuid; url text := './#/aufgabe/' || r.id;
begin
  if r.target_person is not null then
    if r.target_person is distinct from p_exclude then
      perform public.notify(r.target_person, p_title, p_body, url);
    end if;
  elsif r.target_group is not null then
    for pid in select p.id from public.profiles p join public.profile_groups pg on pg.profile_id = p.id
                where pg.group_id = r.target_group and p.active and p.role in ('helfer','admin')
                  and (not r.needs_license or p.has_license) and p.id is distinct from p_exclude loop
      perform public.notify(pid, p_title, p_body, url);
    end loop;
  else
    perform public.notify(null, p_title, p_body, url, r.needs_license, p_exclude);
  end if;
end $$;

drop function if exists public.create_request(text, text, text, text, date, timestamptz, text);
drop function if exists public.send_shopping_list(bigint, text, date, text, text);
drop function if exists public.create_appointment(uuid, text, text, timestamptz, timestamptz, text, boolean);

create or replace function public.create_request(p_type text, p_title text, p_note text,
  p_due_kind text, p_due_date date default null, p_depart_at timestamptz default null,
  p_store text default null, p_target_group bigint default null, p_target_person uuid default null)
returns public.requests language plpgsql security definer set search_path = public as $$
declare r public.requests; who text;
begin
  if public.my_role() is null then raise exception 'Nicht angemeldet'; end if;
  insert into public.requests(type, title, note, due_kind, due_date, depart_at, store,
    needs_license, points, sent_at, created_by, target_group, target_person)
  values (p_type, p_title, coalesce(p_note,''), coalesce(p_due_kind,'woche'), p_due_date,
    p_depart_at, p_store, p_type = 'fahrt', public.base_points(p_type), now(), public.me(), p_target_group, p_target_person)
  returning * into r;
  who := public.display_name(public.me());
  perform public.notify_request(r, who || ' braucht Hilfe', r.title, public.me());
  return r;
end $$;

create or replace function public.send_shopping_list(p_id bigint, p_due_kind text,
  p_due_date date default null, p_store text default null, p_note text default '',
  p_target_group bigint default null, p_target_person uuid default null)
returns public.requests language plpgsql security definer set search_path = public as $$
declare r public.requests; n int; who text;
begin
  select * into r from public.requests where id = p_id for update;
  if r.id is null or r.type <> 'einkauf' then raise exception 'Einkauf nicht gefunden'; end if;
  if r.status in ('erledigt','storniert') then raise exception 'Dieser Einkauf ist schon abgeschlossen'; end if;
  select count(*) into n from public.shopping_items where request_id = p_id;
  if n = 0 then raise exception 'Der Einkaufszettel ist noch leer'; end if;
  who := public.display_name(public.me());
  update public.requests set
     due_kind = coalesce(p_due_kind, due_kind), due_date = p_due_date,
     store = p_store, note = coalesce(p_note, ''),
     target_group = p_target_group, target_person = p_target_person,
     title = 'Einkauf: ' || n || case when n = 1 then ' Artikel' else ' Artikel' end,
     status = case when status = 'entwurf' then 'offen' else status end,
     sent_at = coalesce(sent_at, now())
   where id = p_id returning * into r;
  if r.assignee is null then
    perform public.notify_request(r, who || ' braucht einen Einkauf', r.title, public.me());
  else
    perform public.notify(r.assignee, 'Einkaufszettel geändert', who || ' hat den Zettel aktualisiert', './#/aufgabe/' || r.id);
  end if;
  return r;
end $$;

create or replace function public.take_request(p_id bigint) returns public.requests
language plpgsql security definer set search_path = public as $$
declare r public.requests; me public.profiles;
begin
  select * into me from public.profiles where id = public.me() and active;
  if me.id is null or me.role = 'eltern' then raise exception 'Nur Helfer können Aufgaben übernehmen'; end if;
  select * into r from public.requests where id = p_id for update;
  if r.status <> 'offen' then raise exception 'Diese Aufgabe ist nicht mehr frei'; end if;
  if not public.is_target(r, me.id) then raise exception 'Diese Anfrage ist für jemand anderen bestimmt'; end if;
  if r.needs_license and not me.has_license then raise exception 'Für Fahrdienste braucht man einen Führerschein'; end if;
  update public.requests set status = 'uebernommen', assignee = me.id, taken_at = now()
   where id = p_id returning * into r;
  perform public.notify(r.created_by, me.display_name || ' kümmert sich darum', r.title, './#/aufgabe/' || r.id);
  return r;
end $$;

create or replace function public.give_back_request(p_id bigint, p_reason text default '')
returns public.requests language plpgsql security definer set search_path = public as $$
declare r public.requests; who text;
begin
  select * into r from public.requests where id = p_id for update;
  if r.assignee is distinct from public.me() and not public.is_admin() then raise exception 'Das ist nicht Ihre Aufgabe'; end if;
  if r.status <> 'uebernommen' then raise exception 'Die Aufgabe ist nicht übernommen'; end if;
  who := public.display_name(r.assignee);
  update public.requests set status = 'offen', assignee = null, taken_at = null,
     given_back_count = given_back_count + 1
   where id = p_id returning * into r;
  if coalesce(p_reason,'') <> '' then
    insert into public.comments(request_id, author, body) values (p_id, public.me(), 'Abgegeben: ' || p_reason);
  end if;
  perform public.notify_request(r, 'Wer springt ein?', who || ' musste abgeben: ' || r.title, public.me());
  perform public.notify(r.created_by, 'Ihre Anfrage sucht neue Hilfe', r.title, './#/aufgabe/' || r.id);
  return r;
end $$;

create or replace function public.create_appointment(p_person uuid, p_title text, p_place text,
  p_starts_at timestamptz, p_depart_at timestamptz default null, p_note text default '',
  p_needs_ride boolean default false, p_target_group bigint default null, p_target_person uuid default null)
returns public.appointments language plpgsql security definer set search_path = public as $$
declare a public.appointments; r public.requests; who text; person_name text; local_day date;
begin
  if public.my_role() is null then raise exception 'Nicht angemeldet'; end if;
  if p_person is null then p_person := public.me(); end if;
  if not exists (select 1 from public.profiles where id = p_person and active) then raise exception 'Person nicht gefunden'; end if;
  if p_starts_at < now() - interval '1 hour' then raise exception 'Der Termin liegt in der Vergangenheit'; end if;
  if p_depart_at is not null and p_depart_at > p_starts_at then raise exception 'Die Abfahrt muss vor dem Termin liegen'; end if;
  if p_needs_ride and p_depart_at is null then raise exception 'Für den Fahrdienst bitte eine Abfahrtszeit angeben'; end if;
  insert into public.appointments(person, title, place, starts_at, depart_at, note, created_by)
  values (p_person, p_title, coalesce(p_place, ''), p_starts_at, p_depart_at, coalesce(p_note, ''), public.me())
  returning * into a;
  who := public.display_name(public.me());
  person_name := public.display_name(p_person);
  if p_needs_ride then
    local_day := (p_depart_at at time zone 'Europe/Berlin')::date;
    insert into public.requests(type, title, note, due_kind, due_date, depart_at, needs_license,
      points, sent_at, created_by, target_group, target_person)
    values ('fahrt', 'Fahrt: ' || p_title,
      concat_ws(E'\n', 'Termin um ' || to_char(p_starts_at at time zone 'Europe/Berlin', 'HH24:MI') || ' Uhr',
                nullif(p_place, ''), nullif(p_note, '')),
      'datum', local_day, p_depart_at, true, public.base_points('fahrt'), now(), p_person, p_target_group, p_target_person)
    returning * into r;
    update public.appointments set request_id = r.id where id = a.id returning * into a;
    perform public.notify_request(r, person_name || ' braucht eine Fahrt',
      p_title || ', Abfahrt ' || to_char(p_depart_at at time zone 'Europe/Berlin', 'DD.MM. HH24:MI') || ' Uhr', public.me());
  end if;
  return a;
end $$;

create or replace function public.butler_tick() returns void
language plpgsql security definer set search_path = public as $$
declare
  tz constant text := 'Europe/Berlin';
  loc timestamp := now() at time zone tz;
  today date := (now() at time zone tz)::date;
  quiet boolean := extract(hour from (now() at time zone tz)) >= 22 or extract(hour from (now() at time zone tz)) < 7;
  r public.requests; x record; slot_at timestamptz; adm uuid; who text;
begin
  -- 1) Notfall noch nicht übernommen: alle 5 Minuten erneut alarmieren (höchstens 6-mal)
  for x in select * from public.requests
            where type = 'notfall' and status = 'offen' and remind_count < 6
              and coalesce(reminded_at, sent_at, created_at) < now() - interval '4 minutes' loop
    who := public.display_name(x.created_by);
    perform public.notify(null, '🚨 NOTFALL: ' || who, 'Noch niemand hat sich gemeldet! Bitte übernehmen.', './#/aufgabe/' || x.id, false, x.created_by);
    update public.requests set reminded_at = now(), remind_count = remind_count + 1 where id = x.id;
  end loop;

  -- 2) Aufgabe seit einer Stunde offen: Helfer einmal erinnern (nicht nachts)
  if not quiet then
    for x in select * from public.requests
              where status = 'offen' and type <> 'notfall' and reminded_at is null
                and coalesce(sent_at, created_at) < now() - interval '1 hour'
                and coalesce(sent_at, created_at) > now() - interval '2 days' loop
      select * into r from public.requests where id = x.id;
      perform public.notify_request(r, 'Wartet noch auf Hilfe', public.display_name(x.created_by) || ': ' || x.title, x.created_by);
      update public.requests set reminded_at = now() where id = x.id;
    end loop;
  end if;

  -- 3) Medikamente: zur Uhrzeit erinnern, nach einer Stunde ohne "Genommen" den Admin informieren
  for x in select m.*, s.slot from public.medications m
             cross join lateral unnest(m.times) as s(slot)
             join public.profiles p on p.id = m.profile_id and p.active
            where m.active and s.slot ~ '^\d{2}:\d{2}$' loop
    slot_at := (today + x.slot::time) at time zone tz;
    if now() >= slot_at and now() < slot_at + interval '30 minutes' then
      insert into public.med_log(medication_id, day, slot, reminded_at)
      values (x.id, today, x.slot, now())
      on conflict (medication_id, day, slot) do nothing;
      if found then
        perform public.notify(x.profile_id, '💊 Zeit für ' || x.name,
          case when x.dose <> '' then x.dose || ' – ' else '' end || 'Bitte danach auf „Genommen“ tippen.', './');
      end if;
    elsif now() >= slot_at + interval '60 minutes' and now() < slot_at + interval '3 hours' then
      insert into public.med_log(medication_id, day, slot) values (x.id, today, x.slot)
      on conflict (medication_id, day, slot) do nothing;
      update public.med_log set escalated_at = now()
       where medication_id = x.id and day = today and slot = x.slot and taken_at is null and escalated_at is null;
      if found then
        for adm in select id from public.profiles where role = 'admin' and active loop
          perform public.notify(adm, 'Medikament nicht bestätigt',
            public.display_name(x.profile_id) || ': ' || x.name || ' (' || x.slot || ' Uhr) noch nicht als genommen markiert.', './#/admin/medikamente');
        end loop;
      end if;
    end if;
  end loop;

  -- 4) Termine: am Vorabend um 18 Uhr und eine Stunde vor der Abfahrt erinnern
  for x in select a.*, r.assignee from public.appointments a
             left join public.requests r on r.id = a.request_id and r.status = 'uebernommen'
            where a.canceled_at is null and a.starts_at > now() and a.starts_at < now() + interval '2 days' loop
    if x.reminded_day_at is null
       and loc >= ((x.starts_at at time zone tz)::date - 1) + time '18:00'
       and loc < (x.starts_at at time zone tz)::date::timestamp
       and x.created_at < (((x.starts_at at time zone tz)::date - 1) + time '18:00') at time zone tz then
      perform public.notify(x.person, '📅 Morgen: ' || x.title,
        to_char(x.starts_at at time zone tz, 'HH24:MI') || ' Uhr'
        || case when x.depart_at is not null then ', Abfahrt ' || to_char(x.depart_at at time zone tz, 'HH24:MI') || ' Uhr' else '' end
        || case when x.assignee is not null then ', es fährt ' || public.display_name(x.assignee) else '' end, './');
      if x.assignee is not null then
        perform public.notify(x.assignee, '🚗 Morgen fährst du', public.display_name(x.person) || ': ' || x.title
          || ', Abfahrt ' || to_char(x.depart_at at time zone tz, 'HH24:MI') || ' Uhr', './#/aufgabe/' || x.request_id);
      end if;
      update public.appointments set reminded_day_at = now() where id = x.id;
    end if;
    if x.reminded_depart_at is null
       and now() >= coalesce(x.depart_at, x.starts_at) - interval '60 minutes'
       and now() < coalesce(x.depart_at, x.starts_at)
       and x.created_at < coalesce(x.depart_at, x.starts_at) - interval '60 minutes' then
      perform public.notify(x.person, '⏰ In einer Stunde: ' || x.title,
        case when x.depart_at is not null then 'Abfahrt um ' || to_char(x.depart_at at time zone tz, 'HH24:MI') || ' Uhr'
             else 'Termin um ' || to_char(x.starts_at at time zone tz, 'HH24:MI') || ' Uhr' end, './');
      if x.assignee is not null then
        perform public.notify(x.assignee, '🚗 In einer Stunde fährst du', public.display_name(x.person) || ': ' || x.title,
          './#/aufgabe/' || x.request_id);
      end if;
      update public.appointments set reminded_depart_at = now() where id = x.id;
    end if;
  end loop;
end $$;

revoke execute on all functions in schema public from public, anon;
grant execute on all functions in schema public to authenticated;
revoke execute on function public.notify(uuid,text,text,text,boolean,uuid) from authenticated;
revoke execute on function public.notify_request(public.requests,text,text,uuid) from authenticated;
revoke execute on function public.handle_new_user() from authenticated;
revoke execute on function public.butler_tick() from authenticated;

-- =====================================================================
-- Butler: Erweiterung Version 4
-- Kacheln frei einstellbar, Aufträge im Namen von Oma/Opa, Abhaken durch
-- Auftraggeber, Belohnungen, Monats-Rangliste, Statistik, Sammelkarten,
-- Abfallkalender, wiederkehrende Aufgaben, Check-in, Kontakte, Dokumente,
-- Fotowand, Sprachnachrichten, Home Assistant.
-- Nach update-3.sql im Supabase "SQL Editor" ausführen. Darf mehrfach laufen.
-- =====================================================================

-- ---------- Anfragen: neue Spalten und Status ----------
alter table public.requests drop constraint if exists requests_type_check;
alter table public.requests drop constraint if exists requests_status_check;
alter table public.requests add constraint requests_status_check
  check (status in ('entwurf','offen','uebernommen','gemeldet','erledigt','storniert'));
alter table public.requests add column if not exists entered_by uuid references public.profiles(id) on delete set null;
alter table public.requests add column if not exists reported_at timestamptz;
alter table public.requests add column if not exists audio_path text;
alter table public.requests add column if not exists confirmed_by uuid references public.profiles(id) on delete set null;

-- ---------- Kacheln (vom Admin frei einstellbar) ----------
create table if not exists public.tiles (
  family_id uuid not null default public.my_family() references public.families(id) on delete cascade, 
  key text not null check (key ~ '^[a-z0-9_]{2,30}$'), primary key (family_id, key),
  kind text not null default 'anfrage' check (kind in ('anfrage','einkauf','termine','notfall','medikamente','abfall','nummern','dokumente','fotos','wetter','checkin')),
  title text not null check (length(title) between 1 and 60),
  subtitle text not null default '',
  icon text not null default 'sonst',
  active boolean not null default true,
  hidden_for uuid[] not null default '{}',
  needs_license boolean not null default false,
  points int not null default 15 check (points between 0 and 500),
  fields jsonb not null default '{}',
  sort int not null default 100
);

insert into public.tiles(key, kind, title, subtitle, icon, active, needs_license, points, fields, sort) values
  ('notfall','notfall','Notfallknopf','Sofort die Familie rufen','notfall',true,false,20,'{}',1),
  ('wetter','wetter','Wetter','Aktuelles Wetter','sun',true,false,0,'{"place":"Berlin","lat":52.5200,"lon":13.4050}',2),
  ('checkin','checkin','Täglicher Check-in','„Mir geht es gut“ tippen','heart',false,false,0,'{"until":"10:00"}',3),
  ('medikamente','medikamente','Medikamente','Erinnerung und Haken','pill',true,false,0,'{}',4),
  ('einkauf','einkauf','Einkaufen','Mit Bildern wie im Laden','einkauf',true,false,30,'{"due":true,"store":true,"target":true,"note":true}',10),
  ('fahrt','anfrage','Fahrdienst','Arzt, Friseur, Besuch','fahrt',true,true,40,
     '{"sub":["Arzt","Friseur","Einkaufen","Besuch","Kirche"],"text":true,"text_label":"Wohin soll es gehen?","text_placeholder":"z. B. Augenarzt Dr. Müller, Hauptstraße 5","note":true,"depart":true,"target":true,"voice":true}',11),
  ('arzt','anfrage','Arzt und Apotheke','Rezept, Überweisung, Termin','arzt',true,false,20,
     '{"sub":["Rezept in der Praxis abholen","Medikamente aus der Apotheke holen","Überweisung abholen","Arzttermin vereinbaren","Befund oder Brief abholen","Zum Termin begleiten"],"text":true,"note":true,"due":true,"target":true,"voice":true}',12),
  ('technik','anfrage','Technik-Problem','Handy, iPad, Fernseher','technik',true,false,20,
     '{"sub":["iPad","Handy","Fernseher","Internet oder WLAN","Drucker"],"text":true,"text_placeholder":"z. B. Der Fernseher zeigt kein Bild","note":true,"due":true,"target":true,"voice":true}',13),
  ('defekt','anfrage','Etwas ist kaputt','Wasserhahn, Heizung, Lampe','defekt',true,false,25,
     '{"sub":["Wasserhahn oder Toilette","Heizung","Licht oder Lampe","Tür, Fenster oder Rollladen","Haushaltsgerät","Fernseher oder Radio","Telefon"],"text":true,"note":true,"due":true,"target":true,"voice":true}',14),
  ('besuch','anfrage','Zum Besprechen kommen','Briefe, Versicherung, Pläne','besuch',true,false,25,
     '{"text":true,"text_placeholder":"z. B. Brief von der Krankenkasse","note":true,"due":true,"target":true,"voice":true}',15),
  ('sonst','anfrage','Etwas anderes','Alles, was sonst anliegt','sonst',true,false,15,
     '{"text":true,"note":true,"due":true,"target":true,"voice":true}',16),
  ('termine','termine','Termine','Arzt, Friseur, mit Abfahrtszeit','cal',true,true,40,'{"ride":true,"target":true}',20),
  ('abfall','abfall','Abfallkalender','Wann wird abgeholt?','trash',true,false,10,'{"remind":"17:00"}',21),
  ('nummern','nummern','Wichtige Nummern','Arzt, Familie, Notdienste','phone',true,false,0,'{}',22),
  ('dokumente','dokumente','Dokumente','Wichtige Unterlagen','doc',true,false,0,'{}',23),
  ('fotos','fotos','Fotowand','Bilder von der Familie','cam',true,false,0,'{"slideshow":true}',24)
on conflict (family_id, key) do nothing;

-- Punkte je Kachel (früher fest eingebaut)
create or replace function public.base_points(p_type text) returns int
language sql stable security definer set search_path = public as $$
  select coalesce((select points from public.tiles where key = p_type),
    case p_type when 'fahrt' then 40 when 'einkauf' then 30 when 'besuch' then 25
      when 'defekt' then 25 when 'arzt' then 20 when 'technik' then 20
      when 'notfall' then 20 else 15 end)
$$;

-- ---------- Hilfsfunktionen ----------
create or replace function public.is_parent_id(p uuid) returns boolean
language sql stable security definer set search_path = public as
$$ select exists (select 1 from public.profiles where id = p and role = 'eltern' and active) $$;

-- Wer darf eine Aufgabe abhaken? Auftraggeber, wer sie eingetragen hat, Oma/Opa und Admin.
-- Wer die Aufgabe erledigt (Helfer), darf das nicht.
create or replace function public.can_confirm(r public.requests) returns boolean
language sql stable security definer set search_path = public as $$
  select public.is_admin() or (
    r.assignee is distinct from public.me()
    and (public.is_eltern() or r.created_by = public.me() or r.entered_by = public.me()))
$$;

-- ---------- Anfrage anlegen (auch im Namen von Oma/Opa) ----------
drop function if exists public.create_request(text, text, text, text, date, timestamptz, text, bigint, uuid);
create or replace function public.create_request(p_type text, p_title text, p_note text,
  p_due_kind text, p_due_date date default null, p_depart_at timestamptz default null,
  p_store text default null, p_target_group bigint default null, p_target_person uuid default null,
  p_for uuid default null, p_audio text default null)
returns public.requests language plpgsql security definer set search_path = public as $$
declare r public.requests; t public.tiles; owner uuid; who text; me_name text;
begin
  if public.my_role() is null then raise exception 'Nicht angemeldet'; end if;
  select * into t from public.tiles where key = p_type;
  if t.key is null or t.kind <> 'anfrage' then raise exception 'Diese Kachel gibt es nicht'; end if;
  owner := public.me();
  if p_for is not null and p_for <> public.me() then
    if public.is_eltern() then
      if not public.is_parent_id(p_for) then raise exception 'Person nicht gefunden'; end if;
    elsif not public.is_parent_id(p_for) then raise exception 'Aufträge kann man nur für Oma oder Opa eintragen';
    end if;
    owner := p_for;
  end if;
  if p_audio is not null and p_audio !~ '^voice/[A-Za-z0-9._/-]+$' then p_audio := null; end if;
  insert into public.requests(type, title, note, due_kind, due_date, depart_at, store,
    needs_license, points, sent_at, created_by, entered_by, target_group, target_person, audio_path)
  values (p_type, p_title, coalesce(p_note,''), coalesce(p_due_kind,'woche'), p_due_date,
    p_depart_at, p_store, t.needs_license, t.points, now(), owner,
    case when owner <> public.me() then public.me() end, p_target_group, p_target_person, p_audio)
  returning * into r;
  who := public.display_name(owner);
  me_name := public.display_name(public.me());
  perform public.notify_request(r, who || ' braucht Hilfe', r.title, public.me());
  if owner <> public.me() and not public.is_eltern() then
    perform public.notify(owner, me_name || ' hat etwas für Sie eingetragen', r.title, './#/aufgabe/' || r.id);
  end if;
  return r;
end $$;

-- ---------- Einkaufszettel (auch für Oma/Opa durch Helfer) ----------
drop function if exists public.current_shopping_list();
create or replace function public.current_shopping_list(p_for uuid default null) returns public.requests
language plpgsql security definer set search_path = public as $$
declare r public.requests;
begin
  if public.my_role() is null then raise exception 'Nicht angemeldet'; end if;
  if p_for is not null and p_for <> public.me() then
    if not public.is_parent_id(p_for) then raise exception 'Einkäufe kann man nur für Oma oder Opa eintragen'; end if;
    select * into r from public.requests
     where type = 'einkauf' and status in ('entwurf','offen','uebernommen')
       and created_by in (select id from public.profiles where role = 'eltern')
     order by (status = 'entwurf') desc, created_at desc limit 1;
    if r.id is null then
      insert into public.requests(type, title, status, created_by, entered_by, points)
      values ('einkauf', 'Einkauf', 'entwurf', p_for, public.me(), public.base_points('einkauf'))
      returning * into r;
    end if;
    return r;
  end if;
  -- Oma und Opa teilen sich einen Einkaufszettel
  select * into r from public.requests
   where type = 'einkauf' and status in ('entwurf','offen','uebernommen')
     and (created_by = public.me()
          or (public.is_eltern() and created_by in (select id from public.profiles where role='eltern')))
   order by (status = 'entwurf') desc, created_at desc limit 1;
  if r.id is null then
    insert into public.requests(type, title, status, created_by, points)
    values ('einkauf', 'Einkauf', 'entwurf', public.me(), public.base_points('einkauf'))
    returning * into r;
  end if;
  return r;
end $$;

create or replace function public.can_edit_list(p_request bigint) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.requests r where r.id = p_request and r.type = 'einkauf'
     and r.status in ('entwurf','offen','uebernommen')
     and (r.created_by = public.me() or public.is_admin() or r.assignee = public.me() or r.entered_by = public.me()
          or (public.my_role() in ('eltern','helfer') and r.created_by in (select id from public.profiles where role = 'eltern'))))
$$;

create or replace function public.send_shopping_list(p_id bigint, p_due_kind text,
  p_due_date date default null, p_store text default null, p_note text default '',
  p_target_group bigint default null, p_target_person uuid default null)
returns public.requests language plpgsql security definer set search_path = public as $$
declare r public.requests; n int; who text;
begin
  select * into r from public.requests where id = p_id for update;
  if r.id is null or r.type <> 'einkauf' then raise exception 'Einkauf nicht gefunden'; end if;
  if r.status in ('erledigt','storniert','gemeldet') then raise exception 'Dieser Einkauf ist schon abgeschlossen'; end if;
  if not public.can_edit_list(p_id) then raise exception 'Diesen Einkauf können Sie nicht ändern'; end if;
  select count(*) into n from public.shopping_items where request_id = p_id;
  if n = 0 then raise exception 'Der Einkaufszettel ist noch leer'; end if;
  who := public.display_name(r.created_by);
  update public.requests set
     due_kind = coalesce(p_due_kind, due_kind), due_date = p_due_date,
     store = p_store, note = coalesce(p_note, ''),
     target_group = p_target_group, target_person = p_target_person,
     entered_by = case when r.created_by <> public.me() and not public.is_eltern() then public.me() else entered_by end,
     title = 'Einkauf: ' || n || ' Artikel',
     status = case when status = 'entwurf' then 'offen' else status end,
     sent_at = coalesce(sent_at, now())
   where id = p_id returning * into r;
  if r.assignee is null then
    perform public.notify_request(r, who || ' braucht einen Einkauf', r.title, public.me());
  elsif r.assignee <> public.me() then
    perform public.notify(r.assignee, 'Einkaufszettel geändert', public.display_name(public.me()) || ' hat den Zettel aktualisiert', './#/aufgabe/' || r.id);
  end if;
  return r;
end $$;

-- ---------- Erledigt melden (Helfer) und Abhaken (Auftraggeber) ----------
create or replace function public.report_done(p_id bigint) returns public.requests
language plpgsql security definer set search_path = public as $$
declare r public.requests; who text;
begin
  select * into r from public.requests where id = p_id for update;
  if r.id is null then raise exception 'Nicht gefunden'; end if;
  if r.assignee is distinct from public.me() and not public.is_admin() then raise exception 'Das ist nicht deine Aufgabe'; end if;
  if r.status <> 'uebernommen' then raise exception 'Die Aufgabe ist nicht übernommen'; end if;
  update public.requests set status = 'gemeldet', reported_at = now(), reminded_at = null
   where id = p_id returning * into r;
  who := public.display_name(r.assignee);
  perform public.notify(r.created_by, '✅ ' || who || ' ist fertig', r.title || ' – bitte kurz abhaken.', './#/aufgabe/' || r.id);
  if r.entered_by is not null and r.entered_by <> r.created_by and r.entered_by <> r.assignee then
    perform public.notify(r.entered_by, '✅ ' || who || ' ist fertig', r.title || ' – bitte abhaken, wenn alles passt.', './#/aufgabe/' || r.id);
  end if;
  return r;
end $$;

create or replace function public.complete_request(p_id bigint) returns public.requests
language plpgsql security definer set search_path = public as $$
declare r public.requests; pts int; bonus int := 0; who text; only_kids boolean; is_kid boolean;
        cards_on boolean; card text; cards text[] := array['dackel','katze','igel','eule','fuchs','schild','pingu','hoernchen','kuh','huhn','frosch'];
begin
  select * into r from public.requests where id = p_id for update;
  if r.id is null then raise exception 'Nicht gefunden'; end if;
  if r.status not in ('offen','uebernommen','gemeldet') then raise exception 'Die Aufgabe ist schon abgeschlossen'; end if;
  if not public.can_confirm(r) then
    raise exception 'Abhaken kann nur, wer die Aufgabe in Auftrag gegeben hat (oder Oma, Opa, Admin). Tippe auf „Ich bin fertig“.';
  end if;
  update public.requests set status = 'erledigt', done_at = now(), confirmed_by = public.me(),
     reported_at = coalesce(reported_at, case when assignee is not null then now() end)
   where id = p_id returning * into r;
  if r.assignee is null then return r; end if;
  -- Punkte: Grundwert + Einspring-Bonus, wenn die Aufgabe abgegeben worden war oder lange offen lag
  if r.given_back_count > 0 or r.taken_at - coalesce(r.sent_at, r.created_at) > interval '24 hours' then
    bonus := 10;
  end if;
  pts := r.points + bonus;
  select coalesce((value)::text::boolean, true) into only_kids from public.settings where key = 'points_only_grandkids';
  select exists (select 1 from public.profile_groups pg join public.groups g on g.id = pg.group_id
                  where pg.profile_id = r.assignee and g.name = 'Enkelkinder') into is_kid;
  who := public.display_name(r.assignee);
  if (not coalesce(only_kids, true) or is_kid) and pts > 0 then
    insert into public.points_log(profile_id, request_id, points, reason)
    values (r.assignee, r.id, pts, case when bonus > 0 then 'Erledigt + Einspring-Bonus' else 'Erledigt' end);
    select coalesce((value)::text::boolean, true) into cards_on from public.settings where key = 'cards_on';
    if coalesce(cards_on, true) then
      card := case when random() < 0.05 then 'gold' else cards[1 + floor(random() * array_length(cards, 1))::int] end;
      insert into public.card_drops(profile_id, card, request_id) values (r.assignee, card, r.id);
    end if;
    perform public.notify(r.assignee, '🎉 Bestätigt: +' || pts || ' Punkte', r.title, './#/rangliste');
  elsif r.assignee <> public.me() then
    perform public.notify(r.assignee, '🎉 Danke! Abgehakt', r.title, './#/aufgabe/' || r.id);
  end if;
  return r;
end $$;

create or replace function public.cancel_request(p_id bigint) returns public.requests
language plpgsql security definer set search_path = public as $$
declare r public.requests;
begin
  select * into r from public.requests where id = p_id for update;
  if r.id is null then raise exception 'Nicht gefunden'; end if;
  if not (r.created_by = public.me() or r.entered_by = public.me() or public.is_admin()
          or (public.is_eltern() and r.created_by in (select id from public.profiles where role = 'eltern'))) then
    raise exception 'Nur wer die Anfrage gestellt hat, kann sie zurückziehen';
  end if;
  if r.status in ('erledigt','storniert') then raise exception 'Die Anfrage ist schon abgeschlossen'; end if;
  update public.requests set status = 'storniert', canceled_at = now() where id = p_id returning * into r;
  if r.assignee is not null and r.assignee <> public.me() then
    perform public.notify(r.assignee, 'Abgesagt', r.title || ' wird nicht mehr gebraucht', './#/aufgabe/' || r.id);
  end if;
  return r;
end $$;

-- Termin mit Fahrdienst: Führerschein und Punkte aus der Kachel "Termine"
create or replace function public.create_appointment(p_person uuid, p_title text, p_place text,
  p_starts_at timestamptz, p_depart_at timestamptz default null, p_note text default '',
  p_needs_ride boolean default false, p_target_group bigint default null, p_target_person uuid default null)
returns public.appointments language plpgsql security definer set search_path = public as $$
declare a public.appointments; r public.requests; who text; person_name text; local_day date;
begin
  if public.my_role() is null then raise exception 'Nicht angemeldet'; end if;
  if p_person is null then p_person := public.me(); end if;
  if not exists (select 1 from public.profiles where id = p_person and active) then raise exception 'Person nicht gefunden'; end if;
  if p_starts_at < now() - interval '1 hour' then raise exception 'Der Termin liegt in der Vergangenheit'; end if;
  if p_depart_at is not null and p_depart_at > p_starts_at then raise exception 'Die Abfahrt muss vor dem Termin liegen'; end if;
  if p_needs_ride and p_depart_at is null then raise exception 'Für den Fahrdienst bitte eine Abfahrtszeit angeben'; end if;
  insert into public.appointments(person, title, place, starts_at, depart_at, note, created_by)
  values (p_person, p_title, coalesce(p_place, ''), p_starts_at, p_depart_at, coalesce(p_note, ''), public.me())
  returning * into a;
  who := public.display_name(public.me());
  person_name := public.display_name(p_person);
  if p_needs_ride then
    local_day := (p_depart_at at time zone 'Europe/Berlin')::date;
    insert into public.requests(type, title, note, due_kind, due_date, depart_at, needs_license,
      points, sent_at, created_by, entered_by, target_group, target_person)
    values ('fahrt', 'Fahrt: ' || p_title,
      concat_ws(E'\n', 'Termin um ' || to_char(p_starts_at at time zone 'Europe/Berlin', 'HH24:MI') || ' Uhr',
                nullif(p_place, ''), nullif(p_note, '')),
      'datum', local_day, p_depart_at, coalesce((select needs_license from public.tiles where key = 'termine'), true),
      coalesce((select points from public.tiles where key = 'termine'), public.base_points('fahrt')), now(), p_person,
      case when p_person <> public.me() and not public.is_eltern() then public.me() end, p_target_group, p_target_person)
    returning * into r;
    update public.appointments set request_id = r.id where id = a.id returning * into a;
    perform public.notify_request(r, person_name || ' braucht eine Fahrt',
      p_title || ', Abfahrt ' || to_char(p_depart_at at time zone 'Europe/Berlin', 'DD.MM. HH24:MI') || ' Uhr', public.me());
  end if;
  return a;
end $$;

-- ---------- Sammelkarten ----------
create table if not exists public.card_drops (
  family_id uuid not null default public.my_family() references public.families(id) on delete cascade, 
  id bigint generated always as identity primary key,
  profile_id uuid not null references public.profiles(id) on delete cascade,
  card text not null,
  request_id bigint references public.requests(id) on delete set null,
  seen boolean not null default false,
  created_at timestamptz not null default now()
);
create or replace function public.cards_seen() returns void
language sql security definer set search_path = public as
$$ update public.card_drops set seen = true where profile_id = public.me() and not seen $$;

-- ---------- Belohnungen ----------
create table if not exists public.rewards (
  family_id uuid not null default public.my_family() references public.families(id) on delete cascade, 
  id bigint generated always as identity primary key,
  title text not null check (length(title) between 1 and 80),
  points int not null check (points between 10 and 100000),
  active boolean not null default true,
  sort int not null default 100,
  created_by uuid default public.me() references public.profiles(id) on delete set null,
  created_at timestamptz not null default now()
);
create table if not exists public.reward_claims (
  family_id uuid not null default public.my_family() references public.families(id) on delete cascade, 
  id bigint generated always as identity primary key,
  reward_id bigint references public.rewards(id) on delete set null,
  title text not null,
  points int not null,
  profile_id uuid not null references public.profiles(id) on delete cascade,
  status text not null default 'angefragt' check (status in ('angefragt','eingeloest','abgelehnt')),
  created_at timestamptz not null default now(),
  settled_at timestamptz,
  settled_by uuid references public.profiles(id) on delete set null
);
insert into public.rewards(title, points, sort)
select * from (values ('Eis essen mit Oma und Opa', 250, 1), ('Pfannkuchen-Abend bei Oma', 400, 2), ('Kinonachmittag mit Opa', 700, 3)) v
where not exists (select 1 from public.rewards);

create or replace function public.my_balance() returns int
language sql stable security definer set search_path = public as $$
  select (coalesce((select sum(points) from public.points_log where profile_id = public.me()), 0)
        - coalesce((select sum(points) from public.reward_claims where profile_id = public.me() and status <> 'abgelehnt'), 0))::int
$$;

create or replace function public.claim_reward(p_reward bigint) returns public.reward_claims
language plpgsql security definer set search_path = public as $$
declare w public.rewards; c public.reward_claims; who text; pid uuid;
begin
  if public.my_role() not in ('helfer','admin') then raise exception 'Nur Helfer können Belohnungen einlösen'; end if;
  if coalesce((select (value)::text::boolean from public.settings where key = 'rewards_on'), true) = false then
    raise exception 'Belohnungen sind gerade ausgeschaltet';
  end if;
  select * into w from public.rewards where id = p_reward and active;
  if w.id is null then raise exception 'Diese Belohnung gibt es nicht mehr'; end if;
  if public.my_balance() < w.points then raise exception 'Dafür reichen die Punkte noch nicht'; end if;
  insert into public.reward_claims(reward_id, title, points, profile_id) values (w.id, w.title, w.points, public.me())
  returning * into c;
  who := public.display_name(public.me());
  for pid in select id from public.profiles where active and role in ('eltern','admin') loop
    perform public.notify(pid, '🎁 ' || who || ' löst ein', w.title, './#/belohnungen');
  end loop;
  return c;
end $$;

create or replace function public.settle_claim(p_id bigint, p_ok boolean) returns void
language plpgsql security definer set search_path = public as $$
declare c public.reward_claims;
begin
  if not (public.is_eltern() or public.is_admin()) then raise exception 'Nur Oma, Opa oder der Admin'; end if;
  update public.reward_claims set status = case when p_ok then 'eingeloest' else 'abgelehnt' end,
     settled_at = now(), settled_by = public.me()
   where id = p_id and status = 'angefragt' returning * into c;
  if c.id is null then raise exception 'Schon erledigt'; end if;
  perform public.notify(c.profile_id, case when p_ok then '🎁 Eingelöst: ' else 'Belohnung zurückgestellt: ' end || c.title,
    case when p_ok then 'Viel Spaß!' else 'Die Punkte bleiben auf deinem Konto.' end, './#/rangliste');
end $$;

-- ---------- Rangliste pro Monat ----------
drop function if exists public.ranking();
create or replace function public.ranking(p_month date default null)
returns table(group_name text, profile_id uuid, display_name text, points bigint, done bigint)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
declare tz constant text := 'Europe/Berlin'; m0 timestamp; m1 timestamp; cur date;
begin
  cur := date_trunc('month', now() at time zone tz)::date;
  m0 := date_trunc('month', coalesce(p_month, cur)::timestamp);
  m1 := m0 + interval '1 month';
  if m0::date < cur and not public.is_admin()
     and coalesce((select (value)::text::boolean from public.settings where key = 'ranking_history'), true) = false then
    raise exception 'Frühere Monate sind ausgeblendet';
  end if;
  return query
  select g.name, p.id, p.display_name,
         coalesce((select sum(l.points) from public.points_log l where l.profile_id = p.id
                    and l.created_at >= m0 at time zone tz and l.created_at < m1 at time zone tz), 0)::bigint,
         (select count(*) from public.requests r where r.assignee = p.id and r.status = 'erledigt'
                    and r.done_at >= m0 at time zone tz and r.done_at < m1 at time zone tz)::bigint
    from public.groups g
    join public.profile_groups pg on pg.group_id = g.id
    join public.profiles p on p.id = pg.profile_id and p.active and p.role <> 'eltern'
   where g.kind = 'familie'
     and (public.is_admin() or g.id in (select group_id from public.profile_groups where profile_id = public.me()))
   order by g.name, 4 desc, p.display_name;
end $$;

-- ---------- Statistik für den Admin ----------
create or replace function public.admin_stats(p_month date default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare tz constant text := 'Europe/Berlin'; a timestamptz; b timestamptz; res jsonb;
begin
  if not public.is_admin() then raise exception 'Nur für den Admin'; end if;
  a := date_trunc('month', coalesce(p_month, (now() at time zone tz)::date)::timestamp) at time zone tz;
  b := (date_trunc('month', coalesce(p_month, (now() at time zone tz)::date)::timestamp) + interval '1 month') at time zone tz;
  select jsonb_build_object(
    'gestellt', (select count(*) from public.requests where sent_at >= a and sent_at < b),
    'erledigt', (select count(*) from public.requests where status = 'erledigt' and done_at >= a and done_at < b),
    'zurueckgezogen', (select count(*) from public.requests where status = 'storniert' and canceled_at >= a and canceled_at < b),
    'offen_jetzt', (select count(*) from public.requests where status = 'offen'),
    'warten_auf_haken', (select count(*) from public.requests where status = 'gemeldet'),
    'minuten_bis_uebernommen', (select round(avg(extract(epoch from taken_at - coalesce(sent_at, created_at)) / 60)) from public.requests where taken_at >= a and taken_at < b),
    'notfaelle', (select count(*) from public.requests where type = 'notfall' and created_at >= a and created_at < b),
    'medikamente', (select jsonb_build_object('faellig', count(*), 'genommen', count(taken_at)) from public.med_log where day >= (a at time zone tz)::date and day < (b at time zone tz)::date),
    'checkins', (select count(*) from public.checkins where day >= (a at time zone tz)::date and day < (b at time zone tz)::date),
    'belohnungen', (select count(*) from public.reward_claims where status = 'eingeloest' and settled_at >= a and settled_at < b),
    'fotos', (select count(*) from public.photos where created_at >= a and created_at < b),
    'personen', coalesce((select jsonb_agg(x order by (x->>'erledigt')::int desc, (x->>'punkte')::int desc, x->>'name') from (
        select jsonb_build_object('name', p.display_name,
          'familie', (select string_agg(g.name, ', ') from public.profile_groups pg join public.groups g on g.id = pg.group_id where pg.profile_id = p.id and g.kind = 'familie'),
          'uebernommen', (select count(*) from public.requests r where r.assignee = p.id and r.taken_at >= a and r.taken_at < b),
          'erledigt', (select count(*) from public.requests r where r.assignee = p.id and r.status = 'erledigt' and r.done_at >= a and r.done_at < b),
          'abgegeben', (select count(*) from public.comments c where c.author = p.id and c.body like 'Abgegeben:%' and c.created_at >= a and c.created_at < b),
          'punkte', (select coalesce(sum(l.points), 0) from public.points_log l where l.profile_id = p.id and l.created_at >= a and l.created_at < b)) x
        from public.profiles p where p.active and p.role <> 'eltern') s), '[]'::jsonb),
    'kacheln', coalesce((select jsonb_agg(jsonb_build_object('typ', type, 'anzahl', n) order by n desc) from (
        select type, count(*) n from public.requests where sent_at >= a and sent_at < b group by type) s), '[]'::jsonb)
  ) into res;
  return res;
end $$;

-- ---------- Abfallkalender ----------
create table if not exists public.waste_bins (
  family_id uuid not null default public.my_family() references public.families(id) on delete cascade, 
  id bigint generated always as identity primary key,
  name text not null check (length(name) between 1 and 40),
  color text not null default '#5b6270',
  active boolean not null default true,
  helper_task boolean not null default false,
  sort int not null default 100
);
create table if not exists public.waste_dates (
  family_id uuid not null default public.my_family() references public.families(id) on delete cascade, 
  bin_id bigint not null references public.waste_bins(id) on delete cascade,
  day date not null,
  primary key (bin_id, day)
);
create table if not exists public.waste_reminders (family_id uuid not null default public.my_family() references public.families(id) on delete cascade, day date not null, sent_at timestamptz not null default now(), primary key (family_id, day));
insert into public.waste_bins(name, color, sort)
select * from (values ('Restmüll', '#4a5160', 1), ('Biotonne', '#7a5a2e', 2), ('Gelbe Tonne', '#e0b000', 3), ('Papier', '#2f6fb5', 4)) v
where not exists (select 1 from public.waste_bins);

-- ---------- Wiederkehrende Aufgaben ----------
create table if not exists public.recurring (
  family_id uuid not null default public.my_family() references public.families(id) on delete cascade, 
  id bigint generated always as identity primary key,
  type text not null,
  title text not null check (length(title) between 1 and 140),
  note text not null default '',
  rhythm text not null default 'woechentlich' check (rhythm in ('woechentlich','2wochen','4wochen','monatlich','vierteljaehrlich','jaehrlich')),
  next_on date not null,
  month_from int not null default 1 check (month_from between 1 and 12),
  month_to int not null default 12 check (month_to between 1 and 12),
  due_kind text not null default 'woche' check (due_kind in ('heute','woche','irgendwann')),
  for_person uuid references public.profiles(id) on delete cascade,
  target_group bigint references public.groups(id) on delete set null,
  target_person uuid references public.profiles(id) on delete set null,
  active boolean not null default true,
  created_at timestamptz not null default now()
);

-- ---------- Täglicher Check-in ----------
create table if not exists public.checkins (
  family_id uuid not null default public.my_family() references public.families(id) on delete cascade, 
  profile_id uuid not null references public.profiles(id) on delete cascade,
  day date not null,
  at timestamptz not null default now(),
  primary key (profile_id, day)
);
create table if not exists public.checkin_alerts (
  family_id uuid not null default public.my_family() references public.families(id) on delete cascade, 
  profile_id uuid not null references public.profiles(id) on delete cascade,
  day date not null,
  kind text not null,
  primary key (profile_id, day, kind)
);
create or replace function public.checkin() returns void
language plpgsql security definer set search_path = public as $$
declare today date := (now() at time zone 'Europe/Berlin')::date; alerted boolean; who text; adm uuid;
begin
  if public.my_role() is null then raise exception 'Nicht angemeldet'; end if;
  insert into public.checkins(profile_id, day) values (public.me(), today) on conflict do nothing;
  -- Falls schon Alarm geschlagen wurde: Entwarnung schicken
  select exists (select 1 from public.checkin_alerts where profile_id = public.me() and day = today and kind = 'alarm') into alerted;
  if alerted then
    who := public.display_name(public.me());
    for adm in select id from public.profiles where role = 'admin' and active loop
      perform public.notify(adm, '💚 ' || who || ' hat sich gemeldet', 'Alles in Ordnung.', './');
    end loop;
  end if;
end $$;

-- ---------- Wichtige Nummern ----------
create table if not exists public.contacts (
  family_id uuid not null default public.my_family() references public.families(id) on delete cascade, 
  id bigint generated always as identity primary key,
  name text not null check (length(name) between 1 and 80),
  info text not null default '',
  phone text not null default '',
  sort int not null default 100,
  created_at timestamptz not null default now()
);
insert into public.contacts(name, info, phone, sort)
select * from (values ('Notruf (Feuerwehr, Rettungsdienst)', 'Bei Lebensgefahr', '112', 1),
                      ('Ärztlicher Bereitschaftsdienst', 'Nachts und am Wochenende', '116117', 2),
                      ('Polizei', '', '110', 3)) v
where not exists (select 1 from public.contacts);

-- ---------- Dokumente und Fotos (Dateien liegen im Speicher "butler") ----------
create table if not exists public.documents (
  family_id uuid not null default public.my_family() references public.families(id) on delete cascade, 
  id bigint generated always as identity primary key,
  title text not null check (length(title) between 1 and 120),
  path text not null unique,
  mime text not null default '',
  size int not null default 0,
  for_helpers boolean not null default false,
  created_by uuid default public.me() references public.profiles(id) on delete set null,
  created_at timestamptz not null default now()
);
create table if not exists public.photos (
  family_id uuid not null default public.my_family() references public.families(id) on delete cascade, 
  id bigint generated always as identity primary key,
  path text not null unique,
  caption text not null default '',
  created_by uuid not null default public.me() references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now()
);

create or replace function public.can_read_file(p_name text) returns boolean
language sql stable security definer set search_path = public as $$
  select public.my_role() is not null and (
    public.sname(p_name) not like 'docs/%'
    or public.is_eltern() or public.is_admin()
    or exists (select 1 from public.documents d where d.path = p_name and d.for_helpers))
$$;

create or replace function public.add_photo(p_path text, p_caption text default '') returns public.photos
language plpgsql security definer set search_path = public as $$
declare ph public.photos; who text; pid uuid; only_kids boolean; is_kid boolean;
  today date := (now() at time zone 'Europe/Berlin')::date;
begin
  if public.my_role() is null then raise exception 'Nicht angemeldet'; end if;
  if p_path !~ '^fotos/[A-Za-z0-9._/-]+$' then raise exception 'Ungültige Datei'; end if;
  insert into public.photos(path, caption, created_by) values (p_path, left(coalesce(p_caption, ''), 200), public.me())
  returning * into ph;
  who := public.display_name(public.me());
  -- 5 Punkte für das erste Foto am Tag (Enkelkinder-Regel gilt auch hier)
  select coalesce((value)::text::boolean, true) into only_kids from public.settings where key = 'points_only_grandkids';
  select exists (select 1 from public.profile_groups pg join public.groups g on g.id = pg.group_id
                  where pg.profile_id = public.me() and g.name = 'Enkelkinder') into is_kid;
  if public.my_role() <> 'eltern' and (not coalesce(only_kids, true) or is_kid)
     and not exists (select 1 from public.points_log where profile_id = public.me() and reason = 'Foto geteilt'
                      and (created_at at time zone 'Europe/Berlin')::date = today) then
    insert into public.points_log(profile_id, points, reason) values (public.me(), 5, 'Foto geteilt');
  end if;
  for pid in select id from public.profiles where active and role = 'eltern' and id <> public.me() loop
    perform public.notify(pid, '📷 Neues Foto von ' || who, coalesce(nullif(p_caption, ''), 'Schauen Sie mal auf die Fotowand.'), './#/fotos');
  end loop;
  return ph;
end $$;

-- ---------- Home Assistant ----------
create table if not exists public.secrets (family_id uuid not null default public.my_family() references public.families(id) on delete cascade, key text not null, value text not null, primary key (family_id, key));

create or replace function public.admin_ha_token(p_new boolean default false) returns text
language plpgsql security definer set search_path = public, extensions as $$
declare t text;
begin
  if not public.is_admin() then raise exception 'Nur für den Admin'; end if;
  select value into t from public.secrets where key = 'ha_token';
  if t is null or p_new then
    t := encode(extensions.gen_random_bytes(24), 'hex');
    insert into public.secrets(key, value) values ('ha_token', t) on conflict (family_id, key) do update set value = excluded.value;
  end if;
  return t;
end $$;

create or replace function public.ha_status(p_token text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare tz constant text := 'Europe/Berlin'; t text; today date := (now() at time zone 'Europe/Berlin')::date;
begin
  select value into t from public.secrets where key = 'ha_token';
  if t is null or p_token is null or p_token <> t then raise exception 'Falscher Schlüssel'; end if;
  return jsonb_build_object(
    'offen', (select count(*) from public.requests where status = 'offen'),
    'in_arbeit', (select count(*) from public.requests where status = 'uebernommen'),
    'warten_auf_haken', (select count(*) from public.requests where status = 'gemeldet'),
    'notfall', exists (select 1 from public.requests where type = 'notfall' and status in ('offen','uebernommen')),
    'naechste_fahrt', (select to_char(depart_at at time zone tz, 'DD.MM. HH24:MI') || ' ' || title || coalesce(' (' || public.display_name(assignee) || ')', ' (noch kein Fahrer)')
                         from public.requests where depart_at > now() and status in ('offen','uebernommen') order by depart_at limit 1),
    'naechster_termin', (select to_char(starts_at at time zone tz, 'DD.MM. HH24:MI') || ' ' || title
                           from public.appointments where canceled_at is null and starts_at > now() order by starts_at limit 1),
    'medikamente_offen', (select count(*) from public.medications m cross join lateral unnest(m.times) s(slot)
                           join public.profiles p on p.id = m.profile_id and p.active
                          where m.active and s.slot <= to_char(now() at time zone tz, 'HH24:MI')
                            and not exists (select 1 from public.med_log l where l.medication_id = m.id and l.day = today and l.slot = s.slot and l.taken_at is not null)),
    'abfall_morgen', (select string_agg(b.name, ', ' order by b.sort) from public.waste_dates d join public.waste_bins b on b.id = d.bin_id and b.active where d.day = today + 1),
    'einkaufsliste', coalesce((select jsonb_agg(coalesce(pr.name, i.custom_name) || case when i.qty > 1 then ' (' || i.qty || ')' else '' end order by i.created_at)
                         from public.shopping_items i join public.requests r on r.id = i.request_id
                         left join public.products pr on pr.id = i.product_id
                        where r.type = 'einkauf' and r.status in ('entwurf','offen','uebernommen') and not i.bought), '[]'::jsonb)
  );
end $$;

-- ---------- Automatische Erinnerungen (läuft alle 5 Minuten) ----------
create or replace function public.butler_tick() returns void
language plpgsql security definer set search_path = public as $$
declare
  tz constant text := 'Europe/Berlin';
  loc timestamp := now() at time zone tz;
  today date := (now() at time zone tz)::date;
  hm text := to_char(now() at time zone tz, 'HH24:MI');
  quiet boolean := extract(hour from (now() at time zone tz)) >= 22 or extract(hour from (now() at time zone tz)) < 7;
  r public.requests; x record; slot_at timestamptz; adm uuid; who text; t public.tiles; owner uuid; nxt date; bins text; n int;
begin
  -- 1) Notfall noch nicht übernommen: alle 5 Minuten erneut alarmieren (höchstens 6-mal)
  for x in select * from public.requests
            where type = 'notfall' and status = 'offen' and remind_count < 6
              and coalesce(reminded_at, sent_at, created_at) < now() - interval '4 minutes' loop
    who := public.display_name(x.created_by);
    perform public.notify(null, '🚨 NOTFALL: ' || who, 'Noch niemand hat sich gemeldet! Bitte übernehmen.', './#/aufgabe/' || x.id, false, x.created_by);
    update public.requests set reminded_at = now(), remind_count = remind_count + 1 where id = x.id;
  end loop;

  if not quiet then
    -- 2) Aufgabe seit einer Stunde offen: Helfer einmal erinnern
    for x in select * from public.requests
              where status = 'offen' and type <> 'notfall' and reminded_at is null
                and coalesce(sent_at, created_at) < now() - interval '1 hour'
                and coalesce(sent_at, created_at) > now() - interval '2 days' loop
      select * into r from public.requests where id = x.id;
      perform public.notify_request(r, 'Wartet noch auf Hilfe', public.display_name(x.created_by) || ': ' || x.title, x.created_by);
      update public.requests set reminded_at = now() where id = x.id;
    end loop;

    -- 2b) Als fertig gemeldet, aber seit 12 Stunden nicht abgehakt: Auftraggeber erinnern
    for x in select * from public.requests
              where status = 'gemeldet' and reminded_at is null and reported_at < now() - interval '12 hours' loop
      perform public.notify(x.created_by, 'Bitte noch abhaken', public.display_name(x.assignee) || ' hat erledigt: ' || x.title, './#/aufgabe/' || x.id);
      if x.entered_by is not null and x.entered_by <> x.created_by then
        perform public.notify(x.entered_by, 'Bitte noch abhaken', public.display_name(x.assignee) || ' hat erledigt: ' || x.title, './#/aufgabe/' || x.id);
      end if;
      update public.requests set reminded_at = now() where id = x.id;
    end loop;
  end if;

  -- 3) Medikamente: zur Uhrzeit erinnern, nach einer Stunde ohne "Genommen" den Admin informieren
  for x in select m.*, s.slot from public.medications m
             cross join lateral unnest(m.times) as s(slot)
             join public.profiles p on p.id = m.profile_id and p.active
            where m.active and s.slot ~ '^\d{2}:\d{2}$' loop
    slot_at := (today + x.slot::time) at time zone tz;
    if now() >= slot_at and now() < slot_at + interval '30 minutes' then
      insert into public.med_log(medication_id, day, slot, reminded_at)
      values (x.id, today, x.slot, now())
      on conflict (medication_id, day, slot) do nothing;
      if found then
        perform public.notify(x.profile_id, '💊 Zeit für ' || x.name,
          case when x.dose <> '' then x.dose || ' – ' else '' end || 'Bitte danach auf „Genommen“ tippen.', './');
      end if;
    elsif now() >= slot_at + interval '60 minutes' and now() < slot_at + interval '3 hours' then
      insert into public.med_log(medication_id, day, slot) values (x.id, today, x.slot)
      on conflict (medication_id, day, slot) do nothing;
      update public.med_log set escalated_at = now()
       where medication_id = x.id and day = today and slot = x.slot and taken_at is null and escalated_at is null;
      if found then
        for adm in select id from public.profiles where role = 'admin' and active loop
          perform public.notify(adm, 'Medikament nicht bestätigt',
            public.display_name(x.profile_id) || ': ' || x.name || ' (' || x.slot || ' Uhr) noch nicht als genommen markiert.', './#/admin/medikamente');
        end loop;
      end if;
    end if;
  end loop;

  -- 4) Termine: am Vorabend um 18 Uhr und eine Stunde vor der Abfahrt erinnern
  for x in select a.*, rq.assignee from public.appointments a
             left join public.requests rq on rq.id = a.request_id and rq.status = 'uebernommen'
            where a.canceled_at is null and a.starts_at > now() and a.starts_at < now() + interval '2 days' loop
    if x.reminded_day_at is null
       and loc >= ((x.starts_at at time zone tz)::date - 1) + time '18:00'
       and loc < (x.starts_at at time zone tz)::date::timestamp
       and x.created_at < (((x.starts_at at time zone tz)::date - 1) + time '18:00') at time zone tz then
      perform public.notify(x.person, '📅 Morgen: ' || x.title,
        to_char(x.starts_at at time zone tz, 'HH24:MI') || ' Uhr'
        || case when x.depart_at is not null then ', Abfahrt ' || to_char(x.depart_at at time zone tz, 'HH24:MI') || ' Uhr' else '' end
        || case when x.assignee is not null then ', es fährt ' || public.display_name(x.assignee) else '' end, './');
      if x.assignee is not null then
        perform public.notify(x.assignee, '🚗 Morgen fährst du', public.display_name(x.person) || ': ' || x.title
          || ', Abfahrt ' || to_char(x.depart_at at time zone tz, 'HH24:MI') || ' Uhr', './#/aufgabe/' || x.request_id);
      end if;
      update public.appointments set reminded_day_at = now() where id = x.id;
    end if;
    if x.reminded_depart_at is null
       and now() >= coalesce(x.depart_at, x.starts_at) - interval '60 minutes'
       and now() < coalesce(x.depart_at, x.starts_at)
       and x.created_at < coalesce(x.depart_at, x.starts_at) - interval '60 minutes' then
      perform public.notify(x.person, '⏰ In einer Stunde: ' || x.title,
        case when x.depart_at is not null then 'Abfahrt um ' || to_char(x.depart_at at time zone tz, 'HH24:MI') || ' Uhr'
             else 'Termin um ' || to_char(x.starts_at at time zone tz, 'HH24:MI') || ' Uhr' end, './');
      if x.assignee is not null then
        perform public.notify(x.assignee, '🚗 In einer Stunde fährst du', public.display_name(x.person) || ': ' || x.title,
          './#/aufgabe/' || x.request_id);
      end if;
      update public.appointments set reminded_depart_at = now() where id = x.id;
    end if;
  end loop;

  -- 5) Wiederkehrende Aufgaben: ab 7 Uhr am fälligen Tag anlegen
  if extract(hour from loc) >= 7 then
    for x in select * from public.recurring where active and next_on <= today loop
      owner := coalesce(x.for_person, (select id from public.profiles where role = 'eltern' and active order by created_at limit 1));
      n := extract(month from today)::int;
      if owner is not null and (case when x.month_from <= x.month_to then n between x.month_from and x.month_to
                                     else n >= x.month_from or n <= x.month_to end) then
        select * into t from public.tiles where key = x.type;
        insert into public.requests(type, title, note, due_kind, needs_license, points, sent_at, created_by, target_group, target_person)
        values (x.type, x.title, x.note, x.due_kind, coalesce(t.needs_license, false), coalesce(t.points, 15), now(), owner, x.target_group, x.target_person)
        returning * into r;
        perform public.notify_request(r, public.display_name(owner) || ' braucht Hilfe', r.title, owner);
      end if;
      nxt := x.next_on;
      while nxt <= today loop
        nxt := case x.rhythm when 'woechentlich' then nxt + 7 when '2wochen' then nxt + 14 when '4wochen' then nxt + 28
                 when 'monatlich' then (nxt + interval '1 month')::date when 'vierteljaehrlich' then (nxt + interval '3 months')::date
                 else (nxt + interval '1 year')::date end;
      end loop;
      update public.recurring set next_on = nxt where id = x.id;
    end loop;
  end if;

  -- 6) Abfall: am Vortag zur eingestellten Uhrzeit erinnern (Standard 17 Uhr)
  select * into t from public.tiles where key = 'abfall';
  if t.active and hm >= coalesce(t.fields->>'remind', '17:00') and not exists (select 1 from public.waste_reminders where day = today + 1) then
    select string_agg(b.name, ', ' order by b.sort), count(*) filter (where b.helper_task) into bins, n
      from public.waste_dates d join public.waste_bins b on b.id = d.bin_id and b.active where d.day = today + 1;
    insert into public.waste_reminders(day) values (today + 1);
    if bins is not null then
      for x in select id from public.profiles where role = 'eltern' and active and not (id = any(t.hidden_for)) loop
        perform public.notify(x.id, '🗑️ Morgen wird abgeholt', bins || '. Bitte die Tonnen heute Abend rausstellen.', './#/abfall');
      end loop;
      if n > 0 then
        owner := (select id from public.profiles where role = 'eltern' and active order by created_at limit 1);
        if owner is not null then
          insert into public.requests(type, title, note, due_kind, points, sent_at, created_by)
          values ('sonst', 'Mülltonnen rausstellen: ' || (select string_agg(b.name, ', ' order by b.sort) from public.waste_dates d
                     join public.waste_bins b on b.id = d.bin_id and b.active and b.helper_task where d.day = today + 1),
                  'Abholung morgen früh', 'heute', coalesce(t.points, 10), now(), owner)
          returning * into r;
          perform public.notify_request(r, 'Tonnen rausstellen', r.title, owner);
        end if;
      end if;
    end if;
  end if;

  -- 7) Täglicher Check-in: eine Stunde vorher sanft erinnern, danach Admin informieren
  select * into t from public.tiles where key = 'checkin';
  if t.active then
    for x in select p.id, p.display_name from public.profiles p
              where p.role = 'eltern' and p.active and not (p.id = any(t.hidden_for))
                and not exists (select 1 from public.checkins c where c.profile_id = p.id and c.day = today) loop
      if hm >= to_char(coalesce(t.fields->>'until', '10:00')::time - interval '1 hour', 'HH24:MI') and hm < coalesce(t.fields->>'until', '10:00') then
        insert into public.checkin_alerts(profile_id, day, kind) values (x.id, today, 'erinnerung') on conflict do nothing;
        if found then
          perform public.notify(x.id, 'Guten Morgen!', 'Bitte kurz auf „Mir geht es gut“ tippen.', './');
        end if;
      elsif hm >= coalesce(t.fields->>'until', '10:00') and hm < '20:00' then
        insert into public.checkin_alerts(profile_id, day, kind) values (x.id, today, 'alarm') on conflict do nothing;
        if found then
          for adm in select id from public.profiles where role = 'admin' and active loop
            perform public.notify(adm, '⚠️ ' || x.display_name || ' hat sich noch nicht gemeldet',
              'Der Check-in bis ' || coalesce(t.fields->>'until', '10:00') || ' Uhr fehlt. Bitte kurz anrufen.', './');
          end loop;
        end if;
      end if;
    end loop;
  end if;
end $$;

-- ---------- Zugriffsregeln ----------
alter table public.tiles enable row level security;
alter table public.card_drops enable row level security;
alter table public.rewards enable row level security;
alter table public.reward_claims enable row level security;
alter table public.waste_bins enable row level security;
alter table public.waste_dates enable row level security;
alter table public.waste_reminders enable row level security;
alter table public.recurring enable row level security;
alter table public.checkins enable row level security;
alter table public.checkin_alerts enable row level security;
alter table public.contacts enable row level security;
alter table public.documents enable row level security;
alter table public.photos enable row level security;
alter table public.secrets enable row level security;

grant select, insert, update, delete on public.tiles, public.card_drops, public.rewards, public.reward_claims,
  public.waste_bins, public.waste_dates, public.waste_reminders, public.recurring, public.checkins, public.checkin_alerts,
  public.contacts, public.documents, public.photos, public.secrets to authenticated;
grant usage, select on all sequences in schema public to authenticated;
revoke all on public.tiles, public.card_drops, public.rewards, public.reward_claims,
  public.waste_bins, public.waste_dates, public.waste_reminders, public.recurring, public.checkins, public.checkin_alerts,
  public.contacts, public.documents, public.photos, public.secrets from anon;

do $$ declare p record; begin
  for p in select policyname, tablename from pg_policies where schemaname = 'public'
     and tablename in ('tiles','card_drops','rewards','reward_claims','waste_bins','waste_dates','waste_reminders','recurring',
                       'checkins','checkin_alerts','contacts','documents','photos','secrets') loop
    execute format('drop policy %I on public.%I', p.policyname, p.tablename);
  end loop;
end $$;

create policy "lesen" on public.tiles for select to authenticated using (public.my_role() is not null);
create policy "admin" on public.tiles for all to authenticated using (public.is_admin()) with check (public.is_admin());

create policy "eigene" on public.card_drops for select to authenticated using (profile_id = public.me() or public.is_admin());

create policy "lesen" on public.rewards for select to authenticated using (public.my_role() is not null);
create policy "pflegen" on public.rewards for all to authenticated
  using (public.is_admin() or public.is_eltern()) with check (public.is_admin() or public.is_eltern());
create policy "lesen" on public.reward_claims for select to authenticated
  using (profile_id = public.me() or public.is_admin() or public.is_eltern());

create policy "lesen" on public.waste_bins for select to authenticated using (public.my_role() is not null);
create policy "admin" on public.waste_bins for all to authenticated using (public.is_admin()) with check (public.is_admin());
create policy "lesen" on public.waste_dates for select to authenticated using (public.my_role() is not null);
create policy "admin" on public.waste_dates for all to authenticated using (public.is_admin()) with check (public.is_admin());

create policy "admin" on public.recurring for all to authenticated using (public.is_admin()) with check (public.is_admin());

create policy "lesen" on public.checkins for select to authenticated
  using (profile_id = public.me() or public.is_admin() or public.is_eltern());

create policy "lesen" on public.contacts for select to authenticated using (public.my_role() is not null);
create policy "pflegen" on public.contacts for all to authenticated
  using (public.is_admin() or public.is_eltern()) with check (public.is_admin() or public.is_eltern());

create policy "lesen" on public.documents for select to authenticated
  using (public.is_eltern() or public.is_admin() or (for_helpers and public.my_role() is not null));
create policy "admin" on public.documents for all to authenticated using (public.is_admin()) with check (public.is_admin());

create policy "lesen" on public.photos for select to authenticated using (public.my_role() is not null);
create policy "loeschen" on public.photos for delete to authenticated
  using (created_by = public.me() or public.is_admin() or public.is_eltern());

create policy "admin" on public.secrets for all to authenticated using (public.is_admin()) with check (public.is_admin());

-- Einstellungen mit Standardwerten
insert into public.settings(key, value) values
  ('rewards_on', 'true'), ('cards_on', 'true'), ('ranking_history', 'true')
on conflict (family_id, key) do nothing;

-- ---------- Dateispeicher (Fotos, Dokumente, Sprachnachrichten) ----------
insert into storage.buckets(id, name, public, file_size_limit)
values ('butler', 'butler', false, 15728640)
on conflict (id) do nothing;

drop policy if exists "butler_lesen" on storage.objects;
drop policy if exists "butler_hochladen" on storage.objects;
drop policy if exists "butler_loeschen" on storage.objects;
create policy "butler_lesen" on storage.objects for select to authenticated
  using (bucket_id = 'butler' and public.can_read_file(name));
create policy "butler_hochladen" on storage.objects for insert to authenticated
  with check (bucket_id = 'butler' and public.my_role() is not null
              and (public.sname(name) like 'fotos/%' or public.sname(name) like 'voice/%' or (public.sname(name) like 'docs/%' and public.is_admin())));
create policy "butler_loeschen" on storage.objects for delete to authenticated
  using (bucket_id = 'butler' and (public.is_admin() or owner_id = public.uid()::text));

-- ---------- Funktionen freigeben ----------
revoke execute on all functions in schema public from public, anon;
grant execute on all functions in schema public to authenticated;
revoke execute on function public.notify(uuid,text,text,text,boolean,uuid) from authenticated;
revoke execute on function public.notify_request(public.requests,text,text,uuid) from authenticated;
revoke execute on function public.handle_new_user() from authenticated;
revoke execute on function public.butler_tick() from authenticated;
grant execute on function public.ha_status(text) to anon;

-- ---------- Live-Aktualisierung ----------
do $$ begin
  begin alter publication supabase_realtime add table public.photos; exception when others then null; end;
  begin alter publication supabase_realtime add table public.checkins; exception when others then null; end;
  begin alter publication supabase_realtime add table public.reward_claims; exception when others then null; end;
  begin alter publication supabase_realtime add table public.tiles; exception when others then null; end;
end $$;

-- =====================================================================
-- Butler: Erweiterung Version 5
-- Neue Nachrichten markieren, Danke sagen mit Bonus, Kassenbon,
-- Geschichten-Fragen, Sprachnachrichten in Nachrichten, neue Schalter.
-- Nach update-4.sql im Supabase "SQL Editor" ausführen. Darf mehrfach laufen.
-- =====================================================================

-- ---------- Neue Spalten ----------
alter table public.comments add column if not exists audio_path text;
alter table public.comments drop constraint if exists comments_audio_check;
alter table public.comments add constraint comments_audio_check
  check (audio_path is null or audio_path ~ '^voice/[A-Za-z0-9._/-]+$');
alter table public.requests add column if not exists receipt_path text;
alter table public.requests add column if not exists thanked_at timestamptz;

-- ---------- Einstellungen (Standardwerte) ----------
insert into public.settings(key, value) values
  ('call_buttons', 'true'::jsonb),
  ('stories_on', 'true'::jsonb),
  ('thanks_bonus', '5'::jsonb),
  ('story_extra', '[]'::jsonb),
  ('story_off', '[]'::jsonb),
  ('unread_since', to_jsonb(now()))
on conflict (family_id, key) do nothing;

-- ---------- Gelesen-Markierung je Person und Aufgabe ----------
create table if not exists public.request_reads (
  family_id uuid not null default public.my_family() references public.families(id) on delete cascade, 
  profile_id uuid not null default public.me() references public.profiles(id) on delete cascade,
  request_id bigint not null references public.requests(id) on delete cascade,
  seen_at timestamptz not null default now(),
  primary key (profile_id, request_id)
);
alter table public.request_reads enable row level security;
drop policy if exists "eigene" on public.request_reads;
create policy "eigene" on public.request_reads for select to authenticated using (profile_id = public.me());

-- Betrifft mich diese Aufgabe? (Auftraggeber, Helfer, Eingetragen von, Oma/Opa, Admin)
create or replace function public.concerns_me(r public.requests) returns boolean
language sql stable security definer set search_path = public as $$
  select r.created_by = public.me() or r.assignee = public.me() or r.entered_by = public.me() or public.is_admin()
      or (public.is_eltern() and r.created_by in (select id from public.profiles where role = 'eltern'))
$$;

create or replace function public.unread_counts()
returns table (request_id bigint, title text, n int, last_at timestamptz, last_author uuid)
language sql stable security definer set search_path = public as $$
  with since as (
    select greatest(now() - interval '14 days',
                    coalesce((select (value #>> '{}')::timestamptz from public.settings where key = 'unread_since'), now() - interval '14 days')) t
  )
  select r.id, r.title, count(*)::int, max(c.created_at),
         (array_agg(c.author order by c.created_at desc))[1]
    from public.comments c
    join public.requests r on r.id = c.request_id
    left join public.request_reads rr on rr.request_id = r.id and rr.profile_id = public.me()
   where c.author <> public.me()
     and c.created_at > (select t from since)
     and c.created_at > coalesce(rr.seen_at, '-infinity'::timestamptz)
     and public.my_role() is not null
     and public.concerns_me(r)
   group by r.id, r.title
   order by max(c.created_at) desc
$$;

create or replace function public.mark_read(p_id bigint) returns void
language sql security definer set search_path = public as $$
  insert into public.request_reads(profile_id, request_id, seen_at)
  select public.me(), p_id, now() where public.my_role() is not null
  on conflict (profile_id, request_id) do update set seen_at = now()
$$;

-- ---------- Benachrichtigung bei Nachrichten (jetzt auch an "eingetragen von") ----------
create or replace function public.on_comment() returns trigger
language plpgsql security definer set search_path = public as $$
declare r public.requests; who text; txt text;
begin
  if coalesce(current_setting('butler.quiet', true), '') = '1' then return new; end if;
  select * into r from public.requests where id = new.request_id;
  who := public.display_name(new.author);
  txt := left(new.body, 120);
  if r.created_by <> new.author then
    perform public.notify(r.created_by, who || ' schreibt', txt, './#/aufgabe/' || r.id);
  end if;
  if r.assignee is not null and r.assignee <> new.author and r.assignee <> r.created_by then
    perform public.notify(r.assignee, who || ' schreibt', txt, './#/aufgabe/' || r.id);
  end if;
  if r.entered_by is not null and r.entered_by <> new.author and r.entered_by <> r.created_by
     and r.entered_by is distinct from r.assignee then
    perform public.notify(r.entered_by, who || ' schreibt', txt, './#/aufgabe/' || r.id);
  end if;
  return new;
end $$;

-- ---------- Danke sagen (mit einmaligem Bonus) ----------
create or replace function public.say_thanks(p_id bigint, p_text text default '', p_audio text default null)
returns public.requests language plpgsql security definer set search_path = public as $$
declare r public.requests; bonus int; only_kids boolean; is_kid boolean; who text; body text; gave int := 0;
begin
  select * into r from public.requests where id = p_id for update;
  if r.id is null then raise exception 'Nicht gefunden'; end if;
  if r.assignee is null then raise exception 'Niemand hatte die Aufgabe übernommen'; end if;
  if r.assignee = public.me() then raise exception 'Sich selbst danken geht nicht'; end if;
  if not (public.is_admin() or public.is_eltern() or r.created_by = public.me() or r.entered_by = public.me()) then
    raise exception 'Danke sagen kann nur, wer die Aufgabe in Auftrag gegeben hat';
  end if;
  if r.status not in ('gemeldet','erledigt') then raise exception 'Die Aufgabe ist noch nicht fertig'; end if;
  if p_audio is not null and p_audio !~ '^voice/[A-Za-z0-9._/-]+$' then raise exception 'Ungültige Datei'; end if;
  body := '❤️ ' || coalesce(nullif(trim(p_text), ''), 'Vielen Dank!');
  perform set_config('butler.quiet', '1', true);
  insert into public.comments(request_id, author, body, audio_path) values (r.id, public.me(), left(body, 2000), p_audio);
  perform set_config('butler.quiet', '', true);
  who := public.display_name(public.me());
  if r.thanked_at is null then
    update public.requests set thanked_at = now() where id = r.id returning * into r;
    select coalesce((value #>> '{}')::int, 5) into bonus from public.settings where key = 'thanks_bonus';
    bonus := coalesce(bonus, 5);
    select coalesce((value)::text::boolean, true) into only_kids from public.settings where key = 'points_only_grandkids';
    select exists (select 1 from public.profile_groups pg join public.groups g on g.id = pg.group_id
                    where pg.profile_id = r.assignee and g.name = 'Enkelkinder') into is_kid;
    if bonus > 0 and (not coalesce(only_kids, true) or is_kid) then
      insert into public.points_log(profile_id, request_id, points, reason) values (r.assignee, r.id, bonus, 'Danke-Bonus');
      gave := bonus;
    end if;
  end if;
  perform public.notify(r.assignee, '❤️ ' || who || ' sagt Danke' || case when gave > 0 then ' (+' || gave || ' Punkte)' else '' end,
                        left(body, 120), './#/aufgabe/' || r.id);
  return r;
end $$;

-- ---------- Kassenbon zum Einkauf ----------
create or replace function public.set_receipt(p_id bigint, p_path text) returns public.requests
language plpgsql security definer set search_path = public as $$
declare r public.requests;
begin
  select * into r from public.requests where id = p_id for update;
  if r.id is null then raise exception 'Nicht gefunden'; end if;
  if not (r.assignee = public.me() or public.is_admin()) then raise exception 'Den Kassenbon kann nur der Helfer hochladen'; end if;
  if p_path is not null and p_path !~ '^bon/[A-Za-z0-9._/-]+$' then raise exception 'Ungültige Datei'; end if;
  update public.requests set receipt_path = p_path where id = p_id returning * into r;
  return r;
end $$;

-- ---------- Geschichten-Fragen (Enkel fragen, Oma/Opa erzählen) ----------
create table if not exists public.stories (
  family_id uuid not null default public.my_family() references public.families(id) on delete cascade, 
  id bigint generated always as identity primary key,
  question text not null check (length(question) between 3 and 300),
  person uuid not null references public.profiles(id) on delete cascade,
  asked_by uuid not null default public.me() references public.profiles(id) on delete cascade,
  answer text not null default '' check (length(answer) <= 5000),
  audio_path text check (audio_path is null or audio_path ~ '^voice/[A-Za-z0-9._/-]+$'),
  photo_path text check (photo_path is null or photo_path ~ '^story/[A-Za-z0-9._/-]+$'),
  answered_at timestamptz,
  created_at timestamptz not null default now()
);
alter table public.stories enable row level security;
drop policy if exists "lesen" on public.stories;
drop policy if exists "fragen" on public.stories;
drop policy if exists "loeschen" on public.stories;
create policy "lesen" on public.stories for select to authenticated using (public.my_role() is not null);
create policy "fragen" on public.stories for insert to authenticated
  with check (asked_by = public.me() and public.my_role() is not null and answered_at is null and answer = ''
              and person in (select id from public.profiles where role = 'eltern'));
create policy "loeschen" on public.stories for delete to authenticated
  using (public.is_admin() or (asked_by = public.me() and answered_at is null));

create or replace function public.on_story() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform public.notify(new.person, '💬 ' || public.display_name(new.asked_by) || ' fragt Sie etwas', left(new.question, 120), './#/geschichten');
  return new;
end $$;
drop trigger if exists story_notify on public.stories;
create trigger story_notify after insert on public.stories for each row execute function public.on_story();

create or replace function public.answer_story(p_id bigint, p_text text default '', p_audio text default null, p_photo text default null)
returns public.stories language plpgsql security definer set search_path = public as $$
declare s public.stories;
begin
  select * into s from public.stories where id = p_id for update;
  if s.id is null then raise exception 'Nicht gefunden'; end if;
  if not (s.person = public.me() or public.is_eltern() or public.is_admin()) then raise exception 'Antworten können nur Oma und Opa'; end if;
  if coalesce(trim(p_text), '') = '' and p_audio is null and p_photo is null then raise exception 'Bitte etwas erzählen, aufnehmen oder ein Foto wählen'; end if;
  update public.stories set answer = left(coalesce(trim(p_text), ''), 5000), audio_path = p_audio, photo_path = p_photo,
         answered_at = now(), person = case when public.is_eltern() then public.me() else person end
   where id = p_id returning * into s;
  if s.asked_by <> public.me() then
    perform public.notify(s.asked_by, '📖 ' || public.display_name(public.me()) || ' hat geantwortet', left(s.question, 120), './#/fotos');
  end if;
  return s;
end $$;

-- ---------- Dateispeicher: Kassenbons und Geschichten-Fotos ----------
drop policy if exists "butler_hochladen" on storage.objects;
create policy "butler_hochladen" on storage.objects for insert to authenticated
  with check (bucket_id = 'butler' and public.my_role() is not null
              and (public.sname(name) like 'fotos/%' or public.sname(name) like 'voice/%' or public.sname(name) like 'bon/%' or public.sname(name) like 'story/%'
                   or (public.sname(name) like 'docs/%' and public.is_admin())));

-- ---------- Funktionen freigeben ----------
revoke execute on all functions in schema public from public, anon;
grant execute on all functions in schema public to authenticated;
revoke execute on function public.notify(uuid,text,text,text,boolean,uuid) from authenticated;
revoke execute on function public.notify_request(public.requests,text,text,uuid) from authenticated;
revoke execute on function public.handle_new_user() from authenticated;
revoke execute on function public.butler_tick() from authenticated;
revoke execute on function public.on_comment() from authenticated;
revoke execute on function public.on_story() from authenticated;
grant execute on function public.ha_status(text) to anon;

-- ---------- Live-Aktualisierung ----------
do $$ begin
  begin alter publication supabase_realtime add table public.stories; exception when others then null; end;
end $$;


-- =====================================================================
-- Butler: Erweiterung Version 6
-- Abgelaufene Aufgaben, Zahl am App-Symbol, Erinnern-Knopf für Oma/Opa,
-- Danke ohne Nachricht, Belohnungen nach Gruppe und Alter, Geschichten
-- persönlich festhalten, Jahreszeiten-Karten, Zurücksetzen für den Admin.
-- Kann gefahrlos mehrmals ausgeführt werden.
-- =====================================================================

-- ---------- Neue Einstellungen ----------
insert into public.settings(key, value) values
  ('expire_days', '3'::jsonb),
  ('expire_someday_days', '30'::jsonb),
  ('auto_confirm', 'true'::jsonb),
  ('stamp_helpers', 'true'::jsonb),
  ('stamp_parents', 'true'::jsonb),
  ('monthly_goal', '3'::jsonb)
on conflict (family_id, key) do nothing;

-- ---------- Neue Spalten ----------
alter table public.requests add column if not exists expire_warned_at timestamptz;
alter table public.requests add column if not exists expired_at timestamptz;
alter table public.requests add column if not exists nudged_at timestamptz;
alter table public.requests add column if not exists auto_confirmed boolean not null default false;
alter table public.requests drop constraint if exists requests_status_check;
alter table public.requests add constraint requests_status_check
  check (status in ('entwurf','offen','uebernommen','gemeldet','erledigt','storniert','abgelaufen'));

alter table public.profiles add column if not exists birth_year int
  check (birth_year is null or birth_year between 1900 and 2100);
alter table public.rewards add column if not exists target_groups bigint[];
alter table public.rewards add column if not exists adult_only boolean not null default false;

-- ---------- Jahreszeit (für die Karten-Serien) ----------
create or replace function public.current_season() returns text
language sql stable set search_path = public as $$
  select case when m in (12,1,2) then 'winter' when m in (3,4,5) then 'fruehling'
              when m in (6,7,8) then 'sommer' else 'herbst' end
    from (select extract(month from (now() at time zone 'Europe/Berlin'))::int m) x
$$;

-- ---------- Punkte, Karte und Nachricht für eine abgehakte Aufgabe ----------
create or replace function public.award_request(r public.requests, p_auto boolean default false) returns void
language plpgsql security definer set search_path = public as $$
declare pts int; bonus int := 0; only_kids boolean; is_kid boolean; cards_on boolean; card text;
        base text[] := array['dackel','katze','igel','eule','fuchs','schild','pingu','hoernchen','kuh','huhn','frosch'];
        season text[];
begin
  if r.assignee is null then return; end if;
  if r.given_back_count > 0 or r.taken_at - coalesce(r.sent_at, r.created_at) > interval '24 hours' then
    bonus := 10;
  end if;
  pts := r.points + bonus;
  select coalesce((value)::text::boolean, true) into only_kids from public.settings where key = 'points_only_grandkids';
  select exists (select 1 from public.profile_groups pg join public.groups g on g.id = pg.group_id
                  where pg.profile_id = r.assignee and g.name = 'Enkelkinder') into is_kid;
  if (not coalesce(only_kids, true) or is_kid) and pts > 0 then
    insert into public.points_log(profile_id, request_id, points, reason)
    values (r.assignee, r.id, pts, case when bonus > 0 then 'Erledigt + Einspring-Bonus' else 'Erledigt' end
                                   || case when p_auto then ' (automatisch abgehakt)' else '' end);
    select coalesce((value)::text::boolean, true) into cards_on from public.settings where key = 'cards_on';
    if coalesce(cards_on, true) then
      season := case public.current_season()
        when 'winter' then array['rentier','eisbaer','schneeeule']
        when 'fruehling' then array['hase','lamm','kueken']
        when 'sommer' then array['seehund','papagei','loewe']
        else array['waschbaer','rabe','dachs'] end;
      -- Jahreszeiten-Karten kommen etwas häufiger, damit man die Serie in drei Monaten schaffen kann
      card := case when random() < 0.05 then 'gold'
                   when random() < 0.4 then season[1 + floor(random() * 3)::int]
                   else base[1 + floor(random() * array_length(base, 1))::int] end;
      insert into public.card_drops(profile_id, card, request_id) values (r.assignee, card, r.id);
    end if;
    perform public.notify(r.assignee, case when p_auto then '🎉 Automatisch abgehakt: +' else '🎉 Bestätigt: +' end || pts || ' Punkte',
                          r.title, './#/rangliste');
  elsif r.assignee is distinct from public.me() then
    perform public.notify(r.assignee, case when p_auto then '🎉 Automatisch abgehakt' else '🎉 Danke! Abgehakt' end, r.title, './#/aufgabe/' || r.id);
  end if;
end $$;

create or replace function public.complete_request(p_id bigint) returns public.requests
language plpgsql security definer set search_path = public as $$
declare r public.requests;
begin
  select * into r from public.requests where id = p_id for update;
  if r.id is null then raise exception 'Nicht gefunden'; end if;
  if r.status not in ('offen','uebernommen','gemeldet') then raise exception 'Die Aufgabe ist schon abgeschlossen'; end if;
  if not public.can_confirm(r) then
    raise exception 'Abhaken kann nur, wer die Aufgabe in Auftrag gegeben hat (oder Oma, Opa, Admin). Tippe auf „Ich bin fertig“.';
  end if;
  update public.requests set status = 'erledigt', done_at = now(), confirmed_by = public.me(),
     reported_at = coalesce(reported_at, case when assignee is not null then now() end)
   where id = p_id returning * into r;
  perform public.award_request(r, false);
  return r;
end $$;

-- ---------- Fälligkeit und Ablauf ----------
-- Bis wann muss die Aufgabe spätestens erledigt sein? (Ende des Tages, deutsche Zeit)
create or replace function public.request_deadline(r public.requests) returns timestamptz
language plpgsql stable security definer set search_path = public as $$
declare tz constant text := 'Europe/Berlin'; born date; due date; dow int; x int; y int;
begin
  select coalesce((select (value #>> '{}')::int from public.settings where key = 'expire_days'), 3) into x;
  select coalesce((select (value #>> '{}')::int from public.settings where key = 'expire_someday_days'), 30) into y;
  born := (coalesce(r.sent_at, r.created_at) at time zone tz)::date;
  if r.depart_at is not null then due := (r.depart_at at time zone tz)::date;
  elsif r.due_kind = 'datum' and r.due_date is not null then due := r.due_date;
  elsif r.due_kind = 'heute' then due := born;
  elsif r.due_kind = 'woche' then
    dow := extract(isodow from born)::int;                -- 1 = Montag … 7 = Sonntag
    due := born + (7 - dow);                               -- Sonntag dieser Woche
    if dow >= 5 then due := due + 7; end if;               -- ab Freitag: Sonntag der Woche danach
  else
    return ((born + y + 1)::timestamp at time zone tz);    -- „irgendwann“: eigene, lange Frist
  end if;
  return ((due + x + 1)::timestamp at time zone tz);
end $$;

create or replace function public.butler_expire() returns void
language plpgsql security definer set search_path = public as $$
declare tz constant text := 'Europe/Berlin'; h int := extract(hour from (now() at time zone tz));
        x public.requests; dl timestamptz; auto boolean; done public.requests;
begin
  if h < 8 or h >= 20 then return; end if;   -- nachts niemanden stören
  select coalesce((value)::text::boolean, true) into auto from public.settings where key = 'auto_confirm';
  for x in select * from public.requests
            where status in ('offen','uebernommen','gemeldet') and type <> 'notfall' loop
    dl := public.request_deadline(x);
    if x.status = 'offen' then
      -- „irgendwann“: eine Woche vorher dem Auftraggeber Bescheid geben
      if x.due_kind = 'irgendwann' and x.depart_at is null and x.expire_warned_at is null and now() > dl - interval '7 days' and now() < dl then
        perform public.notify(x.created_by, 'Noch niemand hat übernommen', x.title || ' – läuft in einer Woche ab.', './#/aufgabe/' || x.id);
        update public.requests set expire_warned_at = now() where id = x.id;
      elsif now() >= dl then
        update public.requests set status = 'abgelaufen', expired_at = now() where id = x.id;
        perform public.notify(x.created_by, '⌛ Abgelaufen: ' || x.title, 'Niemand hatte Zeit. Bei Bedarf bitte neu anfragen.', './#/aufgabe/' || x.id);
        if x.entered_by is not null and x.entered_by <> x.created_by then
          perform public.notify(x.entered_by, '⌛ Abgelaufen: ' || x.title, 'Niemand hatte Zeit.', './#/aufgabe/' || x.id);
        end if;
      end if;
    elsif x.status = 'uebernommen' and now() >= dl then
      if x.expire_warned_at is null then
        perform public.notify(x.assignee, 'Bitte fertig melden', x.title || ' – sonst läuft die Aufgabe morgen ab.', './#/aufgabe/' || x.id);
        update public.requests set expire_warned_at = now() where id = x.id;
      elsif x.expire_warned_at < now() - interval '24 hours' then
        update public.requests set status = 'abgelaufen', expired_at = now() where id = x.id;
        perform public.notify(x.assignee, '⌛ Abgelaufen: ' || x.title, 'Nicht fertig gemeldet, daher ohne Punkte.', './#/aufgabe/' || x.id);
        perform public.notify(x.created_by, '⌛ Abgelaufen: ' || x.title, public.display_name(x.assignee) || ' hat nicht fertig gemeldet.', './#/aufgabe/' || x.id);
      end if;
    elsif x.status = 'gemeldet' and coalesce(auto, true) and now() >= greatest(dl, x.reported_at + interval '1 day') then
      update public.requests set status = 'erledigt', done_at = now(), auto_confirmed = true where id = x.id returning * into done;
      perform public.award_request(done, true);
    end if;
  end loop;
end $$;
select cron.schedule('butler-expire', '7,37 * * * *', 'select public.butler_expire()');

-- ---------- Danke: ohne Nachricht, nur Herz und Bonus ----------
create or replace function public.say_thanks(p_id bigint, p_text text default '', p_audio text default null)
returns public.requests language plpgsql security definer set search_path = public as $$
declare r public.requests; bonus int; only_kids boolean; is_kid boolean; who text; gave int := 0;
begin
  select * into r from public.requests where id = p_id for update;
  if r.id is null then raise exception 'Nicht gefunden'; end if;
  if r.assignee is null then raise exception 'Niemand hatte die Aufgabe übernommen'; end if;
  if r.assignee = public.me() then raise exception 'Sich selbst danken geht nicht'; end if;
  if not (public.is_admin() or public.is_eltern() or r.created_by = public.me() or r.entered_by = public.me()) then
    raise exception 'Danke sagen kann nur, wer die Aufgabe in Auftrag gegeben hat';
  end if;
  if r.status not in ('gemeldet','erledigt') then raise exception 'Die Aufgabe ist noch nicht fertig'; end if;
  if r.thanked_at is not null then return r; end if;
  update public.requests set thanked_at = now() where id = r.id returning * into r;
  select coalesce((value #>> '{}')::int, 5) into bonus from public.settings where key = 'thanks_bonus';
  bonus := coalesce(bonus, 5);
  select coalesce((value)::text::boolean, true) into only_kids from public.settings where key = 'points_only_grandkids';
  select exists (select 1 from public.profile_groups pg join public.groups g on g.id = pg.group_id
                  where pg.profile_id = r.assignee and g.name = 'Enkelkinder') into is_kid;
  if bonus > 0 and (not coalesce(only_kids, true) or is_kid) then
    insert into public.points_log(profile_id, request_id, points, reason) values (r.assignee, r.id, bonus, 'Danke-Bonus');
    gave := bonus;
  end if;
  who := public.display_name(public.me());
  perform public.notify(r.assignee, '❤️ ' || who || ' sagt Danke' || case when gave > 0 then ' (+' || gave || ' Punkte)' else '' end,
                        r.title, './#/rangliste');
  return r;
end $$;

-- ---------- Neue Nachrichten (Danke zählt nicht als neu) und Zahl am App-Symbol ----------
create or replace function public.concerns(r public.requests, p uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select r.created_by = p or r.assignee = p or r.entered_by = p
      or exists (select 1 from public.profiles where id = p and role = 'admin')
      or (exists (select 1 from public.profiles where id = p and role = 'eltern')
          and r.created_by in (select id from public.profiles where role = 'eltern'))
$$;

create or replace function public.unread_for(p uuid)
returns table (request_id bigint, title text, n int, last_at timestamptz, last_author uuid)
language sql stable security definer set search_path = public as $$
  with since as (
    select greatest(now() - interval '14 days',
                    coalesce((select (value #>> '{}')::timestamptz from public.settings where key = 'unread_since'), now() - interval '14 days')) t
  )
  select r.id, r.title, count(*)::int, max(c.created_at),
         (array_agg(c.author order by c.created_at desc))[1]
    from public.comments c
    join public.requests r on r.id = c.request_id
    left join public.request_reads rr on rr.request_id = r.id and rr.profile_id = p
   where c.author <> p
     and c.body not like '❤️ %'
     and c.created_at > (select t from since)
     and c.created_at > coalesce(rr.seen_at, '-infinity'::timestamptz)
     and public.concerns(r, p)
   group by r.id, r.title
   order by max(c.created_at) desc
$$;

create or replace function public.unread_counts()
returns table (request_id bigint, title text, n int, last_at timestamptz, last_author uuid)
language sql stable security definer set search_path = public as $$
  select * from public.unread_for(public.me()) where public.my_role() is not null
$$;

-- Was wartet auf diese Person? Helfer: offene Aufgaben an sie + eigene in Arbeit.
-- Oma/Opa: zum Abhaken. Alle: neue Nachrichten.
create or replace function public.badge_count(p uuid) returns int
language plpgsql stable security definer set search_path = public as $$
declare v_role text; lic boolean; n int := 0;
begin
  select pr.role, pr.has_license into v_role, lic from public.profiles pr where pr.id = p and pr.active;
  if v_role is null then return 0; end if;
  if v_role = 'eltern' then
    select count(*) into n from public.requests r
     where r.status = 'gemeldet' and r.created_by in (select id from public.profiles where profiles.role = 'eltern');
  else
    select count(*) into n from public.requests r
     where (r.status = 'offen' and public.is_target(r, p) and (not r.needs_license or lic)
            and r.created_by <> p and (v_role <> 'admin' or r.target_person = p or r.target_group is not null
                                       or (r.target_person is null and r.target_group is null)))
        or (r.status = 'uebernommen' and r.assignee = p)
        or (r.status = 'gemeldet' and (r.created_by = p or r.entered_by = p));
  end if;
  n := n + coalesce((select sum(u.n) from public.unread_for(p) u), 0);
  return n;
end $$;

create or replace function public.my_badge() returns int
language sql stable security definer set search_path = public as
$$ select case when public.my_role() is null then 0 else public.badge_count(public.me()) end $$;

-- ---------- Oma/Opa erinnern an eine offene Bitte ----------
create or replace function public.remind_request(p_id bigint) returns public.requests
language plpgsql security definer set search_path = public as $$
declare r public.requests; who text;
begin
  select * into r from public.requests where id = p_id for update;
  if r.id is null then raise exception 'Nicht gefunden'; end if;
  if not (public.is_admin() or r.created_by = public.me() or r.entered_by = public.me()
          or (public.is_eltern() and r.created_by in (select id from public.profiles where role = 'eltern'))) then
    raise exception 'Erinnern kann nur, wer gefragt hat';
  end if;
  if r.status not in ('offen','uebernommen') then raise exception 'Die Aufgabe ist schon fertig'; end if;
  if r.nudged_at is not null and r.nudged_at > now() - interval '4 hours' then
    raise exception 'Schon erinnert um % Uhr. Das geht wieder in ein paar Stunden.', to_char(r.nudged_at at time zone 'Europe/Berlin', 'HH24:MI');
  end if;
  update public.requests set nudged_at = now() where id = p_id returning * into r;
  who := public.display_name(r.created_by);
  if r.status = 'uebernommen' and r.assignee is not null then
    perform public.notify(r.assignee, '🔔 ' || who || ' erinnert dich', r.title, './#/aufgabe/' || r.id);
  else
    perform public.notify_request(r, '🔔 ' || who || ' wartet noch', r.title, public.me());
  end if;
  return r;
end $$;

-- ---------- Belohnungen nur für bestimmte Gruppen oder ab 18 ----------
create or replace function public.reward_ok(w public.rewards, p uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select (w.target_groups is null or cardinality(w.target_groups) = 0
          or exists (select 1 from public.profile_groups pg where pg.profile_id = p and pg.group_id = any(w.target_groups)))
     and (not w.adult_only or exists (select 1 from public.profiles pr where pr.id = p and pr.birth_year is not null
                                      and extract(year from now())::int - pr.birth_year >= 18))
$$;

create or replace function public.claim_reward(p_reward bigint) returns public.reward_claims
language plpgsql security definer set search_path = public as $$
declare w public.rewards; c public.reward_claims; who text; pid uuid;
begin
  if public.my_role() not in ('helfer','admin') then raise exception 'Nur Helfer können Belohnungen einlösen'; end if;
  if coalesce((select (value)::text::boolean from public.settings where key = 'rewards_on'), true) = false then
    raise exception 'Belohnungen sind gerade ausgeschaltet';
  end if;
  select * into w from public.rewards where id = p_reward and active;
  if w.id is null then raise exception 'Diese Belohnung gibt es nicht mehr'; end if;
  if not public.reward_ok(w, public.me()) then raise exception 'Diese Belohnung ist nicht für dich gedacht'; end if;
  if public.my_balance() < w.points then raise exception 'Dafür reichen die Punkte noch nicht'; end if;
  insert into public.reward_claims(reward_id, title, points, profile_id) values (w.id, w.title, w.points, public.me())
  returning * into c;
  who := public.display_name(public.me());
  for pid in select id from public.profiles where active and role in ('eltern','admin') loop
    perform public.notify(pid, '🎁 ' || who || ' löst ein', w.title, './#/belohnungen');
  end loop;
  return c;
end $$;

create or replace function public.admin_set_birth_year(p_id uuid, p_year int) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Nur der Admin'; end if;
  if p_year is not null and (p_year < 1900 or p_year > extract(year from now())::int) then raise exception 'Bitte ein gültiges Geburtsjahr'; end if;
  update public.profiles set birth_year = p_year where id = p_id;
end $$;

-- ---------- Geschichten: werden persönlich gefragt, der Helfer hält die Antwort fest ----------
drop trigger if exists story_notify on public.stories;
delete from public.stories where answered_at is null;
create or replace function public.record_story(p_person uuid, p_question text, p_text text default '',
                                               p_audio text default null, p_photo text default null)
returns public.stories language plpgsql security definer set search_path = public as $$
declare s public.stories;
begin
  if public.my_role() is null then raise exception 'Bitte anmelden'; end if;
  if not exists (select 1 from public.profiles where id = p_person and role = 'eltern') then raise exception 'Bitte Oma oder Opa auswählen'; end if;
  if length(coalesce(trim(p_question), '')) < 3 then raise exception 'Bitte die Frage angeben'; end if;
  if coalesce(trim(p_text), '') = '' and p_audio is null and p_photo is null then raise exception 'Bitte etwas aufnehmen, schreiben oder ein Foto wählen'; end if;
  insert into public.stories(question, person, asked_by, answer, audio_path, photo_path, answered_at)
  values (left(trim(p_question), 300), p_person, public.me(), left(coalesce(trim(p_text), ''), 5000), p_audio, p_photo, now())
  returning * into s;
  return s;
end $$;

-- ---------- Zurücksetzen (Ende des Testbetriebs) ----------
-- p_months: Liste wie {'2026-11','2026-12'} oder leer = alles. p_parts: aufgaben, punkte, fotos, checkins
create or replace function public.admin_reset(p_months text[], p_parts text[]) returns jsonb
language plpgsql security definer set search_path = public as $$
declare tz constant text := 'Europe/Berlin'; res jsonb := '{}'::jsonb; n int; allm boolean := p_months is null or cardinality(p_months) = 0;
begin
  if not public.is_admin() then raise exception 'Nur der Admin'; end if;
  if 'aufgaben' = any(p_parts) then
    delete from public.requests where status <> 'entwurf'
       and (allm or to_char(created_at at time zone tz, 'YYYY-MM') = any(p_months));
    get diagnostics n = row_count; res := res || jsonb_build_object('aufgaben', n);
    delete from public.notifications where allm or to_char(created_at at time zone tz, 'YYYY-MM') = any(p_months);
  end if;
  if 'punkte' = any(p_parts) then
    delete from public.points_log where allm or to_char(created_at at time zone tz, 'YYYY-MM') = any(p_months);
    get diagnostics n = row_count; res := res || jsonb_build_object('punkte', n);
    delete from public.card_drops where allm or to_char(created_at at time zone tz, 'YYYY-MM') = any(p_months);
    delete from public.reward_claims where allm or to_char(created_at at time zone tz, 'YYYY-MM') = any(p_months);
  end if;
  if 'fotos' = any(p_parts) then
    delete from public.photos where allm or to_char(created_at at time zone tz, 'YYYY-MM') = any(p_months);
    get diagnostics n = row_count; res := res || jsonb_build_object('fotos', n);
    delete from public.stories where allm or to_char(created_at at time zone tz, 'YYYY-MM') = any(p_months);
  end if;
  if 'checkins' = any(p_parts) then
    delete from public.checkins where allm or to_char(day, 'YYYY-MM') = any(p_months);
    get diagnostics n = row_count; res := res || jsonb_build_object('checkins', n);
    delete from public.checkin_alerts where allm or to_char(day, 'YYYY-MM') = any(p_months);
    delete from public.med_log where allm or to_char(day, 'YYYY-MM') = any(p_months);
  end if;
  return res;
end $$;

-- ---------- Dateispeicher: Kalender-Dateien fürs iPhone ----------
drop policy if exists "butler_hochladen" on storage.objects;
create policy "butler_hochladen" on storage.objects for insert to authenticated
  with check (bucket_id = 'butler' and public.my_role() is not null
              and (public.sname(name) like 'fotos/%' or public.sname(name) like 'voice/%' or public.sname(name) like 'bon/%' or public.sname(name) like 'story/%' or public.sname(name) like 'ics/%'
                   or (public.sname(name) like 'docs/%' and public.is_admin())));

-- ---------- Funktionen freigeben ----------
revoke execute on all functions in schema public from public, anon;
grant execute on all functions in schema public to authenticated;
revoke execute on function public.notify(uuid,text,text,text,boolean,uuid) from authenticated;
revoke execute on function public.notify_request(public.requests,text,text,uuid) from authenticated;
revoke execute on function public.handle_new_user() from authenticated;
revoke execute on function public.butler_tick() from authenticated;
revoke execute on function public.butler_expire() from authenticated;
revoke execute on function public.award_request(public.requests,boolean) from authenticated;
revoke execute on function public.badge_count(uuid) from authenticated;
revoke execute on function public.unread_for(uuid) from authenticated;
revoke execute on function public.on_comment() from authenticated;
revoke execute on function public.on_story() from authenticated;
grant execute on function public.ha_status(text) to anon;
grant execute on function public.badge_count(uuid) to service_role;


-- =====================================================================
-- Butler: Erweiterung Version 7
-- Einladungen, eigene Termine, "Was steht heute an?", Radio, Regenradar,
-- neue Wetter-Kachel, freundliche Mitteilungstexte pro Kachel,
-- Anzeigenamen von Oma/Opa je Gruppe, verstärkter Notfall-Alarm
-- (Home Assistant, SMS/Anruf vorbereitet).
-- Kann gefahrlos mehrmals ausgeführt werden.
-- =====================================================================

-- ---------- Neue Einstellungen (alles Neue ist erst einmal AUS) ----------
insert into public.settings(key, value) values
  ('today_line', 'false'::jsonb),
  ('alarm_plus_on', 'false'::jsonb),
  ('alarm_sms_on', 'false'::jsonb),
  ('alarm_call_on', 'false'::jsonb),
  ('alarm_sms_to', '[]'::jsonb),
  ('invite_points', '5'::jsonb)
on conflict (family_id, key) do nothing;

-- ---------- Neue Kachelarten ----------
alter table public.tiles drop constraint if exists tiles_kind_check;
alter table public.tiles add constraint tiles_kind_check check (kind in
  ('anfrage','einkauf','termine','notfall','medikamente','abfall','nummern','dokumente','fotos','wetter','checkin',
   'einladung','meinetermine','radio','regenradar'));

insert into public.tiles(key, kind, title, subtitle, icon, active, needs_license, points, fields, sort) values
  ('einladung','einladung','Einladen','Kaffee, Kuchen, Feier','gift',false,false,0,
     '{"push":"💌 {Name} lädt ein: {Titel}"}',25),
  ('meinetermine','meinetermine','Meine Termine','Arzt, Friseur, Besuch','cal',false,false,0,'{"ics":true}',26),
  ('radio','radio','Radio','Lieblingssender hören','radio',false,false,0,
     '{"stations":[{"name":"WDR 4","url":"https://wdr-wdr4-live.icecastssl.wdr.de/wdr/wdr4/live/mp3/128/stream.mp3"},{"name":"WDR 2 Münsterland","url":"https://wdr-wdr2-muensterland.icecastssl.wdr.de/wdr/wdr2/muensterland/mp3/128/stream.mp3"},{"name":"Radio RST","url":"https://stream.lokalradio.nrw/4459gw9"}]}',27),
  ('regenradar','regenradar','Regenradar','Regnet es gleich?','umbrella',false,false,0,
     '{"place":"Berlin","lat":52.5200,"lon":13.4050}',28)
on conflict (family_id, key) do nothing;

-- Freundliche Mitteilungstexte ab Werk (nur wo noch keiner eingetragen ist)
update public.tiles set fields = fields || jsonb_build_object('push', case key
    when 'einkauf' then '{Name} hat einen Einkaufszettel geschrieben 🛒'
    when 'fahrt'   then '{Name} sucht eine Mitfahrgelegenheit 🚗'
    when 'arzt'    then '{Name} hat eine Bitte rund um Arzt und Apotheke 💊'
    when 'technik' then '{Name} hat eine Frage zur Technik 📱'
    when 'defekt'  then 'Bei {Name} ist etwas kaputt 🔧'
    when 'besuch'  then '{Name} möchte etwas mit dir besprechen ☕'
    when 'termine' then '{Name} sucht eine Fahrt zum Termin 🚗'
    else '{Name} hat eine Anfrage: {Titel}' end)
 where kind in ('anfrage','einkauf','termine') and not (fields ? 'push');

-- ---------- Anzeigenamen von Oma/Opa je Gruppe oder Person ----------
create table if not exists public.senior_names (
  family_id uuid not null default public.my_family() references public.families(id) on delete cascade, 
  id bigint generated always as identity primary key,
  senior uuid not null references public.profiles(id) on delete cascade,
  group_id bigint references public.groups(id) on delete cascade,
  person uuid references public.profiles(id) on delete cascade,
  name text not null check (length(name) between 1 and 40),
  check ((group_id is null) <> (person is null))
);
create unique index if not exists senior_names_group on public.senior_names(senior, group_id) where group_id is not null;
create unique index if not exists senior_names_person on public.senior_names(senior, person) where person is not null;
alter table public.senior_names enable row level security;
drop policy if exists "lesen" on public.senior_names;
drop policy if exists "admin" on public.senior_names;
create policy "lesen" on public.senior_names for select to authenticated using (public.my_role() is not null);
create policy "admin" on public.senior_names for all to authenticated using (public.is_admin()) with check (public.is_admin());

-- Wie heißt Oma/Opa aus Sicht dieser Person? (Person > Gruppe > Vorname)
create or replace function public.senior_name(p_viewer uuid, p_senior uuid) returns text
language sql stable security definer set search_path = public as $$
  select coalesce(
    (select n.name from public.senior_names n where n.senior = p_senior and n.person = p_viewer
       and not exists (select 1 from public.profiles v where v.id = p_viewer and v.role = 'eltern')),
    (select n.name from public.senior_names n join public.groups g on g.id = n.group_id
       join public.profile_groups pg on pg.group_id = n.group_id and pg.profile_id = p_viewer
      where n.senior = p_senior
        and not exists (select 1 from public.profiles v where v.id = p_viewer and v.role = 'eltern')
      order by (g.kind = 'familie'), g.name limit 1),
    public.display_name(p_senior))
$$;

-- Platzhalter {{id}} in Mitteilungen für eine bestimmte Person auflösen
create or replace function public.push_text(p uuid, t text) returns text
language plpgsql stable security definer set search_path = public as $$
declare m text[];
begin
  if t is null then return null; end if;
  for m in select regexp_matches(t, '\{\{([0-9a-f-]{36})\}\}', 'g') loop
    t := replace(t, '{{' || m[1] || '}}', public.senior_name(p, m[1]::uuid));
  end loop;
  return t;
end $$;

-- ---------- Mitteilungen: Vorlage mit Namen, Art (für den Notfall-Alarm) ----------
alter table public.notifications add column if not exists title_tpl text;
alter table public.notifications add column if not exists body_tpl text;
alter table public.notifications add column if not exists kind text;

create or replace function public.notify(p_recipient uuid, p_title text, p_body text,
  p_url text default './', p_only_license boolean default false, p_exclude uuid default null)
returns void language plpgsql security definer set search_path = public as $$
declare s record; tt text := p_title; tb text := p_body; rx text;
begin
  -- Namen von Oma/Opa durch Platzhalter ersetzen, damit jeder "seinen" Namen liest (Mama, Oma, Agnes …)
  if exists (select 1 from public.senior_names) then
    for s in select id, display_name from public.profiles where role = 'eltern' and active and length(display_name) > 1 loop
      rx := '\m' || regexp_replace(s.display_name, '([.^$*+?()\[\]{}|\\-])', '\\\1', 'g') || '\M';
      tt := regexp_replace(tt, rx, '{{' || s.id || '}}', 'g');
      tb := regexp_replace(tb, rx, '{{' || s.id || '}}', 'g');
    end loop;
  end if;
  insert into public.notifications(recipient, title, body, url, only_license, exclude, title_tpl, body_tpl)
  values (p_recipient, p_title, p_body, p_url, p_only_license, p_exclude,
          case when tt is distinct from p_title then tt end, case when tb is distinct from p_body then tb end);
end $$;

-- Freundliche Texte: der Admin legt pro Kachel fest, wie die Mitteilung für eine NEUE Anfrage lautet.
-- {Name} = wer etwas braucht, {Titel} = worum es geht. Der Notfall bleibt fest.
create or replace function public.push_title(r public.requests, p_title text) returns text
language plpgsql stable security definer set search_path = public as $$
declare tpl text; k text;
begin
  if r.type = 'notfall' then return p_title; end if;
  if p_title like '% braucht eine Fahrt' then k := 'termine';
  elsif p_title like '% braucht einen Einkauf' then k := 'einkauf';
  elsif p_title like '% braucht Hilfe' then k := r.type;
  else
    return case when p_title = 'Wartet noch auf Hilfe' then '⏳ Wartet noch auf jemanden' else p_title end;
  end if;
  select nullif(trim(fields->>'push'), '') into tpl from public.tiles where key = k;
  if tpl is null then
    return replace(replace(p_title, ' braucht Hilfe', ' hat eine Anfrage'), ' braucht einen Einkauf', ' hat einen Einkaufszettel geschrieben 🛒');
  end if;
  return left(replace(replace(tpl, '{Name}', public.display_name(r.created_by)), '{Titel}', r.title), 200);
end $$;

create or replace function public.notify_request(r public.requests, p_title text, p_body text, p_exclude uuid default null)
returns void language plpgsql security definer set search_path = public as $$
declare pid uuid; url text := './#/aufgabe/' || r.id;
begin
  p_title := public.push_title(r, p_title);
  if r.target_person is not null then
    if r.target_person is distinct from p_exclude then
      perform public.notify(r.target_person, p_title, p_body, url);
    end if;
  elsif r.target_group is not null then
    for pid in select p.id from public.profiles p join public.profile_groups pg on pg.profile_id = p.id
                where pg.group_id = r.target_group and p.active and p.role in ('helfer','admin')
                  and (not r.needs_license or p.has_license) and p.id is distinct from p_exclude loop
      perform public.notify(pid, p_title, p_body, url);
    end loop;
  else
    perform public.notify(null, p_title, p_body, url, r.needs_license, p_exclude);
  end if;
end $$;

-- ---------- Verstärkter Notfall-Alarm ----------
-- Home Assistant: Webhook-Adresse (geheim, nur der Admin sieht sie) in public.secrets, Schlüssel 'ha_webhook'.
do $$ begin
  create extension if not exists pg_net;
exception when others then raise notice 'pg_net nicht verfügbar: %', sqlerrm;
end $$;

create or replace function public.alarm_send(p_event jsonb) returns boolean
language plpgsql security definer set search_path = public as $$
declare url text;
begin
  select value into url from public.secrets where key = 'ha_webhook';
  if url is null or url !~ '^https?://' then return false; end if;
  begin
    perform public.net_post(url, p_event);
  exception when others then
    raise notice 'Home Assistant nicht erreicht: %', sqlerrm;
    return false;
  end;
  return true;
end $$;

create or replace function public.on_alarm() returns trigger
language plpgsql security definer set search_path = public as $$
declare ev text;
begin
  if new.type <> 'notfall' then return new; end if;
  if coalesce((select (value)::text::boolean from public.settings where key = 'alarm_plus_on'), false) = false then return new; end if;
  if tg_op = 'INSERT' then ev := 'notfall';
  elsif new.status = 'uebernommen' and old.status is distinct from 'uebernommen' then ev := 'uebernommen';
  elsif new.status in ('erledigt','storniert','abgelaufen') and old.status in ('offen','uebernommen') then ev := 'ende';
  else return new; end if;
  perform public.alarm_send(jsonb_build_object(
    'ereignis', ev,
    'name', public.display_name(new.created_by),
    'helfer', case when new.assignee is not null then public.display_name(new.assignee) end,
    'text', case ev when 'notfall' then 'Achtung! ' || public.display_name(new.created_by) || ' hat den Notfallknopf gedrückt.'
                    when 'uebernommen' then public.display_name(new.assignee) || ' kümmert sich um den Notfall.'
                    else 'Entwarnung beim Notfall.' end,
    'zeit', to_char(now() at time zone 'Europe/Berlin', 'HH24:MI')));
  return new;
end $$;
drop trigger if exists on_alarm on public.requests;
create trigger on_alarm after insert or update of status on public.requests
  for each row execute function public.on_alarm();

create or replace function public.admin_test_alarm() returns boolean
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Nur für den Admin'; end if;
  return public.alarm_send(jsonb_build_object('ereignis', 'test', 'name', 'Test', 'text', 'Das ist ein Test vom Butler. Alles in Ordnung.',
                                              'zeit', to_char(now() at time zone 'Europe/Berlin', 'HH24:MI')));
end $$;

-- Notfall: Mitteilung bekommt die Art "notfall" (für SMS/Anruf in der Push-Funktion)
create or replace function public.emergency(p_note text default '') returns public.requests
language plpgsql security definer set search_path = public as $$
declare r public.requests; who text;
begin
  if public.my_role() is null then raise exception 'Nicht angemeldet'; end if;
  who := public.display_name(public.me());
  -- doppeltes Drücken nicht doppelt anlegen
  select * into r from public.requests
   where type = 'notfall' and created_by = public.me() and status in ('offen','uebernommen')
     and created_at > now() - interval '30 minutes'
   order by created_at desc limit 1;
  if r.id is not null then
    perform public.notify(null, '🚨 NOTFALL: ' || who, who || ' braucht immer noch Hilfe!', './#/aufgabe/' || r.id, false, public.me());
    return r;
  end if;
  insert into public.requests(type, title, note, due_kind, points, sent_at, created_by, remind_count)
  values ('notfall', 'NOTFALL: ' || who || ' braucht sofort Hilfe', coalesce(p_note, ''), 'heute',
          public.base_points('notfall'), now(), public.me(), 0)
  returning * into r;
  perform public.notify(null, '🚨 NOTFALL: ' || who, who || ' braucht sofort Hilfe! Bitte melden.', './#/aufgabe/' || r.id, false, public.me());
  update public.notifications set kind = 'notfall'
   where id = (select max(id) from public.notifications where url = './#/aufgabe/' || r.id);
  return r;
end $$;

-- ---------- Einladungen ----------
create table if not exists public.invitations (
  family_id uuid not null default public.my_family() references public.families(id) on delete cascade, 
  id bigint generated always as identity primary key,
  host uuid not null references public.profiles(id) on delete cascade,      -- wer einlädt (meist Oma/Opa)
  theme text not null default 'kaffee' check (theme in ('kaffee','kuchen','feier','grillen','essen','geburtstag','treffen')),
  title text not null check (length(title) between 1 and 140),
  starts_at timestamptz not null,
  place text not null default '',
  note text not null default '',
  target_group bigint references public.groups(id) on delete set null,
  target_person uuid references public.profiles(id) on delete set null,
  created_by uuid not null default public.me() references public.profiles(id) on delete cascade,
  canceled_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists invitations_starts_idx on public.invitations(starts_at);
create table if not exists public.invitation_replies (
  family_id uuid not null default public.my_family() references public.families(id) on delete cascade, 
  invitation_id bigint not null references public.invitations(id) on delete cascade,
  profile_id uuid not null references public.profiles(id) on delete cascade,
  answer text not null check (answer in ('ja','nein')),
  note text not null default '',
  points int not null default 0,
  at timestamptz not null default now(),
  primary key (invitation_id, profile_id)
);
alter table public.invitations enable row level security;
alter table public.invitation_replies enable row level security;
drop policy if exists "lesen" on public.invitations;
drop policy if exists "lesen" on public.invitation_replies;
create policy "lesen" on public.invitations for select to authenticated using (public.my_role() is not null);
create policy "lesen" on public.invitation_replies for select to authenticated using (public.my_role() is not null);
do $$ begin
  begin alter publication supabase_realtime add table public.invitations; exception when others then null; end;
  begin alter publication supabase_realtime add table public.invitation_replies; exception when others then null; end;
end $$;

-- Ist die Einladung an diese Person gerichtet? (ohne Ziel: alle Helfer)
create or replace function public.invite_for(i public.invitations, p uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((i.target_group is null and i.target_person is null)
      or i.target_person = p
      or exists (select 1 from public.profile_groups where group_id = i.target_group and profile_id = p), false)
     and exists (select 1 from public.profiles where id = p and active and role in ('helfer','admin'))
     and p <> i.host
$$;

create or replace function public.create_invitation(p_theme text, p_title text, p_starts_at timestamptz,
  p_place text default '', p_note text default '', p_target_group bigint default null,
  p_target_person uuid default null, p_for uuid default null)
returns public.invitations language plpgsql security definer set search_path = public as $$
declare i public.invitations; host uuid := public.me(); t public.tiles; tpl text; pid uuid;
begin
  if public.my_role() is null then raise exception 'Nicht angemeldet'; end if;
  select * into t from public.tiles where key = 'einladung';
  if t.key is null or not t.active then raise exception 'Einladungen sind ausgeschaltet'; end if;
  if p_for is not null and p_for <> public.me() then
    if not public.is_parent_id(p_for) then raise exception 'Einladen im Auftrag geht nur für Oma oder Opa'; end if;
    host := p_for;
  end if;
  if p_starts_at < now() - interval '1 hour' then raise exception 'Der Termin liegt in der Vergangenheit'; end if;
  insert into public.invitations(host, theme, title, starts_at, place, note, target_group, target_person, created_by)
  values (host, coalesce(p_theme, 'kaffee'), p_title, p_starts_at, coalesce(p_place, ''), coalesce(p_note, ''),
          p_target_group, p_target_person, public.me())
  returning * into i;
  tpl := coalesce(nullif(trim(t.fields->>'push'), ''), '💌 {Name} lädt ein: {Titel}');
  tpl := left(replace(replace(tpl, '{Name}', public.display_name(host)), '{Titel}', i.title), 200);
  for pid in select p.id from public.profiles p where public.invite_for(i, p.id) and p.id <> public.me() loop
    perform public.notify(pid, tpl, to_char(i.starts_at at time zone 'Europe/Berlin', 'DD.MM. "um" HH24:MI "Uhr"')
                                     || case when i.place <> '' then ', ' || i.place else '' end
                                     || ' – Kommst du?', './#/einladung/' || i.id);
  end loop;
  if host <> public.me() then
    perform public.notify(host, '💌 ' || public.display_name(public.me()) || ' hat für Sie eingeladen', i.title, './#/einladung/' || i.id);
  end if;
  return i;
end $$;

create or replace function public.reply_invitation(p_id bigint, p_answer text, p_note text default '')
returns public.invitation_replies language plpgsql security definer set search_path = public as $$
declare i public.invitations; rep public.invitation_replies; old_ans text; pts int; only_kids boolean; is_kid boolean; who text;
begin
  if public.my_role() is null then raise exception 'Nicht angemeldet'; end if;
  if p_answer not in ('ja','nein') then raise exception 'Bitte zusagen oder absagen'; end if;
  select * into i from public.invitations where id = p_id;
  if i.id is null or i.canceled_at is not null then raise exception 'Diese Einladung gibt es nicht mehr'; end if;
  if i.starts_at < now() - interval '6 hours' then raise exception 'Die Einladung ist schon vorbei'; end if;
  if not public.invite_for(i, public.me()) and not public.is_admin() then raise exception 'Diese Einladung ist für jemand anderen'; end if;
  select answer into old_ans from public.invitation_replies where invitation_id = p_id and profile_id = public.me();
  insert into public.invitation_replies(invitation_id, profile_id, answer, note, at)
  values (p_id, public.me(), p_answer, left(coalesce(p_note, ''), 300), now())
  on conflict (invitation_id, profile_id) do update set answer = excluded.answer, note = excluded.note, at = now()
  returning * into rep;
  -- kleine Punkte für die Zusage (einmal), bei späterer Absage wieder weg
  if p_answer = 'ja' and rep.points = 0 then
    pts := coalesce((select (value #>> '{}')::int from public.settings where key = 'invite_points'), 5);
    select coalesce((value)::text::boolean, true) into only_kids from public.settings where key = 'points_only_grandkids';
    select exists (select 1 from public.profile_groups pg join public.groups g on g.id = pg.group_id
                    where pg.profile_id = public.me() and g.name = 'Enkelkinder') into is_kid;
    if pts > 0 and (not coalesce(only_kids, true) or is_kid) then
      insert into public.points_log(profile_id, points, reason) values (public.me(), pts, 'Zusage: ' || left(i.title, 80));
      update public.invitation_replies set points = pts where invitation_id = p_id and profile_id = public.me() returning * into rep;
    end if;
  elsif p_answer = 'nein' and rep.points > 0 then
    insert into public.points_log(profile_id, points, reason) values (public.me(), -rep.points, 'Absage: ' || left(i.title, 80));
    update public.invitation_replies set points = 0 where invitation_id = p_id and profile_id = public.me() returning * into rep;
  end if;
  if old_ans is distinct from p_answer then
    who := public.display_name(public.me());
    perform public.notify(i.host, case when p_answer = 'ja' then '🎉 ' || who || ' kommt!' else who || ' ist leider verhindert' end,
                          i.title || case when coalesce(p_note, '') <> '' then ' – „' || left(p_note, 100) || '“' else '' end,
                          './#/einladung/' || i.id);
    if i.created_by <> i.host and i.created_by <> public.me() then
      perform public.notify(i.created_by, case when p_answer = 'ja' then '🎉 ' || who || ' kommt' else who || ' ist verhindert' end,
                            i.title, './#/einladung/' || i.id);
    end if;
  end if;
  return rep;
end $$;

create or replace function public.cancel_invitation(p_id bigint) returns public.invitations
language plpgsql security definer set search_path = public as $$
declare i public.invitations; pid uuid;
begin
  select * into i from public.invitations where id = p_id;
  if i.id is null then raise exception 'Nicht gefunden'; end if;
  if not (public.is_admin() or public.me() in (i.host, i.created_by) or (public.is_eltern() and public.is_parent_id(i.host))) then
    raise exception 'Absagen kann nur, wer eingeladen hat';
  end if;
  update public.invitations set canceled_at = now() where id = p_id returning * into i;
  for pid in select profile_id from public.invitation_replies where invitation_id = p_id and answer = 'ja' loop
    perform public.notify(pid, 'Abgesagt: ' || i.title, public.display_name(i.host) || ' muss die Einladung leider absagen.', './#/einladung/' || i.id);
  end loop;
  -- Zusage-Punkte zurücknehmen, das Treffen findet ja nicht statt
  insert into public.points_log(profile_id, points, reason)
    select profile_id, -points, 'Einladung abgesagt: ' || left(i.title, 80) from public.invitation_replies where invitation_id = p_id and points > 0;
  update public.invitation_replies set points = 0 where invitation_id = p_id;
  return i;
end $$;

-- Zahl am App-Symbol: offene Einladungen ohne Antwort zählen mit
create or replace function public.badge_count(p uuid) returns int
language plpgsql stable security definer set search_path = public as $$
declare v_role text; lic boolean; n int := 0;
begin
  select pr.role, pr.has_license into v_role, lic from public.profiles pr where pr.id = p and pr.active;
  if v_role is null then return 0; end if;
  if v_role = 'eltern' then
    select count(*) into n from public.requests r
     where r.status = 'gemeldet' and r.created_by in (select id from public.profiles where profiles.role = 'eltern');
  else
    select count(*) into n from public.requests r
     where (r.status = 'offen' and public.is_target(r, p) and (not r.needs_license or lic)
            and r.created_by <> p and (v_role <> 'admin' or r.target_person = p or r.target_group is not null
                                       or (r.target_person is null and r.target_group is null)))
        or (r.status = 'uebernommen' and r.assignee = p)
        or (r.status = 'gemeldet' and (r.created_by = p or r.entered_by = p));
    n := n + (select count(*) from public.invitations i
               where i.canceled_at is null and i.starts_at > now() and public.invite_for(i, p) and i.created_by <> p
                 and exists (select 1 from public.tiles where key = 'einladung' and active)
                 and not exists (select 1 from public.invitation_replies x where x.invitation_id = i.id and x.profile_id = p));
  end if;
  n := n + coalesce((select sum(u.n) from public.unread_for(p) u), 0);
  return n;
end $$;

-- ---------- Zurücksetzen: Einladungen gehören zu den Aufgaben ----------
create or replace function public.admin_reset(p_months text[], p_parts text[]) returns jsonb
language plpgsql security definer set search_path = public as $$
declare tz constant text := 'Europe/Berlin'; res jsonb := '{}'::jsonb; n int; allm boolean := p_months is null or cardinality(p_months) = 0;
begin
  if not public.is_admin() then raise exception 'Nur der Admin'; end if;
  if 'aufgaben' = any(p_parts) then
    delete from public.requests where status <> 'entwurf'
       and (allm or to_char(created_at at time zone tz, 'YYYY-MM') = any(p_months));
    get diagnostics n = row_count; res := res || jsonb_build_object('aufgaben', n);
    delete from public.invitations where allm or to_char(created_at at time zone tz, 'YYYY-MM') = any(p_months);
    delete from public.notifications where allm or to_char(created_at at time zone tz, 'YYYY-MM') = any(p_months);
  end if;
  if 'punkte' = any(p_parts) then
    delete from public.points_log where allm or to_char(created_at at time zone tz, 'YYYY-MM') = any(p_months);
    get diagnostics n = row_count; res := res || jsonb_build_object('punkte', n);
    delete from public.card_drops where allm or to_char(created_at at time zone tz, 'YYYY-MM') = any(p_months);
    delete from public.reward_claims where allm or to_char(created_at at time zone tz, 'YYYY-MM') = any(p_months);
  end if;
  if 'fotos' = any(p_parts) then
    delete from public.photos where allm or to_char(created_at at time zone tz, 'YYYY-MM') = any(p_months);
    get diagnostics n = row_count; res := res || jsonb_build_object('fotos', n);
    delete from public.stories where allm or to_char(created_at at time zone tz, 'YYYY-MM') = any(p_months);
  end if;
  if 'checkins' = any(p_parts) then
    delete from public.checkins where allm or to_char(day, 'YYYY-MM') = any(p_months);
    get diagnostics n = row_count; res := res || jsonb_build_object('checkins', n);
    delete from public.checkin_alerts where allm or to_char(day, 'YYYY-MM') = any(p_months);
    delete from public.med_log where allm or to_char(day, 'YYYY-MM') = any(p_months);
  end if;
  return res;
end $$;

-- ---------- Funktionen freigeben ----------
revoke execute on all functions in schema public from public, anon;
grant execute on all functions in schema public to authenticated;
revoke execute on function public.notify(uuid,text,text,text,boolean,uuid) from authenticated;
revoke execute on function public.notify_request(public.requests,text,text,uuid) from authenticated;
revoke execute on function public.handle_new_user() from authenticated;
revoke execute on function public.butler_tick() from authenticated;
revoke execute on function public.butler_expire() from authenticated;
revoke execute on function public.award_request(public.requests,boolean) from authenticated;
revoke execute on function public.badge_count(uuid) from authenticated;
revoke execute on function public.unread_for(uuid) from authenticated;
revoke execute on function public.on_comment() from authenticated;
revoke execute on function public.on_story() from authenticated;
revoke execute on function public.on_alarm() from authenticated;
revoke execute on function public.alarm_send(jsonb) from authenticated;
revoke execute on function public.push_text(uuid,text) from authenticated;
grant execute on function public.ha_status(text) to anon;
grant execute on function public.badge_count(uuid) to service_role;
grant execute on function public.push_text(uuid,text) to service_role;
-- =====================================================================
-- Butler: Erweiterung Version 9
-- Live-Aktualisierung, Geräte-Versionen, Fotofreigabe, Notfall auch an
-- den anderen Senior, sichere Kennwörter, Einladungen mit zwei Gastgebern
-- und Erinnerungen, alte Notfall-Nachrichten automatisch gelesen.
-- Ändert nichts an Home Assistant. Kann gefahrlos mehrmals ausgeführt werden.
-- =====================================================================

-- ---------- Neue Einstellungen ----------
insert into public.settings(key, value) values
  ('sos_to_seniors', 'true'::jsonb),   -- Notfall geht auch an den anderen Senior (Standard: an)
  ('strong_pw', 'false'::jsonb),       -- sichere Kennwörter erzwingen (Standard: aus)
  ('appts_helpers', 'true'::jsonb),    -- Helfer sehen den Terminkalender (Standard: an)
  ('user_opts', '{}'::jsonb)           -- Schalter pro Person (eingeschränkt, Fotofreigabe, Startseite …)
on conflict (family_id, key) do nothing;

-- Schalter einer Person lesen
create or replace function public.uopt(p uuid, k text) returns jsonb
language sql stable security definer set search_path = public as $$
  select (select value from public.settings where key = 'user_opts') -> (p::text) -> k
$$;

-- ---------- Erledigte oder zurückgezogene Notfälle: Nachrichten nicht mehr als „neu“ zählen ----------
create or replace function public.unread_for(p uuid)
returns table (request_id bigint, title text, n int, last_at timestamptz, last_author uuid)
language sql stable security definer set search_path = public as $$
  with since as (
    select greatest(now() - interval '14 days',
                    coalesce((select (value #>> '{}')::timestamptz from public.settings where key = 'unread_since'), now() - interval '14 days')) t
  )
  select r.id, r.title, count(*)::int, max(c.created_at),
         (array_agg(c.author order by c.created_at desc))[1]
    from public.comments c
    join public.requests r on r.id = c.request_id
    left join public.request_reads rr on rr.request_id = r.id and rr.profile_id = p
   where c.author <> p
     and c.body not like '❤️ %'
     and not (r.type = 'notfall' and r.status not in ('offen', 'uebernommen'))
     and c.created_at > (select t from since)
     and c.created_at > coalesce(rr.seen_at, '-infinity'::timestamptz)
     and public.concerns(r, p)
   group by r.id, r.title
   order by max(c.created_at) desc
$$;

-- ---------- Notfall: zusätzlich den anderen Senior benachrichtigen (im Admin abschaltbar) ----------
create or replace function public.emergency(p_note text default '') returns public.requests
language plpgsql security definer set search_path = public as $$
declare r public.requests; who text; pid uuid;
begin
  if public.my_role() is null then raise exception 'Nicht angemeldet'; end if;
  who := public.display_name(public.me());
  -- doppeltes Drücken nicht doppelt anlegen
  select * into r from public.requests
   where type = 'notfall' and created_by = public.me() and status in ('offen','uebernommen')
     and created_at > now() - interval '30 minutes'
   order by created_at desc limit 1;
  if r.id is not null then
    perform public.notify(null, '🚨 NOTFALL: ' || who, who || ' braucht immer noch Hilfe!', './#/aufgabe/' || r.id, false, public.me());
    return r;
  end if;
  insert into public.requests(type, title, note, due_kind, points, sent_at, created_by, remind_count)
  values ('notfall', 'NOTFALL: ' || who || ' braucht sofort Hilfe', coalesce(p_note, ''), 'heute',
          public.base_points('notfall'), now(), public.me(), 0)
  returning * into r;
  perform public.notify(null, '🚨 NOTFALL: ' || who, who || ' braucht sofort Hilfe! Bitte melden.', './#/aufgabe/' || r.id, false, public.me());
  update public.notifications set kind = 'notfall'
   where id = (select max(id) from public.notifications where url = './#/aufgabe/' || r.id);
  -- Version 9: auch Oma bzw. Opa (der andere Senior) erfährt es
  if coalesce((select (value #>> '{}')::boolean from public.settings where key = 'sos_to_seniors'), true) then
    for pid in select id from public.profiles where role = 'eltern' and active and id <> public.me() loop
      perform public.notify(pid, '🚨 NOTFALL: ' || who, who || ' hat den Notfall-Knopf gedrückt. Die Helfer sind alarmiert.', './#/notfall/' || r.id);
    end loop;
  end if;
  return r;
end $$;

-- ---------- Sichere Kennwörter (im Admin einschaltbar) ----------
create or replace function public.check_pw(p text) returns void
language plpgsql stable security definer set search_path = public as $$
begin
  if coalesce((select (value #>> '{}')::boolean from public.settings where key = 'strong_pw'), false) then
    if length(coalesce(p, '')) < 10 or p !~ '[A-ZÄÖÜ]' or p !~ '[a-zäöüß]' or p !~ '[^A-Za-zÄÖÜäöüß]' then
      raise exception 'Sicheres Passwort nötig: mindestens 10 Zeichen, Groß- und Kleinbuchstaben und eine Zahl oder ein Sonderzeichen';
    end if;
  elsif length(coalesce(p, '')) < 6 then
    raise exception 'Das Passwort braucht mindestens 6 Zeichen';
  end if;
end $$;

create or replace function public.admin_create_user(p_username text, p_password text,
  p_display_name text, p_role text, p_has_license boolean default false, p_groups bigint[] default '{}')
returns uuid language plpgsql security definer set search_path = public, extensions, auth as $$
declare uid uuid := gen_random_uuid(); mail text := public.login_email(p_username);
begin
  if not public.is_admin() then raise exception 'Nur der Admin darf Benutzer anlegen'; end if;
  if p_username !~ '^[a-zA-Z0-9._-]{2,30}$' then raise exception 'Benutzername: nur Buchstaben, Zahlen, Punkt, Strich (2 bis 30 Zeichen)'; end if;
  perform public.check_pw(p_password);
  if exists (select 1 from auth.users where email = mail) then raise exception 'Diesen Benutzernamen gibt es schon'; end if;
  insert into auth.users(instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
     raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
     confirmation_token, recovery_token, email_change_token_new, email_change)
  values ('00000000-0000-0000-0000-000000000000', uid, 'authenticated', 'authenticated', mail,
     extensions.crypt(p_password, extensions.gen_salt('bf')), now(),
     '{"provider":"email","providers":["email"]}',
     jsonb_build_object('username', lower(p_username), 'display_name', p_display_name,
                        'role', p_role, 'has_license', p_has_license),
     now(), now(), '', '', '', '');
  insert into auth.identities(id, user_id, provider_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
  values (gen_random_uuid(), uid, uid::text,
     jsonb_build_object('sub', uid::text, 'email', mail, 'email_verified', true),
     'email', now(), now(), now());
  update public.profiles set role = p_role, display_name = p_display_name, has_license = p_has_license where id = uid;
  insert into public.profile_groups(profile_id, group_id) select uid, unnest(p_groups) on conflict do nothing;
  return uid;
end $$;

create or replace function public.admin_set_password(p_id uuid, p_password text)
returns void language plpgsql security definer set search_path = public, extensions, auth as $$
begin
  if not public.is_admin() then raise exception 'Nur der Admin darf Passwörter setzen'; end if;
  perform public.check_pw(p_password);
  update auth.users set encrypted_password = extensions.crypt(p_password, extensions.gen_salt('bf')),
     updated_at = now() where id = p_id;
end $$;

-- ---------- Fotowand: Freigabe für bestimmte Personen ----------
alter table public.photos add column if not exists approved boolean not null default true;
drop policy if exists "lesen" on public.photos;
create policy "lesen" on public.photos for select to authenticated
  using (public.my_role() is not null and (approved or created_by = public.me() or public.is_admin() or public.is_eltern()));

-- 5 Punkte für das erste Foto am Tag (Enkelkinder-Regel gilt auch hier)
create or replace function public.photo_points(p uuid) returns void
language plpgsql security definer set search_path = public as $$
declare only_kids boolean; is_kid boolean; today date := (now() at time zone 'Europe/Berlin')::date;
begin
  select coalesce((value)::text::boolean, true) into only_kids from public.settings where key = 'points_only_grandkids';
  select exists (select 1 from public.profile_groups pg join public.groups g on g.id = pg.group_id
                  where pg.profile_id = p and g.name = 'Enkelkinder') into is_kid;
  if exists (select 1 from public.profiles where id = p and role <> 'eltern') and (not coalesce(only_kids, true) or is_kid)
     and not exists (select 1 from public.points_log where profile_id = p and reason = 'Foto geteilt'
                      and (created_at at time zone 'Europe/Berlin')::date = today) then
    insert into public.points_log(profile_id, points, reason) values (p, 5, 'Foto geteilt');
  end if;
end $$;

create or replace function public.add_photo(p_path text, p_caption text default '') returns public.photos
language plpgsql security definer set search_path = public as $$
declare ph public.photos; who text; pid uuid; must_ok boolean;
begin
  if public.my_role() is null then raise exception 'Nicht angemeldet'; end if;
  if p_path !~ '^fotos/[A-Za-z0-9._/-]+$' then raise exception 'Ungültige Datei'; end if;
  must_ok := coalesce((public.uopt(public.me(), 'fotofreigabe') #>> '{}')::boolean, false)
             and not public.is_admin() and not public.is_eltern();
  insert into public.photos(path, caption, created_by, approved) values (p_path, left(coalesce(p_caption, ''), 200), public.me(), not must_ok)
  returning * into ph;
  who := public.display_name(public.me());
  if must_ok then
    -- erst nach Freigabe durch Oma/Opa oder den Admin sichtbar
    for pid in select id from public.profiles where active and role in ('eltern', 'admin') loop
      perform public.notify(pid, '📷 Foto von ' || who || ' wartet', 'Bitte auf der Fotowand freigeben oder löschen.', './#/fotos');
    end loop;
    return ph;
  end if;
  perform public.photo_points(public.me());
  for pid in select id from public.profiles where active and role = 'eltern' and id <> public.me() loop
    perform public.notify(pid, '📷 Neues Foto von ' || who, coalesce(nullif(p_caption, ''), 'Schauen Sie mal auf die Fotowand.'), './#/fotos');
  end loop;
  return ph;
end $$;

create or replace function public.approve_photo(p_id bigint) returns public.photos
language plpgsql security definer set search_path = public as $$
declare ph public.photos; who text; pid uuid;
begin
  if not (public.is_admin() or public.is_eltern()) then raise exception 'Freigeben können nur Oma, Opa und der Admin'; end if;
  update public.photos set approved = true where id = p_id and not approved returning * into ph;
  if ph.id is null then raise exception 'Das Foto ist schon freigegeben oder gelöscht'; end if;
  perform public.photo_points(ph.created_by);
  who := public.display_name(ph.created_by);
  perform public.notify(ph.created_by, '📷 Dein Foto ist jetzt auf der Fotowand', coalesce(nullif(ph.caption, ''), 'Danke fürs Teilen!'), './#/fotos');
  for pid in select id from public.profiles where active and role = 'eltern' and id <> public.me() loop
    perform public.notify(pid, '📷 Neues Foto von ' || who, coalesce(nullif(ph.caption, ''), 'Schauen Sie mal auf die Fotowand.'), './#/fotos');
  end loop;
  return ph;
end $$;

-- ---------- Einladungen: zwei Gastgeber, „Noch einmal erinnern“, automatische Erinnerung ----------
alter table public.invitations add column if not exists cohosts uuid[] not null default '{}';
alter table public.invitations add column if not exists reminded_at timestamptz;
alter table public.invitations add column if not exists auto_reminded_at timestamptz;

-- „Agnes und Georg“ (Namen je Empfänger ersetzt notify() später durch Mama/Papa usw.)
create or replace function public.host_names(i public.invitations) returns text
language sql stable security definer set search_path = public as $$
  select string_agg(public.display_name(h), ' und ' order by o)
    from unnest(array[i.host] || coalesce(i.cohosts, '{}')) with ordinality as x(h, o)
$$;

drop function if exists public.create_invitation(text, text, timestamptz, text, text, bigint, uuid, uuid);
create or replace function public.create_invitation(p_theme text, p_title text, p_starts_at timestamptz,
  p_place text default '', p_note text default '', p_target_group bigint default null,
  p_target_person uuid default null, p_for uuid default null, p_cohosts uuid[] default null)
returns public.invitations language plpgsql security definer set search_path = public as $$
declare i public.invitations; host uuid := public.me(); t public.tiles; tpl text; pid uuid; co uuid[];
begin
  if public.my_role() is null then raise exception 'Nicht angemeldet'; end if;
  select * into t from public.tiles where key = 'einladung';
  if t.key is null or not t.active then raise exception 'Einladungen sind ausgeschaltet'; end if;
  if p_for is not null and p_for <> public.me() then
    if not public.is_parent_id(p_for) then raise exception 'Einladen im Auftrag geht nur für Oma oder Opa'; end if;
    host := p_for;
  end if;
  if p_starts_at < now() - interval '1 hour' then raise exception 'Der Termin liegt in der Vergangenheit'; end if;
  -- Mitgastgeber: nur Oma/Opa
  co := coalesce(array(select p.id from public.profiles p
                        where p.id = any(coalesce(p_cohosts, '{}')) and p.role = 'eltern' and p.active and p.id <> host), '{}');
  insert into public.invitations(host, theme, title, starts_at, place, note, target_group, target_person, created_by, cohosts)
  values (host, coalesce(p_theme, 'kaffee'), p_title, p_starts_at, coalesce(p_place, ''), coalesce(p_note, ''),
          p_target_group, p_target_person, public.me(), co)
  returning * into i;
  tpl := coalesce(nullif(trim(t.fields->>'push'), ''), '💌 {Name} lädt ein: {Titel}');
  if cardinality(co) > 0 then tpl := replace(replace(tpl, 'lädt', 'laden'), 'freut sich', 'freuen sich'); end if;
  tpl := left(replace(replace(tpl, '{Name}', public.host_names(i)), '{Titel}', i.title), 200);
  for pid in select p.id from public.profiles p where public.invite_for(i, p.id) and p.id <> public.me() loop
    perform public.notify(pid, tpl, to_char(i.starts_at at time zone 'Europe/Berlin', 'DD.MM. "um" HH24:MI "Uhr"')
                                     || case when i.place <> '' then ', ' || i.place else '' end
                                     || ' – Kommst du?', './#/einladung/' || i.id);
  end loop;
  for pid in select h from unnest(array[host] || co) as x(h) where h <> public.me() loop
    perform public.notify(pid, '💌 ' || public.display_name(public.me()) || ' hat für Sie eingeladen', i.title, './#/einladung/' || i.id);
  end loop;
  return i;
end $$;

create or replace function public.reply_invitation(p_id bigint, p_answer text, p_note text default '')
returns public.invitation_replies language plpgsql security definer set search_path = public as $$
declare i public.invitations; rep public.invitation_replies; old_ans text; pts int; only_kids boolean; is_kid boolean; who text; pid uuid;
begin
  if public.my_role() is null then raise exception 'Nicht angemeldet'; end if;
  if p_answer not in ('ja','nein') then raise exception 'Bitte zusagen oder absagen'; end if;
  select * into i from public.invitations where id = p_id;
  if i.id is null or i.canceled_at is not null then raise exception 'Diese Einladung gibt es nicht mehr'; end if;
  if i.starts_at < now() - interval '6 hours' then raise exception 'Die Einladung ist schon vorbei'; end if;
  if not public.invite_for(i, public.me()) and not public.is_admin() then raise exception 'Diese Einladung ist für jemand anderen'; end if;
  select answer into old_ans from public.invitation_replies where invitation_id = p_id and profile_id = public.me();
  insert into public.invitation_replies(invitation_id, profile_id, answer, note, at)
  values (p_id, public.me(), p_answer, left(coalesce(p_note, ''), 300), now())
  on conflict (invitation_id, profile_id) do update set answer = excluded.answer, note = excluded.note, at = now()
  returning * into rep;
  -- kleine Punkte für die Zusage (einmal), bei späterer Absage wieder weg
  if p_answer = 'ja' and rep.points = 0 then
    pts := coalesce((select (value #>> '{}')::int from public.settings where key = 'invite_points'), 5);
    select coalesce((value)::text::boolean, true) into only_kids from public.settings where key = 'points_only_grandkids';
    select exists (select 1 from public.profile_groups pg join public.groups g on g.id = pg.group_id
                    where pg.profile_id = public.me() and g.name = 'Enkelkinder') into is_kid;
    if pts > 0 and (not coalesce(only_kids, true) or is_kid) then
      insert into public.points_log(profile_id, points, reason) values (public.me(), pts, 'Zusage: ' || left(i.title, 80));
      update public.invitation_replies set points = pts where invitation_id = p_id and profile_id = public.me() returning * into rep;
    end if;
  elsif p_answer = 'nein' and rep.points > 0 then
    insert into public.points_log(profile_id, points, reason) values (public.me(), -rep.points, 'Absage: ' || left(i.title, 80));
    update public.invitation_replies set points = 0 where invitation_id = p_id and profile_id = public.me() returning * into rep;
  end if;
  if old_ans is distinct from p_answer then
    who := public.display_name(public.me());
    -- Version 9: alle Gastgeber bekommen Bescheid
    for pid in select h from unnest(array[i.host] || coalesce(i.cohosts, '{}')) as x(h) loop
      perform public.notify(pid, case when p_answer = 'ja' then '🎉 ' || who || ' kommt!' else who || ' ist leider verhindert' end,
                            i.title || case when coalesce(p_note, '') <> '' then ' – „' || left(p_note, 100) || '“' else '' end,
                            './#/einladung/' || i.id);
    end loop;
    if i.created_by <> i.host and i.created_by <> public.me() and not (i.created_by = any(coalesce(i.cohosts, '{}'))) then
      perform public.notify(i.created_by, case when p_answer = 'ja' then '🎉 ' || who || ' kommt' else who || ' ist verhindert' end,
                            i.title, './#/einladung/' || i.id);
    end if;
  end if;
  return rep;
end $$;

-- Wer noch nicht geantwortet hat, bekommt eine freundliche Erinnerung
create or replace function public.invite_nudge(i public.invitations, p_auto boolean) returns int
language plpgsql security definer set search_path = public as $$
declare pid uuid; n int := 0; hn text := public.host_names(i);
begin
  for pid in select p.id from public.profiles p
              where public.invite_for(i, p.id)
                and not exists (select 1 from public.invitation_replies r where r.invitation_id = i.id and r.profile_id = p.id) loop
    perform public.notify(pid, '💌 ' || hn || case when cardinality(coalesce(i.cohosts, '{}')) > 0 then ' freuen sich' else ' freut sich' end || ' auf deine Antwort',
      i.title || ', ' || to_char(i.starts_at at time zone 'Europe/Berlin', 'DD.MM. "um" HH24:MI "Uhr"') || ' – Kommst du?', './#/einladung/' || i.id);
    n := n + 1;
  end loop;
  return n;
end $$;

-- Knopf „Noch einmal erinnern“ (höchstens einmal am Tag)
create or replace function public.remind_invitation(p_id bigint) returns int
language plpgsql security definer set search_path = public as $$
declare i public.invitations; n int; tz constant text := 'Europe/Berlin';
begin
  select * into i from public.invitations where id = p_id;
  if i.id is null or i.canceled_at is not null then raise exception 'Diese Einladung gibt es nicht mehr'; end if;
  if not (public.is_admin() or public.me() = i.host or public.me() = any(coalesce(i.cohosts, '{}')) or public.me() = i.created_by
          or (public.is_eltern() and public.is_parent_id(i.host))) then
    raise exception 'Erinnern kann nur, wer eingeladen hat';
  end if;
  if i.starts_at < now() then raise exception 'Die Einladung ist schon vorbei'; end if;
  if i.reminded_at is not null and (i.reminded_at at time zone tz)::date = (now() at time zone tz)::date then
    raise exception 'Heute wurde schon erinnert. Morgen geht es wieder.';
  end if;
  update public.invitations set reminded_at = now() where id = p_id returning * into i;
  n := public.invite_nudge(i, false);
  return n;
end $$;

-- Automatisch: etwa 3 Tage vorher einmal an alle ohne Antwort (nur tagsüber, eigener Zeitplan)
create or replace function public.invite_tick() returns void
language plpgsql security definer set search_path = public as $$
declare i public.invitations; h int := extract(hour from (now() at time zone 'Europe/Berlin'));
begin
  if h < 9 or h >= 20 then return; end if;
  if not exists (select 1 from public.tiles where key = 'einladung' and active) then return; end if;
  for i in select * from public.invitations
            where canceled_at is null and auto_reminded_at is null
              and starts_at > now() + interval '36 hours' and starts_at <= now() + interval '3 days'
              and created_at < starts_at - interval '4 days' loop
    update public.invitations set auto_reminded_at = now() where id = i.id;
    perform public.invite_nudge(i, true);
  end loop;
end $$;
select cron.schedule('butler-invite', '20,50 * * * *', 'select public.invite_tick()');

-- ---------- Geräte und App-Versionen (Übersicht für den Admin) ----------
create table if not exists public.app_devices (
  family_id uuid not null default public.my_family() references public.families(id) on delete cascade, 
  device text not null check (length(device) between 8 and 64), primary key (family_id, device),
  profile_id uuid references public.profiles(id) on delete cascade,
  version text not null default '',
  label text not null default '',
  seen_at timestamptz not null default now()
);
alter table public.app_devices enable row level security;
drop policy if exists "admin" on public.app_devices;
create policy "admin" on public.app_devices for select to authenticated using (public.is_admin());
grant select on public.app_devices to authenticated;
revoke all on public.app_devices from anon;

create or replace function public.report_device(p_device text, p_version text, p_label text) returns void
language sql security definer set search_path = public as $$
  insert into public.app_devices(device, profile_id, version, label, seen_at)
  select left(p_device, 64), public.me(), left(coalesce(p_version, ''), 20), left(coalesce(p_label, ''), 80), now()
   where public.my_role() is not null and length(coalesce(p_device, '')) >= 8
  on conflict (family_id, device) do update set profile_id = excluded.profile_id, version = excluded.version,
                                     label = excluded.label, seen_at = excluded.seen_at
$$;

-- ---------- Live-Aktualisierung: kleiner „Fingerabdruck“ – ändert sich, sobald sich etwas tut ----------
create or replace function public.live_stamp() returns text
language sql stable security definer set search_path = public as $$
  select case when public.my_role() is null then '' else md5(concat_ws('|',
    (select count(*) || ':' || coalesce(sum(hashtext(r::text)), 0) from public.requests r where r.created_at > now() - interval '60 days'),
    (select count(*) || ':' || coalesce(max(id), 0) from public.comments),
    (select count(*) || ':' || coalesce(sum(hashtext(s::text)), 0) from public.shopping_items s where s.created_at > now() - interval '60 days'),
    (select count(*) || ':' || coalesce(sum(hashtext(a::text)), 0) from public.appointments a where a.starts_at > now() - interval '2 days'),
    (select count(*) || ':' || coalesce(sum(hashtext(m::text)), 0) from public.med_log m where m.day >= current_date - 1),
    (select count(*) || ':' || coalesce(max(id), 0) || ':' || count(*) filter (where approved) from public.photos),
    (select count(*) from public.checkins where day >= current_date - 1),
    (select count(*) || ':' || count(*) filter (where status <> 'angefragt') from public.reward_claims),
    (select count(*) || ':' || count(*) filter (where answered_at is not null) from public.stories),
    (select count(*) || ':' || coalesce(sum(hashtext(i::text)), 0) from public.invitations i where i.starts_at > now() - interval '2 days'),
    (select count(*) || ':' || coalesce(sum(hashtext(x::text)), 0) from public.invitation_replies x),
    (select coalesce(sum(hashtext(t::text)), 0) from public.tiles t),
    (select coalesce(sum(hashtext(key || value::text)), 0) from public.settings),
    (select coalesce(sum(u.n), 0) from public.unread_for(public.me()) u)
  )) end
$$;

-- ---------- Funktionen freigeben ----------
grant execute on function public.uopt(uuid, text) to authenticated;
grant execute on function public.check_pw(text) to authenticated;
grant execute on function public.approve_photo(bigint) to authenticated;
grant execute on function public.host_names(public.invitations) to authenticated;
grant execute on function public.create_invitation(text, text, timestamptz, text, text, bigint, uuid, uuid, uuid[]) to authenticated;
grant execute on function public.remind_invitation(bigint) to authenticated;
grant execute on function public.report_device(text, text, text) to authenticated;
grant execute on function public.live_stamp() to authenticated;
revoke execute on function public.uopt(uuid, text) from public, anon;
revoke execute on function public.check_pw(text) from public, anon;
revoke execute on function public.approve_photo(bigint) from public, anon;
revoke execute on function public.host_names(public.invitations) from public, anon;
revoke execute on function public.create_invitation(text, text, timestamptz, text, text, bigint, uuid, uuid, uuid[]) from public, anon;
revoke execute on function public.remind_invitation(bigint) from public, anon;
revoke execute on function public.report_device(text, text, text) from public, anon;
revoke execute on function public.live_stamp() from public, anon;
revoke execute on function public.photo_points(uuid) from public, anon, authenticated;
revoke execute on function public.invite_nudge(public.invitations, boolean) from public, anon, authenticated;
revoke execute on function public.invite_tick() from public, anon, authenticated;

-- Fertig. Version 9 ist eingespielt.
select 'Butler Version 9: Datenbank ist bereit' as ergebnis;

-- =====================================================================
-- Butler: Erweiterung Version 10
-- „Ich kann das auch“ (Aufgabe weitergeben), Kalender-Eintrag sichtbar,
-- eigenes Recht „Darf Fotos freigeben“, schnellere Push-Vorbereitung
-- (Notfall vom Echo Show). Ändert nichts an Home Assistant.
-- Kann gefahrlos mehrmals ausgeführt werden.
-- =====================================================================

-- ---------- Neue Felder an den Aufgaben ----------
-- cal_at: wann der Helfer die Aufgabe in seinen Kalender eingetragen hat (Oma/Opa sehen, wann er kommt)
alter table public.requests add column if not exists cal_at timestamptz;
-- offers: wer „Ich kann das auch“ angeboten hat
alter table public.requests add column if not exists offers uuid[] not null default '{}';

-- ---------- Kalender: Zeitpunkt merken ----------
create or replace function public.set_cal_at(p_id bigint, p_at timestamptz) returns public.requests
language plpgsql security definer set search_path = public as $$
declare r public.requests;
begin
  select * into r from public.requests where id = p_id for update;
  if r.id is null or r.assignee is distinct from public.me() then raise exception 'Das ist nicht deine Aufgabe'; end if;
  if r.status not in ('uebernommen', 'gemeldet') then raise exception 'Die Aufgabe ist nicht übernommen'; end if;
  if p_at is not null and (p_at < now() - interval '1 day' or p_at > now() + interval '400 days') then raise exception 'Bitte einen passenden Tag wählen'; end if;
  update public.requests set cal_at = p_at where id = p_id returning * into r;
  return r;
end $$;

-- ---------- „Ich kann das auch“ ----------
-- Anbieten bzw. Angebot zurücknehmen (ein Tipp schaltet um)
create or replace function public.offer_request(p_id bigint) returns public.requests
language plpgsql security definer set search_path = public as $$
declare r public.requests; me public.profiles;
begin
  select * into me from public.profiles where id = public.me() and active;
  if me.id is null or me.role = 'eltern' then raise exception 'Nur Helfer können das anbieten'; end if;
  select * into r from public.requests where id = p_id for update;
  if r.id is null or r.status <> 'uebernommen' or r.type = 'notfall' then raise exception 'Diese Aufgabe kann man gerade nicht anbieten'; end if;
  if r.assignee = me.id then raise exception 'Die Aufgabe gehört schon dir'; end if;
  if me.id = any(r.offers) then
    update public.requests set offers = array_remove(offers, me.id) where id = p_id returning * into r;
    return r;
  end if;
  if not public.is_target(r, me.id) then raise exception 'Diese Anfrage ist für jemand anderen bestimmt'; end if;
  if r.needs_license and not me.has_license then raise exception 'Dafür braucht man einen Führerschein'; end if;
  update public.requests set offers = array_append(offers, me.id) where id = p_id returning * into r;
  perform public.notify(r.assignee, '🙋 ' || me.display_name || ' kann das auch', r.title || ' – du kannst die Aufgabe abgeben, wenn du magst.', './#/aufgabe/' || r.id);
  return r;
end $$;

-- Aufgabe an jemanden aus der Liste abgeben (samt Nachrichten)
create or replace function public.hand_over(p_id bigint, p_to uuid) returns public.requests
language plpgsql security definer set search_path = public as $$
declare r public.requests; others uuid[]; pid uuid; to_name text; old_name text;
begin
  select * into r from public.requests where id = p_id for update;
  if r.id is null or r.status <> 'uebernommen' then raise exception 'Die Aufgabe ist nicht übernommen'; end if;
  if r.assignee is distinct from public.me() and not public.is_admin() then raise exception 'Das ist nicht deine Aufgabe'; end if;
  if not (p_to = any(r.offers)) then raise exception 'Diese Person hat die Aufgabe nicht angeboten'; end if;
  if not exists (select 1 from public.profiles where id = p_to and active and role <> 'eltern') then raise exception 'Person nicht gefunden'; end if;
  others := array_remove(r.offers, p_to);
  to_name := public.display_name(p_to); old_name := public.display_name(r.assignee);
  update public.requests set assignee = p_to, taken_at = now(), offers = '{}', cal_at = null
   where id = p_id returning * into r;
  perform public.notify(p_to, '👍 Die Aufgabe gehört jetzt dir', old_name || ' hat sie dir übergeben: ' || r.title, './#/aufgabe/' || r.id);
  foreach pid in array others loop
    perform public.notify(pid, 'Danke fürs Anbieten!', to_name || ' übernimmt: ' || r.title, './#/aufgabe/' || r.id);
  end loop;
  perform public.notify(r.created_by, to_name || ' kümmert sich jetzt darum', r.title, './#/aufgabe/' || r.id);
  return r;
end $$;

-- Selbst behalten: Angebote freundlich ablehnen
create or replace function public.keep_request(p_id bigint) returns public.requests
language plpgsql security definer set search_path = public as $$
declare r public.requests; others uuid[]; pid uuid; who text;
begin
  select * into r from public.requests where id = p_id for update;
  if r.id is null or (r.assignee is distinct from public.me() and not public.is_admin()) then raise exception 'Das ist nicht deine Aufgabe'; end if;
  others := r.offers; who := public.display_name(r.assignee);
  update public.requests set offers = '{}' where id = p_id returning * into r;
  foreach pid in array others loop
    perform public.notify(pid, 'Danke fürs Anbieten!', who || ' erledigt es selbst: ' || r.title, './#/aufgabe/' || r.id);
  end loop;
  return r;
end $$;

-- Abgeben (zurück an alle): Angebote und Kalender-Zeit zurücksetzen
create or replace function public.give_back_request(p_id bigint, p_reason text default '')
returns public.requests language plpgsql security definer set search_path = public as $$
declare r public.requests; who text;
begin
  select * into r from public.requests where id = p_id for update;
  if r.assignee is distinct from public.me() and not public.is_admin() then raise exception 'Das ist nicht Ihre Aufgabe'; end if;
  if r.status <> 'uebernommen' then raise exception 'Die Aufgabe ist nicht übernommen'; end if;
  who := public.display_name(r.assignee);
  update public.requests set status = 'offen', assignee = null, taken_at = null, cal_at = null, offers = '{}',
     given_back_count = given_back_count + 1
   where id = p_id returning * into r;
  if coalesce(p_reason,'') <> '' then
    insert into public.comments(request_id, author, body) values (p_id, public.me(), 'Abgegeben: ' || p_reason);
  end if;
  perform public.notify_request(r, 'Wer springt ein?', who || ' musste abgeben: ' || r.title, public.me());
  perform public.notify(r.created_by, 'Ihre Anfrage sucht neue Hilfe', r.title, './#/aufgabe/' || r.id);
  return r;
end $$;

-- ---------- Fotos freigeben: eigenes Recht pro Person ----------
-- Admin darf immer. Alle anderen (auch Oma/Opa) nur mit Haken „Darf Fotos freigeben“.
create or replace function public.can_approve_photos(p uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.profiles where id = p and active and role = 'admin')
      or (exists (select 1 from public.profiles where id = p and active)
          and coalesce((public.uopt(p, 'foto_freigeben') #>> '{}')::boolean, false))
$$;

drop policy if exists "lesen" on public.photos;
create policy "lesen" on public.photos for select to authenticated
  using (public.my_role() is not null and (approved or created_by = public.me() or public.can_approve_photos(public.me())));

create or replace function public.add_photo(p_path text, p_caption text default '') returns public.photos
language plpgsql security definer set search_path = public as $$
declare ph public.photos; who text; pid uuid; must_ok boolean;
begin
  if public.my_role() is null then raise exception 'Nicht angemeldet'; end if;
  if p_path !~ '^fotos/[A-Za-z0-9._/-]+$' then raise exception 'Ungültige Datei'; end if;
  must_ok := coalesce((public.uopt(public.me(), 'fotofreigabe') #>> '{}')::boolean, false)
             and not public.is_admin() and not public.is_eltern();
  insert into public.photos(path, caption, created_by, approved) values (p_path, left(coalesce(p_caption, ''), 200), public.me(), not must_ok)
  returning * into ph;
  who := public.display_name(public.me());
  if must_ok then
    -- erst nach Freigabe sichtbar: Bescheid an alle, die freigeben dürfen
    for pid in select id from public.profiles where active and id <> public.me() and public.can_approve_photos(id) loop
      perform public.notify(pid, '📷 Neues Foto wartet auf Freigabe', who || ': ' || coalesce(nullif(p_caption, ''), 'Bitte auf der Fotowand freigeben oder löschen.'), './#/fotos');
    end loop;
    return ph;
  end if;
  perform public.photo_points(public.me());
  for pid in select id from public.profiles where active and role = 'eltern' and id <> public.me() loop
    perform public.notify(pid, '📷 Neues Foto von ' || who, coalesce(nullif(p_caption, ''), 'Schauen Sie mal auf die Fotowand.'), './#/fotos');
  end loop;
  return ph;
end $$;

create or replace function public.approve_photo(p_id bigint) returns public.photos
language plpgsql security definer set search_path = public as $$
declare ph public.photos; who text; pid uuid;
begin
  if not public.can_approve_photos(public.me()) then raise exception 'Fotos freigeben darf nur, wer das Recht dazu hat'; end if;
  update public.photos set approved = true where id = p_id and not approved returning * into ph;
  if ph.id is null then raise exception 'Das Foto ist schon freigegeben oder gelöscht'; end if;
  perform public.photo_points(ph.created_by);
  who := public.display_name(ph.created_by);
  perform public.notify(ph.created_by, '📷 Dein Foto ist jetzt auf der Fotowand', coalesce(nullif(ph.caption, ''), 'Danke fürs Teilen!'), './#/fotos');
  for pid in select id from public.profiles where active and role = 'eltern' and id <> public.me() loop
    perform public.notify(pid, '📷 Neues Foto von ' || who, coalesce(nullif(ph.caption, ''), 'Schauen Sie mal auf die Fotowand.'), './#/fotos');
  end loop;
  return ph;
end $$;

-- Zahl am App-Symbol: wartende Fotos zählen bei allen mit Freigabe-Recht mit
create or replace function public.badge_count(p uuid) returns int
language plpgsql stable security definer set search_path = public as $$
declare v_role text; lic boolean; n int := 0;
begin
  select pr.role, pr.has_license into v_role, lic from public.profiles pr where pr.id = p and pr.active;
  if v_role is null then return 0; end if;
  if v_role = 'eltern' then
    select count(*) into n from public.requests r
     where r.status = 'gemeldet' and r.created_by in (select id from public.profiles where profiles.role = 'eltern');
  else
    select count(*) into n from public.requests r
     where (r.status = 'offen' and public.is_target(r, p) and (not r.needs_license or lic)
            and r.created_by <> p and (v_role <> 'admin' or r.target_person = p or r.target_group is not null
                                       or (r.target_person is null and r.target_group is null)))
        or (r.status = 'uebernommen' and r.assignee = p)
        or (r.status = 'gemeldet' and (r.created_by = p or r.entered_by = p));
    n := n + (select count(*) from public.invitations i
               where i.canceled_at is null and i.starts_at > now() and public.invite_for(i, p) and i.created_by <> p
                 and exists (select 1 from public.tiles where key = 'einladung' and active)
                 and not exists (select 1 from public.invitation_replies x where x.invitation_id = i.id and x.profile_id = p));
  end if;
  if public.can_approve_photos(p) then
    n := n + (select count(*) from public.photos ph where not ph.approved and ph.created_by <> p);
  end if;
  n := n + coalesce((select sum(u.n) from public.unread_for(p) u), 0);
  return n;
end $$;

-- ---------- Push-Funktion: alles für alle Empfänger in EINEM Schritt (schneller, Notfall vom Echo Show) ----------
-- Zahl am App-Symbol und die Texte mit „Mama/Oma/Agnes“ je Empfänger.
create or replace function public.push_prep(p_ids uuid[], p_title_tpl text, p_body_tpl text)
returns table (pid uuid, badge int, title text, body text)
language sql stable security definer set search_path = public as $$
  select x.id, public.badge_count(x.id), public.push_text(x.id, p_title_tpl), public.push_text(x.id, p_body_tpl)
    from unnest(p_ids) as x(id)
$$;

-- ---------- Funktionen freigeben ----------
grant execute on function public.set_cal_at(bigint, timestamptz) to authenticated;
grant execute on function public.offer_request(bigint) to authenticated;
grant execute on function public.hand_over(bigint, uuid) to authenticated;
grant execute on function public.keep_request(bigint) to authenticated;
grant execute on function public.can_approve_photos(uuid) to authenticated;
grant execute on function public.push_prep(uuid[], text, text) to service_role;
revoke execute on function public.set_cal_at(bigint, timestamptz) from public, anon;
revoke execute on function public.offer_request(bigint) from public, anon;
revoke execute on function public.hand_over(bigint, uuid) from public, anon;
revoke execute on function public.keep_request(bigint) from public, anon;
revoke execute on function public.can_approve_photos(uuid) from public, anon;
revoke execute on function public.push_prep(uuid[], text, text) from public, anon, authenticated;

-- Fertig. Version 10 ist eingespielt.
select 'Butler Version 10: Datenbank ist bereit' as ergebnis;
-- =====================================================================
-- Butler (mehrere Familien) – Teil 3: Familien-Zaun, Anmeldung, Einladungen, Freigabe
-- =====================================================================

-- ---------- Ergänzungen an Tabellen ----------
create index if not exists profiles_user_idx on public.profiles(user_id);
alter table public.shopping_items drop constraint if exists shopping_items_product_fk;
alter table public.shopping_items add constraint shopping_items_product_fk
  foreign key (family_id, product_id) references public.products(family_id, id) on delete set null (product_id);
do $$
declare t text;
begin
  for t in select c.relname from pg_class c join pg_attribute a on a.attrelid = c.oid and a.attname = 'family_id'
            where c.relnamespace = 'public'::regnamespace and c.relkind = 'r' and c.relname <> 'families' loop
    execute format('create index if not exists %I on public.%I(family_id)', t || '_family_idx', t);
  end loop;
end $$;

-- Push nur einmal verschicken (die Push-Funktion markiert)
alter table public.notifications add column if not exists pushed_at timestamptz;

-- ---------- Systemweite Tabellen (nur über Funktionen erreichbar) ----------
create table if not exists public.sys (key text primary key, value jsonb not null);
insert into public.sys(key, value) values
  ('auto_approve', 'false'),       -- neue Familien ohne Master-Freigabe zulassen
  ('functions_url', '""'),         -- https://<projekt>.supabase.co/functions/v1 (für Push und E-Mail)
  ('vapid_public_key', '""')       -- öffentlicher Push-Schlüssel (für alle Familien gleich)
on conflict (key) do nothing;

create table if not exists public.masters (user_id uuid primary key references auth.users(id) on delete cascade);

create table if not exists public.login_fails (
  family_code text not null, username text not null,
  fails int not null default 0, locked_until timestamptz, last_at timestamptz not null default now(),
  primary key (family_code, username)
);

create table if not exists public.member_invites (
  id bigint generated always as identity primary key,
  family_id uuid not null references public.families(id) on delete cascade,
  token text not null unique,
  via text not null check (via in ('mail','qr')),
  email text,
  display_name text not null,
  role text not null default 'helfer' check (role in ('eltern','helfer','admin')),
  has_license boolean not null default false,
  groups bigint[] not null default '{}',
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '48 hours',
  used_at timestamptz, used_by uuid references public.profiles(id) on delete set null,
  revoked_at timestamptz
);

create table if not exists public.mail_outbox (
  id bigint generated always as identity primary key,
  kind text not null,
  to_email text not null,
  data jsonb not null default '{}',
  created_at timestamptz not null default now(),
  sent_at timestamptz, error text
);

create table if not exists public.reset_tokens (
  token text primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '2 hours',
  used_at timestamptz
);

alter table public.families enable row level security;
alter table public.sys enable row level security;
alter table public.masters enable row level security;
alter table public.login_fails enable row level security;
alter table public.member_invites enable row level security;
alter table public.mail_outbox enable row level security;
alter table public.reset_tokens enable row level security;
revoke all on public.families, public.sys, public.masters, public.login_fails, public.member_invites,
  public.mail_outbox, public.reset_tokens from anon, authenticated;

-- ---------- kleine Helfer ----------
-- Familien-ID: 4 Zeichen ohne verwechselbare Zeichen (kein 0/O, 1/I/L, 2/Z, 5/S, 6/G, 8/B)
create or replace function public.new_family_code() returns text
language plpgsql volatile as $$
declare abc text := 'ACDEFHJKMNPRTUVWXY3479'; c text; i int;
begin
  loop
    c := '';
    for i in 1..4 loop c := c || substr(abc, 1 + floor(random() * length(abc))::int, 1); end loop;
    exit when not exists (select 1 from public.families where code = c);
  end loop;
  return c;
end $$;

create or replace function public.norm_code(p text) returns text
language sql immutable as $$ select upper(regexp_replace(coalesce(p, ''), '[^A-Za-z0-9]', '', 'g')) $$;

create or replace function public.new_token() returns text
language sql volatile as $$ select encode(extensions.gen_random_bytes(24), 'hex') $$;

create or replace function public.valid_email(p text) returns boolean
language sql immutable as $$ select coalesce(p, '') ~* '^[^@\s]+@[^@\s]+\.[a-z]{2,}$' $$;

-- Konto anlegen (Anmelde-Adresse: echte E-Mail oder eine interne Adresse für Personen ohne E-Mail)
create or replace function public.create_account(p_email text, p_password text) returns uuid
language plpgsql security definer set search_path = public, extensions as $$
declare uid uuid := gen_random_uuid(); mail text := lower(trim(coalesce(p_email, '')));
begin
  if mail = '' then mail := 'u' || replace(uid::text, '-', '') || '@konto.butler.invalid'; end if;
  if exists (select 1 from auth.users where lower(email) = mail) then
    raise exception 'Für diese E-Mail gibt es schon ein Butler-Konto. Bitte mit diesem Konto anmelden.';
  end if;
  insert into auth.users(instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
     raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
     confirmation_token, recovery_token, email_change_token_new, email_change)
  values ('00000000-0000-0000-0000-000000000000', uid, 'authenticated', 'authenticated', mail,
     extensions.crypt(p_password, extensions.gen_salt('bf')), now(),
     '{"provider":"email","providers":["email"]}', '{}', now(), now(), '', '', '', '');
  insert into auth.identities(id, user_id, provider_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
  values (gen_random_uuid(), uid, uid::text,
     jsonb_build_object('sub', uid::text, 'email', mail, 'email_verified', true), 'email', now(), now(), now());
  return uid;
end $$;

create or replace function public.pw_matches(p_user uuid, p_password text) returns boolean
language sql stable security definer set search_path = public, extensions as $$
  select coalesce((select encrypted_password = extensions.crypt(p_password, encrypted_password)
                     from auth.users where id = p_user), false)
$$;

-- Passwort-Regel der Familie (strong_pw) ohne Anmeldung prüfen
create or replace function public.check_pw_for(p_family uuid, p text) returns void
language plpgsql stable security definer set search_path = public as $$
begin
  if coalesce((select (value #>> '{}')::boolean from public.settings where family_id = p_family and key = 'strong_pw'), false) then
    if length(coalesce(p, '')) < 10 or p !~ '[A-ZÄÖÜ]' or p !~ '[a-zäöüß]' or p !~ '[^A-Za-zÄÖÜäöüß]' then
      raise exception 'Sicheres Passwort nötig: mindestens 10 Zeichen, Groß- und Kleinbuchstaben und eine Zahl oder ein Sonderzeichen';
    end if;
  elsif length(coalesce(p, '')) < 8 then
    raise exception 'Das Passwort braucht mindestens 8 Zeichen';
  end if;
end $$;

-- Mitteilung an eine Person einer bestimmten Familie (ohne Anmeldung, z. B. an den Master)
create or replace function public.notify_in(p_family uuid, p_recipient uuid, p_title text, p_body text, p_url text default './')
returns void language sql security definer set search_path = public as $$
  insert into public.notifications(family_id, recipient, title, body, url) values (p_family, p_recipient, p_title, p_body, p_url)
$$;

-- Neue Familie mit den Startdaten aus der Vorlage füllen
create or replace function public.family_seed(p_family uuid) returns void
language plpgsql security definer set search_path = public as $$
declare v constant uuid := '00000000-0000-0000-0000-000000000001'; cols text; t text;
begin
  foreach t in array array['settings','tiles','products','groups','rewards','waste_bins','contacts'] loop
    select string_agg(quote_ident(attname), ', ' order by attnum) into cols
      from pg_attribute where attrelid = ('public.' || t)::regclass and attnum > 0 and not attisdropped
       and attname <> 'family_id' and attidentity = '' and attgenerated = '';
    execute format('insert into public.%I(family_id, %s) select $1, %s from public.%I where family_id = $2 on conflict do nothing',
                   t, cols, cols, t) using p_family, v;
  end loop;
end $$;

-- ---------- Anmelden (ohne Anmeldung aufrufbar) ----------
-- Prüft Familien-ID + Benutzername + Passwort. Nach 5 Fehlversuchen 15 Minuten gesperrt.
-- Gibt nur bei richtigem Passwort die Anmelde-Adresse zurück, sonst {error: …}.
create or replace function public.login_check(p_code text, p_username text, p_password text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare c text := public.norm_code(p_code); u text := lower(trim(coalesce(p_username, '')));
  f public.families; p public.profiles; lf public.login_fails; ok boolean; mail text;
begin
  select * into lf from public.login_fails where family_code = c and username = u;
  if lf.locked_until is not null and lf.locked_until > now() then
    return jsonb_build_object('error', format('Zu viele Fehlversuche. Bitte in %s Minuten nochmal versuchen.', greatest(1, ceil(extract(epoch from lf.locked_until - now()) / 60)::int)));
  end if;
  select * into f from public.families where code = c and status <> 'vorlage';
  if f.id is not null then
    select * into p from public.profiles where family_id = f.id and username = u;
  end if;
  ok := p.id is not null and public.pw_matches(p.user_id, p_password);
  if not ok then
    insert into public.login_fails(family_code, username, fails, last_at) values (c, u, 1, now())
    on conflict (family_code, username) do update set
      fails = case when login_fails.last_at < now() - interval '1 hour' then 1 else login_fails.fails + 1 end,
      last_at = now();
    update public.login_fails set locked_until = now() + interval '15 minutes', fails = 0
     where family_code = c and username = u and fails >= 5;
    -- kurze Pause bremst Ausprobieren
    perform pg_sleep(0.5);
    -- kein Fehler auslösen, sonst würde der Zähler zurückgerollt
    return jsonb_build_object('error', 'Familien-ID, Benutzername oder Passwort stimmt nicht.');
  end if;
  delete from public.login_fails where family_code = c and username = u;
  if f.status = 'unbestaetigt' then raise exception 'Bitte zuerst die E-Mail bestätigen (Link in der Bestätigungs-Mail).'; end if;
  if f.status = 'wartet' then raise exception 'Deine Familie wartet noch auf die Freigabe. Du bekommst eine E-Mail, sobald es losgeht.'; end if;
  if f.status in ('abgelehnt','gesperrt') then raise exception 'Diese Familie ist nicht freigeschaltet.'; end if;
  if not p.active then raise exception 'Dieses Konto ist gesperrt. Bitte beim Admin der Familie melden.'; end if;
  select email into mail from auth.users where id = p.user_id;
  return jsonb_build_object('email', mail, 'family', f.id, 'code', f.code, 'family_name', f.name, 'username', p.username);
end $$;

-- ---------- Neue Familie anlegen ----------
create or replace function public.register_family(p_family_name text, p_display_name text, p_username text,
  p_email text, p_password text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid; fid uuid; mail text := lower(trim(coalesce(p_email, ''))); tok text := public.new_token();
  u text := lower(trim(coalesce(p_username, ''))); code text; recent int;
begin
  if length(trim(coalesce(p_family_name, ''))) < 2 then raise exception 'Bitte einen Familiennamen eingeben.'; end if;
  if length(trim(coalesce(p_display_name, ''))) < 2 then raise exception 'Bitte deinen Namen eingeben.'; end if;
  if u !~ '^[a-z0-9._-]{2,30}$' then raise exception 'Benutzername: nur Buchstaben, Zahlen, Punkt, Strich (2 bis 30 Zeichen)'; end if;
  if not public.valid_email(mail) then raise exception 'Bitte eine gültige E-Mail-Adresse eingeben.'; end if;
  select count(*) into recent from public.families where status = 'unbestaetigt' and created_at > now() - interval '1 hour';
  if recent >= 10 then raise exception 'Gerade werden zu viele Familien angelegt. Bitte später nochmal versuchen.'; end if;
  if exists (select 1 from public.families where lower(contact_email) = mail and status = 'unbestaetigt' and created_at > now() - interval '10 minutes') then
    raise exception 'Für diese E-Mail wurde gerade schon eine Familie angelegt. Bitte in den Posteingang schauen.';
  end if;
  select id into uid from auth.users where lower(email) = mail;
  if uid is not null then
    -- Person hat schon ein Konto (z. B. Helfer in einer anderen Familie): Passwort muss stimmen
    if not public.pw_matches(uid, p_password) then
      raise exception 'Für diese E-Mail gibt es schon ein Butler-Konto. Bitte dessen Passwort eingeben.';
    end if;
  else
    if length(coalesce(p_password, '')) < 8 then raise exception 'Das Passwort braucht mindestens 8 Zeichen'; end if;
    uid := public.create_account(mail, p_password);
  end if;
  code := public.new_family_code();
  insert into public.families(code, name, status, contact_email, confirm_token, confirm_until, created_by)
  values (code, trim(p_family_name), 'unbestaetigt', mail, tok, now() + interval '48 hours', uid)
  returning id into fid;
  perform public.family_seed(fid);
  insert into public.profiles(family_id, user_id, username, display_name, role)
  values (fid, uid, u, trim(p_display_name), 'admin');
  insert into public.mail_outbox(kind, to_email, data)
  values ('bestaetigen', mail, jsonb_build_object('family', trim(p_family_name), 'name', trim(p_display_name), 'token', tok));
  return jsonb_build_object('ok', true);
end $$;

-- Link aus der Bestätigungs-Mail
create or replace function public.confirm_family(p_token text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare f public.families; adm public.profiles; m record; auto boolean; first boolean;
begin
  select * into f from public.families where confirm_token = p_token;
  if f.id is null then raise exception 'Dieser Link ist ungültig oder wurde schon benutzt.'; end if;
  if f.status <> 'unbestaetigt' then
    return jsonb_build_object('status', f.status, 'code', case when f.status = 'aktiv' then f.code end, 'family_name', f.name);
  end if;
  if f.confirm_until < now() then raise exception 'Der Link ist abgelaufen (48 Stunden). Bitte die Familie neu anlegen.'; end if;
  select * into adm from public.profiles where family_id = f.id and role = 'admin' order by created_at limit 1;
  first := not exists (select 1 from public.masters);
  auto := coalesce((select (value #>> '{}')::boolean from public.sys where key = 'auto_approve'), false);
  if first then
    -- Die allererste Familie gehört dem Betreiber: er wird Master-Admin
    insert into public.masters(user_id) values (f.created_by) on conflict do nothing;
  end if;
  update public.families set status = case when first or auto then 'aktiv' else 'wartet' end,
     confirmed_at = now(), decided_at = case when first or auto then now() end
   where id = f.id returning * into f;
  if f.status = 'aktiv' then
    insert into public.mail_outbox(kind, to_email, data)
    values ('freigegeben', f.contact_email, jsonb_build_object('family', f.name, 'name', adm.display_name, 'code', f.code, 'username', adm.username));
  else
    -- Master-Admins: E-Mail und Mitteilung aufs Handy
    for m in select ms.user_id, au.email from public.masters ms join auth.users au on au.id = ms.user_id loop
      insert into public.mail_outbox(kind, to_email, data)
      values ('freigabe_anfrage', m.email, jsonb_build_object('family', f.name, 'name', adm.display_name, 'email', f.contact_email));
      perform public.notify_in(p.family_id, p.id, 'Neue Familie möchte mitmachen', f.name || ' (' || adm.display_name || ')', './#/master')
         from public.profiles p join public.families fa on fa.id = p.family_id and fa.status = 'aktiv'
        where p.user_id = m.user_id and p.active;
    end loop;
  end if;
  return jsonb_build_object('status', f.status, 'code', case when f.status = 'aktiv' then f.code end, 'family_name', f.name);
end $$;

-- ---------- Master-Admin: nur die Liste der Familien, keine Familiendaten ----------
create or replace function public.am_master() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.masters where user_id = public.uid())
$$;

drop function if exists public.master_families();
create or replace function public.master_families()
returns table(id uuid, code text, name text, status text, contact_email text, admin_name text,
              members bigint, created_at timestamptz, decided_at timestamptz, mine boolean)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.am_master() then raise exception 'Nur für den Master-Admin'; end if;
  return query
    select f.id, f.code, f.name, f.status, f.contact_email,
           (select p.display_name from public.profiles p where p.family_id = f.id and p.role = 'admin' order by p.created_at limit 1),
           (select count(*) from public.profiles p where p.family_id = f.id),
           f.created_at, f.decided_at,
           exists (select 1 from public.profiles p where p.family_id = f.id and p.user_id = public.uid())
      from public.families f where f.status <> 'vorlage'
     order by (f.status = 'wartet') desc, f.created_at desc;
end $$;

create or replace function public.master_decide(p_family uuid, p_status text) returns void
language plpgsql security definer set search_path = public as $$
declare f public.families; adm public.profiles;
begin
  if not public.am_master() then raise exception 'Nur für den Master-Admin'; end if;
  if p_status not in ('aktiv','abgelehnt','gesperrt') then raise exception 'Unbekannter Status'; end if;
  select * into f from public.families where id = p_family and status <> 'vorlage' for update;
  if f.id is null then raise exception 'Familie nicht gefunden'; end if;
  if f.status = 'unbestaetigt' then raise exception 'Die E-Mail dieser Familie ist noch nicht bestätigt.'; end if;
  if p_status <> 'aktiv' and exists (select 1 from public.profiles p join public.masters m on m.user_id = p.user_id where p.family_id = f.id) then
    raise exception 'Die eigene Familie kann nicht gesperrt werden.';
  end if;
  update public.families set status = p_status, decided_at = now() where id = f.id;
  select * into adm from public.profiles where family_id = f.id and role = 'admin' order by created_at limit 1;
  if p_status = 'aktiv' and f.status = 'wartet' then
    insert into public.mail_outbox(kind, to_email, data)
    values ('freigegeben', f.contact_email, jsonb_build_object('family', f.name, 'name', adm.display_name, 'code', f.code, 'username', adm.username));
  elsif p_status = 'abgelehnt' and f.status = 'wartet' then
    insert into public.mail_outbox(kind, to_email, data)
    values ('abgelehnt', f.contact_email, jsonb_build_object('family', f.name, 'name', adm.display_name));
  end if;
end $$;

create or replace function public.master_get_auto() returns boolean
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.am_master() then raise exception 'Nur für den Master-Admin'; end if;
  return coalesce((select (value #>> '{}')::boolean from public.sys where key = 'auto_approve'), false);
end $$;

create or replace function public.master_set_auto(p_on boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.am_master() then raise exception 'Nur für den Master-Admin'; end if;
  update public.sys set value = to_jsonb(coalesce(p_on, false)) where key = 'auto_approve';
end $$;

-- Push-Schlüssel (für alle Familien gleich) – nur der Master; alte Geräte-Abos werden ungültig
create or replace function public.master_set_vapid(p_key text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.am_master() then raise exception 'Nur für den Master-Admin'; end if;
  if coalesce(p_key, '') !~ '^[A-Za-z0-9_-]{80,100}$' then raise exception 'Ungültiger Schlüssel'; end if;
  update public.sys set value = to_jsonb(p_key) where key = 'vapid_public_key';
  delete from public.push_subscriptions where true;  -- Supabase verlangt WHERE (safeupdate)
end $$;

-- ---------- Meine Familien (eine Person kann in mehreren Familien helfen) ----------
create or replace function public.my_families()
returns table(id uuid, code text, name text, status text, username text, display_name text, role text)
language sql stable security definer set search_path = public as $$
  select f.id, f.code, f.name, f.status, p.username, p.display_name, p.role
    from public.profiles p join public.families f on f.id = p.family_id
   where p.user_id = public.uid() and f.status <> 'vorlage'
   order by f.name
$$;

-- Familienname und -ID (für Kopfzeile und Einladungen)
create or replace function public.family_info() returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('id', f.id, 'code', f.code, 'name', f.name)
    from public.families f where f.id = public.my_family()
$$;

create or replace function public.vapid_key() returns text
language sql stable security definer set search_path = public as $$
  select coalesce((select value #>> '{}' from public.sys where key = 'vapid_public_key'), '')
$$;

-- ---------- Einladungen (Admin) ----------
create or replace function public.invite_create(p_via text, p_email text, p_display_name text, p_role text,
  p_has_license boolean default false, p_groups bigint[] default '{}') returns jsonb
language plpgsql security definer set search_path = public as $$
declare f public.families; i public.member_invites; mail text := lower(trim(coalesce(p_email, ''))); who text;
begin
  if not public.is_admin() then raise exception 'Nur der Admin darf einladen'; end if;
  select * into f from public.families where id = public.my_family();
  if p_via not in ('mail','qr') then raise exception 'Unbekannte Art'; end if;
  if p_via = 'mail' and not public.valid_email(mail) then raise exception 'Bitte eine gültige E-Mail-Adresse eingeben.'; end if;
  if length(trim(coalesce(p_display_name, ''))) < 2 then raise exception 'Bitte einen Namen eingeben.'; end if;
  if p_role not in ('eltern','helfer','admin') then raise exception 'Unbekannte Rolle'; end if;
  if (select count(*) from public.member_invites where family_id = f.id and created_at > now() - interval '1 day') >= 50 then
    raise exception 'Heute wurden schon sehr viele Einladungen verschickt. Bitte morgen weiter.';
  end if;
  if p_via = 'mail' and exists (select 1 from public.profiles p join auth.users au on au.id = p.user_id
                                  where p.family_id = f.id and lower(au.email) = mail) then
    raise exception 'Diese Person ist schon in der Familie.';
  end if;
  -- alte, offene Einladung an dieselbe Adresse ersetzen
  if p_via = 'mail' then
    update public.member_invites set revoked_at = now()
     where family_id = f.id and lower(email) = mail and used_at is null and revoked_at is null;
  end if;
  insert into public.member_invites(family_id, token, via, email, display_name, role, has_license, groups, created_by)
  values (f.id, public.new_token(), p_via, nullif(mail, ''), trim(p_display_name), p_role, coalesce(p_has_license, false),
          coalesce((select array_agg(g.id) from public.groups g where g.family_id = f.id and g.id = any(p_groups)), '{}'),
          public.me())
  returning * into i;
  who := public.display_name(public.me());
  if p_via = 'mail' then
    insert into public.mail_outbox(kind, to_email, data)
    values ('einladung', mail, jsonb_build_object('family', f.name, 'name', i.display_name, 'from', who, 'token', i.token, 'code', f.code));
  end if;
  return jsonb_build_object('id', i.id, 'token', i.token, 'code', f.code, 'expires_at', i.expires_at);
end $$;

create or replace function public.invite_list()
returns table(id bigint, via text, email text, display_name text, role text, created_at timestamptz,
              expires_at timestamptz, used_at timestamptz, revoked_at timestamptz, status text, used_by uuid)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Nur für den Admin'; end if;
  return query
    select i.id, i.via, i.email, i.display_name, i.role, i.created_at, i.expires_at, i.used_at, i.revoked_at,
           case when i.used_at is not null then 'aktiv' when i.revoked_at is not null then 'zurueckgezogen'
                when i.expires_at < now() then 'abgelaufen' else 'eingeladen' end, i.used_by
      from public.member_invites i
     where i.family_id = public.my_family() and i.created_at > now() - interval '60 days'
     order by i.created_at desc;
end $$;

create or replace function public.invite_revoke(p_id bigint) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Nur für den Admin'; end if;
  update public.member_invites set revoked_at = now()
   where id = p_id and family_id = public.my_family() and used_at is null and revoked_at is null;
end $$;

-- Noch einmal schicken: neuer Link, wieder 48 Stunden
create or replace function public.invite_renew(p_id bigint) returns jsonb
language plpgsql security definer set search_path = public as $$
declare i public.member_invites; f public.families;
begin
  if not public.is_admin() then raise exception 'Nur für den Admin'; end if;
  select * into f from public.families where id = public.my_family();
  update public.member_invites set token = public.new_token(), expires_at = now() + interval '48 hours', revoked_at = null
   where id = p_id and family_id = f.id and used_at is null returning * into i;
  if i.id is null then raise exception 'Einladung nicht gefunden oder schon angenommen.'; end if;
  if i.via = 'mail' then
    insert into public.mail_outbox(kind, to_email, data)
    values ('einladung', i.email, jsonb_build_object('family', f.name, 'name', i.display_name,
            'from', public.display_name(public.me()), 'token', i.token, 'code', f.code));
  end if;
  return jsonb_build_object('id', i.id, 'token', i.token, 'code', f.code, 'expires_at', i.expires_at);
end $$;

-- Einladung ansehen (ohne Anmeldung, mit dem geheimen Link)
create or replace function public.invite_info(p_token text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare i public.member_invites; f public.families;
begin
  select * into i from public.member_invites where token = p_token;
  if i.id is null or i.revoked_at is not null then raise exception 'Diese Einladung gibt es nicht (mehr). Bitte beim Admin eine neue holen.'; end if;
  if i.used_at is not null then raise exception 'Diese Einladung wurde schon angenommen.'; end if;
  if i.expires_at < now() then raise exception 'Diese Einladung ist abgelaufen (48 Stunden). Bitte beim Admin eine neue holen.'; end if;
  select * into f from public.families where id = i.family_id;
  if f.status <> 'aktiv' then raise exception 'Diese Familie ist gerade nicht freigeschaltet.'; end if;
  return jsonb_build_object('family_name', f.name, 'code', f.code, 'display_name', i.display_name,
    'email', i.email, 'via', i.via, 'role', i.role,
    'username', lower(regexp_replace(split_part(i.display_name, ' ', 1), '[^A-Za-z0-9._-]', '', 'g')));
end $$;

-- intern: Einladung einlösen
create or replace function public.invite_use(p_token text, p_user uuid, p_username text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare i public.member_invites; f public.families; pid uuid; u text := lower(trim(coalesce(p_username, '')));
begin
  select * into i from public.member_invites where token = p_token for update;
  if i.id is null or i.revoked_at is not null or i.used_at is not null or i.expires_at < now() then
    raise exception 'Diese Einladung gilt nicht mehr. Bitte beim Admin eine neue holen.';
  end if;
  select * into f from public.families where id = i.family_id;
  if f.status <> 'aktiv' then raise exception 'Diese Familie ist gerade nicht freigeschaltet.'; end if;
  if u !~ '^[a-z0-9._-]{2,30}$' then raise exception 'Benutzername: nur Buchstaben, Zahlen, Punkt, Strich (2 bis 30 Zeichen)'; end if;
  if exists (select 1 from public.profiles where family_id = f.id and username = u) then
    raise exception 'Diesen Benutzernamen gibt es in der Familie schon. Bitte einen anderen wählen.';
  end if;
  if exists (select 1 from public.profiles where family_id = f.id and user_id = p_user) then
    raise exception 'Du bist schon in dieser Familie.';
  end if;
  insert into public.profiles(family_id, user_id, username, display_name, role, has_license)
  values (f.id, p_user, u, i.display_name, i.role, i.has_license) returning id into pid;
  insert into public.profile_groups(family_id, profile_id, group_id)
    select f.id, pid, g.id from public.groups g where g.family_id = f.id and g.id = any(i.groups) on conflict do nothing;
  update public.member_invites set used_at = now(), used_by = pid where id = i.id;
  -- Admins der Familie bekommen Bescheid
  perform public.notify_in(f.id, p.id, i.display_name || ' ist jetzt dabei', 'Die Einladung wurde angenommen.', './#/admin/benutzer')
     from public.profiles p where p.family_id = f.id and p.role = 'admin' and p.active and p.id <> pid;
  return jsonb_build_object('family', f.id, 'code', f.code, 'family_name', f.name, 'username', u);
end $$;

-- Neues Konto über eine Einladung
create or replace function public.invite_join_new(p_token text, p_username text, p_password text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare i public.member_invites; uid uuid; r jsonb; mail text;
begin
  select * into i from public.member_invites where token = p_token;
  if i.id is null then raise exception 'Diese Einladung gilt nicht mehr. Bitte beim Admin eine neue holen.'; end if;
  perform public.check_pw_for(i.family_id, p_password);
  if i.email is not null and exists (select 1 from auth.users where lower(email) = lower(i.email)) then
    raise exception 'Für diese E-Mail gibt es schon ein Butler-Konto. Bitte „Ich habe schon ein Konto“ wählen.';
  end if;
  uid := public.create_account(i.email, p_password);
  r := public.invite_use(p_token, uid, p_username);
  select email into mail from auth.users where id = uid;
  return r || jsonb_build_object('email', mail);
end $$;

-- Mit bestehendem Konto beitreten (angemeldet, z. B. Helfer aus einer anderen Familie)
create or replace function public.invite_join_me(p_token text, p_username text) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  if public.uid() is null then raise exception 'Nicht angemeldet'; end if;
  return public.invite_use(p_token, public.uid(), p_username);
end $$;

-- ---------- Passwort vergessen (auch: Familien-ID vergessen) ----------
create or replace function public.reset_request(p_email text) returns void
language plpgsql security definer set search_path = public as $$
declare mail text := lower(trim(coalesce(p_email, ''))); u uuid; tok text; fams jsonb;
begin
  perform pg_sleep(0.3);
  if not public.valid_email(mail) then raise exception 'Bitte eine gültige E-Mail-Adresse eingeben.'; end if;
  select id into u from auth.users where lower(email) = mail;
  if u is null then return; end if;  -- nichts verraten
  if (select count(*) from public.reset_tokens where user_id = u and created_at > now() - interval '1 hour') >= 3 then return; end if;
  tok := public.new_token();
  insert into public.reset_tokens(token, user_id) values (tok, u);
  select coalesce(jsonb_agg(jsonb_build_object('family', f.name, 'code', f.code, 'username', p.username) order by f.name), '[]')
    into fams from public.profiles p join public.families f on f.id = p.family_id
   where p.user_id = u and f.status = 'aktiv';
  insert into public.mail_outbox(kind, to_email, data) values ('reset', mail, jsonb_build_object('token', tok, 'families', fams));
end $$;

create or replace function public.reset_info(p_token text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare t public.reset_tokens;
begin
  select * into t from public.reset_tokens where token = p_token;
  if t.token is null or t.used_at is not null or t.expires_at < now() then
    raise exception 'Der Link ist abgelaufen oder wurde schon benutzt. Bitte „Passwort vergessen“ nochmal tippen.';
  end if;
  return (select jsonb_build_object('families', coalesce(jsonb_agg(jsonb_build_object('family', f.name, 'code', f.code, 'username', p.username) order by f.name), '[]'))
            from public.profiles p join public.families f on f.id = p.family_id where p.user_id = t.user_id and f.status = 'aktiv');
end $$;

create or replace function public.reset_password(p_token text, p_password text) returns void
language plpgsql security definer set search_path = public, extensions as $$
declare t public.reset_tokens; fid uuid;
begin
  select * into t from public.reset_tokens where token = p_token for update;
  if t.token is null or t.used_at is not null or t.expires_at < now() then
    raise exception 'Der Link ist abgelaufen oder wurde schon benutzt. Bitte „Passwort vergessen“ nochmal tippen.';
  end if;
  -- strengste Regel aller Familien der Person
  for fid in select family_id from public.profiles where user_id = t.user_id loop
    perform public.check_pw_for(fid, p_password);
  end loop;
  if length(coalesce(p_password, '')) < 8 then raise exception 'Das Passwort braucht mindestens 8 Zeichen'; end if;
  update auth.users set encrypted_password = extensions.crypt(p_password, extensions.gen_salt('bf')), updated_at = now()
   where id = t.user_id;
  update public.reset_tokens set used_at = now() where token = p_token;
  delete from public.login_fails lf using public.profiles p, public.families f
   where p.user_id = t.user_id and f.id = p.family_id and lf.family_code = f.code and lf.username = p.username;
end $$;

-- ---------- Benutzer ohne E-Mail (Oma, Opa, Kinder): Admin legt Benutzername + Passwort fest ----------
create or replace function public.admin_create_user(p_username text, p_password text,
  p_display_name text, p_role text, p_has_license boolean default false, p_groups bigint[] default '{}')
returns uuid language plpgsql security definer set search_path = public as $$
declare uid uuid; pid uuid; fid uuid := public.my_family(); u text := lower(trim(coalesce(p_username, '')));
begin
  if not public.is_admin() then raise exception 'Nur der Admin darf Benutzer anlegen'; end if;
  if u !~ '^[a-z0-9._-]{2,30}$' then raise exception 'Benutzername: nur Buchstaben, Zahlen, Punkt, Strich (2 bis 30 Zeichen)'; end if;
  if p_role not in ('eltern','helfer','admin') then raise exception 'Unbekannte Rolle'; end if;
  perform public.check_pw_for(fid, p_password);
  if exists (select 1 from public.profiles where family_id = fid and username = u) then raise exception 'Diesen Benutzernamen gibt es schon'; end if;
  uid := public.create_account(null, p_password);
  insert into public.profiles(family_id, user_id, username, display_name, role, has_license)
  values (fid, uid, u, trim(p_display_name), p_role, coalesce(p_has_license, false)) returning id into pid;
  insert into public.profile_groups(family_id, profile_id, group_id)
    select fid, pid, g.id from public.groups g where g.family_id = fid and g.id = any(p_groups) on conflict do nothing;
  return pid;
end $$;

-- Passwort setzen: nur für Konten ohne eigene E-Mail und nur, wenn die Person in keiner anderen Familie ist
create or replace function public.admin_set_password(p_id uuid, p_password text)
returns void language plpgsql security definer set search_path = public, extensions as $$
declare p public.profiles; fid uuid := public.my_family();
begin
  if not public.is_admin() then raise exception 'Nur der Admin darf Passwörter setzen'; end if;
  select * into p from public.profiles where id = p_id and family_id = fid;
  if p.id is null then raise exception 'Benutzer nicht gefunden'; end if;
  if exists (select 1 from public.profiles where user_id = p.user_id and family_id <> fid) then
    raise exception 'Diese Person ist auch in einer anderen Familie. Sie kann ihr Passwort selbst über „Passwort vergessen“ ändern.';
  end if;
  perform public.check_pw_for(fid, p_password);
  update auth.users set encrypted_password = extensions.crypt(p_password, extensions.gen_salt('bf')), updated_at = now()
   where id = p.user_id;
end $$;

create or replace function public.admin_delete_user(p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare p public.profiles; fid uuid := public.my_family();
begin
  if not public.is_admin() then raise exception 'Nur der Admin darf Benutzer löschen'; end if;
  select * into p from public.profiles where id = p_id and family_id = fid;
  if p.id is null then raise exception 'Benutzer nicht gefunden'; end if;
  if p.id = public.me() then raise exception 'Sie können sich nicht selbst löschen'; end if;
  update public.requests set assignee = null, status = 'offen' where family_id = fid and assignee = p_id and status = 'uebernommen';
  delete from public.requests where family_id = fid and created_by = p_id;
  delete from public.profiles where id = p_id;
  -- Konto nur löschen, wenn die Person in keiner anderen Familie mehr ist
  if not exists (select 1 from public.profiles where user_id = p.user_id)
     and not exists (select 1 from public.masters where user_id = p.user_id) then
    delete from auth.users where id = p.user_id;
  end if;
end $$;

-- ---------- Zeitplan: jede Familie für sich ----------
do $$ begin
  if to_regprocedure('public.butler_tick_fam()') is null then alter function public.butler_tick() rename to butler_tick_fam; end if;
  if to_regprocedure('public.butler_expire_fam()') is null then alter function public.butler_expire() rename to butler_expire_fam; end if;
  if to_regprocedure('public.invite_tick_fam()') is null then alter function public.invite_tick() rename to invite_tick_fam; end if;
end $$;

create or replace function public.for_each_family(p_fn text) returns void
language plpgsql security definer set search_path = public as $$
declare f uuid;
begin
  if p_fn not in ('butler_tick_fam','butler_expire_fam','invite_tick_fam') then raise exception 'unbekannt'; end if;
  for f in select id from public.families where status = 'aktiv' order by created_at loop
    begin
      perform set_config('butler.family', f::text, true);
      execute format('select public.%I()', p_fn);
    exception when others then
      raise warning 'Butler %: Familie % – %', p_fn, f, sqlerrm;
    end;
  end loop;
  perform set_config('butler.family', '', true);
end $$;
create or replace function public.butler_tick() returns void language sql security definer set search_path = public as $$ select public.for_each_family('butler_tick_fam') $$;
create or replace function public.butler_expire() returns void language sql security definer set search_path = public as $$ select public.for_each_family('butler_expire_fam') $$;
create or replace function public.invite_tick() returns void language sql security definer set search_path = public as $$ select public.for_each_family('invite_tick_fam') $$;

-- Aufräumen: alte Einladungen, Fehlversuche, Mails, unbestätigte Familien
create or replace function public.tenant_cleanup() returns void
language plpgsql security definer set search_path = public as $$
declare f public.families;
begin
  delete from public.login_fails where last_at < now() - interval '1 day';
  delete from public.reset_tokens where expires_at < now() - interval '1 day';
  delete from public.mail_outbox where created_at < now() - interval '30 days';
  delete from public.member_invites where used_at is null and expires_at < now() - interval '60 days';
  for f in select * from public.families where status = 'unbestaetigt' and confirm_until < now() - interval '1 day' loop
    delete from public.families where id = f.id;
    delete from auth.users au where au.id = f.created_by
       and not exists (select 1 from public.profiles p where p.user_id = au.id)
       and not exists (select 1 from public.masters m where m.user_id = au.id);
  end loop;
end $$;
select cron.schedule('butler-cleanup', '13 3 * * *', 'select public.tenant_cleanup()');

-- ---------- Push und E-Mail sofort abschicken (pg_net ruft die Edge Functions auf) ----------
create or replace function public.call_function(p_name text, p_body jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare base text := (select value #>> '{}' from public.sys where key = 'functions_url');
begin
  if coalesce(base, '') !~ '^https://' then return; end if;
  begin
    execute 'select net.http_post(url := $1, body := $2, headers := ''{"Content-Type":"application/json"}''::jsonb, timeout_milliseconds := 5000)'
      using base || '/' || p_name, p_body;
  exception when others then raise warning 'Butler: % nicht erreicht: %', p_name, sqlerrm;
  end;
end $$;

create or replace function public.on_notification() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform public.call_function('push', jsonb_build_object('record', jsonb_build_object('id', new.id)));
  return new;
end $$;
drop trigger if exists notifications_push on public.notifications;
create trigger notifications_push after insert on public.notifications for each row execute function public.on_notification();

create or replace function public.on_mail() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform public.call_function('mail', jsonb_build_object('id', new.id));
  return new;
end $$;
drop trigger if exists mail_send on public.mail_outbox;
create trigger mail_send after insert on public.mail_outbox for each row execute function public.on_mail();

-- Für die Push-Funktion: Familie setzen, dann wie bisher
create or replace function public.push_prep_f(p_family uuid, p_ids uuid[], p_title_tpl text, p_body_tpl text)
returns table (pid uuid, badge int, title text, body text)
language plpgsql security definer set search_path = public as $$
begin
  perform set_config('butler.family', p_family::text, true);
  return query select * from public.push_prep(
    array(select id from public.profiles where family_id = p_family and id = any(p_ids)), p_title_tpl, p_body_tpl);
end $$;

-- Push-Funktion: Mitteilung holen und als verschickt markieren (nur einmal, höchstens 10 Minuten alt)
create or replace function public.push_take(p_id bigint) returns public.notifications
language sql security definer set search_path = public as $$
  update public.notifications set pushed_at = now()
   where id = p_id and pushed_at is null and created_at > now() - interval '10 minutes'
  returning *
$$;

-- E-Mail-Funktion: nächste Mail holen und als verschickt markieren (nur einmal)
create or replace function public.mail_take(p_id bigint) returns public.mail_outbox
language sql security definer set search_path = public as $$
  update public.mail_outbox set sent_at = now()
   where id = p_id and sent_at is null and created_at > now() - interval '15 minutes'
  returning *
$$;
create or replace function public.mail_failed(p_id bigint, p_error text) returns void
language sql security definer set search_path = public as $$
  update public.mail_outbox set error = left(p_error, 500) where id = p_id
$$;

-- ---------- Der Familien-Zaun ----------
-- 1) Angemeldete sehen und ändern nur Zeilen ihrer aktuellen Familie (zusätzliche, einschränkende Regel).
-- 2) Alle Butler-Funktionen laufen als Rolle "butler_fn" – für sie gilt derselbe Zaun.
do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'butler_fn') then
    create role butler_fn nologin noinherit nobypassrls;
  end if;
end $$;
grant butler_fn to current_user;
grant usage, create on schema public to butler_fn;
do $$ begin execute 'grant usage on schema extensions to butler_fn'; exception when others then raise notice '%', sqlerrm; end $$;
grant select, insert, update, delete on all tables in schema public to butler_fn;
grant usage, select on all sequences in schema public to butler_fn;
revoke all on public.families, public.sys, public.masters, public.login_fails, public.member_invites,
  public.mail_outbox, public.reset_tokens from butler_fn;

do $$
declare t text;
begin
  for t in select c.relname from pg_class c join pg_attribute a on a.attrelid = c.oid and a.attname = 'family_id'
            where c.relnamespace = 'public'::regnamespace and c.relkind = 'r'
              and c.relname not in ('families','member_invites') loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists "familie" on public.%I', t);
    execute format('create policy "familie" on public.%I as restrictive for all to authenticated using (family_id = (select public.my_family())) with check (family_id = (select public.my_family()))', t);
    execute format('drop policy if exists "zaun" on public.%I', t);
    execute format('create policy "zaun" on public.%I for all to butler_fn using (family_id = (select public.my_family())) with check (family_id = (select public.my_family()))', t);
  end loop;
end $$;

-- Speicher: erster Ordner = Familie
drop policy if exists "butler_familie" on storage.objects;
create policy "butler_familie" on storage.objects as restrictive for all to authenticated
  using (bucket_id <> 'butler' or split_part(name, '/', 1) = (select public.my_family())::text)
  with check (bucket_id <> 'butler' or split_part(name, '/', 1) = (select public.my_family())::text);

-- Besitzer der Funktionen: alles mit Familiendaten läuft hinter dem Zaun.
-- Ausnahmen (prüfen die Familie selbst): Anmelden, Einladungen, Master, Zeitplan, Konten.
do $$
declare r record;
  aussen text[] := array['uid','my_family','me','sname','net_post','new_family_code','norm_code','new_token','valid_email',
    'create_account','pw_matches','check_pw_for','notify_in','family_seed','login_check','register_family','confirm_family',
    'am_master','master_families','master_decide','master_get_auto','master_set_auto','master_set_vapid','my_families','family_info','vapid_key',
    'invite_create','invite_list','invite_revoke','invite_renew','invite_info','invite_use','invite_join_new','invite_join_me',
    'reset_request','reset_info','reset_password','admin_create_user','admin_set_password','admin_delete_user',
    'for_each_family','butler_tick','butler_expire','invite_tick','tenant_cleanup','call_function','on_notification','on_mail',
    'push_prep_f','push_take','mail_take','mail_failed','handle_new_user','login_email'];
begin
  for r in select p.oid::regprocedure as sig, p.proname from pg_proc p
            where p.pronamespace = 'public'::regnamespace and p.prokind = 'f' loop
    if not (r.proname = any(aussen)) then
      execute format('alter function %s owner to butler_fn', r.sig);
    end if;
  end loop;
end $$;

-- ---------- Rechte ----------
revoke execute on all functions in schema public from public, anon;
grant execute on all functions in schema public to authenticated, butler_fn;
-- nur intern
do $$
declare f text;
begin
  foreach f in array array['public.net_post(text,jsonb)','public.create_account(text,text)','public.pw_matches(uuid,text)',
    'public.check_pw_for(uuid,text)','public.notify_in(uuid,uuid,text,text,text)','public.family_seed(uuid)',
    'public.invite_use(text,uuid,text)','public.for_each_family(text)','public.butler_tick()','public.butler_expire()',
    'public.invite_tick()','public.tenant_cleanup()','public.call_function(text,jsonb)','public.on_notification()','public.on_mail()',
    'public.push_prep_f(uuid,uuid[],text,text)','public.push_take(bigint)','public.mail_take(bigint)','public.mail_failed(bigint,text)',
    'public.butler_tick_fam()','public.butler_expire_fam()','public.invite_tick_fam()','public.handle_new_user()',
    'public.notify(uuid,text,text,text,boolean,uuid)','public.notify_request(public.requests,text,text,uuid)',
    'public.push_prep(uuid[],text,text)','public.photo_points(uuid)','public.invite_nudge(public.invitations,boolean)'] loop
    if to_regprocedure(f) is not null then execute format('revoke execute on function %s from authenticated', f); end if;
  end loop;
end $$;
grant execute on function public.notify(uuid,text,text,text,boolean,uuid) to butler_fn;
-- ohne Anmeldung erlaubt
grant execute on function public.login_check(text,text,text), public.register_family(text,text,text,text,text),
  public.confirm_family(text), public.invite_info(text), public.invite_join_new(text,text,text),
  public.reset_request(text), public.reset_info(text), public.reset_password(text,text),
  public.uid(), public.my_family(), public.me(), public.sname(text), public.norm_code(text), public.valid_email(text) to anon;
-- Push- und E-Mail-Funktion (Server)
grant execute on function public.push_prep_f(uuid,uuid[],text,text), public.push_take(bigint), public.mail_take(bigint), public.mail_failed(bigint,text),
  public.my_family(), public.me(), public.uid() to service_role;

-- Adresse der Edge Functions dieses Projekts (Push und E-Mail)
update public.sys set value = '"https://lenobyubwpsdqxuylclb.supabase.co/functions/v1"' where key = 'functions_url';

-- Rechte für ältere Tabellen (früher über Supabase-Standardrechte, neue Projekte vergeben sie nicht mehr)
grant select, insert, update, delete on public.senior_names, public.invitations, public.invitation_replies,
  public.request_reads, public.stories to authenticated;
grant usage, select on all sequences in schema public to authenticated;
revoke all on public.senior_names, public.invitations, public.invitation_replies,
  public.request_reads, public.stories from anon;

-- Push-Funktion (Server-Schlüssel) braucht Leserechte
grant select on public.profiles, public.settings to service_role;
grant select, delete on public.push_subscriptions to service_role;

-- Fertig
select set_config('butler.family', '', false);
select 'Butler (mehrere Familien): Datenbank ist bereit' as ergebnis;
-- =====================================================================
-- Butler (mehrere Familien) – Version 1.1
-- Kann auf eine bestehende Datenbank (Version 1.0) eingespielt werden
-- und ist auch Teil von einrichtung.sql. Mehrfach ausführbar.
-- =====================================================================

-- ---------- 1. Dateipfade mit Familien-Ordner prüfen ----------
-- Die App legt Dateien unter "<familie>/voice/…", "<familie>/fotos/…" usw. ab.
create or replace function public.fpath_ok(p text, k text) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(p ~ ('^' || public.my_family()::text || '/' || k || '/[A-Za-z0-9._/-]+$') and position('..' in p) = 0, false)
$$;

do $$
declare r record;
begin
  for r in select c.conrelid::regclass as t, c.conname from pg_constraint c
            where c.contype = 'c' and c.conrelid in ('public.comments'::regclass, 'public.stories'::regclass)
              and (pg_get_constraintdef(c.oid) like '%^voice/%' or pg_get_constraintdef(c.oid) like '%^story/%') loop
    execute format('alter table %s drop constraint %I', r.t, r.conname);
  end loop;
end $$;
alter table public.comments drop constraint if exists comments_audio_fam;
alter table public.comments add constraint comments_audio_fam
  check (audio_path is null or audio_path ~ ('^' || family_id::text || '/voice/[A-Za-z0-9._/-]+$')) not valid;
alter table public.stories drop constraint if exists stories_audio_fam;
alter table public.stories add constraint stories_audio_fam
  check (audio_path is null or audio_path ~ ('^' || family_id::text || '/voice/[A-Za-z0-9._/-]+$')) not valid;
alter table public.stories drop constraint if exists stories_photo_fam;
alter table public.stories add constraint stories_photo_fam
  check (photo_path is null or photo_path ~ ('^' || family_id::text || '/story/[A-Za-z0-9._/-]+$')) not valid;

create or replace function public.create_request(p_type text, p_title text, p_note text,
  p_due_kind text, p_due_date date default null, p_depart_at timestamptz default null,
  p_store text default null, p_target_group bigint default null, p_target_person uuid default null,
  p_for uuid default null, p_audio text default null)
returns public.requests language plpgsql security definer set search_path = public as $$
declare r public.requests; t public.tiles; owner uuid; who text; me_name text;
begin
  if public.my_role() is null then raise exception 'Nicht angemeldet'; end if;
  select * into t from public.tiles where key = p_type;
  if t.key is null or t.kind <> 'anfrage' then raise exception 'Diese Kachel gibt es nicht'; end if;
  owner := public.me();
  if p_for is not null and p_for <> public.me() then
    if public.is_eltern() then
      if not public.is_parent_id(p_for) then raise exception 'Person nicht gefunden'; end if;
    elsif not public.is_parent_id(p_for) then raise exception 'Aufträge kann man nur für Oma oder Opa eintragen';
    end if;
    owner := p_for;
  end if;
  if p_audio is not null and not public.fpath_ok(p_audio, 'voice') then raise exception 'Ungültige Sprachdatei'; end if;
  insert into public.requests(type, title, note, due_kind, due_date, depart_at, store,
    needs_license, points, sent_at, created_by, entered_by, target_group, target_person, audio_path)
  values (p_type, p_title, coalesce(p_note,''), coalesce(p_due_kind,'woche'), p_due_date,
    p_depart_at, p_store, t.needs_license, t.points, now(), owner,
    case when owner <> public.me() then public.me() end, p_target_group, p_target_person, p_audio)
  returning * into r;
  who := public.display_name(owner);
  me_name := public.display_name(public.me());
  perform public.notify_request(r, who || ' braucht Hilfe', r.title, public.me());
  if owner <> public.me() and not public.is_eltern() then
    perform public.notify(owner, me_name || ' hat etwas für Sie eingetragen', r.title, './#/aufgabe/' || r.id);
  end if;
  return r;
end $$;

create or replace function public.add_photo(p_path text, p_caption text default '') returns public.photos
language plpgsql security definer set search_path = public as $$
declare ph public.photos; who text; pid uuid; must_ok boolean;
begin
  if public.my_role() is null then raise exception 'Nicht angemeldet'; end if;
  if not public.fpath_ok(p_path, 'fotos') then raise exception 'Ungültige Fotodatei'; end if;
  must_ok := coalesce((public.uopt(public.me(), 'fotofreigabe') #>> '{}')::boolean, false)
             and not public.is_admin() and not public.is_eltern();
  insert into public.photos(path, caption, created_by, approved) values (p_path, left(coalesce(p_caption, ''), 200), public.me(), not must_ok)
  returning * into ph;
  who := public.display_name(public.me());
  if must_ok then
    -- erst nach Freigabe sichtbar: Bescheid an alle, die freigeben dürfen
    for pid in select id from public.profiles where active and id <> public.me() and public.can_approve_photos(id) loop
      perform public.notify(pid, '📷 Neues Foto wartet auf Freigabe', who || ': ' || coalesce(nullif(p_caption, ''), 'Bitte auf der Fotowand freigeben oder löschen.'), './#/fotos');
    end loop;
    return ph;
  end if;
  perform public.photo_points(public.me());
  for pid in select id from public.profiles where active and role = 'eltern' and id <> public.me() loop
    perform public.notify(pid, '📷 Neues Foto von ' || who, coalesce(nullif(p_caption, ''), 'Schauen Sie mal auf die Fotowand.'), './#/fotos');
  end loop;
  return ph;
end $$;

create or replace function public.set_receipt(p_id bigint, p_path text) returns public.requests
language plpgsql security definer set search_path = public as $$
declare r public.requests;
begin
  select * into r from public.requests where id = p_id for update;
  if r.id is null then raise exception 'Nicht gefunden'; end if;
  if not (r.assignee = public.me() or public.is_admin()) then raise exception 'Den Kassenbon kann nur der Helfer hochladen'; end if;
  if p_path is not null and not public.fpath_ok(p_path, 'bon') then raise exception 'Ungültige Bilddatei'; end if;
  update public.requests set receipt_path = p_path where id = p_id returning * into r;
  return r;
end $$;

create or replace function public.answer_story(p_id bigint, p_text text default '', p_audio text default null, p_photo text default null)
returns public.stories language plpgsql security definer set search_path = public as $$
declare s public.stories;
begin
  select * into s from public.stories where id = p_id for update;
  if s.id is null then raise exception 'Nicht gefunden'; end if;
  if not (s.person = public.me() or public.is_eltern() or public.is_admin()) then raise exception 'Antworten können nur Oma und Opa'; end if;
  if p_audio is not null and not public.fpath_ok(p_audio, 'voice') then raise exception 'Ungültige Sprachdatei'; end if;
  if p_photo is not null and not public.fpath_ok(p_photo, 'story') then raise exception 'Ungültige Fotodatei'; end if;
  if coalesce(trim(p_text), '') = '' and p_audio is null and p_photo is null then raise exception 'Bitte etwas erzählen, aufnehmen oder ein Foto wählen'; end if;
  update public.stories set answer = left(coalesce(trim(p_text), ''), 5000), audio_path = p_audio, photo_path = p_photo,
         answered_at = now(), person = case when public.is_eltern() then public.me() else person end
   where id = p_id returning * into s;
  if s.asked_by <> public.me() then
    perform public.notify(s.asked_by, '📖 ' || public.display_name(public.me()) || ' hat geantwortet', left(s.question, 120), './#/fotos');
  end if;
  return s;
end $$;

create or replace function public.record_story(p_person uuid, p_question text, p_text text default '',
                                               p_audio text default null, p_photo text default null)
returns public.stories language plpgsql security definer set search_path = public as $$
declare s public.stories;
begin
  if public.my_role() is null then raise exception 'Bitte anmelden'; end if;
  if not exists (select 1 from public.profiles where id = p_person and role = 'eltern') then raise exception 'Bitte Oma oder Opa auswählen'; end if;
  if length(coalesce(trim(p_question), '')) < 3 then raise exception 'Bitte die Frage angeben'; end if;
  if p_audio is not null and not public.fpath_ok(p_audio, 'voice') then raise exception 'Ungültige Sprachdatei'; end if;
  if p_photo is not null and not public.fpath_ok(p_photo, 'story') then raise exception 'Ungültige Fotodatei'; end if;
  if coalesce(trim(p_text), '') = '' and p_audio is null and p_photo is null then raise exception 'Bitte etwas aufnehmen, schreiben oder ein Foto wählen'; end if;
  insert into public.stories(question, person, asked_by, answer, audio_path, photo_path, answered_at)
  values (left(trim(p_question), 300), p_person, public.me(), left(coalesce(trim(p_text), ''), 5000), p_audio, p_photo, now())
  returning * into s;
  return s;
end $$;

-- ---------- 2. Partner (Vertriebswege), Aussehen, Rechtstexte ----------
create table if not exists public.partners (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique check (slug ~ '^[a-z0-9-]{2,30}$'),   -- Unterordner, z. B. tttsystems.github.io/butler/genossenschaft
  name text not null check (length(name) between 2 and 60),
  status text not null default 'aktiv' check (status in ('aktiv','gesperrt')),
  folder boolean not null default false,                             -- eigener Unterordner ist eingerichtet (für Links in E-Mails)
  auto_approve boolean not null default false,
  design jsonb not null default '{}'::jsonb,
  legal_active boolean not null default false,                       -- Datenschutz/Nutzungsbedingungen abfragen
  health_consent boolean not null default true,                      -- Einwilligung Gesundheitsdaten abfragen
  created_at timestamptz not null default now()
);
-- "Privat": alle Familien, die direkt über die Hauptadresse kommen (verwaltet vom Master-Admin)
insert into public.partners(id, slug, name) values ('00000000-0000-0000-0000-0000000000a1', 'privat', 'Privat')
on conflict (id) do nothing;

create table if not exists public.partner_admins (
  partner_id uuid not null references public.partners(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (partner_id, user_id)
);

alter table public.families add column if not exists partner_id uuid references public.partners(id);
update public.families set partner_id = '00000000-0000-0000-0000-0000000000a1' where partner_id is null;
alter table public.families alter column partner_id set default '00000000-0000-0000-0000-0000000000a1';
alter table public.families alter column partner_id set not null;
alter table public.families add column if not exists design jsonb not null default '{}'::jsonb;

create table if not exists public.legal_docs (
  id bigint generated always as identity primary key,
  partner_id uuid not null references public.partners(id) on delete cascade,
  kind text not null check (kind in ('datenschutz','nutzung')),
  version int not null,
  body text not null check (length(body) between 20 and 200000),
  created_at timestamptz not null default now(),
  created_by uuid references auth.users(id) on delete set null,
  unique (partner_id, kind, version)
);
create table if not exists public.legal_consents (
  user_id uuid not null references auth.users(id) on delete cascade,
  doc_id bigint not null references public.legal_docs(id) on delete cascade,
  family_id uuid references public.families(id) on delete set null,
  accepted_at timestamptz not null default now(),
  primary key (user_id, doc_id)
);
create table if not exists public.health_consents (
  profile_id uuid primary key references public.profiles(id) on delete cascade,
  family_id uuid not null references public.families(id) on delete cascade,
  given boolean not null,
  decided_at timestamptz not null default now()
);
alter table public.partners enable row level security;
alter table public.partner_admins enable row level security;
alter table public.legal_docs enable row level security;
alter table public.legal_consents enable row level security;
alter table public.health_consents enable row level security;
revoke all on public.partners, public.partner_admins, public.legal_docs, public.legal_consents, public.health_consents
  from public, anon, authenticated;
do $$ begin
  execute 'revoke all on public.partners, public.partner_admins, public.legal_docs, public.legal_consents, public.health_consents from butler_fn';
exception when others then null; end $$;

-- Aussehen prüfen: nur bekannte Felder, Farben als #RRGGBB, Bilder nur PNG/JPEG/WebP (kein SVG)
create or replace function public.design_clean(j jsonb) returns jsonb
language plpgsql immutable as $$
declare r jsonb := '{}'::jsonb; k text; v text;
begin
  if j is null or jsonb_typeof(j) <> 'object' then return r; end if;
  foreach k in array array['app_name','start_text'] loop
    v := trim(coalesce(j ->> k, ''));
    if v <> '' then r := r || jsonb_build_object(k, left(v, case when k = 'app_name' then 30 else 80 end)); end if;
  end loop;
  foreach k in array array['brand','accent','bg'] loop
    v := coalesce(j ->> k, '');
    if v ~ '^#[0-9A-Fa-f]{6}$' then r := r || jsonb_build_object(k, lower(v)); end if;
  end loop;
  if j ->> 'font' in ('standard','rund') then r := r || jsonb_build_object('font', j ->> 'font'); end if;
  if j ->> 'shape' in ('rund','eckig') then r := r || jsonb_build_object('shape', j ->> 'shape'); end if;
  foreach k in array array['logo','figure','start_img'] loop
    v := coalesce(j ->> k, '');
    if v <> '' then
      if v !~ '^data:image/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$' then raise exception 'Bilder bitte als PNG, JPG oder WebP'; end if;
      if length(v) > 600000 then raise exception 'Ein Bild ist zu groß (höchstens etwa 400 KB)'; end if;
      r := r || jsonb_build_object(k, v);
    end if;
  end loop;
  return r;
end $$;

create or replace function public.am_partner_of(p uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select public.am_master() or exists (select 1 from public.partner_admins pa join public.partners pt on pt.id = pa.partner_id
                                         where pa.user_id = public.uid() and pt.id = p and pt.status = 'aktiv')
$$;

-- Aussehen einer Familie: Vorlage des Partners, darüber die Anpassungen der Familie
create or replace function public.family_design(p_family uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(pt.design, '{}'::jsonb) || coalesce(f.design, '{}'::jsonb)
    from public.families f join public.partners pt on pt.id = f.partner_id where f.id = p_family
$$;

-- Familienname, ID, Aussehen, Vertriebsweg (für Kopfzeile und Einladungen)
create or replace function public.family_info() returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('id', f.id, 'code', f.code, 'name', f.name, 'design', public.family_design(f.id),
                            'channel', case when pt.folder and pt.slug <> 'privat' then pt.slug end, 'partner', pt.name)
    from public.families f join public.partners pt on pt.id = f.partner_id where f.id = public.my_family()
$$;

-- Öffentlich (ohne Anmeldung): Anmeldeseite eines Unterordners
create or replace function public.channel_info(p_slug text) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('slug', pt.slug, 'name', pt.name, 'design', pt.design, 'legal', pt.legal_active,
    'docs', (select coalesce(jsonb_object_agg(d.kind, jsonb_build_object('version', d.version, 'date', d.created_at, 'body', d.body)), '{}'::jsonb)
               from (select distinct on (kind) * from public.legal_docs where partner_id = pt.id order by kind, version desc) d
              where pt.legal_active))
    from public.partners pt where pt.slug = lower(coalesce(p_slug, '')) and pt.status = 'aktiv'
$$;

-- E-Mails im Aussehen des Partners (Name, Farbe, Adresse des Unterordners)
create or replace function public.mail_brand() returns trigger
language plpgsql security definer set search_path = public as $$
declare f public.families; pt public.partners; d jsonb;
begin
  if new.data ? 'fid' then select * into f from public.families where id = (new.data ->> 'fid')::uuid;
  elsif new.data ? 'code' then select * into f from public.families where code = new.data ->> 'code';
  end if;
  if new.data ? 'pid' then select * into pt from public.partners where id = (new.data ->> 'pid')::uuid;
  elsif f.id is not null then select * into pt from public.partners where id = f.partner_id;
  end if;
  if pt.id is null then return new; end if;
  d := coalesce(pt.design, '{}'::jsonb) || coalesce(f.design, '{}'::jsonb);
  new.data := new.data || jsonb_build_object('app', coalesce(d ->> 'app_name', 'Butler'), 'color', coalesce(d ->> 'brand', '#0b3b6f'),
                                             'base', case when pt.folder and pt.slug <> 'privat' then pt.slug end);
  return new;
end $$;
drop trigger if exists mail_brand on public.mail_outbox;
create trigger mail_brand before insert on public.mail_outbox for each row execute function public.mail_brand();

-- ---------- Neue Familie: über die Hauptadresse ("privat") oder einen Unterordner (Partner) ----------
drop function if exists public.register_family(text, text, text, text, text);
create or replace function public.register_family(p_family_name text, p_display_name text, p_username text,
  p_email text, p_password text, p_channel text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid; fid uuid; mail text := lower(trim(coalesce(p_email, ''))); tok text := public.new_token();
  u text := lower(trim(coalesce(p_username, ''))); code text; recent int; pt public.partners;
begin
  select * into pt from public.partners where slug = lower(coalesce(nullif(trim(p_channel), ''), 'privat'));
  if pt.id is null or pt.status <> 'aktiv' then raise exception 'Über diese Seite können gerade keine Familien angelegt werden.'; end if;
  if length(trim(coalesce(p_family_name, ''))) < 2 then raise exception 'Bitte einen Familiennamen eingeben.'; end if;
  if length(trim(coalesce(p_display_name, ''))) < 2 then raise exception 'Bitte deinen Namen eingeben.'; end if;
  if u !~ '^[a-z0-9._-]{2,30}$' then raise exception 'Benutzername: nur Buchstaben, Zahlen, Punkt, Strich (2 bis 30 Zeichen)'; end if;
  if not public.valid_email(mail) then raise exception 'Bitte eine gültige E-Mail-Adresse eingeben.'; end if;
  select count(*) into recent from public.families where status = 'unbestaetigt' and created_at > now() - interval '1 hour';
  if recent >= 10 then raise exception 'Gerade werden zu viele Familien angelegt. Bitte später nochmal versuchen.'; end if;
  if exists (select 1 from public.families where lower(contact_email) = mail and status = 'unbestaetigt' and created_at > now() - interval '10 minutes') then
    raise exception 'Für diese E-Mail wurde gerade schon eine Familie angelegt. Bitte in den Posteingang schauen.';
  end if;
  select id into uid from auth.users where lower(email) = mail;
  if uid is not null then
    if not public.pw_matches(uid, p_password) then
      raise exception 'Für diese E-Mail gibt es schon ein Butler-Konto. Bitte dessen Passwort eingeben.';
    end if;
  else
    if length(coalesce(p_password, '')) < 8 then raise exception 'Das Passwort braucht mindestens 8 Zeichen'; end if;
    uid := public.create_account(mail, p_password);
  end if;
  code := public.new_family_code();
  insert into public.families(code, name, status, contact_email, confirm_token, confirm_until, created_by, partner_id)
  values (code, trim(p_family_name), 'unbestaetigt', mail, tok, now() + interval '48 hours', uid, pt.id)
  returning id into fid;
  perform public.family_seed(fid);
  insert into public.profiles(family_id, user_id, username, display_name, role)
  values (fid, uid, u, trim(p_display_name), 'admin');
  insert into public.mail_outbox(kind, to_email, data)
  values ('bestaetigen', mail, jsonb_build_object('family', trim(p_family_name), 'name', trim(p_display_name), 'token', tok, 'fid', fid));
  return jsonb_build_object('ok', true);
end $$;

-- Link aus der Bestätigungs-Mail: Partner-Familien gibt der Partner frei, private der Master-Admin
create or replace function public.confirm_family(p_token text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare f public.families; pt public.partners; adm public.profiles; m record; auto boolean; first boolean; area text;
begin
  select * into f from public.families where confirm_token = p_token;
  if f.id is null then raise exception 'Dieser Link ist ungültig oder wurde schon benutzt.'; end if;
  if f.status <> 'unbestaetigt' then
    return jsonb_build_object('status', f.status, 'code', case when f.status = 'aktiv' then f.code end, 'family_name', f.name);
  end if;
  if f.confirm_until < now() then raise exception 'Der Link ist abgelaufen (48 Stunden). Bitte die Familie neu anlegen.'; end if;
  select * into pt from public.partners where id = f.partner_id;
  select * into adm from public.profiles where family_id = f.id and role = 'admin' order by created_at limit 1;
  first := not exists (select 1 from public.masters);
  if pt.slug = 'privat' then
    auto := coalesce((select (value #>> '{}')::boolean from public.sys where key = 'auto_approve'), false);
  else
    auto := pt.auto_approve;
  end if;
  if first then
    insert into public.masters(user_id) values (f.created_by) on conflict do nothing;
  end if;
  update public.families set status = case when first or auto then 'aktiv' else 'wartet' end,
     confirmed_at = now(), decided_at = case when first or auto then now() end
   where id = f.id returning * into f;
  if f.status = 'aktiv' then
    insert into public.mail_outbox(kind, to_email, data)
    values ('freigegeben', f.contact_email, jsonb_build_object('family', f.name, 'name', adm.display_name, 'code', f.code, 'username', adm.username));
  else
    area := case when pt.slug = 'privat' then 'master' else 'partner/' || pt.slug end;
    for m in select x.user_id, au.email from (
               select ms.user_id from public.masters ms where pt.slug = 'privat'
               union select pa.user_id from public.partner_admins pa where pa.partner_id = pt.id and pt.slug <> 'privat') x
               join auth.users au on au.id = x.user_id loop
      insert into public.mail_outbox(kind, to_email, data)
      values ('freigabe_anfrage', m.email, jsonb_build_object('family', f.name, 'name', adm.display_name, 'email', f.contact_email, 'area', area, 'pid', pt.id));
      perform public.notify_in(p.family_id, p.id, 'Neue Familie möchte mitmachen', f.name || ' (' || adm.display_name || ')', './#/' || area)
         from public.profiles p join public.families fa on fa.id = p.family_id and fa.status = 'aktiv'
        where p.user_id = m.user_id and p.active;
    end loop;
  end if;
  return jsonb_build_object('status', f.status, 'code', case when f.status = 'aktiv' then f.code end, 'family_name', f.name);
end $$;

-- Freigeben/Ablehnen/Sperren (intern; Rechte prüfen master_decide bzw. partner_decide)
create or replace function public.family_decide(p_family uuid, p_status text) returns void
language plpgsql security definer set search_path = public as $$
declare f public.families; adm public.profiles;
begin
  if p_status not in ('aktiv','abgelehnt','gesperrt') then raise exception 'Unbekannter Status'; end if;
  select * into f from public.families where id = p_family and status <> 'vorlage' for update;
  if f.id is null then raise exception 'Familie nicht gefunden'; end if;
  if f.status = 'unbestaetigt' then raise exception 'Die E-Mail dieser Familie ist noch nicht bestätigt.'; end if;
  if p_status <> 'aktiv' and exists (select 1 from public.profiles p where p.family_id = f.id
       and (p.user_id = public.uid() or p.user_id in (select user_id from public.masters))) then
    raise exception 'Die eigene Familie kann nicht gesperrt werden.';
  end if;
  update public.families set status = p_status, decided_at = now() where id = f.id;
  select * into adm from public.profiles where family_id = f.id and role = 'admin' order by created_at limit 1;
  if p_status = 'aktiv' and f.status = 'wartet' then
    insert into public.mail_outbox(kind, to_email, data)
    values ('freigegeben', f.contact_email, jsonb_build_object('family', f.name, 'name', adm.display_name, 'code', f.code, 'username', adm.username));
  elsif p_status = 'abgelehnt' and f.status = 'wartet' then
    insert into public.mail_outbox(kind, to_email, data)
    values ('abgelehnt', f.contact_email, jsonb_build_object('family', f.name, 'name', adm.display_name, 'fid', f.id));
  end if;
end $$;

create or replace function public.master_decide(p_family uuid, p_status text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.am_master() then raise exception 'Nur für den Master-Admin'; end if;
  perform public.family_decide(p_family, p_status);
end $$;

drop function if exists public.master_families();
create or replace function public.master_families()
returns table(id uuid, code text, name text, status text, contact_email text, admin_name text,
              members bigint, created_at timestamptz, decided_at timestamptz, mine boolean, partner_id uuid, partner_name text, design jsonb)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.am_master() then raise exception 'Nur für den Master-Admin'; end if;
  return query
    select f.id, f.code, f.name, f.status, f.contact_email,
           (select p.display_name from public.profiles p where p.family_id = f.id and p.role = 'admin' order by p.created_at limit 1),
           (select count(*) from public.profiles p where p.family_id = f.id),
           f.created_at, f.decided_at,
           exists (select 1 from public.profiles p where p.family_id = f.id and p.user_id = public.uid()),
           f.partner_id, pt.name, f.design
      from public.families f join public.partners pt on pt.id = f.partner_id where f.status <> 'vorlage'
     order by (f.status = 'wartet') desc, f.created_at desc;
end $$;

-- ---------- Partner-Bereich ----------
-- Für welche Partner darf ich freigeben? (Master: alle)
create or replace function public.my_partners()
returns table(id uuid, slug text, name text, status text, waiting bigint)
language sql stable security definer set search_path = public as $$
  select pt.id, pt.slug, pt.name, pt.status,
         (select count(*) from public.families f where f.partner_id = pt.id and f.status = 'wartet')
    from public.partners pt
   where pt.status = 'aktiv' and (public.am_master()
      or exists (select 1 from public.partner_admins pa where pa.partner_id = pt.id and pa.user_id = public.uid()))
   order by pt.slug = 'privat', pt.name
$$;

create or replace function public.partner_info(p_partner uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare pt public.partners;
begin
  if not public.am_partner_of(p_partner) then raise exception 'Kein Zugriff auf diesen Partner'; end if;
  select * into pt from public.partners where id = p_partner;
  return jsonb_build_object('id', pt.id, 'slug', pt.slug, 'name', pt.name, 'status', pt.status, 'folder', pt.folder,
    'auto_approve', case when pt.slug = 'privat' then coalesce((select (value #>> '{}')::boolean from public.sys where key = 'auto_approve'), false) else pt.auto_approve end,
    'design', pt.design, 'legal_active', pt.legal_active, 'health_consent', pt.health_consent,
    'docs', (select coalesce(jsonb_object_agg(d.kind, jsonb_build_object('version', d.version, 'date', d.created_at, 'body', d.body)), '{}'::jsonb)
               from (select distinct on (kind) * from public.legal_docs where partner_id = pt.id order by kind, version desc) d),
    'consents', (select count(distinct c.user_id) from public.legal_consents c join public.legal_docs d on d.id = c.doc_id where d.partner_id = pt.id));
end $$;

create or replace function public.partner_families(p_partner uuid)
returns table(id uuid, code text, name text, status text, contact_email text, admin_name text,
              members bigint, created_at timestamptz, decided_at timestamptz, mine boolean, design jsonb)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.am_partner_of(p_partner) then raise exception 'Kein Zugriff auf diesen Partner'; end if;
  return query
    select f.id, f.code, f.name, f.status, f.contact_email,
           (select p.display_name from public.profiles p where p.family_id = f.id and p.role = 'admin' order by p.created_at limit 1),
           (select count(*) from public.profiles p where p.family_id = f.id),
           f.created_at, f.decided_at,
           exists (select 1 from public.profiles p where p.family_id = f.id and p.user_id = public.uid()), f.design
      from public.families f where f.partner_id = p_partner and f.status <> 'vorlage'
     order by (f.status = 'wartet') desc, f.created_at desc;
end $$;

create or replace function public.partner_decide(p_family uuid, p_status text, p_design jsonb default null) returns void
language plpgsql security definer set search_path = public as $$
declare pid uuid;
begin
  select partner_id into pid from public.families where id = p_family;
  if pid is null or not public.am_partner_of(pid) then raise exception 'Kein Zugriff auf diese Familie'; end if;
  if p_design is not null then update public.families set design = public.design_clean(p_design) where id = p_family; end if;
  perform public.family_decide(p_family, p_status);
end $$;

-- Aussehen einer einzelnen Familie (Abweichungen von der Vorlage des Partners)
create or replace function public.partner_family_design(p_family uuid, p_design jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare pid uuid;
begin
  select partner_id into pid from public.families where id = p_family;
  if pid is null or not public.am_partner_of(pid) then raise exception 'Kein Zugriff auf diese Familie'; end if;
  update public.families set design = public.design_clean(p_design) where id = p_family;
end $$;

create or replace function public.partner_update(p_partner uuid, p jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare pt public.partners;
begin
  if not public.am_partner_of(p_partner) then raise exception 'Kein Zugriff auf diesen Partner'; end if;
  select * into pt from public.partners where id = p_partner for update;
  if p ? 'design' then update public.partners set design = public.design_clean(p -> 'design') where id = pt.id; end if;
  if p ? 'legal_active' then
    if (p ->> 'legal_active')::boolean and not exists (select 1 from public.legal_docs where partner_id = pt.id) then
      raise exception 'Bitte zuerst mindestens einen Text (Datenschutz oder Nutzungsbedingungen) speichern.';
    end if;
    update public.partners set legal_active = (p ->> 'legal_active')::boolean where id = pt.id;
  end if;
  if p ? 'health_consent' then update public.partners set health_consent = (p ->> 'health_consent')::boolean where id = pt.id; end if;
  if p ? 'auto_approve' then
    if pt.slug = 'privat' then
      if not public.am_master() then raise exception 'Nur für den Master-Admin'; end if;
      update public.sys set value = to_jsonb((p ->> 'auto_approve')::boolean) where key = 'auto_approve';
    else
      update public.partners set auto_approve = (p ->> 'auto_approve')::boolean where id = pt.id;
    end if;
  end if;
end $$;

-- Neue Fassung von Datenschutz oder Nutzungsbedingungen: alle müssen beim nächsten Öffnen neu zustimmen
create or replace function public.partner_legal_save(p_partner uuid, p_kind text, p_body text) returns int
language plpgsql security definer set search_path = public as $$
declare v int; cur text;
begin
  if not public.am_partner_of(p_partner) then raise exception 'Kein Zugriff auf diesen Partner'; end if;
  if p_kind not in ('datenschutz','nutzung') then raise exception 'Unbekannter Text'; end if;
  if length(trim(coalesce(p_body, ''))) < 20 then raise exception 'Der Text ist zu kurz.'; end if;
  select version, body into v, cur from public.legal_docs where partner_id = p_partner and kind = p_kind order by version desc limit 1;
  if cur is not distinct from trim(p_body) then return v; end if;
  v := coalesce(v, 0) + 1;
  insert into public.legal_docs(partner_id, kind, version, body, created_by) values (p_partner, p_kind, v, trim(p_body), public.uid());
  return v;
end $$;

-- ---------- Master: Partner verwalten ----------
create or replace function public.master_partners()
returns table(id uuid, slug text, name text, status text, folder boolean, families bigint, waiting bigint, admins text[])
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.am_master() then raise exception 'Nur für den Master-Admin'; end if;
  return query
    select pt.id, pt.slug, pt.name, pt.status, pt.folder,
           (select count(*) from public.families f where f.partner_id = pt.id and f.status <> 'vorlage'),
           (select count(*) from public.families f where f.partner_id = pt.id and f.status = 'wartet'),
           coalesce((select array_agg(au.email::text order by au.email) from public.partner_admins pa join auth.users au on au.id = pa.user_id
                      where pa.partner_id = pt.id), '{}')
      from public.partners pt order by pt.slug = 'privat' desc, pt.name;
end $$;

create or replace function public.master_partner_save(p_id uuid, p_slug text, p_name text, p_folder boolean default false) returns uuid
language plpgsql security definer set search_path = public as $$
declare r uuid; s text := lower(trim(coalesce(p_slug, '')));
begin
  if not public.am_master() then raise exception 'Nur für den Master-Admin'; end if;
  if length(trim(coalesce(p_name, ''))) < 2 then raise exception 'Bitte einen Namen eingeben.'; end if;
  if s !~ '^[a-z0-9-]{2,30}$' then raise exception 'Kurzname (Unterordner): nur Kleinbuchstaben, Zahlen und Strich, 2 bis 30 Zeichen'; end if;
  if s in ('privat','demo','vendor','img','master','partner','app') and (p_id is null or s <> (select slug from public.partners where id = p_id)) then
    raise exception 'Dieser Kurzname ist reserviert.';
  end if;
  if p_id is null then
    insert into public.partners(slug, name, folder) values (s, trim(p_name), coalesce(p_folder, false)) returning id into r;
  else
    update public.partners set slug = case when slug = 'privat' then slug else s end, name = trim(p_name), folder = coalesce(p_folder, false)
     where id = p_id returning id into r;
  end if;
  return r;
exception when unique_violation then raise exception 'Diesen Kurznamen gibt es schon.';
end $$;

create or replace function public.master_partner_status(p_id uuid, p_status text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.am_master() then raise exception 'Nur für den Master-Admin'; end if;
  if p_status not in ('aktiv','gesperrt') then raise exception 'Unbekannter Status'; end if;
  if p_id = '00000000-0000-0000-0000-0000000000a1' then raise exception '„Privat“ kann nicht gesperrt werden.'; end if;
  update public.partners set status = p_status where id = p_id;
end $$;

create or replace function public.master_partner_admin(p_partner uuid, p_email text, p_add boolean) returns void
language plpgsql security definer set search_path = public as $$
declare u uuid;
begin
  if not public.am_master() then raise exception 'Nur für den Master-Admin'; end if;
  select id into u from auth.users where lower(email) = lower(trim(coalesce(p_email, '')));
  if u is null then raise exception 'Zu dieser E-Mail gibt es noch kein Butler-Konto. Die Person legt zuerst eine Familie an oder wird in eine eingeladen.'; end if;
  if p_add then insert into public.partner_admins(partner_id, user_id) values (p_partner, u) on conflict do nothing;
  else delete from public.partner_admins where partner_id = p_partner and user_id = u; end if;
end $$;

create or replace function public.master_family_partner(p_family uuid, p_partner uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.am_master() then raise exception 'Nur für den Master-Admin'; end if;
  if not exists (select 1 from public.partners where id = p_partner) then raise exception 'Partner nicht gefunden'; end if;
  update public.families set partner_id = p_partner where id = p_family and status <> 'vorlage';
end $$;

-- ---------- Zustimmung: Datenschutz, Nutzungsbedingungen, Gesundheitsdaten ----------
-- Was muss die angemeldete Person in der aktuellen Familie noch bestätigen?
create or replace function public.consent_pending() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare f public.families; pt public.partners; docs jsonb := '[]'::jsonb; health boolean := false;
begin
  select * into f from public.families where id = public.my_family();
  if f.id is null then return jsonb_build_object('docs', docs, 'health', false); end if;
  select * into pt from public.partners where id = f.partner_id;
  if pt.legal_active then
    select coalesce(jsonb_agg(jsonb_build_object('id', d.id, 'kind', d.kind, 'version', d.version, 'date', d.created_at, 'body', d.body,
                                                 'again', exists (select 1 from public.legal_consents c join public.legal_docs o on o.id = c.doc_id
                                                                   where c.user_id = public.uid() and o.partner_id = d.partner_id and o.kind = d.kind))
                              order by d.kind), '[]'::jsonb)
      into docs
      from (select distinct on (kind) * from public.legal_docs where partner_id = pt.id order by kind, version desc) d
     where not exists (select 1 from public.legal_consents c where c.user_id = public.uid() and c.doc_id = d.id);
  end if;
  health := pt.health_consent and not exists (select 1 from public.health_consents where profile_id = public.me());
  return jsonb_build_object('docs', docs, 'health', health);
end $$;

create or replace function public.consent_accept(p_docs bigint[], p_health boolean default null) returns void
language plpgsql security definer set search_path = public as $$
declare f public.families;
begin
  select * into f from public.families where id = public.my_family();
  if f.id is null or public.me() is null then raise exception 'Bitte anmelden'; end if;
  insert into public.legal_consents(user_id, doc_id, family_id)
    select public.uid(), d.id, f.id from public.legal_docs d where d.id = any(coalesce(p_docs, '{}')) and d.partner_id = f.partner_id
  on conflict do nothing;
  if p_health is not null then
    insert into public.health_consents(profile_id, family_id, given) values (public.me(), f.id, p_health)
    on conflict (profile_id) do update set given = excluded.given, decided_at = now();
  end if;
end $$;

-- Aktuelle Texte und eigene Zustimmungen (zum Nachlesen unter "Ich")
create or replace function public.consent_mine() returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'legal', pt.legal_active, 'health_asked', pt.health_consent,
    'docs', (select coalesce(jsonb_agg(jsonb_build_object('kind', d.kind, 'version', d.version, 'date', d.created_at, 'body', d.body,
               'accepted', (select c.accepted_at from public.legal_consents c where c.user_id = public.uid() and c.doc_id = d.id)) order by d.kind), '[]'::jsonb)
             from (select distinct on (kind) * from public.legal_docs where partner_id = pt.id order by kind, version desc) d where pt.legal_active),
    'health', (select jsonb_build_object('given', h.given, 'at', h.decided_at) from public.health_consents h where h.profile_id = public.me()))
    from public.families f join public.partners pt on pt.id = f.partner_id where f.id = public.my_family()
$$;

-- Admin: wer hat der Gesundheitsdaten-Verarbeitung zugestimmt?
create or replace function public.health_status()
returns table(profile_id uuid, given boolean, decided_at timestamptz)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Nur für den Admin'; end if;
  return query select h.profile_id, h.given, h.decided_at from public.health_consents h where h.family_id = public.my_family();
end $$;

-- Familie löschen räumt Zustimmungen mit auf; Mails der Partner-Admins für Freigaben
-- ---------- Rechte für Version 1.1 ----------
revoke execute on all functions in schema public from public, anon;
do $$
declare f text;
begin
  foreach f in array array['public.fpath_ok(text,text)','public.design_clean(jsonb)','public.am_partner_of(uuid)','public.family_design(uuid)',
    'public.family_info()','public.mail_brand()','public.family_decide(uuid,text)','public.master_decide(uuid,text)','public.master_families()',
    'public.my_partners()','public.partner_info(uuid)','public.partner_families(uuid)','public.partner_decide(uuid,text,jsonb)',
    'public.partner_family_design(uuid,jsonb)','public.partner_update(uuid,jsonb)','public.partner_legal_save(uuid,text,text)',
    'public.master_partners()','public.master_partner_save(uuid,text,text,boolean)','public.master_partner_status(uuid,text)',
    'public.master_partner_admin(uuid,text,boolean)','public.master_family_partner(uuid,uuid)','public.consent_pending()',
    'public.consent_accept(bigint[],boolean)','public.consent_mine()','public.health_status()','public.register_family(text,text,text,text,text,text)',
    'public.confirm_family(text)','public.channel_info(text)'] loop
    execute format('alter function %s owner to postgres', f);
  end loop;
end $$;
grant execute on all functions in schema public to authenticated, butler_fn;
do $$
declare f text;
begin
  foreach f in array array['public.net_post(text,jsonb)','public.create_account(text,text)','public.pw_matches(uuid,text)',
    'public.check_pw_for(uuid,text)','public.notify_in(uuid,uuid,text,text,text)','public.family_seed(uuid)',
    'public.invite_use(text,uuid,text)','public.for_each_family(text)','public.butler_tick()','public.butler_expire()',
    'public.invite_tick()','public.tenant_cleanup()','public.call_function(text,jsonb)','public.on_notification()','public.on_mail()',
    'public.push_prep_f(uuid,uuid[],text,text)','public.push_take(bigint)','public.mail_take(bigint)','public.mail_failed(bigint,text)',
    'public.butler_tick_fam()','public.butler_expire_fam()','public.invite_tick_fam()','public.handle_new_user()',
    'public.notify(uuid,text,text,text,boolean,uuid)','public.notify_request(public.requests,text,text,uuid)',
    'public.push_prep(uuid[],text,text)','public.photo_points(uuid)','public.invite_nudge(public.invitations,boolean)',
    'public.family_decide(uuid,text)','public.mail_brand()','public.family_design(uuid)'] loop
    if to_regprocedure(f) is not null then execute format('revoke execute on function %s from authenticated', f); end if;
  end loop;
end $$;
grant execute on function public.notify(uuid,text,text,text,boolean,uuid) to butler_fn;
grant execute on function public.login_check(text,text,text), public.register_family(text,text,text,text,text,text),
  public.confirm_family(text), public.invite_info(text), public.invite_join_new(text,text,text),
  public.reset_request(text), public.reset_info(text), public.reset_password(text,text), public.channel_info(text),
  public.uid(), public.my_family(), public.me(), public.sname(text), public.norm_code(text), public.valid_email(text) to anon;
grant execute on function public.push_prep_f(uuid,uuid[],text,text), public.push_take(bigint), public.mail_take(bigint), public.mail_failed(bigint,text),
  public.my_family(), public.me(), public.uid() to service_role;

select 'Butler (mehrere Familien) Version 1.1: Datenbank ist bereit' as ergebnis;
-- =====================================================================
-- Butler (mehrere Familien) – Update auf Version 1.2
-- Einmal komplett im SQL-Editor ausführen. Kann gefahrlos mehrfach laufen.
-- =====================================================================

-- ---------- 1) "Mir geht es gut": Helfer bekommen eine kurze Info ----------
create or replace function public.checkin() returns void
language plpgsql security definer set search_path = public as $$
declare today date := (now() at time zone 'Europe/Berlin')::date; who text;
begin
  if public.my_role() is null then raise exception 'Nicht angemeldet'; end if;
  insert into public.checkins(profile_id, day) values (public.me(), today) on conflict do nothing;
  if not found then return; end if;            -- heute schon gemeldet: keine zweite Nachricht
  who := public.display_name(public.me());
  -- Version 1.2: alle Helfer und Admins (Push); war schon Alarm geschlagen, ist das gleichzeitig die Entwarnung
  perform public.notify(null, '💚 ' || who || ' geht es gut',
    who || ' hat sich heute um ' || to_char(now() at time zone 'Europe/Berlin', 'HH24:MI') || ' Uhr gemeldet.', './', false, public.me());
end $$;

-- Für die Zeile oben bei den Helfern: Senioren mit eingeschaltetem Check-in und ihr Stand heute
create or replace function public.checkins_today()
returns table(profile_id uuid, done_at timestamptz, until text)
language plpgsql stable security definer set search_path = public as $$
declare t public.tiles; today date := (now() at time zone 'Europe/Berlin')::date; f uuid := public.my_family();
begin
  if f is null or public.my_role() is null then return; end if;
  select * into t from public.tiles where family_id = f and key = 'checkin';
  if t.key is null or not t.active then return; end if;
  return query
    select p.id, c.at, coalesce(t.fields ->> 'until', '10:00')
      from public.profiles p left join public.checkins c on c.profile_id = p.id and c.day = today
     where p.family_id = f and p.role = 'eltern' and p.active and not (p.id = any(t.hidden_for))
     order by p.display_name;
end $$;
-- Helfer dürfen sehen, ob sich Oma/Opa heute gemeldet haben (für die Zeile und die Live-Aktualisierung)
drop policy if exists "lesen" on public.checkins;
create policy "lesen" on public.checkins for select to authenticated using (public.my_role() is not null);

-- ---------- 3) Schalter "Punkte nur für Enkelkinder" entfällt: alle Helfer bekommen Punkte ----------
-- (Was jemand sieht, regeln die Schalter pro Person unter Benutzer. Ausgeblendetes zählt im Hintergrund weiter.)
update public.settings set value = 'false'::jsonb where key = 'points_only_grandkids';

-- ---------- 4/5) Aussehen: Hintergrund hell/dunkel, Logo für den dunklen Modus, Name nicht doppelt ----------
create or replace function public.design_clean(j jsonb) returns jsonb
language plpgsql immutable as $$
declare r jsonb := '{}'::jsonb; k text; v text;
begin
  if j is null or jsonb_typeof(j) <> 'object' then return r; end if;
  foreach k in array array['app_name','start_text'] loop
    v := trim(coalesce(j ->> k, ''));
    if v <> '' then r := r || jsonb_build_object(k, left(v, case when k = 'app_name' then 30 else 80 end)); end if;
  end loop;
  foreach k in array array['brand','accent','bg','bg_dark'] loop
    v := coalesce(j ->> k, '');
    if v ~ '^#[0-9A-Fa-f]{6}$' then r := r || jsonb_build_object(k, lower(v)); end if;
  end loop;
  if j ->> 'font' in ('standard','rund') then r := r || jsonb_build_object('font', j ->> 'font'); end if;
  if j ->> 'shape' in ('rund','eckig') then r := r || jsonb_build_object('shape', j ->> 'shape'); end if;
  if (j ->> 'logo_name') = 'true' then r := r || '{"logo_name": true}'::jsonb; end if;
  foreach k in array array['logo','logo_dark','figure','start_img'] loop
    v := coalesce(j ->> k, '');
    if v <> '' then
      if v !~ '^data:image/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$' then raise exception 'Bilder bitte als PNG, JPG oder WebP'; end if;
      if length(v) > 600000 then raise exception 'Ein Bild ist zu groß (höchstens etwa 400 KB)'; end if;
      r := r || jsonb_build_object(k, v);
    end if;
  end loop;
  return r;
end $$;
-- Beispiel-Partner Lindenhof: Logo enthält den Namen
update public.partners set design = design || '{"logo_name": true}'::jsonb where slug = 'genossenschaft' and design ? 'logo';

-- ---------- 7) Partner ohne eigenen Ordner: gemeinsame Adresse …/butler/?p=kurzname ----------
-- "channel" = Kurzname des Partners (außer Privat), "folder" = hat (noch) einen eigenen Ordner wie /genossenschaft/
create or replace function public.family_info() returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('id', f.id, 'code', f.code, 'name', f.name, 'design', public.family_design(f.id),
                            'channel', case when pt.slug <> 'privat' then pt.slug end, 'folder', pt.folder, 'partner', pt.name)
    from public.families f join public.partners pt on pt.id = f.partner_id where f.id = public.my_family()
$$;
create or replace function public.mail_brand() returns trigger
language plpgsql security definer set search_path = public as $$
declare f public.families; pt public.partners; d jsonb;
begin
  if new.data ? 'fid' then select * into f from public.families where id = (new.data ->> 'fid')::uuid;
  elsif new.data ? 'code' then select * into f from public.families where code = new.data ->> 'code';
  end if;
  if new.data ? 'pid' then select * into pt from public.partners where id = (new.data ->> 'pid')::uuid;
  elsif f.id is not null then select * into pt from public.partners where id = f.partner_id;
  end if;
  if pt.id is null then return new; end if;
  d := coalesce(pt.design, '{}'::jsonb) || coalesce(f.design, '{}'::jsonb);
  new.data := new.data || jsonb_build_object('app', coalesce(d ->> 'app_name', 'Butler'), 'color', coalesce(d ->> 'brand', '#0b3b6f'),
                                             'base', case when pt.slug <> 'privat' then pt.slug end, 'folder', pt.folder);
  return new;
end $$;

-- Kurznamen, die nicht gehen (Ordner der App)
create or replace function public.master_partner_save(p_id uuid, p_slug text, p_name text, p_folder boolean default null) returns uuid
language plpgsql security definer set search_path = public as $$
declare r uuid; s text := lower(trim(coalesce(p_slug, '')));
begin
  if not public.am_master() then raise exception 'Nur für den Master-Admin'; end if;
  if length(trim(coalesce(p_name, ''))) < 2 then raise exception 'Bitte einen Namen eingeben.'; end if;
  if s !~ '^[a-z0-9-]{2,30}$' then raise exception 'Kurzname: nur Kleinbuchstaben, Zahlen und Strich, 2 bis 30 Zeichen'; end if;
  if s in ('privat','demo','vendor','img','master','partner','app','butler') and (p_id is null or s <> (select slug from public.partners where id = p_id)) then
    raise exception 'Dieser Kurzname ist reserviert.';
  end if;
  if p_id is null then
    insert into public.partners(slug, name) values (s, trim(p_name)) returning id into r;
  else
    -- Kurzname eines Partners mit eigenem Ordner bleibt (sonst stimmen die Links nicht mehr)
    update public.partners set slug = case when slug = 'privat' or folder then slug else s end, name = trim(p_name)
     where id = p_id returning id into r;
  end if;
  return r;
exception when unique_violation then raise exception 'Diesen Kurznamen gibt es schon.';
end $$;

-- ---------- 6) Partner-Admin per E-Mail einladen (ohne eigenes Konto und ohne eigene Familie) ----------
create table if not exists public.partner_invites (
  token text primary key,
  partner_id uuid not null references public.partners(id) on delete cascade,
  email text not null,
  name text not null default '',
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '7 days',
  used_at timestamptz,
  created_by uuid references auth.users(id) on delete set null
);
alter table public.partner_invites enable row level security;
revoke all on public.partner_invites from public, anon, authenticated;
do $$ begin execute 'revoke all on public.partner_invites from butler_fn'; exception when others then null; end $$;

create or replace function public.master_partner_invite(p_partner uuid, p_email text, p_name text default '') returns text
language plpgsql security definer set search_path = public as $$
declare mail text := lower(trim(coalesce(p_email, ''))); u uuid; pt public.partners; tok text;
begin
  if not public.am_master() then raise exception 'Nur für den Master-Admin'; end if;
  select * into pt from public.partners where id = p_partner;
  if pt.id is null or pt.slug = 'privat' then raise exception 'Partner nicht gefunden'; end if;
  if not public.valid_email(mail) then raise exception 'Bitte eine gültige E-Mail-Adresse eingeben.'; end if;
  select id into u from auth.users where lower(email) = mail;
  if u is not null then
    -- Konto gibt es schon: sofort Partner-Admin, kurze Info-Mail
    insert into public.partner_admins(partner_id, user_id) values (pt.id, u) on conflict do nothing;
    insert into public.mail_outbox(kind, to_email, data)
    values ('partner_zugang', mail, jsonb_build_object('partner', pt.name, 'name', trim(coalesce(p_name, '')), 'pid', pt.id));
    return 'hinzugefuegt';
  end if;
  update public.partner_invites set expires_at = now() where partner_id = pt.id and lower(email) = mail and used_at is null;
  tok := public.new_token();
  insert into public.partner_invites(token, partner_id, email, name, created_by) values (tok, pt.id, mail, trim(coalesce(p_name, '')), public.uid());
  insert into public.mail_outbox(kind, to_email, data)
  values ('partner_einladung', mail, jsonb_build_object('partner', pt.name, 'name', trim(coalesce(p_name, '')), 'token', tok, 'pid', pt.id));
  return 'eingeladen';
end $$;

create or replace function public.master_partner_invite_revoke(p_partner uuid, p_email text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.am_master() then raise exception 'Nur für den Master-Admin'; end if;
  update public.partner_invites set expires_at = now() where partner_id = p_partner and lower(email) = lower(trim(p_email)) and used_at is null;
end $$;

-- Öffentlich: Einladung ansehen und annehmen (Passwort festlegen)
create or replace function public.partner_invite_info(p_token text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare i public.partner_invites; pt public.partners;
begin
  select * into i from public.partner_invites where token = p_token;
  if i.token is null or i.used_at is not null or i.expires_at < now() then
    raise exception 'Diese Einladung ist abgelaufen oder wurde schon benutzt. Bitte um eine neue Einladung.';
  end if;
  select * into pt from public.partners where id = i.partner_id;
  return jsonb_build_object('partner', pt.name, 'slug', pt.slug, 'email', i.email, 'name', i.name, 'design', pt.design,
                            'has_account', exists (select 1 from auth.users where lower(email) = lower(i.email)));
end $$;

create or replace function public.partner_invite_accept(p_token text, p_password text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare i public.partner_invites; u uuid;
begin
  select * into i from public.partner_invites where token = p_token for update;
  if i.token is null or i.used_at is not null or i.expires_at < now() then
    raise exception 'Diese Einladung ist abgelaufen oder wurde schon benutzt. Bitte um eine neue Einladung.';
  end if;
  select id into u from auth.users where lower(email) = lower(i.email);
  if u is null then
    if length(coalesce(p_password, '')) < 10 then raise exception 'Das Passwort braucht mindestens 10 Zeichen.'; end if;
    u := public.create_account(i.email, p_password);
  elsif not public.pw_matches(u, p_password) then
    raise exception 'Für diese E-Mail gibt es schon ein Butler-Konto. Bitte dessen Passwort eingeben.';
  end if;
  insert into public.partner_admins(partner_id, user_id) values (i.partner_id, u) on conflict do nothing;
  update public.partner_invites set used_at = now() where token = i.token;
  return jsonb_build_object('email', i.email);
end $$;

-- Partner-Liste für den Master: mit offenen Einladungen
drop function if exists public.master_partners();
create or replace function public.master_partners()
returns table(id uuid, slug text, name text, status text, folder boolean, families bigint, waiting bigint, admins text[], invited text[], design jsonb)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.am_master() then raise exception 'Nur für den Master-Admin'; end if;
  return query
    select pt.id, pt.slug, pt.name, pt.status, pt.folder,
           (select count(*) from public.families f where f.partner_id = pt.id and f.status <> 'vorlage'),
           (select count(*) from public.families f where f.partner_id = pt.id and f.status = 'wartet'),
           coalesce((select array_agg(au.email::text order by au.email) from public.partner_admins pa join auth.users au on au.id = pa.user_id
                      where pa.partner_id = pt.id), '{}'),
           coalesce((select array_agg(distinct pi.email order by pi.email) from public.partner_invites pi
                      where pi.partner_id = pt.id and pi.used_at is null and pi.expires_at > now()), '{}'),
           pt.design
      from public.partners pt order by pt.slug = 'privat' desc, pt.name;
end $$;

-- ---------- 6) Abgelehnte (oder nie bestätigte) Familien endgültig löschen – Master oder zuständiger Partner ----------
create or replace function public.family_delete(p_family uuid) returns void
language plpgsql security definer set search_path = public as $$
declare f public.families; u uuid;
begin
  select * into f from public.families where id = p_family for update;
  if f.id is null or f.status = 'vorlage' then raise exception 'Familie nicht gefunden'; end if;
  if not public.am_partner_of(f.partner_id) then raise exception 'Kein Zugriff auf diese Familie'; end if;
  if f.status not in ('abgelehnt','unbestaetigt') then raise exception 'Löschen geht nur bei abgelehnten oder nie bestätigten Familien.'; end if;
  if exists (select 1 from public.profiles p where p.family_id = f.id and p.user_id = public.uid()) then
    raise exception 'Die eigene Familie kann hier nicht gelöscht werden.';
  end if;
  perform set_config('butler.family', f.id::text, true);
  delete from public.families where id = f.id;
  -- Konten, die jetzt zu keiner Familie mehr gehören (und nicht Master oder Partner-Admin sind), gleich mit löschen
  for u in select distinct x from unnest(array[f.created_by]) x where x is not null loop
    delete from auth.users au where au.id = u
       and not exists (select 1 from public.profiles p where p.user_id = au.id)
       and not exists (select 1 from public.masters m where m.user_id = au.id)
       and not exists (select 1 from public.partner_admins pa where pa.user_id = au.id);
  end loop;
end $$;

-- Aufräumen nachts: Partner-Admins nie mitlöschen
create or replace function public.tenant_cleanup() returns void
language plpgsql security definer set search_path = public as $$
declare f public.families;
begin
  delete from public.login_fails where last_at < now() - interval '1 day';
  delete from public.reset_tokens where expires_at < now() - interval '1 day';
  delete from public.mail_outbox where created_at < now() - interval '30 days';
  delete from public.member_invites where used_at is null and expires_at < now() - interval '60 days';
  delete from public.partner_invites where expires_at < now() - interval '60 days';
  for f in select * from public.families where status = 'unbestaetigt' and confirm_until < now() - interval '1 day' loop
    delete from public.families where id = f.id;
    delete from auth.users au where au.id = f.created_by
       and not exists (select 1 from public.profiles p where p.user_id = au.id)
       and not exists (select 1 from public.masters m where m.user_id = au.id)
       and not exists (select 1 from public.partner_admins pa where pa.user_id = au.id);
  end loop;
end $$;

-- ---------- 8) Einwilligung Gesundheitsangaben nur bei Oma/Opa ----------
create or replace function public.consent_pending() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare f public.families; pt public.partners; docs jsonb := '[]'::jsonb; health boolean := false;
begin
  select * into f from public.families where id = public.my_family();
  if f.id is null then return jsonb_build_object('docs', docs, 'health', false); end if;
  select * into pt from public.partners where id = f.partner_id;
  if pt.legal_active then
    select coalesce(jsonb_agg(jsonb_build_object('id', d.id, 'kind', d.kind, 'version', d.version, 'date', d.created_at, 'body', d.body,
                                                 'again', exists (select 1 from public.legal_consents c join public.legal_docs o on o.id = c.doc_id
                                                                   where c.user_id = public.uid() and o.partner_id = d.partner_id and o.kind = d.kind))
                              order by d.kind), '[]'::jsonb)
      into docs
      from (select distinct on (kind) * from public.legal_docs where partner_id = pt.id order by kind, version desc) d
     where not exists (select 1 from public.legal_consents c where c.user_id = public.uid() and c.doc_id = d.id);
  end if;
  health := pt.health_consent and public.my_role() = 'eltern'
            and not exists (select 1 from public.health_consents where profile_id = public.me());
  return jsonb_build_object('docs', docs, 'health', health);
end $$;

create or replace function public.consent_mine() returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'legal', pt.legal_active, 'health_asked', pt.health_consent and public.my_role() = 'eltern',
    'docs', (select coalesce(jsonb_agg(jsonb_build_object('kind', d.kind, 'version', d.version, 'date', d.created_at, 'body', d.body,
               'accepted', (select c.accepted_at from public.legal_consents c where c.user_id = public.uid() and c.doc_id = d.id)) order by d.kind), '[]'::jsonb)
             from (select distinct on (kind) * from public.legal_docs where partner_id = pt.id order by kind, version desc) d where pt.legal_active),
    'health', (select jsonb_build_object('given', h.given, 'at', h.decided_at) from public.health_consents h
                where h.profile_id = public.me() and public.my_role() = 'eltern'))
    from public.families f join public.partners pt on pt.id = f.partner_id where f.id = public.my_family()
$$;

create or replace function public.consent_accept(p_docs bigint[], p_health boolean default null) returns void
language plpgsql security definer set search_path = public as $$
declare f public.families;
begin
  select * into f from public.families where id = public.my_family();
  if f.id is null or public.me() is null then raise exception 'Bitte anmelden'; end if;
  insert into public.legal_consents(user_id, doc_id, family_id)
    select public.uid(), d.id, f.id from public.legal_docs d where d.id = any(coalesce(p_docs, '{}')) and d.partner_id = f.partner_id
  on conflict do nothing;
  if p_health is not null and public.my_role() = 'eltern' then
    insert into public.health_consents(profile_id, family_id, given) values (public.me(), f.id, p_health)
    on conflict (profile_id) do update set given = excluded.given, decided_at = now();
  end if;
end $$;

-- ---------- Rechte für Version 1.2 ----------
do $$
declare f text;
begin
  foreach f in array array['public.checkins_today()','public.design_clean(jsonb)','public.family_info()','public.mail_brand()',
    'public.master_partner_save(uuid,text,text,boolean)','public.master_partner_invite(uuid,text,text)','public.master_partner_invite_revoke(uuid,text)',
    'public.partner_invite_info(text)','public.partner_invite_accept(text,text)','public.master_partners()','public.family_delete(uuid)',
    'public.tenant_cleanup()','public.consent_pending()','public.consent_mine()','public.consent_accept(bigint[],boolean)'] loop
    execute format('alter function %s owner to postgres', f);
    execute format('revoke execute on function %s from public, anon', f);
  end loop;
end $$;
grant execute on function public.checkins_today(), public.master_partner_save(uuid,text,text,boolean), public.master_partner_invite(uuid,text,text),
  public.master_partner_invite_revoke(uuid,text), public.master_partners(), public.family_delete(uuid), public.family_info(),
  public.consent_pending(), public.consent_mine(), public.consent_accept(bigint[],boolean), public.design_clean(jsonb) to authenticated;
grant execute on function public.partner_invite_info(text), public.partner_invite_accept(text,text) to anon, authenticated;
revoke execute on function public.tenant_cleanup(), public.mail_brand() from authenticated;
-- alte Fassung mit Pflicht-Parameter p_folder gibt es nicht mehr doppelt
do $$ begin
  if to_regprocedure('public.master_partner_save(uuid,text,text,boolean)') is null then raise exception 'master_partner_save fehlt'; end if;
end $$;
-- Version der Datenbank
insert into public.sys(key, value) values ('db_version', '"1.2"') on conflict (key) do update set value = excluded.value;

select 'Butler (mehrere Familien) Version 1.2: Datenbank ist bereit' as ergebnis;
-- =====================================================================
-- Butler (mehrere Familien) – Update auf Version 1.3
-- Nutzung je Familie für den Master-Admin (nur Zahlen, keine Inhalte/Namen)
-- Einmal komplett im SQL-Editor ausführen. Kann gefahrlos mehrfach laufen.
-- =====================================================================

-- Je Familie: Personen, davon in 7 / 30 Tagen aktiv (App geöffnet), Aufgaben der letzten 30 Tage
-- (angelegt / erledigt) und Zeitpunkt der letzten Aktivität. Keine Titel, keine Namen, keine Inhalte.
create or replace function public.master_activity()
returns table(family_id uuid, members bigint, active7 bigint, active30 bigint, req30 bigint, done30 bigint, last_at timestamptz)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.am_master() then raise exception 'Nur für den Master-Admin'; end if;
  return query
    select f.id,
           (select count(*) from public.profiles p where p.family_id = f.id),
           (select count(distinct d.profile_id) from public.app_devices d where d.family_id = f.id and d.seen_at > now() - interval '7 days'),
           (select count(distinct d.profile_id) from public.app_devices d where d.family_id = f.id and d.seen_at > now() - interval '30 days'),
           (select count(*) from public.requests r where r.family_id = f.id and r.created_at > now() - interval '30 days'),
           (select count(*) from public.requests r where r.family_id = f.id and r.done_at > now() - interval '30 days'),
           greatest((select max(d.seen_at) from public.app_devices d where d.family_id = f.id),
                    (select max(r.created_at) from public.requests r where r.family_id = f.id),
                    (select max(r.done_at) from public.requests r where r.family_id = f.id))
      from public.families f
     where f.status <> 'vorlage';
end $$;

alter function public.master_activity() owner to postgres;
revoke all on function public.master_activity() from public, anon;
grant execute on function public.master_activity() to authenticated;

insert into public.sys(key, value) values ('db_version', '"1.3"') on conflict (key) do update set value = excluded.value;

select 'Butler (mehrere Familien) Version 1.3: Datenbank ist bereit' as ergebnis;
-- =====================================================================
-- Butler-Demo: Beispielfamilie (erfunden). Läuft nur im Browser.
-- Oma Agnes, Opa Georg, Enkel Paul, Kind Thomas, Partnerin Ina
-- =====================================================================
insert into public.families(id, code, name, status, confirmed_at, decided_at)
values ('d0000000-0000-0000-0000-00000000f001', 'DEMO', 'Familie Beispiel', 'aktiv', now(), now());
select public.family_seed('d0000000-0000-0000-0000-00000000f001');
select set_config('butler.family', 'd0000000-0000-0000-0000-00000000f001', false);

-- Anmelde-Konten (Passwort überall: demo1234)
create or replace function pg_temp.acc(p_uid uuid, p_mail text) returns void language sql as $$
  insert into auth.users(instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at, confirmation_token, recovery_token, email_change_token_new, email_change)
  values ('00000000-0000-0000-0000-000000000000', p_uid, 'authenticated', 'authenticated', p_mail, extensions.crypt('demo1234', extensions.gen_salt('bf', 4)), now(),
          '{"provider":"email"}', '{"fam":"d0000000-0000-0000-0000-00000000f001"}', now(), now(), '', '', '', '')
$$;
select pg_temp.acc('d0000000-0000-0000-0000-0000000000a1', 'agnes@demo.butler.invalid'),
       pg_temp.acc('d0000000-0000-0000-0000-0000000000a2', 'georg@demo.butler.invalid'),
       pg_temp.acc('d0000000-0000-0000-0000-0000000000a3', 'paul@demo.butler.invalid'),
       pg_temp.acc('d0000000-0000-0000-0000-0000000000a4', 'thomas@demo.butler.invalid'),
       pg_temp.acc('d0000000-0000-0000-0000-0000000000a5', 'ina@demo.butler.invalid');
insert into public.profiles(id, family_id, user_id, username, display_name, role, has_license, birth_year, phone) values
 ('d0000000-0000-0000-0000-0000000000b1', 'd0000000-0000-0000-0000-00000000f001', 'd0000000-0000-0000-0000-0000000000a1', 'agnes',  'Agnes',  'eltern', false, 1944, null),
 ('d0000000-0000-0000-0000-0000000000b2', 'd0000000-0000-0000-0000-00000000f001', 'd0000000-0000-0000-0000-0000000000a2', 'georg',  'Georg',  'eltern', true,  1941, null),
 ('d0000000-0000-0000-0000-0000000000b3', 'd0000000-0000-0000-0000-00000000f001', 'd0000000-0000-0000-0000-0000000000a3', 'paul',   'Paul',   'helfer', false, 2011, null),
 ('d0000000-0000-0000-0000-0000000000b4', 'd0000000-0000-0000-0000-00000000f001', 'd0000000-0000-0000-0000-0000000000a4', 'thomas', 'Thomas', 'admin',  true,  1970, '0171 0000000'),
 ('d0000000-0000-0000-0000-0000000000b5', 'd0000000-0000-0000-0000-00000000f001', 'd0000000-0000-0000-0000-0000000000a5', 'ina',    'Ina',    'helfer', true,  1972, null);
insert into public.groups(name, kind) values ('Unsere Familie', 'familie');
insert into public.profile_groups(profile_id, group_id)
  select p, g.id from public.groups g, unnest(array['d0000000-0000-0000-0000-0000000000b3','d0000000-0000-0000-0000-0000000000b4','d0000000-0000-0000-0000-0000000000b5']::uuid[]) p
   where g.name = 'Unsere Familie';
insert into public.profile_groups(profile_id, group_id) select 'd0000000-0000-0000-0000-0000000000b4', id from public.groups where name = 'Kinder';
insert into public.profile_groups(profile_id, group_id) select 'd0000000-0000-0000-0000-0000000000b3', id from public.groups where name = 'Enkelkinder';
insert into public.profile_groups(profile_id, group_id) select 'd0000000-0000-0000-0000-0000000000b5', id from public.groups where name = 'Partner';

-- Einstellungen: alles zeigen, was der Butler kann
update public.settings set value = 'true' where key in ('today_line');
update public.tiles set active = true where key in ('einladung', 'meinetermine', 'regenradar');
update public.tiles set fields = jsonb_set(coalesce(fields, '{}'), '{place}', '"Münster"') || '{"lat":51.9607,"lon":7.6261}' where key in ('wetter', 'regenradar');
update public.products set image_url = '../' || image_url where image_url like 'img/%';
insert into public.settings(key, value) values ('user_opts', '{
  "d0000000-0000-0000-0000-0000000000b2": {"heute_pos": "oben", "start_radar": true, "foto_diashow": true}
}') on conflict (family_id, key) do update set value = excluded.value;

-- Hilfsfunktion: als Person handeln
create or replace function pg_temp.als(p uuid) returns void language sql as $$
  select set_config('request.jwt.claim.sub', (select user_id::text from public.profiles where id = p), false),
         set_config('request.jwt.claims', json_build_object('sub', (select user_id from public.profiles where id = p), 'role', 'authenticated')::text, false),
         set_config('request.headers', '{"x-family":"d0000000-0000-0000-0000-00000000f001"}', false);
$$;

-- 1) Oma Agnes: Einkaufszettel mit Bildern
select pg_temp.als('d0000000-0000-0000-0000-0000000000b1');
insert into public.shopping_items(request_id, product_id, qty)
  select (public.current_shopping_list(null)).id, x.id, x.q
    from (values ('hmi', 2), ('brt', 1), ('but', 1), ('eie', 1), ('kaf', 1), ('ban', 1)) x(id, q);
select public.send_shopping_list((select id from public.requests where type = 'einkauf' order by id desc limit 1), 'woche', null, 'aldi', 'Bitte die Milch mit dem blauen Deckel.', null, null);

-- 2) Opa Georg: Technik-Frage, Paul hat übernommen
select pg_temp.als('d0000000-0000-0000-0000-0000000000b2');
select public.create_request('technik', 'iPad: Der Ton ist weg', 'Beim Telefonieren mit Paul hört man nichts mehr.', 'woche', null, null, null, null, null, null, null);
select pg_temp.als('d0000000-0000-0000-0000-0000000000b3');
select public.take_request((select id from public.requests where title like 'iPad:%'));
insert into public.comments(request_id, body) values ((select id from public.requests where title like 'iPad:%'), 'Ich komme am Samstag nach dem Fußball vorbei! 👍');

-- 3) Glühbirne: erledigt von Paul, Danke von Agnes
select pg_temp.als('d0000000-0000-0000-0000-0000000000b1');
select public.create_request('defekt', 'Glühbirne im Flur ist kaputt', '', 'heute', null, null, null, null, null, null, null);
select pg_temp.als('d0000000-0000-0000-0000-0000000000b3');
select public.take_request((select id from public.requests where title like 'Glühbirne%'));
select public.report_done((select id from public.requests where title like 'Glühbirne%'));
select pg_temp.als('d0000000-0000-0000-0000-0000000000b1');
select public.complete_request((select id from public.requests where title like 'Glühbirne%'));
select public.say_thanks((select id from public.requests where title like 'Glühbirne%'), 'Danke, mein Schatz! Jetzt ist es wieder hell.', null);

-- 4) Arzttermin mit Fahrdienst (Ina fährt)
select pg_temp.als('d0000000-0000-0000-0000-0000000000b4');
select public.create_appointment('d0000000-0000-0000-0000-0000000000b1', 'Hausarzt', 'Praxis am Markt',
  date_trunc('day', now() at time zone 'Europe/Berlin') at time zone 'Europe/Berlin' + interval '3 days 10 hours',
  date_trunc('day', now() at time zone 'Europe/Berlin') at time zone 'Europe/Berlin' + interval '3 days 9 hours 40 minutes',
  'Versichertenkarte mitnehmen', true, null, null);
select pg_temp.als('d0000000-0000-0000-0000-0000000000b5');
select public.take_request((select id from public.requests where type = 'fahrt' order by id desc limit 1));

-- 5) Etwas Offenes für die Helfer
select pg_temp.als('d0000000-0000-0000-0000-0000000000b2');
select public.create_request('defekt', 'Rasen mähen', 'Der Rasenmäher steht in der Garage.', 'irgendwann', null, null, null, null, null, null, null);

-- 6) Tabletten für Opa
reset role;
insert into public.medications(profile_id, name, dose, times) values
  ('d0000000-0000-0000-0000-0000000000b2', 'Blutdruck', '1 Tablette', '{08:00,20:00}'),
  ('d0000000-0000-0000-0000-0000000000b1', 'Vitamin D', '1 Tablette', '{09:00}');

-- 7) Einladung zum Kuchenessen
select pg_temp.als('d0000000-0000-0000-0000-0000000000b1');
select public.create_invitation('kaffee', 'Kaffee und Kuchen', date_trunc('day', now() at time zone 'Europe/Berlin') at time zone 'Europe/Berlin' + interval '5 days 15 hours',
  'Bei uns', 'Ich backe Apfelkuchen.', null, null, null, '{}');
select pg_temp.als('d0000000-0000-0000-0000-0000000000b3');
select public.reply_invitation((select id from public.invitations order by id desc limit 1), 'ja', 'Ich bringe Sahne mit!');

-- 8) Geschichte: Paul fragt Oma
insert into public.stories(question, person) values ('Wie habt ihr euch kennengelernt?', 'd0000000-0000-0000-0000-0000000000b1');

-- 9) Abfallkalender: die nächsten Montage
reset role;
insert into public.waste_dates(bin_id, day)
  select b.id, d::date from public.waste_bins b,
    generate_series(date_trunc('week', now())::date + 7, date_trunc('week', now())::date + 56, interval '14 days') d
   where b.name in ('Restmüll', 'Biotonne')
  union all
  select b.id, d::date from public.waste_bins b,
    generate_series(date_trunc('week', now())::date + 14, date_trunc('week', now())::date + 56, interval '14 days') d
   where b.name in ('Gelbe Tonne', 'Papier')
  on conflict do nothing;

-- Fertig: niemand angemeldet
select set_config('request.jwt.claim.sub', '', false), set_config('request.jwt.claims', '', false),
       set_config('request.headers', '', false), set_config('butler.family', '', false);
delete from public.notifications;

-- Version 1.1: in der Demo keine Einwilligungs-Abfrage beim Rollenwechsel
update public.partners set health_consent = false;
