-- =====================================================================
-- Espace équipe Marius & Fanny — Horaire de la vente (Laval et Montréal)
-- Quarts de travail, semaines publiées, non-disponibilités (une journée, une période ou
-- plusieurs jours de vacances), quarts à remplacer (approuvés par la direction), discussion d'équipe.
-- À coller dans Supabase : SQL Editor → New query → Run
-- Ce script peut être relancé sans danger (il ne supprime aucune donnée).
-- =====================================================================

-- Une « équipe » = un magasin de vente (Laval ou Montréal). La production n'a pas d'horaire ici.
-- Les semaines commencent le dimanche.
create or replace function public.mf_week(d date) returns date
language sql immutable as $$ select d - extract(dow from d)::int $$;

create or replace function public.my_team() returns text
language sql stable security definer set search_path = public as $$
  select magasin from public.employees where id = public.my_employee_id() and magasin in ('Laval','Montréal');
$$;
grant execute on function public.mf_week(date), public.my_team() to authenticated;

-- ---------- Quarts de travail ----------
create table if not exists public.shifts (
  id          uuid primary key default gen_random_uuid(),
  team        text not null check (team in ('Laval','Montréal')),
  employee_id uuid not null references public.employees(id) on delete cascade,
  day         date not null,
  start_t     time not null,
  end_t       time not null,
  pause_min   int  not null default 0 check (pause_min between 0 and 180),
  note        text not null default '' check (length(note) <= 300),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  check (end_t > start_t)
);
create index if not exists shifts_team_day on public.shifts(team, day);
create index if not exists shifts_emp_day on public.shifts(employee_id, day);

-- Semaines publiées (visibles par les employés)
create table if not exists public.sched_weeks (
  team         text not null check (team in ('Laval','Montréal')),
  week_start   date not null check (extract(dow from week_start) = 0),
  published_at timestamptz not null default now(),
  primary key (team, week_start)
);

-- Employés dont l'horaire a changé depuis la dernière publication (pour savoir à qui envoyer un avis)
create table if not exists public.sched_dirty (
  team        text not null,
  week_start  date not null,
  employee_id uuid not null references public.employees(id) on delete cascade,
  primary key (team, week_start, employee_id)
);

-- Avis d'horaire envoyés (un par employé et par publication)
create table if not exists public.sched_pubs (
  id          uuid primary key default gen_random_uuid(),
  team        text not null,
  week_start  date not null,
  employee_id uuid not null references public.employees(id) on delete cascade,
  created_at  timestamptz not null default now()
);

create or replace function public.mf_shift_dirty() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op in ('UPDATE','DELETE') then
    insert into public.sched_dirty values (old.team, public.mf_week(old.day), old.employee_id) on conflict do nothing;
  end if;
  if tg_op in ('INSERT','UPDATE') then
    insert into public.sched_dirty values (new.team, public.mf_week(new.day), new.employee_id) on conflict do nothing;
    new.updated_at := now();
    return new;
  end if;
  return old;
end $$;
drop trigger if exists mf_shift_dirty on public.shifts;
create trigger mf_shift_dirty before insert or update or delete on public.shifts for each row execute function public.mf_shift_dirty();
revoke execute on function public.mf_shift_dirty() from public, anon, authenticated;

-- ---------- Non-disponibilités ----------
create table if not exists public.unavails (
  id          uuid primary key default gen_random_uuid(),
  employee_id uuid not null references public.employees(id) on delete cascade,
  day         date not null,
  end_day     date not null,
  all_day     boolean not null default true,
  start_t     time,
  end_t       time,
  reason      text not null default '' check (length(reason) <= 300),
  status      text not null default 'en attente' check (status in ('en attente','acceptée','refusée','annulée')),
  admin_msg   text not null default '' check (length(admin_msg) <= 500),
  decided_at  timestamptz,
  seen        boolean not null default false,
  created_at  timestamptz not null default now(),
  check (end_day >= day and end_day <= day + 366),
  check (all_day or (end_day = day and start_t is not null and end_t is not null and end_t > start_t))
);
create index if not exists unavails_day on public.unavails(day, end_day);


