-- Livro Caixa CONSONORTE — schema (idempotente; pode rodar mais de uma vez)
-- Tudo com prefixo lc_ para conviver com outros apps no mesmo projeto Supabase.

-- ---------- tabelas ----------
create table if not exists public.lc_perfis (
  id uuid primary key references auth.users(id) on delete cascade,
  nome text not null default '',
  email text,
  papel text not null default 'usuario',
  ativo boolean not null default true,
  criado_em timestamptz not null default now()
);
alter table public.lc_perfis add column if not exists papel text not null default 'usuario';
alter table public.lc_perfis drop constraint if exists lc_perfis_papel_chk;
alter table public.lc_perfis add constraint lc_perfis_papel_chk check (papel in ('admin','usuario'));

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

-- Usuário logado é administrador ativo?
create or replace function public.lc_is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.lc_perfis where id = auth.uid() and ativo and papel = 'admin');
$$;

-- Primeiro acesso: se ainda não há nenhum perfil, quem chamar vira o administrador (master).
create or replace function public.lc_primeiro_acesso() returns boolean
language plpgsql security definer set search_path = public as $$
declare v_email text;
begin
  if auth.uid() is null then return false; end if;
  lock table public.lc_perfis in exclusive mode;
  if exists (select 1 from public.lc_perfis) then return false; end if;
  select email into v_email from auth.users where id = auth.uid();
  insert into public.lc_perfis (id, nome, email, papel, ativo)
    values (auth.uid(), coalesce(split_part(v_email,'@',1),'Administrador'), v_email, 'admin', true);
  return true;
end $$;
revoke all on function public.lc_primeiro_acesso() from public, anon;
grant execute on function public.lc_primeiro_acesso() to authenticated;

