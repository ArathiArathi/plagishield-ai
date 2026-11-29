-- User Email Notification Preferences
create table if not exists public.user_notification_preferences (
  user_id uuid primary key references auth.users(id) on delete cascade,
  analysis_complete boolean not null default true,
  flagged_alerts boolean not null default true,
  weekly_digest boolean not null default false,
  updated_at timestamptz not null default now()
);

alter table public.user_notification_preferences enable row level security;

create policy "Users can view their own notification preferences"
  on public.user_notification_preferences
  for select
  using (auth.uid() = user_id);

create policy "Users can insert their own notification preferences"
  on public.user_notification_preferences
  for insert
  with check (auth.uid() = user_id);

create policy "Users can update their own notification preferences"
  on public.user_notification_preferences
  for update
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);
