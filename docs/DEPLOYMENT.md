<!-- title: Deploy — GrindX | updated: 2026-08-14 -->

# Deploy — GrindX

---

## Estratégia de Deploy

O GrindX foi projetado para rodar em containers. O `compose.yaml` na raiz orquestra os serviços.

Fluxo:

```
push para main
  → GitHub Actions (release.yml)
    → test-api-postgres (SQLite in-memory)
    → test-api-sqlserver (SQLite in-memory)
    → test-root (depende dos dois anteriores)
    → lint (ruff check + format)
    → semantic release (versionamento automático)
  → build das imagens
  → deploy no servidor
  → make migrate (manage_db.py upgrade heads — no host)
  → restart dos containers
```

---

## CI/CD (GitHub Actions)

Workflow único em `.github/workflows/release.yml` — executa em push para `main`.

### Jobs (sequenciais):

1. **test-api-postgres** — testes com SQLite in-memory, `--cov=app --cov-fail-under=70`
2. **test-api-sqlserver** — testes com SQLite via `DB_URL_OVERRIDE`
3. **test-root** — depende de 1 e 2, valida o monorepo completo
4. **lint** — `ruff check` (select E, F, I — ignore E501) + `ruff format --check`
5. **release** — `python-semantic-release` com parser angular; gera changelog e tag automática

### Secrets do GitHub

O workflow usa apenas `GITHUB_TOKEN` (com permissões `contents`, `issues` e `pull-requests`) — **não** usa secrets externos. O job `test-api-sqlserver` roda com SQLite via `DB_URL_OVERRIDE=sqlite:///:memory:` (sem SQL Server real), e a chave JWT dos testes é fixa no próprio workflow (`SECRET_KEY` literal de CI) — não há `SQLSERVER_PASSWORD` nem `PROD_SECRET_KEY`.

---

## HTTPS no Deploy

O nginx do frontend suporta TLS com redirect automático HTTP→HTTPS.