-- ---------- Quarts à remplacer ----------
-- L'employé rend son quart disponible → les collègues libres l'acceptent ou le refusent
-- → la direction approuve avant que l'horaire change.
create table if not exists public.shift_offers (
  id          uuid primary key default gen_random_uuid(),
  shift_id    uuid not null references public.shifts(id) on delete cascade,
  team        text not null,
  from_emp    uuid not null references public.employees(id) on delete cascade,
  day         date not null,
  start_t     time not null,
  end_t       time not null,
  reason      text not null default '' check (length(reason) <= 300),
  status      text not null default 'ouvert' check (status in ('ouvert','en approbation','approuvé','annulé')),
  taken_by    uuid references public.employees(id) on delete set null,
  taken_at    timestamptz,
  decided_at  timestamptz,
  created_at  timestamptz not null default now()
);
create unique index if not exists shift_offers_open on public.shift_offers(shift_id) where status in ('ouvert','en approbation');

-- Les collègues qui ont refusé (l'offre ne leur est plus proposée)
create table if not exists public.offer_declines (
  offer_id    uuid not null references public.shift_offers(id) on delete cascade,
  employee_id uuid not null references public.employees(id) on delete cascade,
  primary key (offer_id, employee_id)
);

-- ---------- Discussion d'équipe ----------
create table if not exists public.team_msgs (
  id         uuid primary key default gen_random_uuid(),
  team       text not null check (team in ('Laval','Montréal')),
  from_emp   uuid references public.employees(id) on delete set null,
  from_admin boolean not null default false,
  body       text not null check (length(body) between 1 and 2000),
  created_at timestamptz not null default now()
);
create index if not exists team_msgs_team on public.team_msgs(team, created_at desc);

create table if not exists public.team_reads (
  employee_id uuid primary key references public.employees(id) on delete cascade,
  last_read   timestamptz not null default now()
);

-- ---------- Fonctions pour les employés ----------

-- Noms des collègues de mon équipe (les employés ne voient pas les dossiers des autres)
create or replace function public.team_members()
returns table (id uuid, first_name text, last_name text)
language sql stable security definer set search_path = public as $$
  select e.id, e.first_name, e.last_name from public.employees e
  where public.my_team() is not null and e.magasin = public.my_team() and e.active
  order by e.first_name, e.last_name;
$$;

-- Est-ce que je travaille ce jour-là? (l'employé ne voit l'horaire que des journées où il travaille)
create or replace function public.mf_i_work(p_day date) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.shifts s join public.sched_weeks w on w.team = s.team and w.week_start = public.mf_week(s.day)
                 where s.employee_id = public.my_employee_id() and s.day = p_day);
$$;
grant execute on function public.mf_i_work(date) to authenticated;

-- Est-ce que cet employé est libre à ce moment (aucun quart qui chevauche, aucune non-disponibilité acceptée)?
create or replace function public.mf_is_free(p_emp uuid, p_day date, p_start time, p_end time) returns boolean
language sql stable security definer set search_path = public as $$
  select not exists (select 1 from public.shifts s where s.employee_id = p_emp and s.day = p_day and s.start_t < p_end and s.end_t > p_start)
     and not exists (select 1 from public.unavails u where u.employee_id = p_emp and u.day <= p_day and u.end_day >= p_day and u.status = 'acceptée'
                     and (u.all_day or (u.start_t < p_end and u.end_t > p_start)));
$$;
revoke execute on function public.mf_is_free(uuid, date, time, time) from public, anon, authenticated;

-- Rendre un de mes quarts disponible (malade, imprévu…)
create or replace function public.offer_shift(p_shift uuid, p_reason text) returns uuid
language plpgsql security definer set search_path = public as $$
declare s public.shifts; oid uuid;
begin
  select * into s from public.shifts where id = p_shift;
  if not found or s.employee_id is distinct from public.my_employee_id() then raise exception 'Ce quart n’est pas à toi.'; end if;
  if s.day < current_date then raise exception 'Ce quart est déjà passé.'; end if;
  if not exists (select 1 from public.sched_weeks w where w.team = s.team and w.week_start = public.mf_week(s.day)) then raise exception 'Cet horaire n’est pas encore publié.'; end if;
  if exists (select 1 from public.shift_offers o where o.shift_id = s.id and o.status in ('ouvert','en approbation')) then raise exception 'Ce quart est déjà offert à tes collègues.'; end if;
  insert into public.shift_offers (shift_id, team, from_emp, day, start_t, end_t, reason)
  values (s.id, s.team, s.employee_id, s.day, s.start_t, s.end_t, left(coalesce(p_reason, ''), 300)) returning id into oid;
  return oid;
