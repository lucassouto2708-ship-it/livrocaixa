# Livro Caixa · CONSONORTE

Movimento do caixa das contas bancárias do CONSONORTE: entradas e saídas lançadas por conta e por mês, com visão consolidada e exportação em CSV.

Front estático (HTML/CSS/JS puro) publicado no GitHub Pages; dados, login e permissões no Supabase.

## Supabase

1. Crie um projeto no Supabase (ou use um existente: as tabelas têm prefixo `lc_`).
2. Rode `supabase/schema.sql` no SQL Editor. Ele cria `lc_perfis`, `lc_contas` (já com as 17 contas do boletim) e `lc_lancamentos`, o RLS e o tempo real. Pode rodar de novo sem perigo.
3. Em Authentication > Sign In / Providers > Email: deixe **"Allow new users to sign up" ligado** e **"Confirm email" desligado**. A tela de usuários do sistema usa o cadastro do Supabase; quem se cadastrar por fora não vê nada, porque sem perfil ativo o RLS bloqueia tudo.
4. `js/config.js` já aponta para o projeto `zxwkuuyfaokjeuamiyrz` (Project URL e chave publishable).
5. Crie o seu login em Authentication > Users > Add user (marque "Auto Confirm User") e entre no sistema. **O primeiro usuário a entrar vira o administrador.**
6. Os demais usuários são criados pelo botão **Usuários** no topo do sistema (só aparece para administradores): nome, e-mail, senha inicial e papel (Usuário ou Administrador). Lá também dá para promover, rebaixar, desativar e reativar.

Regras: ninguém altera o próprio papel nem se desativa, e o sistema sempre mantém pelo menos um administrador ativo. Todo usuário ativo lança, edita e exclui lançamentos; o banco registra quem criou e quem alterou cada um.

## GitHub Pages

Settings > Pages > Deploy from a branch > `main` / root.

## Estrutura

- `index.html` — login e tela do livro
- `css/app.css` — tokens de design (tema claro e escuro) e componentes
- `js/app.js` — login, contas, lançamentos, tempo real e exportação CSV
- `js/config.js` — URL e anon key do Supabase
- `supabase/schema.sql` — banco, RLS e contas

Desenvolvido por [Lucas Souto](https://lucas-souto-sites.vercel.app/).
