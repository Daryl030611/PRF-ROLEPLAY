# PRF Roleplay — Portal institucional e administrativo

Portal PRF Roleplay construído sobre a estrutura estática existente. O portal agora usa tema escuro com detalhes azuis, menu lateral responsivo, páginas públicas e área autenticada para agentes e RH.

## O que está implementado

- Início, Recrutamento, Hierarquia, Editais, Solicitações, Conta e Administração/RH.
- Login e logout com cookie `HttpOnly`, `Secure` e `SameSite=Strict`.
- Senhas armazenadas com hash `scrypt` e salt individual; nenhuma senha atual é recuperada ou enviada ao Discord.
- Conta do Diretor-Geral criada automaticamente na primeira execução, usando as variáveis `DIRECTOR_USERNAME` e `DIRECTOR_PASSWORD`.
- Criação de contas de agentes e de RH (somente Diretor-Geral pode criar RH).
- Perfil do agente com cargo, idade, admissão, foto, advertências, promoções e solicitações.
- Atualização de cargo, grupos operacionais, medalhas e especializações.
- Recrutamento com questionário de regras RP.
- Editais públicos; publicação e arquivamento pelo RH.
- Solicitações autenticadas e análise pelo RH.
- Advertências e notificações de promoções, advertências, faltas justificadas e recuperação de senha.
- Quatro Webhooks configuráveis no painel, somente pelo Diretor-Geral. Os tokens não são devolvidos ao navegador.
- Dados persistidos em PostgreSQL do Netlify Database.

## Requisito importante: banco de dados

Este portal armazena contas, permissões, históricos e solicitações relacionadas entre si. Por isso, foi usado **Netlify Database (PostgreSQL)**, e não Netlify Blobs como banco principal. A documentação do Netlify diferencia os dois: Database é voltado a dados estruturados e relações; Blobs é armazenamento simples de objetos/chave-valor.

**Disponibilidade:** Netlify Database está disponível nos planos Netlify baseados em créditos e o uso de compute/banda consome créditos. Se sua conta não tiver acesso ao Netlify Database, será necessário habilitar um plano compatível ou adaptar o projeto para um PostgreSQL externo. Não substitua por `localStorage`: ele não sincroniza contas entre dispositivos e não é seguro para permissões.

## Publicação recomendada pelo GitHub

1. Extraia o ZIP em uma pasta no computador.
2. Crie um repositório no GitHub e envie todos os arquivos e pastas do projeto.
3. No Netlify, escolha **Add new project / Import an existing project** e conecte o repositório do GitHub.
4. Configure o diretório de publicação como `.`. O arquivo `netlify.toml` já aponta para `netlify/functions`.
5. Use Node.js 20.12.2 ou superior e Netlify CLI 26 ou superior para desenvolvimento local.
6. Ative/crie o Netlify Database em **Data & Storage → Database**. A migração em `netlify/database/migrations/` cria a tabela `prf_records` automaticamente no deploy.
7. Configure as variáveis de ambiente abaixo com escopo **Functions** e publique novamente.

### Variáveis de ambiente obrigatórias

| Variável | Valor |
|---|---|
| `DIRECTOR_USERNAME` | `Kqtkxku` |
| `DIRECTOR_PASSWORD` | Senha inicial do Diretor-Geral fornecida pelo responsável. Digite-a diretamente no painel do Netlify; não a coloque no repositório. |
| `SESSION_SECRET` | Segredo aleatório forte, com pelo menos 32 caracteres. |

O usuário inicial é `Kqtkxku`. Para a senha inicial indicada pelo proprietário, configure `DIRECTOR_PASSWORD` no Netlify. O backend cria a conta na primeira execução se ela ainda não existir; depois disso, alterações na variável não sobrescrevem a senha já armazenada.

### Configuração dos Webhooks

1. Regere os quatro Webhooks no Discord antes de usar, pois os endereços anteriores foram expostos em conversa.
2. Entre no portal como Diretor-Geral.
3. Abra **Administração / RH → Configuração dos quatro Webhooks**.
4. Cole os novos endereços nos campos correspondentes e salve.
5. Os endereços são guardados no banco e acessados somente pela Function. O navegador recebe apenas a informação se cada canal está configurado.

Também é possível configurar inicialmente pelas variáveis de ambiente:

- `DISCORD_WEBHOOK_PASSWORD_RESET`
- `DISCORD_WEBHOOK_PROMOTIONS`
- `DISCORD_WEBHOOK_WARNINGS`
- `DISCORD_WEBHOOK_ABSENCES`

A configuração salva pelo Diretor-Geral no painel tem prioridade sobre as variáveis de ambiente.

## Teste local

1. Instale Node.js 20.12.2+.
2. Instale Netlify CLI 26+.
3. Rode `npm install`.
4. Configure as variáveis em um arquivo `.env` local (não envie esse arquivo ao GitHub).
5. Vincule o diretório a um projeto Netlify com `netlify link` e habilite o banco. Use `netlify dev` para executar o site e as Functions.
6. Abra o endereço local exibido pelo Netlify CLI.

O banco local é gerenciado pelo fluxo do Netlify Database. Para instruções atuais, consulte a documentação oficial de setup e migrations.

## Segurança e limitações conhecidas

- Não hospede apenas com Netlify Drop: o portal precisa das Netlify Functions, do banco PostgreSQL e das variáveis de ambiente. Use publicação conectada ao GitHub.
- Não coloque senha, `SESSION_SECRET` ou tokens de Webhook em HTML, JavaScript, `netlify.toml` ou commits.
- Os Webhooks devem ser regenerados porque os links anteriormente fornecidos foram expostos.
- A recuperação de senha registra o identificador e avisa o RH; o sistema não envia a senha antiga. O RH redefine a senha no painel.
- A sessão expira após 12 horas. O cookie exige HTTPS (`Secure`), como no deploy Netlify.
- Para produção com muitos usuários, recomenda-se adicionar rate limiting/WAF, política de backup e revisão de permissões por cargo.
- A página pública de hierarquia exibe os cargos e os nicks de jogo cadastrados, sem mostrar credenciais.

## Estrutura principal

```text
PRF-RP/
├── index.html
├── recrutamento.html
├── hierarquia.html
├── editais.html
├── solicitacoes.html
├── conta.html
├── admin.html
├── css/style.css
├── js/app.js
├── js/forms.js
├── netlify/functions/api.mjs
├── netlify/database/migrations/20261207100000_create_prf_records.sql
├── netlify.toml
├── package.json
└── README.md
```

## Documentação oficial

- Netlify Functions: https://docs.netlify.com/build/functions/overview/
- Netlify Database: https://docs.netlify.com/build/data-and-storage/netlify-database/
- Netlify Database — migrations: https://docs.netlify.com/build/data-and-storage/netlify-database/migrations/
- Netlify environment variables: https://docs.netlify.com/build/functions/environment-variables/
