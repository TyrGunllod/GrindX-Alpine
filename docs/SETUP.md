<!-- title: Guia de Instalação — GrindX | updated: 2026-08-14 -->

# Guia de Instalação — GrindX

---

## Pré-requisitos

| Ferramenta | Versão mínima | Uso |
|------------|--------------|-----|
| Python | 3.12 | Runtime das APIs |
| PostgreSQL | 14+ | Banco principal |
| ODBC Driver 17 for SQL Server ou FreeTDS | — | Apenas para `api-sqlserver` |
| Git | qualquer | Versionamento |
| Podman | 4+ | Containers (substituto Docker) |
| make (GnuMake) | qualquer | Automação de tasks |

### Notas para WSL

**Clone o repositório dentro do filesystem do WSL** (`~/`), não em `/mnt/c/`. Isso garante que os volumes do Podman funcionem corretamente (paths Windows não são acessíveis ao Podman).

```bash
cd ~
git clone git@github.com:TyrGunllod/GrindX.git _Projects/GrindX
cd _Projects/GrindX
```

---

## 1. Clonar o Repositório

```powershell
git clone git@github.com:TyrGunllod/GrindX.git
cd GrindX
```

---

## 2. Configurar `api-postgres`

```powershell
# Criar e ativar o virtualenv único na raiz (usado pelas três APIs)
python -m venv .venv
.\.venv\Scripts\activate

# Instalar dependências da api-postgres (ou use 'make venv' para instalar tudo)
pip install -r apps/api-postgres/requirements.txt

# Configurar variáveis de ambiente (na raiz do projeto)
copy .env.example .env
```

O `.env` é **único** e fica na raiz do repositório — as três APIs e o compose leem o mesmo arquivo. Editar nele:

```env
DATABASE_URL=postgresql+psycopg://postgres:SUA_SENHA@localhost:5432/grindx
SECRET_KEY=chave-secreta-forte-com-pelo-menos-32-caracteres
ACCESS_TOKEN_EXPIRE_MINUTES=30
REFRESH_TOKEN_EXPIRE_DAYS=7

# SMTP/Email (opcional — necessário para "Esqueceu a senha?")
SMTP_HOST=127.0.0.1
SMTP_PORT=2525
SMTP_USER=
SMTP_PASS=
SMTP_USE_TLS=false
EMAIL_FROM=admin@grindx.local
EMAIL_FROM_NAME=GrindX Administrador
```

```powershell
# Rodar migrações (cria todas as tabelas do banco)
make migrate

# Popular dados iniciais
make seed
```

> **Ordem importante:** `migrate` deve rodar antes do `seed` para garantir que todas as tabelas (inclusive as sem model class, como `projetos`, `recursos`, `tarefas`, `registros_tarefas`) existam antes da inserção de dados.

---

## 3. Configurar `api-sqlserver` (opcional)

```powershell
# Usa o mesmo .venv único da raiz
pip install -r apps/api-sqlserver/requirements.txt
```

As variáveis `DB_*` ficam no **mesmo** `.env` da raiz (não há `.env` dentro de `apps/api-sqlserver`):

```env
DB_SERVER=XXX.XXX.XXX.XXX,XXXXX
DB_DATABASE=Database_Name
DB_USERNAME=User_Name
DB_PASSWORD=senha_real_aqui
DB_DRIVER=ODBC Driver 17 for SQL Server
```

A `SECRET_KEY` é a mesma do `.env` da raiz — é o que permite validar aqui os tokens emitidos pela `api-postgres`.

### 3.1 Instalação nativa no Linux sem container (Debian 12 / Ubuntu 22.04+)

> No container (`Containerfile`) os drivers já vêm instalados (`unixodbc` + `msodbcsql18`). Esta seção é só para rodar `uvicorn` direto no host Linux.

`pyodbc` (`requirements.txt`) depende de lib de sistema (`libodbc.so.2`). Sem ela o erro é `ImportError: libodbc.so.2: cannot open shared object file` em `app/database.py:42`.

Há duas opções — escolha **uma**:

#### Opção A — pyodbc + Microsoft ODBC Driver (recomendado se usa `DB_DRIVER=ODBC ...`)

