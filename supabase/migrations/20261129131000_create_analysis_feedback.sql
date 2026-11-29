-- Human-labelled analysis feedback for evaluation and consented future model tuning.
-- No submitted text is copied into this table. Export scripts read saved analysis results
-- only for rows where allow_training = true and require an explicit admin review gate.

create table if not exists public.analysis_feedback (
  id uuid primary key default gen_random_uuid(),
  analysis_id uuid not null references public.analyses(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  module text not null check (
    module in ('similarity', 'ai_writing', 'grammar', 'citation', 'overall_report')
  ),
  outcome text not null check (
    outcome in ('accurate', 'false_positive', 'missed_issue', 'uncertain')
  ),
  allow_training boolean not null default false,
  review_status text not null default 'pending' check (review_status in ('pending', 'approved', 'rejected')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint analysis_feedback_one_per_module unique (analysis_id, user_id, module)
);

create index if not exists analysis_feedback_training_idx
  on public.analysis_feedback (allow_training, module, outcome)
  where allow_training = true and review_status = 'approved';

create index if not exists analysis_feedback_user_idx
  on public.analysis_feedback (user_id, created_at desc);

alter table public.analysis_feedback enable row level security;

grant select, insert, update, delete on public.analysis_feedback to authenticated;
grant all on public.analysis_feedback to service_role;

create policy "Users can view feedback for their own analyses"
  on public.analysis_feedback
  for select to authenticated
  using (
    user_id = auth.uid()
    and exists (
      select 1
      from public.analyses a
      join public.documents d on d.id = a.document_id
      where a.id = analysis_feedback.analysis_id
        and d.owner_id = auth.uid()
    )
  );

create policy "Users can submit feedback for their own analyses"
  on public.analysis_feedback
  for insert to authenticated
  with check (
    user_id = auth.uid()
    and review_status = 'pending'
    and exists (
      select 1
      from public.analyses a
      join public.documents d on d.id = a.document_id
      where a.id = analysis_feedback.analysis_id
        and d.owner_id = auth.uid()
    )
  );

create policy "Users can update feedback for their own analyses"
  on public.analysis_feedback
  for update to authenticated
  using (
    user_id = auth.uid()
    and exists (
      select 1
      from public.analyses a
      join public.documents d on d.id = a.document_id
      where a.id = analysis_feedback.analysis_id
        and d.owner_id = auth.uid()
    )
  )
  with check (
    user_id = auth.uid()
    and review_status = 'pending'
    and exists (
      select 1
      from public.analyses a
      join public.documents d on d.id = a.document_id
      where a.id = analysis_feedback.analysis_id
        and d.owner_id = auth.uid()
    )
  );

create policy "Users can delete feedback for their own analyses"
  on public.analysis_feedback
  for delete to authenticated
  using (
    user_id = auth.uid()
    and exists (
      select 1
      from public.analyses a
      join public.documents d on d.id = a.document_id
      where a.id = analysis_feedback.analysis_id
        and d.owner_id = auth.uid()
    )
  );

create or replace function public.prevent_client_feedback_approval()
returns trigger
language plpgsql
set search_path = public
as $function$
begin
  if auth.role() = 'authenticated'
     and new.review_status is distinct from old.review_status
     and new.review_status <> 'pending' then
    raise exception 'Only an administrator can approve or reject feedback for model tuning.';
  end if;
  return new;
end;
$function$;

create trigger analysis_feedback_review_guard
  before update on public.analysis_feedback
  for each row execute function public.prevent_client_feedback_approval();

create trigger analysis_feedback_touch
  before update on public.analysis_feedback
  for each row execute function public.touch_updated_at();
