-- A search can start from a CNR alone, before there is a case to attach it to.
alter table public.order_searches alter column matter_id drop not null;