```bash
# 0. Se um `apt update` já falha com `... microsoft-prod.gpg: No such file`,
#    remova o repo quebrado antes de qualquer coisa:
sudo rm -f /etc/apt/sources.list.d/mssql-release.list
sudo rm -f /usr/share/keyrings/microsoft-prod.gpg
sudo apt update

# 1. deps do keyring
sudo apt install -y curl gnupg2 ca-certificates

# 2. keyring Microsoft — ATENÇÃO ao `sudo` antes do `gpg`
curl -fsSL https://packages.microsoft.com/keys/microsoft.asc | sudo gpg --dearmor -o /usr/share/keyrings/microsoft-prod.gpg
sudo chmod 644 /usr/share/keyrings/microsoft-prod.gpg
ls -l /usr/share/keyrings/microsoft-prod.gpg  # tem que existir

# 3. repo Microsoft (Debian 12 bookworm — troque para ubuntu/22.04 se for Ubuntu)
echo "deb [arch=amd64,arm64 signed-by=/usr/share/keyrings/microsoft-prod.gpg] https://packages.microsoft.com/debian/12/prod bookworm main" | sudo tee /etc/apt/sources.list.d/mssql-release.list

sudo apt update

# 4. driver ODBC + unixODBC
#    Para DB_DRIVER="ODBC Driver 17 for SQL Server":
sudo ACCEPT_EULA=Y apt install -y unixodbc unixodbc-dev msodbcsql17
#    Para DB_DRIVER="ODBC Driver 18 for SQL Server" (usado no Containerfile):
#    sudo ACCEPT_EULA=Y apt install -y unixodbc unixodbc-dev msodbcsql18

# 5. confirmar
odbcinst -q -d -v
cat /etc/odbcinst.ini
ls -l /opt/microsoft/msodbcsql*/lib64/
```

`DB_DRIVER` no `.env` da raiz deve apontar para o driver instalado:

```env
# se instalou msodbcsql17
DB_DRIVER=ODBC Driver 17 for SQL Server
# se instalou msodbcsql18
DB_DRIVER=ODBC Driver 18 for SQL Server
```

> Erro `Can't open lib 'ODBC Driver 17 for SQL Server' : file not found (0)` significa que o `.env` pede `Driver 17` mas só o `18` está instalado (ou vice-versa). Alinhe `DB_DRIVER` com `odbcinst -q -d` ou instale o outro pacote.

Remover um driver:

```bash
dpkg -l | grep msodbcsql
sudo apt remove -y msodbcsql18   # ou msodbcsql17
sudo apt autoremove -y
```

#### Opção B — pymssql (sem driver ODBC / sem repo Microsoft)

`pymssql` já está em `requirements.txt` e não precisa de `unixODBC`/`msodbcsql`:

```env
DB_DRIVER=pymssql
```

`app/core/config.py:125` — se `DB_DRIVER` não contém `ODBC`, a `DATABASE_URL` usa `mssql+pymssql://` e `pyodbc` nem é carregado. Útil para dev/teste sem instalar nada no SO.

Verificação final (ambas as opções):

```bash
python -c "import pyodbc; print(pyodbc.version)"  # só Opção A precisa passar
curl -s http://localhost:8001/health | jq
# esperado: {"status":"healthy","database":{"sqlserver":"connected"}}
# se retornar "degraded" com details.error, veja `odbcinst -q -d` e `DB_DRIVER`
```

---

## 4. Rodar o Projeto

Abrir três terminais a partir da raiz do projeto:

```powershell
# Terminal 1 — api-postgres (porta 8002)
make dev-postgres

# Terminal 2 — api-sqlserver (porta 8001, opcional)
make dev-sqlserver

# Terminal 3 — frontend (porta 8101)
make dev-frontend

# Terminal 4 — agente de IA (porta 8003, opcional)
make dev-agente       # deps já instaladas pelo venv único (make venv)
```

Acessar: `http://localhost:8101`

> **Agente de IA:** para o assistente de manuais funcionar, preencha `DATABASE_URL` e `LLM_API_KEY` (DeepSeek) no `.env` da raiz. O Postgres precisa ter a extensão `pgvector` (o agente cria o schema/tabela sozinho na subida). Os manuais são importados pelo módulo **Gestão → Configurar Agente**.

---

## 5. Credenciais de Teste

| Usuário | Senha | Perfil |
|---------|-------|--------|
| `admin` | `admin123` | Administrador — acesso total |

---

## 6. Rodar Testes

```powershell
# Da raiz do projeto
make test-postgres       # 238 testes — api-postgres
make test-sqlserver      # 17 testes — api-sqlserver
make test-shared         # 26 testes — RBAC shared
make test-root           # 24 testes de integração do monorepo
make test-all            # todos de uma vez (obrigatório antes de push)
```

Os testes usam SQLite in-memory — não precisam de PostgreSQL real rodando.

