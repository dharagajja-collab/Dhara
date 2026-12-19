-- ============================================================================
-- FLEETX — database schema, RLS policies, RPCs, triggers, realtime & storage
-- PostgreSQL / Supabase. Re-runnable (idempotent) migration.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 0. Helpers used by policies
-- ----------------------------------------------------------------------------
create or replace function public.jwt_email() returns text
language sql stable as $$
  select lower(coalesce(auth.jwt() ->> 'email', ''))
$$;

-- ----------------------------------------------------------------------------
-- 1. Tables
-- ----------------------------------------------------------------------------
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text not null default '',
  full_name text not null default '',
  avatar_url text,
  theme text not null default 'system' check (theme in ('light', 'dark', 'system')),
  notification_prefs jsonb not null default '{"assignments":true,"comments":true,"deadlines":true,"completions":true,"invites":true}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.workspaces (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 1 and 100),
  slug text not null unique,
  description text,
  created_by uuid not null references public.profiles(id) on delete cascade,
  version integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.workspace_members (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  role text not null default 'member' check (role in ('owner', 'admin', 'member')),
  status text not null default 'active' check (status in ('active', 'removed')),
  joined_at timestamptz not null default now(),
  unique (workspace_id, user_id)
);

create table if not exists public.workspace_invitations (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  email text not null,
  role text not null default 'member' check (role in ('admin', 'member')),
  token uuid not null default gen_random_uuid() unique,
  invited_by uuid not null references public.profiles(id) on delete cascade,
  status text not null default 'pending' check (status in ('pending', 'accepted', 'revoked', 'expired')),
  expires_at timestamptz not null default (now() + interval '7 days'),
  accepted_by uuid references public.profiles(id) on delete set null,
  accepted_at timestamptz,
  created_at timestamptz not null default now()
);

create table if not exists public.projects (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 120),
  description text not null default '',
  color text not null default '#6366f1',
  status text not null default 'active' check (status in ('active', 'archived')),
  start_date date,
  due_date date,
  created_by uuid not null references public.profiles(id) on delete cascade,
  version integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.project_members (
  project_id uuid not null references public.projects(id) on delete cascade,
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  added_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  primary key (project_id, user_id)
);

