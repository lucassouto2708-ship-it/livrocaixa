-- Livro Caixa CONSONORTE — schema (idempotente; pode rodar mais de uma vez)
-- Tudo com prefixo lc_ para conviver com outros apps no mesmo projeto Supabase.

-- ---------- tabelas ----------
create table if not exists public.lc_perfis (
  id uuid primary key references auth.users(id) on delete cascade,
  nome text not null default '',
  email text,
  ativo boolean not null default true,
  criado_em timestamptz not null default now()
);

create table if not exists public.lc_contas (
  id integer primary key,                 -- código da conta no boletim de tesouraria
  banco_codigo text not null,
  banco_nome text not null,
  numero text not null,
  descricao text not null,
  ordem integer not null default 0,
  ativo boolean not null default true
);

create table if not exists public.lc_lancamentos (
  id uuid primary key default gen_random_uuid(),
  conta_id integer not null references public.lc_contas(id),
  data date not null,
  historico text not null check (length(trim(historico)) > 0),
  tipo char(1) not null check (tipo in ('E','S')),    -- E = entrada, S = saída
  valor numeric(14,2) not null check (valor > 0),
  criado_por uuid default auth.uid() references auth.users(id),
  criado_em timestamptz not null default now(),
  atualizado_por uuid references auth.users(id),
  atualizado_em timestamptz
);
create index if not exists lc_lancamentos_data on public.lc_lancamentos(data);
create index if not exists lc_lancamentos_conta_data on public.lc_lancamentos(conta_id, data);

-- ---------- contas (relação de contas bancárias do boletim) ----------
insert into public.lc_contas (id, banco_codigo, banco_nome, numero, descricao, ordem) values
  (1,  '001','Banco do Brasil SA','34.898-8',   'BB. Conta Movimento', 1),
  (3,  '001','Banco do Brasil SA','36735-4',    'BB. Conta Movimento Consorcio', 2),
  (4,  '001','Banco do Brasil SA','36897-0',    'BB. Zé Gotinha', 3),
  (6,  '001','Banco do Brasil SA','36911-X',    'BB. TrasportaSUS', 4),
  (13, '001','Banco do Brasil SA','34898-8 AP', 'BB. Conta Aplicação Vacimóvel', 5),
  (14, '001','Banco do Brasil SA','36735-4 AP', 'BB. Conta Aplicação', 6),
  (17, '001','Banco do Brasil SA','36897-0 AP', 'BB. Conta Aplicação Zé Gotinha', 7),
  (18, '001','Banco do Brasil SA','36911-X AP', 'BB. TransportaSUS Aplicação', 8),
  (19, '001','Banco do Brasil SA','39353-3 AP', 'BB. Conta Aplicação Leilão', 9),
  (20, '001','Banco do Brasil SA','39353-3',    'BB. Conta Movimento Leilão', 10),
  (21, '001','Banco do Brasil SA','38987-0',    'BB. Conta Resolução SES/MG n° 11.015/2026 Transporta SUS', 11),
  (22, '001','Banco do Brasil SA','38987-0 AP', 'BB. Conta Aplicação Resolução SES/MG n° 11.015/2026 Transporta SUS', 12),
  (23, '001','Banco do Brasil SA','37442-3',    'BB. Conta Rateio Débito Autómatico Municípios CONSONORTE', 13),
  (24, '001','Banco do Brasil SA','37442-3 AP', 'BB. Conta Rateio Débito Automático Municípios CONSONORTE', 14),
  (2,  '104','Caixa Econômica Federal','11.153-0',   'CEF Conta Movimnto 575265016-6', 15),
  (5,  '104','Caixa Econômica Federal','71051-4',    'CEF Conta Movimento Serviços de Saúde 575599619-5', 16),
  (16, '104','Caixa Econômica Federal','11153-0 AP', 'CEF Rateio Conta Aplicação', 17)
on conflict (id) do update set
  banco_codigo = excluded.banco_codigo, banco_nome = excluded.banco_nome,
  numero = excluded.numero, descricao = excluded.descricao, ordem = excluded.ordem;

-- ---------- funções ----------
-- Usuário logado tem acesso ao livro? (perfil cadastrado e ativo)
create or replace function public.lc_ok() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.lc_perfis where id = auth.uid() and ativo);
$$;

-- Registra quem alterou e quando
create or replace function public.lc_marca_alteracao() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  new.atualizado_por := auth.uid();
  new.atualizado_em := now();
  new.criado_por := old.criado_por;
  new.criado_em := old.criado_em;
  return new;
end $$;
drop trigger if exists lc_lancamentos_upd on public.lc_lancamentos;
create trigger lc_lancamentos_upd before update on public.lc_lancamentos
  for each row execute function public.lc_marca_alteracao();

-- ---------- RLS ----------
alter table public.lc_perfis      enable row level security;
alter table public.lc_contas      enable row level security;
alter table public.lc_lancamentos enable row level security;

drop policy if exists lc_perfis_sel on public.lc_perfis;
create policy lc_perfis_sel on public.lc_perfis for select to authenticated
  using (id = auth.uid());

drop policy if exists lc_contas_sel on public.lc_contas;
create policy lc_contas_sel on public.lc_contas for select to authenticated
  using (public.lc_ok());

drop policy if exists lc_lanc_sel on public.lc_lancamentos;
drop policy if exists lc_lanc_ins on public.lc_lancamentos;
drop policy if exists lc_lanc_upd on public.lc_lancamentos;
drop policy if exists lc_lanc_del on public.lc_lancamentos;
create policy lc_lanc_sel on public.lc_lancamentos for select to authenticated using (public.lc_ok());
create policy lc_lanc_ins on public.lc_lancamentos for insert to authenticated with check (public.lc_ok());
create policy lc_lanc_upd on public.lc_lancamentos for update to authenticated using (public.lc_ok()) with check (public.lc_ok());
create policy lc_lanc_del on public.lc_lancamentos for delete to authenticated using (public.lc_ok());

-- ---------- tempo real (atualiza a tela de todos quando alguém lança) ----------
do $$ begin
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'lc_lancamentos') then
    alter publication supabase_realtime add table public.lc_lancamentos;
  end if;
exception when undefined_object then null;
end $$;

-- ---------- liberar um usuário ----------
-- 1) Authentication > Users > Add user (e-mail e senha).
-- 2) Rode, trocando o e-mail:
-- insert into public.lc_perfis (id, nome, email)
--   select id, 'Nome da pessoa', email from auth.users where email = 'pessoa@exemplo.com'
-- on conflict (id) do update set ativo = true;