1. Obter certificados (ex: Let's Encrypt com certbot)
2. Montar certificados no container via `compose.yaml`:
   ```yaml
   volumes:
     - /caminho/cert.pem:/etc/nginx/certs/dev-cert.pem:ro,z
     - /caminho/key.pem:/etc/nginx/certs/dev-key.pem:ro,z
   ```
3. O `nginx.conf` já possui bloco SSL na porta 443. Apenas substitua os paths dos certificados.

---

## Variáveis de Ambiente em Produção

**Nunca usar** `.env` de desenvolvimento. Injetar via secrets do container/plataforma.

Shannon entropy validation: `SECRET_KEY` precisa de **entropia mínima de 3.5 bits/caractere** (validado via Pydantic `field_validator`).

### `.env` único (produção)

Um só arquivo na raiz; as três APIs leem o mesmo. `APP_NAME`/`APP_VERSION` **não** entram — cada `config.py` tem o próprio default e a versão é sincronizada pelo semantic-release.

```
# Banco principal (api-postgres e agente-ia)
DATABASE_URL=postgresql+psycopg://user:senha@host:5432/grindx

# JWT / aplicação (compartilhado)
SECRET_KEY=<chave-aleatoria-32-chars-min-entropia-3.5>
ACCESS_TOKEN_EXPIRE_MINUTES=30
REFRESH_TOKEN_EXPIRE_DAYS=7
DEBUG=false
ENVIRONMENT=production
LOG_LEVEL=INFO
CORS_ORIGINS=["https://seu-dominio.com"]
RATE_LIMIT_REQUESTS=100
RATE_LIMIT_WINDOW_SECONDS=60

# SMTP (recuperação de senha)
SMTP_HOST=smtp.seuprovedor.com
SMTP_PORT=2525
SMTP_USER=seu@email.com
SMTP_PASS=senha_real
SMTP_USE_TLS=true
EMAIL_FROM=noreply@seudominio.com
EMAIL_FROM_NAME=GrindX

# SQL Server somente leitura (api-sqlserver)
DB_SERVER=host,porta
DB_DATABASE=nome_banco
DB_USERNAME=usuario
DB_PASSWORD=<senha-real>
DB_DRIVER=ODBC Driver 17 for SQL Server

# Agente de IA
LLM_API_KEY=<chave-deepseek>
LLM_BASE_URL=https://api.deepseek.com

# Import de módulos (opcional)
IMPORT_DIR=

# Skins snapshot (opcional — default: apps/frontend-webapp/skins)
SKINS_DIR=

# Container do banco (compose.postgres.yaml)
POSTGRES_PASSWORD=<senha-real>
```

---

## Deploy com Containers

```powershell
# Build das imagens
make build

# Subir serviços
make up

# Rodar migrações (sempre antes de nova versão)
make migrate

# Dados iniciais (apenas primeira vez)
make seed

# Logs
make logs

# Parar
make down
```

O `compose.yaml` define três serviços:

| Serviço | Porta host | Imagem |
|---------|-----------|--------|
| `frontend` | 8101:80, 443:443, 8001:8001, 8002:8002 | nginx:alpine (estático) |
| `api-sqlserver` | — (nenhuma; usa `network_mode: container:grindx-frontend`) | python:3.12-slim |
| `api-postgres` | — (nenhuma; usa `network_mode: container:grindx-frontend`) | python:3.12-slim |

As APIs **não expõem portas próprias** no host — elas publicam via `network_mode: "container:grindx-frontend"` (compartilham a rede/portas do frontend) e rodam com `user: "1001:1001"`. O **único** `.env` fica na **raiz do repositório** e é montado em `/app/.env` nos dois containers.

O pacote `packages/` é copiado para a imagem (`/app/packages/`) e sobrescrito por bind mount em `compose.yaml` (`./packages:/app/packages:z`) para facilitar o desenvolvimento. Em produção standalone (sem compose), o `shared` já está embutido na imagem. O frontend é servido via Nginx oficial com cache de assets e gzip.

Os containers rodam com usuário não-root (UID 1001) e health checks configurados.

---

## Semantic Release

Configurado via `pyproject.toml` (raiz) — `python-semantic-release` com parser **angular**.

- A versão é definida em `APP_VERSION` em cada `config.py` (atualmente `1.69.1`)
- A sincronização é feita via `version_variables` no `pyproject.toml`, que atualiza 3 arquivos: ambos `config.py` (`apps/api-postgres` e `apps/api-sqlserver`) + `apps/frontend-webapp/version.json`
- `scripts/update_frontend_version.py` é um utilitário manual para sync do `version.json` — **não** é um hook de build
- O CI gera automaticamente: bump de versão, changelog, tag e release no GitHub

---

## Reverse Proxy (Nginx)

O `nginx.conf` do frontend serve estáticos e faz proxy reverso da API (`/v1/` → `localhost:8002`). Aplica security headers e CSP:

```
Content-Security-Policy:
  default-src 'self';
  script-src 'self' 'unsafe-inline' https://cdnjs.cloudflare.com;
  style-src 'self' 'unsafe-inline' https://cdnjs.cloudflare.com https://fonts.googleapis.com;
  img-src 'self' data: blob: http://localhost:8002 https://ui-avatars.com;
  connect-src 'self' http://localhost:8001 http://127.0.0.1:8001 http://localhost:8002 http://127.0.0.1:8002 https://localhost:8002 https://127.0.0.1:8002;
  font-src 'self' https://fonts.gstatic.com https://cdnjs.cloudflare.com;
```

> O `connect-src` do nginx.conf inclui as variantes HTTP **e** HTTPS de `localhost:8002` e `127.0.0.1:8002`.

A API é acessada via same-origin (`/v1/`) em produção, eliminando CORS. Em desenvolvimento, o `config.js` constrói a URL da API como `${protocol}//${hostname}:8002/v1` — sem detecção de porta 8101 (ou usa `window.__GRINDX_API_URL` quando injetado via deploy/proxy).

### Volumes no compose.yaml

Os paths usam `${HOME:-.}` (resolvido a partir de `$HOME`, com fallback `.`) — **não** `${PWD}`:

```yaml
volumes:
  - ${HOME:-.}/Containers/volumes/grindx/frontend/nginx.conf:/etc/nginx/conf.d/default.conf:ro,z
  - ./.certs:/etc/nginx/certs:ro,z
```

As APIs montam o `.env` da raiz em `/app/.env` e `./packages` em `/app/packages`.

Os módulos do frontend já vêm embutidos na imagem (pasta `modules/` do Dockerfile); não há volume para `modules` no compose padrão.

Para ambientes que exigem SSL, adicione um nginx externo apontando para o container:

```nginx
server {
    listen 443 ssl;
    server_name seu-dominio.com;

    ssl_certificate /etc/ssl/certs/seu-dominio.crt;
    ssl_certificate_key /etc/ssl/private/seu-dominio.key;

    location / {
        proxy_pass http://frontend:80;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```

O frontend já aplica CSP, security headers e cache de assets. A API é acessada via same-origin (`/v1/`), eliminando CORS em produção.

---

## Checklist de Deploy

- [ ] Variáveis de ambiente de produção configuradas
- [ ] `SECRET_KEY` idêntica nas duas APIs (com entropia Shannon ≥ 3.5 bits/char)
- [ ] `DEBUG=false` em ambas as APIs
- [ ] `ENVIRONMENT=production` em ambas
- [ ] `CORS_ORIGINS` restrito ao domínio de produção (nunca `*`)
- [ ] Migrações aplicadas: `make migrate`
- [ ] Dados iniciais populados: `make seed` (apenas na primeira vez)
- [ ] SSL/HTTPS ativo via reverse proxy
- [ ] Health checks respondendo: `GET /health` (sem prefixo `/v1`) em cada API
- [ ] Rate limiting ativo (100 requests/min por padrão)
- [ ] Pacote `packages/` presente no diretório do deploy (copiado por `make deploy`)
- [ ] Cache TTLCache operacional (15 min TTL para temas/usuários/portal)
- [ ] Logs configurados (nível INFO ou superior)
- [ ] Backup do banco PostgreSQL agendado
