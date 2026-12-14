-- RLS edge-only: front sem anon; dados somente via Edge Functions com service_role no servidor.
-- Conferir policies existentes antes de aplicar em producao.
do $$
declare t text;
begin
  foreach t in array array['usuarios','itens','turnos','tipos','notas','fotos','layouts','tarifas','vouchers','caixa_hospede','auditoria']
  loop
    if exists (select 1 from pg_tables where schemaname='public' and tablename=t) then
      execute format('alter table public.%I enable row level security', t);
      execute format('revoke all on public.%I from anon, authenticated', t);
    end if;
  end loop;
end $$;