create table if not exists public.tasks (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  project_id uuid references public.projects(id) on delete set null,
  title text not null check (char_length(title) between 1 and 200),
  description text not null default '',
  status text not null default 'todo' check (status in ('todo', 'in_progress', 'in_review', 'completed', 'on_hold')),
  priority text not null default 'medium' check (priority in ('low', 'medium', 'high', 'urgent')),
  progress integer not null default 0 check (progress between 0 and 100),
  start_date date,
  due_date date,
  completed_at timestamptz,
  labels text[] not null default '{}',
  created_by uuid not null references public.profiles(id) on delete cascade,
  updated_by uuid references public.profiles(id) on delete set null,
  version integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.task_assignees (
  task_id uuid not null references public.tasks(id) on delete cascade,
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  assigned_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  primary key (task_id, user_id)
);

create table if not exists public.task_comments (
  id uuid primary key default gen_random_uuid(),
  task_id uuid not null references public.tasks(id) on delete cascade,
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  author_id uuid not null references public.profiles(id) on delete cascade,
  body text not null check (char_length(body) between 1 and 5000),
  client_id uuid,
  edited boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.task_attachments (
  id uuid primary key default gen_random_uuid(),
  task_id uuid not null references public.tasks(id) on delete cascade,
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  storage_path text not null,
  file_name text not null,
  file_size bigint not null default 0,
  mime_type text not null default 'application/octet-stream',
  uploaded_by uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now()
);

create table if not exists public.task_activity (
  id uuid primary key default gen_random_uuid(),
  task_id uuid not null references public.tasks(id) on delete cascade,
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  actor_id uuid references public.profiles(id) on delete set null,
  action text not null check (action in (
    'created', 'updated', 'status_changed', 'priority_changed', 'due_date_changed',
    'assigned', 'unassigned', 'commented', 'attachment_added', 'attachment_removed'
  )),
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create table if not exists public.notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  workspace_id uuid references public.workspaces(id) on delete cascade,
  task_id uuid references public.tasks(id) on delete set null,
  type text not null check (type in (
    'task_assigned', 'task_reassigned', 'task_comment', 'task_completed',
    'deadline_soon', 'workspace_invite', 'invitation_accepted', 'added_to_project'
  )),
  title text not null,
  body text not null default '',
  data jsonb not null default '{}'::jsonb,
  read_at timestamptz,
  created_at timestamptz not null default now()
);

-- ----------------------------------------------------------------------------
-- 2. Indexes
-- ----------------------------------------------------------------------------
create index if not exists idx_workspace_members_user on public.workspace_members (user_id) where status = 'active';
create index if not exists idx_workspace_members_ws on public.workspace_members (workspace_id);
create index if not exists idx_invitations_ws on public.workspace_invitations (workspace_id, status);
create index if not exists idx_invitations_email on public.workspace_invitations (lower(email), status);
create unique index if not exists uq_invitation_pending on public.workspace_invitations (workspace_id, lower(email)) where status = 'pending';

create index if not exists idx_projects_ws on public.projects (workspace_id, status);
create index if not exists idx_project_members_ws on public.project_members (workspace_id);
create index if not exists idx_project_members_user on public.project_members (user_id);

create index if not exists idx_tasks_ws_status on public.tasks (workspace_id, status);
create index if not exists idx_tasks_ws_due on public.tasks (workspace_id, due_date);
create index if not exists idx_tasks_ws_project on public.tasks (workspace_id, project_id);
create index if not exists idx_tasks_created_by on public.tasks (created_by);
create index if not exists idx_task_assignees_ws on public.task_assignees (workspace_id);
create index if not exists idx_task_assignees_user on public.task_assignees (user_id);
create index if not exists idx_task_assignees_task on public.task_assignees (task_id);
create index if not exists idx_task_comments_task on public.task_comments (task_id, created_at);
create index if not exists idx_task_comments_ws on public.task_comments (workspace_id);
create unique index if not exists idx_task_comments_client on public.task_comments (client_id) where client_id is not null;
create index if not exists idx_task_attachments_task on public.task_attachments (task_id, created_at);
create index if not exists idx_task_activity_task on public.task_activity (task_id, created_at desc);
create index if not exists idx_task_activity_ws on public.task_activity (workspace_id, created_at desc);
create index if not exists idx_notifications_user on public.notifications (user_id, created_at desc);
create index if not exists idx_notifications_unread on public.notifications (user_id) where read_at is null;

-- ----------------------------------------------------------------------------
-- 3. Small trigger helpers
-- ----------------------------------------------------------------------------
create or replace function public.touch_updated_at() returns trigger
language plpgsql as $$
begin
  new.updated_at := now();
  return new;
end $$;

create or replace function public.bump_version() returns trigger
language plpgsql as $$
begin
  new.updated_at := now();
  new.version := coalesce(old.version, 0) + 1;
  return new;
end $$;

create or replace function public.profiles_before_update() returns trigger
language plpgsql as $$
begin
  new.id := old.id;
  new.email := old.email;
  new.created_at := old.created_at;
  new.updated_at := now();
  return new;
end $$;

drop trigger if exists trg_profiles_before_update on public.profiles;
create trigger trg_profiles_before_update before update on public.profiles
for each row execute function public.profiles_before_update();

-- Auto-create a profile for every new auth user (works for email/password, OAuth and OTP sign-ups)
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  insert into public.profiles (id, email, full_name, avatar_url)
  values (
    new.id,
    lower(coalesce(new.email, '')),
    coalesce(
      nullif(btrim(coalesce(new.raw_user_meta_data ->> 'full_name', '')), ''),
      nullif(btrim(coalesce(new.raw_user_meta_data ->> 'name', '')), ''),
      split_part(coalesce(new.email, 'user'), '@', 1)
    ),
    coalesce(new.raw_user_meta_data ->> 'avatar_url', new.raw_user_meta_data ->> 'picture')
  )
  on conflict (id) do nothing;
  return new;
end $$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
for each row execute function public.handle_new_user();

-- ----------------------------------------------------------------------------
-- 4. Authorization helpers (SECURITY DEFINER so they can read membership safely)
-- ----------------------------------------------------------------------------
create or replace function public.is_workspace_member(ws uuid) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select exists (
    select 1 from public.workspace_members m
    where m.workspace_id = ws and m.user_id = auth.uid() and m.status = 'active'
  );
$$;

create or replace function public.workspace_role(ws uuid) returns text
language sql stable security definer set search_path = public, pg_temp as $$
  select m.role from public.workspace_members m
  where m.workspace_id = ws and m.user_id = auth.uid() and m.status = 'active'
  limit 1;
$$;

create or replace function public.is_workspace_admin(ws uuid) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(public.workspace_role(ws) in ('owner', 'admin'), false);
$$;

create or replace function public.is_workspace_owner(ws uuid) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select public.workspace_role(ws) = 'owner';
$$;

create or replace function public.is_active_member(ws uuid, usr uuid) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select exists (
    select 1 from public.workspace_members m
    where m.workspace_id = ws and m.user_id = usr and m.status = 'active'
  );
$$;

create or replace function public.shares_workspace_with(target uuid) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select exists (
    select 1
    from public.workspace_members a
    join public.workspace_members b on a.workspace_id = b.workspace_id
    where a.user_id = auth.uid() and a.status = 'active'
      and b.user_id = target and b.status = 'active'
  );
$$;

create or replace function public.task_belongs_to(task uuid, ws uuid) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select exists (select 1 from public.tasks t where t.id = task and t.workspace_id = ws);
$$;

create or replace function public.project_belongs_to(proj uuid, ws uuid) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select exists (select 1 from public.projects p where p.id = proj and p.workspace_id = ws);
$$;

-- ----------------------------------------------------------------------------
-- 5. RLS policies
-- ----------------------------------------------------------------------------
alter table public.profiles enable row level security;
alter table public.workspaces enable row level security;
alter table public.workspace_members enable row level security;
alter table public.workspace_invitations enable row level security;
alter table public.projects enable row level security;
alter table public.project_members enable row level security;
alter table public.tasks enable row level security;
alter table public.task_assignees enable row level security;
alter table public.task_comments enable row level security;
alter table public.task_attachments enable row level security;
alter table public.task_activity enable row level security;
alter table public.notifications enable row level security;

-- profiles -------------------------------------------------------------------
drop policy if exists profiles_select on public.profiles;
create policy profiles_select on public.profiles for select to authenticated
using (id = auth.uid() or public.shares_workspace_with(id));

drop policy if exists profiles_insert on public.profiles;
create policy profiles_insert on public.profiles for insert to authenticated
with check (id = auth.uid());

drop policy if exists profiles_update on public.profiles;
create policy profiles_update on public.profiles for update to authenticated
using (id = auth.uid()) with check (id = auth.uid());

-- workspaces -----------------------------------------------------------------
drop policy if exists workspaces_select on public.workspaces;
create policy workspaces_select on public.workspaces for select to authenticated
using (public.is_workspace_member(id));

drop policy if exists workspaces_insert on public.workspaces;
create policy workspaces_insert on public.workspaces for insert to authenticated
with check (created_by = auth.uid());

drop policy if exists workspaces_update on public.workspaces;
create policy workspaces_update on public.workspaces for update to authenticated
using (public.is_workspace_admin(id)) with check (public.is_workspace_admin(id));

drop policy if exists workspaces_delete on public.workspaces;
create policy workspaces_delete on public.workspaces for delete to authenticated
using (public.is_workspace_owner(id));

-- workspace_members ----------------------------------------------------------
drop policy if exists workspace_members_select on public.workspace_members;
create policy workspace_members_select on public.workspace_members for select to authenticated
using (user_id = auth.uid() or public.is_workspace_member(workspace_id));

drop policy if exists workspace_members_insert on public.workspace_members;
create policy workspace_members_insert on public.workspace_members for insert to authenticated
with check (public.is_workspace_admin(workspace_id) and public.is_active_member(workspace_id, user_id));

drop policy if exists workspace_members_update on public.workspace_members;
create policy workspace_members_update on public.workspace_members for update to authenticated
using (public.is_workspace_owner(workspace_id)) with check (public.is_workspace_owner(workspace_id));

drop policy if exists workspace_members_delete on public.workspace_members;
create policy workspace_members_delete on public.workspace_members for delete to authenticated
using (public.is_workspace_admin(workspace_id));

-- workspace_invitations ------------------------------------------------------
drop policy if exists invitations_select on public.workspace_invitations;
create policy invitations_select on public.workspace_invitations for select to authenticated
using (public.is_workspace_admin(workspace_id) or lower(email) = public.jwt_email());

drop policy if exists invitations_insert on public.workspace_invitations;
create policy invitations_insert on public.workspace_invitations for insert to authenticated
with check (public.is_workspace_admin(workspace_id) and invited_by = auth.uid());

drop policy if exists invitations_update on public.workspace_invitations;
create policy invitations_update on public.workspace_invitations for update to authenticated
using (public.is_workspace_admin(workspace_id)) with check (public.is_workspace_admin(workspace_id));

drop policy if exists invitations_delete on public.workspace_invitations;
create policy invitations_delete on public.workspace_invitations for delete to authenticated
using (public.is_workspace_admin(workspace_id));

-- projects -------------------------------------------------------------------
drop policy if exists projects_select on public.projects;
create policy projects_select on public.projects for select to authenticated
using (public.is_workspace_member(workspace_id));

drop policy if exists projects_insert on public.projects;
create policy projects_insert on public.projects for insert to authenticated
with check (public.is_workspace_member(workspace_id) and created_by = auth.uid());

drop policy if exists projects_update on public.projects;
create policy projects_update on public.projects for update to authenticated
using (public.is_workspace_member(workspace_id)) with check (public.is_workspace_member(workspace_id));

drop policy if exists projects_delete on public.projects;
create policy projects_delete on public.projects for delete to authenticated
using (public.is_workspace_admin(workspace_id));

-- project_members ------------------------------------------------------------
drop policy if exists project_members_select on public.project_members;
create policy project_members_select on public.project_members for select to authenticated
using (public.is_workspace_member(workspace_id));

drop policy if exists project_members_insert on public.project_members;
create policy project_members_insert on public.project_members for insert to authenticated
with check (public.is_workspace_member(workspace_id) and public.is_active_member(workspace_id, user_id));

drop policy if exists project_members_delete on public.project_members;
create policy project_members_delete on public.project_members for delete to authenticated
using (public.is_workspace_member(workspace_id));

-- tasks ----------------------------------------------------------------------
drop policy if exists tasks_select on public.tasks;
create policy tasks_select on public.tasks for select to authenticated
using (public.is_workspace_member(workspace_id));

drop policy if exists tasks_insert on public.tasks;
create policy tasks_insert on public.tasks for insert to authenticated
with check (
  public.is_workspace_member(workspace_id)
  and created_by = auth.uid()
  and (project_id is null or public.project_belongs_to(project_id, workspace_id))
);

drop policy if exists tasks_update on public.tasks;
create policy tasks_update on public.tasks for update to authenticated
using (public.is_workspace_member(workspace_id))
with check (
  public.is_workspace_member(workspace_id)
  and (project_id is null or public.project_belongs_to(project_id, workspace_id))
);

drop policy if exists tasks_delete on public.tasks;
create policy tasks_delete on public.tasks for delete to authenticated
using (public.is_workspace_member(workspace_id) and (created_by = auth.uid() or public.is_workspace_admin(workspace_id)));

-- task_assignees -------------------------------------------------------------
-- Any active workspace member may assign/unassign tasks to any active member.
drop policy if exists task_assignees_select on public.task_assignees;
create policy task_assignees_select on public.task_assignees for select to authenticated
using (public.is_workspace_member(workspace_id));

drop policy if exists task_assignees_insert on public.task_assignees;
create policy task_assignees_insert on public.task_assignees for insert to authenticated
with check (
  public.is_workspace_member(workspace_id)
  and public.is_active_member(workspace_id, user_id)
  and public.task_belongs_to(task_id, workspace_id)
);

drop policy if exists task_assignees_delete on public.task_assignees;
create policy task_assignees_delete on public.task_assignees for delete to authenticated
using (public.is_workspace_member(workspace_id));

-- task_comments --------------------------------------------------------------
drop policy if exists task_comments_select on public.task_comments;
create policy task_comments_select on public.task_comments for select to authenticated
using (public.is_workspace_member(workspace_id));

drop policy if exists task_comments_insert on public.task_comments;
create policy task_comments_insert on public.task_comments for insert to authenticated
with check (
  public.is_workspace_member(workspace_id)
  and author_id = auth.uid()
  and public.task_belongs_to(task_id, workspace_id)
);

drop policy if exists task_comments_update on public.task_comments;
create policy task_comments_update on public.task_comments for update to authenticated
using (author_id = auth.uid() and public.is_workspace_member(workspace_id))
with check (author_id = auth.uid() and public.is_workspace_member(workspace_id));

drop policy if exists task_comments_delete on public.task_comments;
create policy task_comments_delete on public.task_comments for delete to authenticated
using (public.is_workspace_member(workspace_id) and (author_id = auth.uid() or public.is_workspace_admin(workspace_id)));

-- task_attachments -----------------------------------------------------------
drop policy if exists task_attachments_select on public.task_attachments;
create policy task_attachments_select on public.task_attachments for select to authenticated
using (public.is_workspace_member(workspace_id));

drop policy if exists task_attachments_insert on public.task_attachments;
create policy task_attachments_insert on public.task_attachments for insert to authenticated
with check (
  public.is_workspace_member(workspace_id)
  and uploaded_by = auth.uid()
  and public.task_belongs_to(task_id, workspace_id)
);

drop policy if exists task_attachments_delete on public.task_attachments;
create policy task_attachments_delete on public.task_attachments for delete to authenticated
using (public.is_workspace_member(workspace_id) and (uploaded_by = auth.uid() or public.is_workspace_admin(workspace_id)));

-- task_activity --------------------------------------------------------------
drop policy if exists task_activity_select on public.task_activity;
create policy task_activity_select on public.task_activity for select to authenticated
using (public.is_workspace_member(workspace_id));

drop policy if exists task_activity_insert on public.task_activity;
create policy task_activity_insert on public.task_activity for insert to authenticated
with check (
  public.is_workspace_member(workspace_id)
  and (actor_id is null or actor_id = auth.uid())
  and public.task_belongs_to(task_id, workspace_id)
);

-- notifications --------------------------------------------------------------
drop policy if exists notifications_select on public.notifications;
create policy notifications_select on public.notifications for select to authenticated
using (user_id = auth.uid());

-- Notifications are created only by SECURITY DEFINER triggers/RPCs.
drop policy if exists notifications_insert on public.notifications;
create policy notifications_insert on public.notifications for insert to authenticated
with check (false);

drop policy if exists notifications_update on public.notifications;
create policy notifications_update on public.notifications for update to authenticated
using (user_id = auth.uid()) with check (user_id = auth.uid());

drop policy if exists notifications_delete on public.notifications;
create policy notifications_delete on public.notifications for delete to authenticated
using (user_id = auth.uid());

-- ----------------------------------------------------------------------------
-- 6. Notification + activity triggers
-- ----------------------------------------------------------------------------
create or replace function public.push_notification(
  p_user uuid, p_ws uuid, p_task uuid, p_type text, p_title text, p_body text, p_data jsonb default '{}'::jsonb
) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if p_user is null then return; end if;
  insert into public.notifications (user_id, workspace_id, task_id, type, title, body, data)
  values (p_user, p_ws, p_task, p_type, p_title, left(coalesce(p_body, ''), 400), coalesce(p_data, '{}'::jsonb));
end $$;

-- tasks: insert --------------------------------------------------------------
create or replace function public.tasks_before_insert() returns trigger
language plpgsql set search_path = public, pg_temp as $$
begin
  new.title := btrim(coalesce(new.title, ''));
  if char_length(new.title) < 1 then
    raise exception 'Task title is required' using errcode = 'check_violation';
  end if;
  new.description := coalesce(new.description, '');
  new.labels := coalesce(new.labels, '{}');
  new.version := 1;
  new.created_by := coalesce(auth.uid(), new.created_by);
  new.created_at := now();
  new.updated_at := now();
  if new.status = 'completed' then
    new.completed_at := now();
    new.progress := 100;
  end if;
  return new;
end $$;

drop trigger if exists trg_tasks_before_insert on public.tasks;
create trigger trg_tasks_before_insert before insert on public.tasks
for each row execute function public.tasks_before_insert();

create or replace function public.tasks_after_insert() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  insert into public.task_activity (task_id, workspace_id, actor_id, action, details)
  values (new.id, new.workspace_id, coalesce(auth.uid(), new.created_by), 'created',
          jsonb_build_object('title', new.title, 'status', new.status, 'priority', new.priority));
  return null;
end $$;

drop trigger if exists trg_tasks_after_insert on public.tasks;
create trigger trg_tasks_after_insert after insert on public.tasks
for each row execute function public.tasks_after_insert();

-- tasks: update --------------------------------------------------------------
create or replace function public.tasks_before_update() returns trigger
language plpgsql set search_path = public, pg_temp as $$
begin
  if new.workspace_id is distinct from old.workspace_id then
    raise exception 'The workspace of a task cannot be changed' using errcode = 'check_violation';
  end if;
  new.created_by := old.created_by;
  new.created_at := old.created_at;
  new.title := btrim(coalesce(new.title, ''));
  if char_length(new.title) < 1 then
    raise exception 'Task title is required' using errcode = 'check_violation';
  end if;

  if new.status = 'completed' and old.status <> 'completed' then
    new.completed_at := now();
    new.progress := 100;
  elsif old.status = 'completed' and new.status <> 'completed' then
    new.completed_at := null;
    if new.progress = 100 then
      new.progress := 50;
    end if;
  end if;

  new.version := old.version + 1;
  new.updated_at := now();
  new.updated_by := coalesce(auth.uid(), new.updated_by, old.updated_by);
  return new;
end $$;

drop trigger if exists trg_tasks_before_update on public.tasks;
create trigger trg_tasks_before_update before update on public.tasks
for each row execute function public.tasks_before_update();

create or replace function public.tasks_after_update() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  actor uuid := coalesce(auth.uid(), new.updated_by, new.created_by);
  changed text[] := '{}';
  rec record;
begin
  if old.status is distinct from new.status then
    insert into public.task_activity (task_id, workspace_id, actor_id, action, details)
    values (new.id, new.workspace_id, actor, 'status_changed',
            jsonb_build_object('from', old.status, 'to', new.status));

    if new.status = 'completed' then
      for rec in
        select distinct uid from (
          select new.created_by as uid
          union
          select a.user_id as uid from public.task_assignees a where a.task_id = new.id
        ) s
        where uid is not null and uid <> actor
      loop
        if public.is_active_member(new.workspace_id, rec.uid) then
          perform public.push_notification(
            rec.uid, new.workspace_id, new.id, 'task_completed',
            'Task completed', new.title,
            jsonb_build_object('task_id', new.id, 'workspace_id', new.workspace_id, 'completed_by', actor)
          );
        end if;
      end loop;
    end if;
  end if;

  if old.priority is distinct from new.priority then
    insert into public.task_activity (task_id, workspace_id, actor_id, action, details)
    values (new.id, new.workspace_id, actor, 'priority_changed',
            jsonb_build_object('from', old.priority, 'to', new.priority));
  end if;

  if old.due_date is distinct from new.due_date then
    insert into public.task_activity (task_id, workspace_id, actor_id, action, details)
    values (new.id, new.workspace_id, actor, 'due_date_changed',
            jsonb_build_object('from', old.due_date, 'to', new.due_date));
  end if;

  if old.title is distinct from new.title then changed := array_append(changed, 'title'); end if;
  if old.description is distinct from new.description then changed := array_append(changed, 'description'); end if;
  if old.project_id is distinct from new.project_id then changed := array_append(changed, 'project'); end if;
  if old.start_date is distinct from new.start_date then changed := array_append(changed, 'start_date'); end if;
  if old.progress is distinct from new.progress then changed := array_append(changed, 'progress'); end if;
  if old.labels is distinct from new.labels then changed := array_append(changed, 'labels'); end if;

  if coalesce(array_length(changed, 1), 0) > 0 then
    insert into public.task_activity (task_id, workspace_id, actor_id, action, details)
    values (new.id, new.workspace_id, actor, 'updated', jsonb_build_object('fields', to_jsonb(changed)));
  end if;

  return null;
end $$;

drop trigger if exists trg_tasks_after_update on public.tasks;
create trigger trg_tasks_after_update after update on public.tasks
for each row execute function public.tasks_after_update();

-- task_assignees triggers ----------------------------------------------------
create or replace function public.task_assignees_after_insert() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  actor uuid := coalesce(new.assigned_by, auth.uid());
  t public.tasks;
  reassigned boolean := coalesce(current_setting('fleetx.reassign', true), '') = 'true';
begin
  select * into t from public.tasks where id = new.task_id;
  if t.id is null then return null; end if;

  insert into public.task_activity (task_id, workspace_id, actor_id, action, details)
  values (new.task_id, new.workspace_id, actor, 'assigned', jsonb_build_object('user_id', new.user_id));

  if new.user_id <> actor and public.is_active_member(new.workspace_id, new.user_id) then
    perform public.push_notification(
      new.user_id, new.workspace_id, new.task_id,
      case when reassigned then 'task_reassigned' else 'task_assigned' end,
      case when reassigned then 'Task reassigned to you' else 'Task assigned to you' end,
      t.title,
      jsonb_build_object('task_id', t.id, 'workspace_id', t.workspace_id, 'assigned_by', actor, 'task_title', t.title)
    );
  end if;
  return null;
end $$;

drop trigger if exists trg_task_assignees_after_insert on public.task_assignees;
create trigger trg_task_assignees_after_insert after insert on public.task_assignees
for each row execute function public.task_assignees_after_insert();

create or replace function public.task_assignees_after_delete() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  actor uuid := auth.uid();
  t public.tasks;
begin
  select * into t from public.tasks where id = old.task_id;
  if t.id is null then return null; end if;

  insert into public.task_activity (task_id, workspace_id, actor_id, action, details)
  values (old.task_id, old.workspace_id, actor, 'unassigned', jsonb_build_object('user_id', old.user_id));

  if actor is not null and old.user_id <> actor and public.is_active_member(old.workspace_id, old.user_id) then
    perform public.push_notification(
      old.user_id, old.workspace_id, old.task_id, 'task_reassigned',
      'You were unassigned from a task', t.title,
      jsonb_build_object('task_id', t.id, 'workspace_id', t.workspace_id, 'task_title', t.title)
    );
  end if;
  return null;
end $$;

drop trigger if exists trg_task_assignees_after_delete on public.task_assignees;
create trigger trg_task_assignees_after_delete after delete on public.task_assignees
for each row execute function public.task_assignees_after_delete();

-- task_comments triggers -----------------------------------------------------
create or replace function public.task_comments_before_insert() returns trigger
language plpgsql set search_path = public, pg_temp as $$
begin
  new.body := btrim(coalesce(new.body, ''));
  if char_length(new.body) < 1 then
    raise exception 'Comment cannot be empty' using errcode = 'check_violation';
  end if;
  if char_length(new.body) > 5000 then
    raise exception 'Comment is too long (5000 characters max)' using errcode = 'check_violation';
  end if;
  new.author_id := coalesce(auth.uid(), new.author_id);
  new.edited := false;
  return new;
end $$;

drop trigger if exists trg_task_comments_before_insert on public.task_comments;
create trigger trg_task_comments_before_insert before insert on public.task_comments
for each row execute function public.task_comments_before_insert();

create or replace function public.task_comments_before_update() returns trigger
language plpgsql set search_path = public, pg_temp as $$
begin
  new.task_id := old.task_id;
  new.workspace_id := old.workspace_id;
  new.author_id := old.author_id;
  new.created_at := old.created_at;
  new.updated_at := now();
  new.body := btrim(coalesce(new.body, ''));
  if char_length(new.body) < 1 then
    raise exception 'Comment cannot be empty' using errcode = 'check_violation';
  end if;
  new.edited := true;
  return new;
end $$;

drop trigger if exists trg_task_comments_before_update on public.task_comments;
create trigger trg_task_comments_before_update before update on public.task_comments
for each row execute function public.task_comments_before_update();

create or replace function public.task_comments_after_insert() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  t public.tasks;
  author_name text;
  rec record;
begin
  select * into t from public.tasks where id = new.task_id;
  if t.id is null then return null; end if;

  insert into public.task_activity (task_id, workspace_id, actor_id, action, details)
  values (new.task_id, new.workspace_id, new.author_id, 'commented',
          jsonb_build_object('comment_id', new.id, 'preview', left(new.body, 140)));

  select full_name into author_name from public.profiles where id = new.author_id;

  for rec in
    select distinct uid from (
      select t.created_by as uid
      union
      select a.user_id as uid from public.task_assignees a where a.task_id = new.task_id
    ) s
    where uid is not null and uid <> new.author_id
  loop
    if public.is_active_member(new.workspace_id, rec.uid) then
      perform public.push_notification(
        rec.uid, new.workspace_id, new.task_id, 'task_comment',
        coalesce(nullif(author_name, ''), 'A teammate') || ' commented on a task',
        left(new.body, 200),
        jsonb_build_object('task_id', new.task_id, 'workspace_id', new.workspace_id, 'comment_id', new.id, 'task_title', t.title)
      );
    end if;
  end loop;
  return null;
end $$;

drop trigger if exists trg_task_comments_after_insert on public.task_comments;
create trigger trg_task_comments_after_insert after insert on public.task_comments
for each row execute function public.task_comments_after_insert();

-- task_attachments triggers --------------------------------------------------
create or replace function public.task_attachments_after_insert() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if exists (select 1 from public.tasks where id = new.task_id) then
    insert into public.task_activity (task_id, workspace_id, actor_id, action, details)
    values (new.task_id, new.workspace_id, new.uploaded_by, 'attachment_added', jsonb_build_object('file_name', new.file_name));
  end if;
  return null;
end $$;

drop trigger if exists trg_task_attachments_after_insert on public.task_attachments;
create trigger trg_task_attachments_after_insert after insert on public.task_attachments
for each row execute function public.task_attachments_after_insert();

create or replace function public.task_attachments_after_delete() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if exists (select 1 from public.tasks where id = old.task_id) then
    insert into public.task_activity (task_id, workspace_id, actor_id, action, details)
    values (old.task_id, old.workspace_id, auth.uid(), 'attachment_removed', jsonb_build_object('file_name', old.file_name));
  end if;
  return null;
end $$;

drop trigger if exists trg_task_attachments_after_delete on public.task_attachments;
create trigger trg_task_attachments_after_delete after delete on public.task_attachments
for each row execute function public.task_attachments_after_delete();

-- project_members trigger ----------------------------------------------------
create or replace function public.project_members_after_insert() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  pname text;
  actor uuid := coalesce(new.added_by, auth.uid());
begin
  if new.user_id = actor or not public.is_active_member(new.workspace_id, new.user_id) then
    return null;
  end if;
  select name into pname from public.projects where id = new.project_id;
  if pname is not null then
    perform public.push_notification(
      new.user_id, new.workspace_id, null, 'added_to_project',
      'Added to project', pname,
      jsonb_build_object('project_id', new.project_id, 'workspace_id', new.workspace_id, 'project_name', pname)
    );
  end if;
  return null;
end $$;

drop trigger if exists trg_project_members_after_insert on public.project_members;
create trigger trg_project_members_after_insert after insert on public.project_members
for each row execute function public.project_members_after_insert();

-- workspace triggers ---------------------------------------------------------
create or replace function public.workspaces_before_insert() returns trigger
language plpgsql set search_path = public, pg_temp as $$
begin
  new.name := btrim(coalesce(new.name, ''));
  if char_length(new.name) < 1 or char_length(new.name) > 100 then
    raise exception 'Workspace name must be 1-100 characters' using errcode = 'check_violation';
  end if;
  new.created_by := coalesce(auth.uid(), new.created_by);
  new.version := 1;
  if new.slug is null or btrim(new.slug) = '' then
    new.slug := trim(both '-' from lower(regexp_replace(new.name, '[^a-zA-Z0-9]+', '-', 'g')))
      || '-' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 6);
  end if;
  return new;
end $$;

drop trigger if exists trg_workspaces_before_insert on public.workspaces;
create trigger trg_workspaces_before_insert before insert on public.workspaces
for each row execute function public.workspaces_before_insert();

drop trigger if exists trg_workspaces_bump on public.workspaces;
create trigger trg_workspaces_bump before update on public.workspaces
for each row execute function public.bump_version();

-- projects triggers ----------------------------------------------------------
create or replace function public.projects_before_insert() returns trigger
language plpgsql set search_path = public, pg_temp as $$
begin
  new.name := btrim(coalesce(new.name, ''));
  if char_length(new.name) < 1 or char_length(new.name) > 120 then
    raise exception 'Project name must be 1-120 characters' using errcode = 'check_violation';
  end if;
  new.created_by := coalesce(auth.uid(), new.created_by);
  new.version := 1;
  return new;
end $$;

drop trigger if exists trg_projects_before_insert on public.projects;
create trigger trg_projects_before_insert before insert on public.projects
for each row execute function public.projects_before_insert();

create or replace function public.projects_before_update() returns trigger
language plpgsql set search_path = public, pg_temp as $$
begin
  if new.workspace_id is distinct from old.workspace_id then
    raise exception 'The workspace of a project cannot be changed' using errcode = 'check_violation';
  end if;
  new.created_by := old.created_by;
  new.created_at := old.created_at;
  new.name := btrim(coalesce(new.name, ''));
  if char_length(new.name) < 1 then
    raise exception 'Project name is required' using errcode = 'check_violation';
  end if;
  new.version := old.version + 1;
  new.updated_at := now();
  return new;
end $$;

drop trigger if exists trg_projects_before_update on public.projects;
create trigger trg_projects_before_update before update on public.projects
for each row execute function public.projects_before_update();

-- invitations triggers -------------------------------------------------------
create or replace function public.invitations_after_insert() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  ws_name text;
  inviter_name text;
  target uuid;
begin
  select name into ws_name from public.workspaces where id = new.workspace_id;
  select full_name into inviter_name from public.profiles where id = new.invited_by;
  select id into target from public.profiles where lower(email) = lower(new.email) limit 1;

  if target is not null then
    perform public.push_notification(
      target, new.workspace_id, null, 'workspace_invite',
      'You have been invited to ' || coalesce(ws_name, 'a workspace'),
      coalesce(nullif(inviter_name, ''), 'A teammate') || ' invited you to join as ' || new.role || '.',
      jsonb_build_object(
        'invitation_id', new.id, 'token', new.token, 'workspace_id', new.workspace_id,
        'workspace_name', ws_name, 'role', new.role, 'email', new.email
      )
    );
  end if;
  return null;
end $$;

drop trigger if exists trg_invitations_after_insert on public.workspace_invitations;
create trigger trg_invitations_after_insert after insert on public.workspace_invitations
for each row execute function public.invitations_after_insert();

create or replace function public.invitations_after_update() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  member_name text;
begin
  if new.status = 'accepted' and old.status is distinct from 'accepted' then
    select full_name into member_name from public.profiles where id = new.accepted_by;
    perform public.push_notification(
      old.invited_by, new.workspace_id, null, 'invitation_accepted',
      coalesce(nullif(member_name, ''), new.email) || ' joined your workspace',
      'They accepted the invitation as ' || new.role || '.',
      jsonb_build_object('invitation_id', new.id, 'workspace_id', new.workspace_id, 'user_id', new.accepted_by, 'role', new.role)
    );
  end if;
  return null;
end $$;

drop trigger if exists trg_invitations_after_update on public.workspace_invitations;
create trigger trg_invitations_after_update after update on public.workspace_invitations
for each row execute function public.invitations_after_update();

-- ----------------------------------------------------------------------------
-- 7. RPC API (SECURITY DEFINER)
-- ----------------------------------------------------------------------------
create or replace function public.ensure_profile(p_uid uuid, p_email text) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  insert into public.profiles (id, email, full_name)
  values (p_uid, lower(coalesce(p_email, '')), split_part(coalesce(nullif(p_email, ''), 'user'), '@', 1))
  on conflict (id) do nothing;
end $$;

-- create_workspace -----------------------------------------------------------
create or replace function public.create_workspace(p_name text, p_description text default null)
returns public.workspaces
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_uid uuid := auth.uid();
  v_name text := btrim(coalesce(p_name, ''));
  v_row public.workspaces;
begin
  if v_uid is null then
    raise exception 'You must be signed in' using errcode = '28000';
  end if;
  if char_length(v_name) < 1 or char_length(v_name) > 100 then
    raise exception 'Workspace name must be 1-100 characters' using errcode = '22023';
  end if;
  perform public.ensure_profile(v_uid, public.jwt_email());
  insert into public.workspaces (name, description, created_by)
  values (v_name, nullif(btrim(coalesce(p_description, '')), ''), v_uid)
  returning * into v_row;
  insert into public.workspace_members (workspace_id, user_id, role, status)
  values (v_row.id, v_uid, 'owner', 'active');
  return v_row;
end $$;

-- invite_member --------------------------------------------------------------
create or replace function public.invite_member(p_workspace_id uuid, p_email text, p_role text default 'member')
returns public.workspace_invitations
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_uid uuid := auth.uid();
  v_email text := lower(btrim(coalesce(p_email, '')));
  v_row public.workspace_invitations;
begin
  if v_uid is null then raise exception 'You must be signed in' using errcode = '28000'; end if;
  if not public.is_workspace_admin(p_workspace_id) then
    raise exception 'Only workspace owners and admins can invite members' using errcode = '42501';
  end if;
  if coalesce(p_role, 'member') not in ('admin', 'member') then
    raise exception 'Invitations can only grant the admin or member role' using errcode = '22023';
  end if;
  if v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
    raise exception 'Enter a valid email address' using errcode = '22023';
  end if;
  if exists (
    select 1 from public.workspace_members m join public.profiles p on p.id = m.user_id
    where m.workspace_id = p_workspace_id and m.status = 'active' and lower(p.email) = v_email
  ) then
    raise exception 'This person is already an active member of the workspace' using errcode = '23505';
  end if;
  update public.workspace_invitations set status = 'revoked'
  where workspace_id = p_workspace_id and lower(email) = v_email and status = 'pending';
  insert into public.workspace_invitations (workspace_id, email, role, invited_by)
  values (p_workspace_id, v_email, coalesce(p_role, 'member'), v_uid)
  returning * into v_row;
  return v_row;
end $$;

-- get_invitation (token-gated lookup for the invite landing page) -----------
create or replace function public.get_invitation(p_token uuid)
returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  inv public.workspace_invitations;
  ws public.workspaces;
  inviter_name text;
  eff_status text;
begin
  select * into inv from public.workspace_invitations where token = p_token;
  if inv.id is null then return null; end if;
  select * into ws from public.workspaces where id = inv.workspace_id;
  select full_name into inviter_name from public.profiles where id = inv.invited_by;
  eff_status := inv.status;
  if eff_status = 'pending' and inv.expires_at < now() then eff_status := 'expired'; end if;
  return jsonb_build_object(
    'id', inv.id,
    'workspace_id', inv.workspace_id,
    'workspace_name', coalesce(ws.name, 'Workspace'),
    'workspace_description', ws.description,
    'role', inv.role,
    'email', inv.email,
    'status', eff_status,
    'expires_at', inv.expires_at,
    'invited_by_name', coalesce(nullif(inviter_name, ''), 'A teammate'),
    'member_count', (select count(*) from public.workspace_members m where m.workspace_id = inv.workspace_id and m.status = 'active')
  );
end $$;

-- accept_invitation ----------------------------------------------------------
create or replace function public.accept_invitation(p_token uuid)
returns uuid
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_uid uuid := auth.uid();
  v_email text := public.jwt_email();
  inv public.workspace_invitations;
begin
  if v_uid is null then raise exception 'You must be signed in' using errcode = '28000'; end if;
  select * into inv from public.workspace_invitations where token = p_token for update;
  if inv.id is null then
    raise exception 'Invitation not found' using errcode = 'P0002';
  end if;
  if inv.status <> 'pending' then
    if inv.status = 'accepted' and exists (
      select 1 from public.workspace_members where workspace_id = inv.workspace_id and user_id = v_uid and status = 'active'
    ) then
      return inv.workspace_id;
    end if;
    raise exception 'This invitation is no longer valid' using errcode = 'P0001';
  end if;
  if inv.expires_at < now() then
    update public.workspace_invitations set status = 'expired' where id = inv.id;
    raise exception 'This invitation has expired' using errcode = 'P0001';
  end if;
  if lower(inv.email) <> v_email then
    raise exception 'Sign in as % to accept this invitation', inv.email using errcode = '42501';
  end if;

  insert into public.workspace_members (workspace_id, user_id, role, status)
  values (inv.workspace_id, v_uid, inv.role, 'active')
  on conflict (workspace_id, user_id) do update
    set role = excluded.role, status = 'active', joined_at = now();

  update public.workspace_invitations
  set status = 'accepted', accepted_by = v_uid, accepted_at = now()
  where id = inv.id;

  return inv.workspace_id;
end $$;

-- revoke_invitation ----------------------------------------------------------
create or replace function public.revoke_invitation(p_id uuid)
returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  inv public.workspace_invitations;
begin
  select * into inv from public.workspace_invitations where id = p_id;
  if inv.id is null then raise exception 'Invitation not found' using errcode = 'P0002'; end if;
  if not public.is_workspace_admin(inv.workspace_id) then
    raise exception 'Only workspace owners and admins can revoke invitations' using errcode = '42501';
  end if;
  update public.workspace_invitations set status = 'revoked' where id = p_id and status = 'pending';
end $$;

-- update_member_role ---------------------------------------------------------
create or replace function public.update_member_role(p_workspace_id uuid, p_user_id uuid, p_role text)
returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_uid uuid := auth.uid();
  target public.workspace_members;
begin
  if v_uid is null then raise exception 'You must be signed in' using errcode = '28000'; end if;
  if not public.is_workspace_owner(p_workspace_id) then
    raise exception 'Only the workspace owner can change roles' using errcode = '42501';
  end if;
  if coalesce(p_role, '') not in ('owner', 'admin', 'member') then
    raise exception 'Invalid role' using errcode = '22023';
  end if;
  select * into target from public.workspace_members
  where workspace_id = p_workspace_id and user_id = p_user_id and status = 'active';
  if target.id is null then
    raise exception 'Member not found in this workspace' using errcode = 'P0002';
  end if;
  if p_role = 'owner' then
    if p_user_id = v_uid then return; end if;
    update public.workspace_members set role = 'admin' where workspace_id = p_workspace_id and user_id = v_uid;
    update public.workspace_members set role = 'owner' where workspace_id = p_workspace_id and user_id = p_user_id;
    return;
  end if;
  if target.role = 'owner' then
    raise exception 'Transfer ownership to another member instead of demoting the owner' using errcode = '22023';
  end if;
  update public.workspace_members set role = p_role where workspace_id = p_workspace_id and user_id = p_user_id;
end $$;

-- remove_member --------------------------------------------------------------
create or replace function public.remove_member(p_workspace_id uuid, p_user_id uuid)
returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_uid uuid := auth.uid();
  caller_role text := public.workspace_role(p_workspace_id);
  target public.workspace_members;
begin
  if v_uid is null then raise exception 'You must be signed in' using errcode = '28000'; end if;
  select * into target from public.workspace_members
  where workspace_id = p_workspace_id and user_id = p_user_id and status = 'active';
  if target.id is null then return; end if;
  if p_user_id <> v_uid and coalesce(caller_role, '') not in ('owner', 'admin') then
    raise exception 'Only workspace owners and admins can remove members' using errcode = '42501';
  end if;
  if target.role = 'owner' then
    raise exception 'The workspace owner cannot be removed' using errcode = '42501';
  end if;
  update public.workspace_members set status = 'removed'
  where workspace_id = p_workspace_id and user_id = p_user_id and status = 'active';
  delete from public.task_assignees where workspace_id = p_workspace_id and user_id = p_user_id;
  delete from public.project_members where workspace_id = p_workspace_id and user_id = p_user_id;
end $$;

-- create_task ----------------------------------------------------------------
create or replace function public.create_task(
  p_workspace_id uuid,
  p_title text,
  p_description text default '',
  p_project_id uuid default null,
  p_priority text default 'medium',
  p_start_date date default null,
  p_due_date date default null,
  p_labels text[] default '{}',
  p_assignee_ids uuid[] default '{}'
) returns public.tasks
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_uid uuid := auth.uid();
  v_title text := btrim(coalesce(p_title, ''));
  v_priority text := coalesce(p_priority, 'medium');
  v_labels text[];
  ids uuid[] := '{}';
  u uuid;
  t public.tasks;
begin
  if v_uid is null then raise exception 'You must be signed in' using errcode = '28000'; end if;
  if not public.is_workspace_member(p_workspace_id) then
    raise exception 'You do not have access to this workspace' using errcode = '42501';
  end if;
  if char_length(v_title) < 1 or char_length(v_title) > 200 then
    raise exception 'Task title must be 1-200 characters' using errcode = '22023';
  end if;
  if v_priority not in ('low', 'medium', 'high', 'urgent') then
    raise exception 'Invalid priority' using errcode = '22023';
  end if;
  if p_project_id is not null and not public.project_belongs_to(p_project_id, p_workspace_id) then
    raise exception 'Project does not belong to this workspace' using errcode = '22023';
  end if;
  if p_start_date is not null and p_due_date is not null and p_due_date < p_start_date then
    raise exception 'Due date cannot be before the start date' using errcode = '22023';
  end if;

  select coalesce(
    (select array_agg(x) from (
      select distinct left(btrim(l), 30) as x
      from unnest(coalesce(p_labels, '{}'::text[])) as l
      where btrim(coalesce(l, '')) <> ''
      limit 12
    ) s),
    '{}'::text[]
  ) into v_labels;

  select coalesce(array_agg(distinct x), '{}'::uuid[]) into ids
  from unnest(coalesce(p_assignee_ids, '{}'::uuid[])) as x
  where x is not null;

  foreach u in array ids loop
    if not public.is_active_member(p_workspace_id, u) then
      raise exception 'Every assignee must be an active member of this workspace' using errcode = '22023';
    end if;
  end loop;

  insert into public.tasks (workspace_id, project_id, title, description, priority, start_date, due_date, labels, created_by)
  values (
    p_workspace_id, p_project_id, v_title, coalesce(p_description, ''), v_priority,
    p_start_date, p_due_date, v_labels, v_uid
  )
  returning * into t;

  if coalesce(array_length(ids, 1), 0) > 0 then
    perform set_config('fleetx.reassign', 'false', true);
    insert into public.task_assignees (task_id, workspace_id, user_id, assigned_by)
    select t.id, p_workspace_id, x, v_uid from unnest(ids) as x;
    update public.tasks set updated_at = now() where id = t.id returning * into t;
  end if;

  return t;
end $$;

-- update_task_fields ---------------------------------------------------------
create or replace function public.update_task_fields(
  p_task_id uuid,
  p_expected_version integer,
  p_title text,
  p_description text default '',
  p_project_id uuid default null,
  p_priority text default 'medium',
  p_start_date date default null,
  p_due_date date default null,
  p_labels text[] default '{}',
  p_progress integer default null
) returns public.tasks
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_uid uuid := auth.uid();
  t public.tasks;
  v_title text := btrim(coalesce(p_title, ''));
  v_labels text[];
begin
  if v_uid is null then raise exception 'You must be signed in' using errcode = '28000'; end if;
  select * into t from public.tasks where id = p_task_id for update;
  if t.id is null then raise exception 'Task not found' using errcode = 'P0002'; end if;
  if not public.is_workspace_member(t.workspace_id) then
    raise exception 'You do not have access to this workspace' using errcode = '42501';
  end if;
  if p_expected_version is not null and t.version <> p_expected_version then
    raise exception 'VERSION_CONFLICT: This task was changed by someone else' using errcode = '40001';
  end if;
  if char_length(v_title) < 1 or char_length(v_title) > 200 then
    raise exception 'Task title must be 1-200 characters' using errcode = '22023';
  end if;
  if coalesce(p_priority, '') not in ('low', 'medium', 'high', 'urgent') then
    raise exception 'Invalid priority' using errcode = '22023';
  end if;
  if p_project_id is not null and not public.project_belongs_to(p_project_id, t.workspace_id) then
    raise exception 'Project does not belong to this workspace' using errcode = '22023';
  end if;
  if p_start_date is not null and p_due_date is not null and p_due_date < p_start_date then
    raise exception 'Due date cannot be before the start date' using errcode = '22023';
  end if;
  if p_progress is not null and (p_progress < 0 or p_progress > 100) then
    raise exception 'Progress must be between 0 and 100' using errcode = '22023';
  end if;

  select coalesce(
    (select array_agg(x) from (
      select distinct left(btrim(l), 30) as x
      from unnest(coalesce(p_labels, '{}'::text[])) as l
      where btrim(coalesce(l, '')) <> ''
      limit 12
    ) s),
    '{}'::text[]
  ) into v_labels;

  update public.tasks
  set title = v_title,
      description = coalesce(p_description, ''),
      project_id = p_project_id,
      priority = coalesce(p_priority, 'medium'),
      start_date = p_start_date,
      due_date = p_due_date,
      labels = v_labels,
      progress = coalesce(p_progress, t.progress)
  where id = p_task_id
  returning * into t;

  return t;
end $$;

-- set_task_assignees ---------------------------------------------------------
create or replace function public.set_task_assignees(
  p_task_id uuid,
  p_user_ids uuid[],
  p_expected_version integer default null
) returns public.tasks
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_uid uuid := auth.uid();
  t public.tasks;
  ids uuid[] := '{}';
  added uuid[] := '{}';
  removed uuid[] := '{}';
  u uuid;
begin
  if v_uid is null then raise exception 'You must be signed in' using errcode = '28000'; end if;
  select * into t from public.tasks where id = p_task_id for update;
  if t.id is null then raise exception 'Task not found' using errcode = 'P0002'; end if;
  if not public.is_workspace_member(t.workspace_id) then
    raise exception 'You do not have access to this workspace' using errcode = '42501';
  end if;
  if p_expected_version is not null and t.version <> p_expected_version then
    raise exception 'VERSION_CONFLICT: This task was changed by someone else' using errcode = '40001';
  end if;

  select coalesce(array_agg(distinct x), '{}'::uuid[]) into ids
  from unnest(coalesce(p_user_ids, '{}'::uuid[])) as x
  where x is not null;

  foreach u in array ids loop
    if not public.is_active_member(t.workspace_id, u) then
      raise exception 'Every assignee must be an active member of this workspace' using errcode = '22023';
    end if;
  end loop;

  select coalesce(array_agg(user_id), '{}'::uuid[]) into removed
  from public.task_assignees
  where task_id = p_task_id and not (user_id = any(ids));

  select coalesce(array_agg(x), '{}'::uuid[]) into added
  from unnest(ids) as x
  where not exists (select 1 from public.task_assignees where task_id = p_task_id and user_id = x);

  if coalesce(array_length(removed, 1), 0) = 0 and coalesce(array_length(added, 1), 0) = 0 then
    return t;
  end if;

  if coalesce(array_length(removed, 1), 0) > 0 then
    delete from public.task_assignees where task_id = p_task_id and user_id = any(removed);
  end if;

  if coalesce(array_length(added, 1), 0) > 0 then
    perform set_config('fleetx.reassign',
      case when coalesce(array_length(removed, 1), 0) > 0 then 'true' else 'false' end, true);
    insert into public.task_assignees (task_id, workspace_id, user_id, assigned_by)
    select p_task_id, t.workspace_id, x, v_uid from unnest(added) as x;
    perform set_config('fleetx.reassign', 'false', true);
  end if;

  update public.tasks set updated_at = now() where id = p_task_id returning * into t;
  return t;
end $$;

-- update_task_status ---------------------------------------------------------
create or replace function public.update_task_status(
  p_task_id uuid,
  p_status text,
  p_expected_version integer default null
) returns public.tasks
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_uid uuid := auth.uid();
  t public.tasks;
begin
  if v_uid is null then raise exception 'You must be signed in' using errcode = '28000'; end if;
  if coalesce(p_status, '') not in ('todo', 'in_progress', 'in_review', 'completed', 'on_hold') then
    raise exception 'Invalid task status' using errcode = '22023';
  end if;
  select * into t from public.tasks where id = p_task_id for update;
  if t.id is null then raise exception 'Task not found' using errcode = 'P0002'; end if;
  if not public.is_workspace_member(t.workspace_id) then
    raise exception 'You do not have access to this workspace' using errcode = '42501';
  end if;
  if p_expected_version is not null and t.version <> p_expected_version then
    raise exception 'VERSION_CONFLICT: This task was changed by someone else' using errcode = '40001';
  end if;
  if t.status = p_status then return t; end if;

  update public.tasks set status = p_status where id = p_task_id returning * into t;
  return t;
end $$;

-- notify_upcoming_deadlines --------------------------------------------------
-- Creates "deadline approaching" notifications for the caller's tasks due today
-- or tomorrow. Deduplicated to at most one per task per 20 hours. Safe to call
-- repeatedly (the client calls it after sign-in and on reconnect).
create or replace function public.notify_upcoming_deadlines()
returns integer
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_uid uuid := auth.uid();
  rec record;
  cnt integer := 0;
begin
  if v_uid is null then raise exception 'You must be signed in' using errcode = '28000'; end if;
  for rec in
    select t.id, t.workspace_id, t.title, t.due_date
    from public.tasks t
    join public.task_assignees a on a.task_id = t.id and a.user_id = v_uid
    join public.workspace_members m on m.workspace_id = t.workspace_id and m.user_id = v_uid and m.status = 'active'
    where t.status <> 'completed'
      and t.due_date is not null
      and (t.due_date - current_date) between 0 and 1
      and not exists (
        select 1 from public.notifications n
        where n.user_id = v_uid and n.type = 'deadline_soon' and n.task_id = t.id
          and n.created_at > now() - interval '20 hours'
      )
  loop
    perform public.push_notification(
      v_uid, rec.workspace_id, rec.id, 'deadline_soon',
      'Deadline approaching',
      rec.title || ' is due ' || to_char(rec.due_date, 'Mon DD'),
      jsonb_build_object('task_id', rec.id, 'workspace_id', rec.workspace_id, 'due_date', rec.due_date, 'task_title', rec.title)
    );
    cnt := cnt + 1;
  end loop;
  return cnt;
end $$;

-- ----------------------------------------------------------------------------
-- 8. Realtime
-- ----------------------------------------------------------------------------
do $$
declare
  tbl text;
begin
  foreach tbl in array array[
    'workspaces', 'workspace_members', 'workspace_invitations', 'projects', 'project_members',
    'tasks', 'task_assignees', 'task_comments', 'task_attachments', 'task_activity', 'notifications', 'profiles'
  ] loop
    execute format('alter table public.%I replica identity full', tbl);
  end loop;

  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    foreach tbl in array array[
      'workspaces', 'workspace_members', 'workspace_invitations', 'projects', 'project_members',
      'tasks', 'task_assignees', 'task_comments', 'task_attachments', 'task_activity', 'notifications', 'profiles'
    ] loop
      begin
        execute format('alter publication supabase_realtime add table public.%I', tbl);
      exception when duplicate_object then null;
      end;
    end loop;
  end if;
end $$;

-- ----------------------------------------------------------------------------
-- 9. Storage buckets + policies (task attachments & avatars)
-- ----------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values
  ('task-attachments', 'task-attachments', false, 26214400,
    array['image/png','image/jpeg','image/gif','image/webp','image/svg+xml','application/pdf','text/plain','text/csv',
          'application/zip','application/json','application/msword',
          'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
          'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          'application/vnd.openxmlformats-officedocument.presentationml.presentation']),
  ('avatars', 'avatars', true, 2097152, array['image/png','image/jpeg','image/webp','image/gif'])
on conflict (id) do nothing;

drop policy if exists fleetx_task_attachments_select on storage.objects;
create policy fleetx_task_attachments_select on storage.objects for select to authenticated
using (
  bucket_id = 'task-attachments'
  and public.is_workspace_member((split_part(name, '/', 1))::uuid)
);

drop policy if exists fleetx_task_attachments_insert on storage.objects;
create policy fleetx_task_attachments_insert on storage.objects for insert to authenticated
with check (
  bucket_id = 'task-attachments'
  and public.is_workspace_member((split_part(name, '/', 1))::uuid)
  and public.task_belongs_to((split_part(name, '/', 2))::uuid, (split_part(name, '/', 1))::uuid)
);

drop policy if exists fleetx_task_attachments_delete on storage.objects;
create policy fleetx_task_attachments_delete on storage.objects for delete to authenticated
using (
  bucket_id = 'task-attachments'
  and public.is_workspace_member((split_part(name, '/', 1))::uuid)
);

drop policy if exists fleetx_avatars_read on storage.objects;
create policy fleetx_avatars_read on storage.objects for select to public
using (bucket_id = 'avatars');

drop policy if exists fleetx_avatars_insert on storage.objects;
create policy fleetx_avatars_insert on storage.objects for insert to authenticated
with check (bucket_id = 'avatars' and split_part(name, '/', 1) = auth.uid()::text);

drop policy if exists fleetx_avatars_update on storage.objects;
create policy fleetx_avatars_update on storage.objects for update to authenticated
using (bucket_id = 'avatars' and split_part(name, '/', 1) = auth.uid()::text)
with check (bucket_id = 'avatars' and split_part(name, '/', 1) = auth.uid()::text);

drop policy if exists fleetx_avatars_delete on storage.objects;
create policy fleetx_avatars_delete on storage.objects for delete to authenticated
using (bucket_id = 'avatars' and split_part(name, '/', 1) = auth.uid()::text);

-- ----------------------------------------------------------------------------
-- 10. Grants (least privilege)
-- ----------------------------------------------------------------------------
grant usage on schema public to anon, authenticated;
grant select, insert, update, delete on all tables in schema public to authenticated;

revoke all on all functions in schema public from public, anon, authenticated;

-- Policy helpers (evaluated as the calling user)
grant execute on function public.jwt_email() to authenticated;
grant execute on function public.is_workspace_member(uuid) to authenticated;
grant execute on function public.workspace_role(uuid) to authenticated;
grant execute on function public.is_workspace_admin(uuid) to authenticated;
grant execute on function public.is_workspace_owner(uuid) to authenticated;
grant execute on function public.is_active_member(uuid, uuid) to authenticated;
grant execute on function public.shares_workspace_with(uuid) to authenticated;
grant execute on function public.task_belongs_to(uuid, uuid) to authenticated;
grant execute on function public.project_belongs_to(uuid, uuid) to authenticated;

-- RPC API
grant execute on function public.create_workspace(text, text) to authenticated;
grant execute on function public.invite_member(uuid, text, text) to authenticated;
grant execute on function public.get_invitation(uuid) to anon, authenticated;
grant execute on function public.accept_invitation(uuid) to authenticated;
grant execute on function public.revoke_invitation(uuid) to authenticated;
grant execute on function public.update_member_role(uuid, uuid, text) to authenticated;
grant execute on function public.remove_member(uuid, uuid) to authenticated;
grant execute on function public.create_task(uuid, text, text, uuid, text, date, date, text[], uuid[]) to authenticated;
grant execute on function public.update_task_fields(uuid, integer, text, text, uuid, text, date, date, text[], integer) to authenticated;
grant execute on function public.set_task_assignees(uuid, uuid[], integer) to authenticated;
grant execute on function public.update_task_status(uuid, text, integer) to authenticated;
grant execute on function public.notify_upcoming_deadlines() to authenticated;