-- Administrador cria usuário direto pela plataforma: o login já nasce confirmado,
-- sem e-mail de confirmação e sem depender das opções de cadastro do Supabase.
create extension if not exists pgcrypto with schema extensions;
create or replace function public.lc_criar_usuario(p_nome text, p_email text, p_senha text, p_papel text default 'usuario')
returns uuid
language plpgsql security definer set search_path = public, extensions, auth as $$
declare v_id uuid; v_email text := lower(trim(p_email));
begin
  if not public.lc_is_admin() then raise exception 'Só administradores podem criar usuários.'; end if;
  if coalesce(trim(p_nome),'') = '' then raise exception 'Informe o nome.'; end if;
  if v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'Informe um e-mail válido.'; end if;
  if length(coalesce(p_senha,'')) < 6 then raise exception 'A senha precisa ter pelo menos 6 caracteres.'; end if;
  if p_papel not in ('admin','usuario') then raise exception 'Papel inválido.'; end if;

  select id into v_id from auth.users where lower(email) = v_email limit 1;
  if v_id is not null then
    if exists (select 1 from public.lc_perfis where id = v_id) then
      raise exception 'Já existe um usuário com este e-mail.';
    end if;
    -- login criado antes (ex.: preso esperando confirmação): confirma e define a senha
    update auth.users
       set encrypted_password = extensions.crypt(p_senha, extensions.gen_salt('bf')),
           email_confirmed_at = coalesce(email_confirmed_at, now()),
           confirmation_token = '', updated_at = now()
     where id = v_id;
  else
    v_id := gen_random_uuid();
    insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
                            raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
                            confirmation_token, recovery_token, email_change_token_new, email_change)
    values ('00000000-0000-0000-0000-000000000000', v_id, 'authenticated', 'authenticated', v_email,
            extensions.crypt(p_senha, extensions.gen_salt('bf')), now(),
            '{"provider":"email","providers":["email"]}'::jsonb, jsonb_build_object('nome', trim(p_nome)),
            now(), now(), '', '', '', '');
    insert into auth.identities (id, user_id, provider_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
    values (gen_random_uuid(), v_id, v_id::text,
            jsonb_build_object('sub', v_id::text, 'email', v_email, 'email_verified', true),
            'email', now(), now(), now());
  end if;

  insert into public.lc_perfis (id, nome, email, papel, ativo)
  values (v_id, trim(p_nome), v_email, p_papel, true);
  return v_id;
end $$;
revoke all on function public.lc_criar_usuario(text,text,text,text) from public, anon;
grant execute on function public.lc_criar_usuario(text,text,text,text) to authenticated;

-- Administrador define uma nova senha para outro usuário (esqueceu a senha).
create or replace function public.lc_redefinir_senha(p_id uuid, p_senha text) returns void
language plpgsql security definer set search_path = public, extensions, auth as $$
begin
  if not public.lc_is_admin() then raise exception 'Só administradores podem redefinir senhas.'; end if;
  if length(coalesce(p_senha,'')) < 6 then raise exception 'A senha precisa ter pelo menos 6 caracteres.'; end if;
  if not exists (select 1 from public.lc_perfis where id = p_id) then raise exception 'Usuário não encontrado.'; end if;
  update auth.users
     set encrypted_password = extensions.crypt(p_senha, extensions.gen_salt('bf')),
         email_confirmed_at = coalesce(email_confirmed_at, now()), updated_at = now()
   where id = p_id;
end $$;
revoke all on function public.lc_redefinir_senha(uuid,text) from public, anon;
grant execute on function public.lc_redefinir_senha(uuid,text) to authenticated;

-- Libera quem já foi cadastrado no sistema e ficou esperando confirmar e-mail.
update auth.users set email_confirmed_at = now(), confirmation_token = ''
 where email_confirmed_at is null and id in (select id from public.lc_perfis);

-- Proteções dos perfis: ninguém altera o próprio papel/ativo e o sistema nunca fica sem admin ativo.
create or replace function public.lc_guard_perfil() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'UPDATE' and new.id = auth.uid()
     and (new.papel is distinct from old.papel or new.ativo is distinct from old.ativo) then
    raise exception 'Você não pode alterar o próprio papel nem se desativar.';
  end if;
  if (tg_op = 'DELETE' or new.papel <> 'admin' or not new.ativo) and old.papel = 'admin' and old.ativo
     and not exists (select 1 from public.lc_perfis where papel = 'admin' and ativo and id <> old.id) then
    raise exception 'O sistema precisa de pelo menos um administrador ativo.';
  end if;
  if tg_op = 'DELETE' then return old; end if;
  new.id := old.id;
  return new;
end $$;
drop trigger if exists lc_perfis_guard on public.lc_perfis;
create trigger lc_perfis_guard before update or delete on public.lc_perfis
  for each row execute function public.lc_guard_perfil();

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

-- ---------- permissões ----------
-- Projetos novos do Supabase não liberam mais as tabelas automaticamente.
-- Só usuários logados acessam; quem vê o quê continua decidido pelo RLS abaixo.
revoke all on public.lc_perfis, public.lc_contas, public.lc_lancamentos from anon;
grant usage on schema public to authenticated;
grant select, insert, update on public.lc_perfis to authenticated;
grant select on public.lc_contas to authenticated;
grant select, insert, update, delete on public.lc_lancamentos to authenticated;
grant execute on function public.lc_ok(), public.lc_is_admin() to authenticated;

-- ---------- RLS ----------
alter table public.lc_perfis      enable row level security;
alter table public.lc_contas      enable row level security;
alter table public.lc_lancamentos enable row level security;

drop policy if exists lc_perfis_sel on public.lc_perfis;
drop policy if exists lc_perfis_ins on public.lc_perfis;
drop policy if exists lc_perfis_upd on public.lc_perfis;
create policy lc_perfis_sel on public.lc_perfis for select to authenticated
  using (id = auth.uid() or public.lc_is_admin());
create policy lc_perfis_ins on public.lc_perfis for insert to authenticated
  with check (public.lc_is_admin());
create policy lc_perfis_upd on public.lc_perfis for update to authenticated
  using (public.lc_is_admin()) with check (public.lc_is_admin());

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

-- ---------- usuários ----------
-- O PRIMEIRO usuário que entrar no sistema (com lc_perfis vazia) vira administrador automaticamente.
-- Depois, o administrador cria os demais pela tela "Usuários" do próprio sistema
-- (função lc_criar_usuario): o login já nasce confirmado e nenhum e-mail é enviado.
-- Pode desligar "Allow new users to sign up" em Authentication: o sistema não depende dele.
