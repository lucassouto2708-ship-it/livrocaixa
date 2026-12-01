# Livro Caixa · CONSONORTE

Movimento do caixa das contas bancárias do CONSONORTE: entradas e saídas lançadas por conta e por mês, com visão consolidada e exportação em CSV.

Front estático (HTML/CSS/JS puro) publicado no GitHub Pages; dados, login e permissões no Supabase.

## Supabase

1. Crie um projeto no Supabase (ou use um existente: as tabelas têm prefixo `lc_`).
2. Rode `supabase/schema.sql` no SQL Editor. Ele cria as tabelas `lc_perfis`, `lc_contas` (já com as 17 contas do boletim) e `lc_lancamentos`, o RLS e o tempo real.
3. Em Authentication > Sign In / Providers, desligue "Allow new users to sign up".
4. Para cada pessoa: Authentication > Users > Add user (marque "Auto Confirm User") e depois rode:
   ```sql
   insert into public.lc_perfis (id, nome, email)
     select id, 'Nome da pessoa', email from auth.users where email = 'pessoa@exemplo.com'
   on conflict (id) do update set ativo = true;
   ```
   Para bloquear alguém: `update public.lc_perfis set ativo = false where email = '...';`
5. Preencha `js/config.js` com a Project URL e a anon public key (Project Settings > API).

## GitHub Pages

Settings > Pages > Deploy from a branch > `main` / root.

## Estrutura

- `index.html` — login e tela do livro
- `css/app.css` — tokens de design (tema claro e escuro) e componentes
- `js/app.js` — login, contas, lançamentos, tempo real e exportação CSV
- `js/config.js` — URL e anon key do Supabase
- `supabase/schema.sql` — banco, RLS e contas

Desenvolvido por [Lucas Souto](https://lucas-souto-sites.vercel.app/).
