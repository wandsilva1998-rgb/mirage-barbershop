# Mirage Barbershop — Site com agendamento online

Landing page da Mirage Barbershop (Capão Raso, Curitiba/PR) com agenda para clientes e área restrita do barbeiro (agenda, bloqueio de horários e financeiro). Os dados ficam no **Supabase** (banco de dados gratuito), então tudo aparece em qualquer aparelho.

**Tecnologias:** HTML, CSS e JavaScript puro + Supabase. Sem build.

```
index.html      → site + agendamento do cliente
admin.html      → área do barbeiro (login com e-mail e senha)
css/            → estilos
js/data.js      → CONEXÃO COM O SUPABASE + horários de funcionamento
js/script.js    → agendamento do cliente
js/admin.js     → painel do barbeiro
supabase.sql    → cria o banco de dados (rodar uma vez)
assets/images/  → logo
```

---

## Passo a passo para colocar no ar (≈ 20 minutos)

### PASSO 1 — Criar o banco de dados (Supabase)
1. Acesse **supabase.com** → **Start your project** → entre com sua conta do GitHub.
2. Clique em **New project**:
   - Name: `mirage-barbershop`
   - Database Password: crie uma senha e guarde
   - Region: **South America (São Paulo)**
   - Clique em **Create new project** e espere uns 2 minutos.

### PASSO 2 — Criar as tabelas
1. No menu lateral, abra **SQL Editor** → **New query**.
2. Abra o arquivo `supabase.sql` desta pasta, copie **tudo** e cole lá.
3. Clique em **Run**. Deve aparecer "Success".

### PASSO 3 — Criar o login do dono
1. Menu lateral → **Authentication** → **Users** → **Add user** → **Create new user**.
2. Coloque o e-mail e a senha do dono, marque **Auto Confirm User** e clique em **Create user**.
3. Ainda em Authentication → **Sign In / Providers** (ou *Providers → Email*): **desative "Allow new users to sign up"**. Assim ninguém mais consegue criar conta.

### PASSO 4 — Liberar esse usuário como dono
1. Volte ao **SQL Editor** → **New query** e rode (trocando o e-mail):
   ```sql
   insert into admins (user_id) select id from auth.users where email = 'EMAIL_DO_DONO@exemplo.com';
   ```

### PASSO 5 — Conectar o site ao banco
1. Supabase → **Project Settings** (engrenagem) → **API** (ou *Data API / API Keys*).
2. Copie a **Project URL** e a chave **anon public**.
3. Abra `js/data.js` e cole nas duas primeiras linhas:
   ```js
   const SUPABASE_URL = 'https://xxxxxxxx.supabase.co';
   const SUPABASE_ANON_KEY = 'eyJhbGciOi...';
   ```
   A chave *anon* foi feita para ficar no site; quem protege os dados são as regras criadas no Passo 2. **Nunca** coloque a chave `service_role` no site.

### PASSO 6 — Publicar no GitHub Pages
1. Acesse **github.com** → **New repository** → nome `mirage-barbershop` → **Public** → **Create repository**.
2. Na página do repositório, clique em **uploading an existing file**.
3. Arraste **o conteúdo** da pasta `mirage` (o `index.html` precisa ficar na raiz, não dentro de outra pasta) → **Commit changes**.
4. Vá em **Settings** → **Pages** → em *Branch* escolha **main** e **/ (root)** → **Save**.
5. Em 1 a 2 minutos o site fica no ar em:
   `https://SEU-USUARIO.github.io/mirage-barbershop/`
   - Área do barbeiro: `https://SEU-USUARIO.github.io/mirage-barbershop/admin.html`

### PASSO 7 — Testar
1. No PC, abra o site e faça um agendamento.
2. No celular, abra `.../admin.html`, entre com o e-mail e a senha do dono. O agendamento deve aparecer. Com o painel aberto, novos agendamentos aparecem sozinhos (bolinha verde no topo = conectado).

---

## Como alterar
- **Preços, nomes e duração dos serviços:** Supabase → **Table Editor** → tabela `services`. Muda na hora no site.
- **Horário de funcionamento:** `js/data.js` → `CONFIG.hours` (atual: Ter–Sex 9h–19h, Sáb 8h–17h, Dom/Seg fechado — fictício).
- **Textos do site:** `index.html`.
- **Atualizar o site no GitHub:** no repositório, **Add file → Upload files**, arraste o arquivo alterado (mesmo nome) e faça commit.

## O que já está protegido
- Clientes só enxergam horários ocupados — **não veem nomes nem telefones** de outros clientes.
- Dois clientes não conseguem marcar o mesmo horário (o banco checa na hora de gravar).
- Só o usuário liberado no Passo 4 acessa agenda e financeiro.

## Plano gratuito do Supabase
Atende tranquilamente uma barbearia. Projetos gratuitos **pausam após 7 dias sem nenhum acesso**; com o site recebendo visitas isso não acontece. Se pausar, é só entrar no painel do Supabase e clicar em *Restore*.

## Pendências
- Valores e horários reais
- Número de WhatsApp da barbearia (não informado)
- Domínio próprio (opcional — dá para apontar no GitHub Pages em Settings → Pages → Custom domain)