> **Importante:** os testes do `api-sqlserver` precisam de `PYTHONPATH` com `packages/` — o Makefile já configura automaticamente. Em Windows, use `cmd /c` para executar (PowerShell não suporta `set PYTHONPATH=...&&`).

---

## 7. Migrações de Banco (Alembic)

Os modelos foram reorganizados em **3 schemas de domínio** (`iam`, `portal`, `org`) dentro de `app/modules/`. Todas as bases compartilham um único `registry()` e `MetaData()`, com schema definido via `__table_args__` herdado.

```powershell
cd apps/api-postgres

# Criar nova migração após alterar models/
alembic revision --autogenerate -m "descricao da mudanca"

# Aplicar migrações pendentes
make migrate

# Ver estado atual
alembic current

# Reverter uma migração
alembic downgrade -1
```

Para recriar o banco do zero:

```powershell
# Dropar e recriar o database
psql -U postgres -c "DROP DATABASE IF EXISTS grindx"
psql -U postgres -c "CREATE DATABASE grindx"

# Aplicar migrações + seed
make migrate
make seed
```

---

## 8. Containers (Podman)

### Desenvolvimento (hot-reload)

```bash
# Da raiz do projeto
make build   # build das imagens
make volumes # cria diretórios de volumes + copia nginx.conf
make up      # sobe todos os serviços
make down    # para os serviços
make logs    # ver logs em tempo real

# Primeira vez — migrações e seed rodam no HOST via PYTHONPATH
# (a imagem da api-postgres NÃO contém alembic/ nem seed.py; docker exec alembic/seed não funciona)
set PYTHONPATH=..\..\packages   # Windows
PYTHONPATH=../../packages        # Linux/WSL
make migrate   # equivale a: manage_db.py upgrade heads
make seed
```

### Estrutura do compose.yaml

O `compose.yaml` (na raiz — **não existe** `podman-compose.yml`) define 3 serviços:

| Serviço | Portas expostas | Observação |
|---------|-----------------|------------|
| `frontend` (nginx) | `8101:80`, `443:443`, `8001:8001`, `8002:8002` | publica todas as portas |
| `api-sqlserver` | — (nenhuma) | usa `network_mode: "container:grindx-frontend"`, `user: "1001:1001"` |
| `api-postgres` | — (nenhuma) | usa `network_mode: "container:grindx-frontend"`, `user: "1001:1001"` |

As APIs não expõem portas próprias no host — elas compartilham a rede do container `grindx-frontend`. O **único** `.env` fica na raiz do repositório e é montado em `/app/.env` nos dois containers. O compose também monta `./.certs` (certificados nginx) e `./packages` (bind mount).

### Volumes no compose.yaml

Os paths de volume usam `${HOME:-.}` (resolvido a partir de `$HOME`, com fallback `.`) para compatibilidade com WSL e Linux. **Não** usar `${PWD}`. Exemplo:

```yaml
volumes:
  - ${HOME:-.}/Containers/volumes/grindx/frontend/nginx.conf:/etc/nginx/conf.d/default.conf:ro,z
```

### Deploy para produção

```bash
# 1. Gerar imagens e exportar .tar
make images

# 2. Exportar configs para diretório de deploy
make deploy DEST=~/Apps

# 3. Copiar .tar e diretório de deploy para o servidor
# 4. No servidor:
cd ~/Apps/GrindX
make volumes
podman load -i grindx-frontend-*.tar
podman load -i grindx-api-sqlserver-*.tar
podman load -i grindx-api-postgres-*.tar
podman-compose up -d
```

---

## 9. Criar um Novo Módulo Frontend

1. Criar pasta em `apps/frontend-webapp/modules/nome-do-modulo/`
2. Criar `index.html`, `script.js`, `style.css`
3. Usar o design system:

```html
<link rel="stylesheet" href="../../shared/core.css">
<script src="../../shared/config.js"></script>
<script src="../../shared/app.js"></script>
<script src="../../shared/apiService.js"></script>
```

> A ordem dos scripts é obrigatória: `config.js` → `app.js` → `apiService.js` → `baseController.js` → `script.js`. O `config.js` define a URL base da API e deve vir antes do `app.js`.

### Configurar o endereço da API (tela de login)

Quando a API não estiver na porta padrão (`:8002`), o card de login tem o bloco **"Configurar API"**: informe a URL completa (ex.: `http://192.168.25.39:8012/v1`) e clique em **Salvar e recarregar**. O valor fica em `localStorage` (por origem do browser) e vale para login, dashboard e módulos em iframe; campo vazio + salvar restaura o padrão. A ordem de resolução em `shared/config.js`: `window.__GRINDX_API_URL` (injetado no deploy) → `localStorage` → gate onrender.com → fallback `:8002`. A API precisa aceitar o origin do frontend no `CORS_ORIGINS`.