end $$;

-- Retirer l'offre (l'employé peut finalement travailler, ou la direction l'annule)
create or replace function public.cancel_offer(p_offer uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  update public.shift_offers set status = 'annulé', decided_at = now() where id = p_offer and status in ('ouvert','en approbation')
    and (from_emp = public.my_employee_id() or public.is_admin());
  if not found then raise exception 'Cette offre n’est plus ouverte.'; end if;
end $$;

-- Une collègue accepte le quart : il attend l'approbation de la direction
create or replace function public.accept_offer(p_offer uuid) returns void
language plpgsql security definer set search_path = public as $$
declare o public.shift_offers; me uuid := public.my_employee_id();
begin
  select * into o from public.shift_offers where id = p_offer for update;
  if not found or o.status <> 'ouvert' then raise exception 'Quelqu’un a déjà accepté ce quart.'; end if;
  if me is null or o.team is distinct from public.my_team() then raise exception 'Accès refusé.'; end if;
  if o.from_emp = me then raise exception 'C’est ton propre quart.'; end if;
  if exists (select 1 from public.offer_declines d where d.offer_id = o.id and d.employee_id = me) then raise exception 'Ce quart ne t’est plus proposé.'; end if;
  if o.day < current_date then raise exception 'Ce quart est déjà passé.'; end if;
  if not public.mf_is_free(me, o.day, o.start_t, o.end_t) then raise exception 'Tu travailles déjà ou tu n’es pas disponible à ce moment-là.'; end if;
  update public.shift_offers set status = 'en approbation', taken_by = me, taken_at = now() where id = o.id;
end $$;

-- Une collègue refuse : on ne lui propose plus ce quart
create or replace function public.decline_offer(p_offer uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from public.shift_offers o where o.id = p_offer and o.team = public.my_team()) then raise exception 'Accès refusé.'; end if;
  insert into public.offer_declines values (p_offer, public.my_employee_id()) on conflict do nothing;
end $$;

-- La direction approuve (l'horaire change) ou refuse (le quart redevient disponible)
create or replace function public.decide_offer(p_offer uuid, p_ok boolean) returns void
language plpgsql security definer set search_path = public as $$
declare o public.shift_offers;
begin
  if not public.is_admin() then raise exception 'Accès refusé.'; end if;
  select * into o from public.shift_offers where id = p_offer for update;
  if not found or o.status <> 'en approbation' then raise exception 'Ce remplacement n’attend plus d’approbation.'; end if;
  if p_ok then
    if not public.mf_is_free(o.taken_by, o.day, o.start_t, o.end_t) then raise exception 'Cette personne travaille déjà ou n’est plus disponible à ce moment-là.'; end if;
    update public.shifts set employee_id = o.taken_by where id = o.shift_id;
    update public.shift_offers set status = 'approuvé', decided_at = now() where id = o.id;
  else
    insert into public.offer_declines values (o.id, o.taken_by) on conflict do nothing;
    update public.shift_offers set status = 'ouvert', taken_by = null, taken_at = null, decided_at = now() where id = o.id;
  end if;
end $$;

-- Annuler ma demande de non-disponibilité (seulement si elle n'a pas encore de réponse)
create or replace function public.cancel_unavail(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  update public.unavails set status = 'annulée' where id = p_id and employee_id = public.my_employee_id() and status = 'en attente';
  if not found then raise exception 'Cette demande ne peut plus être annulée.'; end if;
end $$;

-- J'ai vu la réponse à mes demandes
create or replace function public.seen_unavails() returns void
language sql security definer set search_path = public as $$
  update public.unavails set seen = true where employee_id = public.my_employee_id() and status in ('acceptée','refusée') and not seen;
$$;

-- J'ai lu la discussion
create or replace function public.team_read() returns void
language sql security definer set search_path = public as $$
  insert into public.team_reads (employee_id, last_read) select public.my_employee_id(), now() where public.my_employee_id() is not null
  on conflict (employee_id) do update set last_read = now();
$$;

-- Publier une semaine : la rend visible et retourne les avis à envoyer (un par employé touché)
create or replace function public.publish_week(p_team text, p_week date) returns setof uuid
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Accès refusé.'; end if;
  if extract(dow from p_week) <> 0 then raise exception 'Semaine invalide.'; end if;
  insert into public.sched_weeks (team, week_start) values (p_team, p_week)
    on conflict (team, week_start) do update set published_at = now();
  return query
    with d as (delete from public.sched_dirty where team = p_team and week_start = p_week returning employee_id)
    insert into public.sched_pubs (team, week_start, employee_id)
    select p_team, p_week, d.employee_id from d join public.employees e on e.id = d.employee_id and e.active
    returning id;
end $$;

grant execute on function public.team_members(), public.offer_shift(uuid, text), public.cancel_offer(uuid), public.accept_offer(uuid),
  public.decline_offer(uuid), public.decide_offer(uuid, boolean), public.cancel_unavail(uuid), public.seen_unavails(), public.team_read(), public.publish_week(text, date) to authenticated;

-- ---------- Sécurité ligne par ligne ----------
alter table public.shifts       enable row level security;
alter table public.sched_weeks  enable row level security;
alter table public.sched_dirty  enable row level security;
alter table public.sched_pubs   enable row level security;
alter table public.unavails     enable row level security;
alter table public.shift_offers   enable row level security;
alter table public.offer_declines enable row level security;
alter table public.team_msgs    enable row level security;
alter table public.team_reads   enable row level security;

do $$ declare r record; begin
  for r in select policyname, tablename from pg_policies where schemaname = 'public' and policyname like 'mf8_%' loop
    execute format('drop policy %I on public.%I', r.policyname, r.tablename);
  end loop;
end $$;

-- quarts : la direction fait tout; l'employé voit ses quarts publiés et, ces jours-là seulement, ceux de ses collègues
create policy mf8_sh_admin on public.shifts for all to authenticated using (public.is_admin()) with check (public.is_admin());
create policy mf8_sh_read  on public.shifts for select to authenticated
  using (team = public.my_team() and exists (select 1 from public.sched_weeks w where w.team = shifts.team and w.week_start = public.mf_week(shifts.day))
         and (employee_id = public.my_employee_id() or public.mf_i_work(day)));
create policy mf8_wk_admin on public.sched_weeks for all to authenticated using (public.is_admin()) with check (public.is_admin());
create policy mf8_wk_read  on public.sched_weeks for select to authenticated using (team = public.my_team());
create policy mf8_dirty    on public.sched_dirty for select to authenticated using (public.is_admin());
create policy mf8_pubs     on public.sched_pubs for select to authenticated using (public.is_admin());

-- non-disponibilités : l'employé voit et crée les siennes; la direction répond
create policy mf8_un_admin on public.unavails for all to authenticated using (public.is_admin()) with check (public.is_admin());
create policy mf8_un_read  on public.unavails for select to authenticated using (employee_id = public.my_employee_id());
create policy mf8_un_ins   on public.unavails for insert to authenticated
  with check (employee_id = public.my_employee_id() and public.my_team() is not null and status = 'en attente'
              and admin_msg = '' and decided_at is null and not seen and day >= current_date);

-- quarts à remplacer : visibles par l'équipe; tout passe par les fonctions ci-dessus
create policy mf8_of_admin on public.shift_offers for all to authenticated using (public.is_admin()) with check (public.is_admin());
create policy mf8_of_read  on public.shift_offers for select to authenticated using (team = public.my_team());
create policy mf8_od_read  on public.offer_declines for select to authenticated using (employee_id = public.my_employee_id() or public.is_admin());

-- discussion : chaque équipe voit et écrit dans la sienne; la direction voit tout et peut retirer un message
create policy mf8_tm_admin on public.team_msgs for all to authenticated using (public.is_admin()) with check (public.is_admin() and from_admin);
create policy mf8_tm_read  on public.team_msgs for select to authenticated using (team = public.my_team());
create policy mf8_tm_ins   on public.team_msgs for insert to authenticated
  with check (team = public.my_team() and from_emp = public.my_employee_id() and not from_admin);
create policy mf8_tm_del   on public.team_msgs for delete to authenticated using (from_emp = public.my_employee_id());
create policy mf8_tr       on public.team_reads for select to authenticated using (employee_id = public.my_employee_id() or public.is_admin());

-- Fin.
