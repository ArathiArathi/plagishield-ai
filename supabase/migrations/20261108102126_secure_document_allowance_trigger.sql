-- Idempotent security hardening for the document-allowance trigger.
-- The REVOKE and index were already emitted at the end of
-- 20261108102055_create_subscriptions_and_document_allowance.sql; this migration
-- re-applies them safely via IF EXISTS / OR REPLACE so a fresh db push never errors.

-- Revoke direct RPC call on the allowance-enforcer (it is trigger-only, not an endpoint).
-- Use DO block to swallow "not found" if the previous migration already applied it.
do $$
begin
  revoke execute on function public.enforce_document_allowance() from public, anon, authenticated;
exception when undefined_function then
  null; -- already not callable or function not yet present; harmless
end;
$$;

-- Index for per-owner monthly document counts (IF NOT EXISTS is idempotent).
create index if not exists documents_owner_created_at_idx
  on public.documents (owner_id, created_at desc);

-- Harden the subscription read policy to avoid re-evaluating auth.uid() per row.
drop policy if exists "Users can read their own subscription" on public.subscriptions;
create policy "Users can read their own subscription"
  on public.subscriptions for select
  to authenticated
  using ((select auth.uid()) = user_id);