4. Cadastrar a URL do módulo no painel de **Módulos & Abas** dentro do portal

> As **Abas** suportam `parent_id` para aninhamento hierárquico (sub-abas). Ao cadastrar uma aba, é possível definir uma aba pai para criar sub-menus.

Ver [`ARCHITECTURE_PORTAL.md`](ARCHITECTURE_PORTAL.md) para o guia completo.

---

## 10. Criar um Novo Módulo Completo (backend + frontend)

Usar a skill do assistente:

```
.opencode/skills/create-standalone-module/SKILL.md
```

Cobre: backend FastAPI + SQLAlchemy models, frontend Alpine.js CSP (padrão novo), testes, migration Alembic e auto-registro.

---

## Resolução de Problemas

### API não sobe — erro de importação do `shared`

```powershell
# Garantir que PYTHONPATH aponta para packages/
set PYTHONPATH=D:\_Projetos\GrindX\packages
```

### Erro de conexão com PostgreSQL

- Verificar se o serviço está rodando: `pg_ctl status`
- Verificar `DATABASE_URL` no `.env` da raiz

### Erro de autenticação JWT entre as APIs

- Confirmar que a `SECRET_KEY` do `.env` da raiz é a mesma usada na emissão do token (há um único arquivo para todas as APIs)

### Rate limit no CI

- O workflow usa variável `RATE_LIMIT_REQUESTS=100` — valores baixos podem causar flaky tests; aumentar se necessário.

## PWA

O frontend é um **Progressive Web App** instalável.

**Service worker:** `apps/frontend-webapp/sw.js` com estratégia Cache First para assets estáticos e Network First para páginas e API.

**Manifest:** `assets/site.webmanifest` com `display: standalone`, ícones 32x32, 180x180, 192x192 e 512x512.

Para testar a instalação, acesse o frontend via HTTPS (necessário para service workers em dispositivos reais).

---

## HTTPS (Desenvolvimento Local)

### Windows (recomendado)

```powershell
# 1. Instalar mkcert (uma vez)
winget install mkcert

# 2. Criar CA local confiável
mkcert -install

# 3. Gerar certificados para dev
cd <projeto>
mkcert -key-file .certs/dev-key.pem -cert-file .certs/dev-cert.pem localhost 127.0.0.1 ::1

# 4. Rodar tudo com HTTPS
.\scripts\dev-https.ps1
```

Acesse `https://localhost` (frontend) e `https://localhost:8002/v1/docs` (Swagger).

### WSL / Ubuntu Server

```bash
# 1. Instalar mkcert
sudo apt install -y libnss3-tools
curl -JLO "https://dl.filippo.io/mkcert/latest?for=linux/amd64"
chmod +x mkcert-v*-linux-amd64
sudo mv mkcert-v*-linux-amd64 /usr/local/bin/mkcert

# 2. CA local + certificados
mkcert -install
mkcert -key-file .certs/dev-key.pem -cert-file .certs/dev-cert.pem localhost 127.0.0.1 ::1
```

### Produção

No servidor, usar nginx com certificados reais (Let's Encrypt). O `nginx.conf` do frontend já possui bloco SSL configurado. Montar os certificados via volume no `compose.yaml`.

---

### APIs não sobem — portas ocupadas (WSL/Windows)

Se as portas 8001, 8002 ou 8101 estiverem ocupadas, pode ser conflito com `netsh interface portproxy` do Windows (`svchost.exe iphlpsvc`):

```powershell
make dev-kill-port
```

### Acesso externo (celular, outro PC na rede)

Com Podman no WSL2, os containers só respondem em `localhost`. Para acessar de outros dispositivos na rede:

**Opção 1 — Modo mirrored WSL2 (recomendado, Windows 11 23H2+)**

Criar `%USERPROFILE%\.wslconfig`:
```ini
[wsl2]
networkingMode=mirrored
dnsTunneling=true
firewall=false
autoProxy=true
```
Reiniciar WSL: `wsl --shutdown && wsl`

**Opção 2 — Script automático (Administrador)**

```powershell
make dev-external
```

Isso cria portproxy do Windows para o IP do WSL2 e libera as portas no firewall. Para remover:
```powershell
pwsh -NoProfile -File scripts/external-access.ps1 -Remove
```
