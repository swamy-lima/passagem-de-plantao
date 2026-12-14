-- Passagem de Plantao: acesso SOMENTE via Edge Function (homologacao primeiro).
-- Producao: Data API desligada e nenhuma anon key no front.
-- Se as tabelas ja existirem com outros nomes, ajuste APP_USERS_TABLE /
-- APP_CONFIG_TABLE / APP_TABLES na Edge e aplique o bloco de RLS a cada tabela.
create extension if not exists pgcrypto;
create table if not exists public.app_usuarios (
  id uuid primary key default gen_random_uuid(),
  usuario text not null unique,
  nome text not null default '',
  role text not null default 'recepcao',
  senha_hash text not null, -- sha256 hex (legado) ou hash forte; nunca texto puro em producao
  ativo boolean not null default true,
  criado_em timestamptz not null default now()
);
create table if not exists public.app_config (
  chave text primary key,
  valor jsonb not null default '{}'::jsonb,
  atualizado_em timestamptz not null default now()
);
create index if not exists app_usuarios_usuario_idx on public.app_usuarios (lower(usuario));
-- RLS ligado + sem policies permissivas = anon/authenticated nao leem nem escrevem.
-- service_role (so na Edge) ignora RLS por design do Supabase.
alter table public.app_usuarios enable row level security;
alter table public.app_config enable row level security;
revoke all on public.app_usuarios from anon, authenticated;
revoke all on public.app_config from anon, authenticated;
-- Defesa em profundidade para as demais tabelas do schema public:
do $$
declare t record;
begin
  for t in select tablename from pg_tables where schemaname = 'public'
  loop
    execute format('alter table public.%I enable row level security', t.tablename);
    execute format('revoke all on public.%I from anon, authenticated', t.tablename);
  end loop;
end $$;
comment on table public.app_usuarios is 'Login via Edge app-api; sem acesso anon/authenticated.';
comment on table public.app_config is 'Config via Edge app-api; sem acesso anon/authenticated.';
