# AGENTS.md — GrindX Monorepo

## ⚠️ Regras Críticas — leia antes de qualquer tarefa

Estas regras causam falha de CI, bug sutil ou retrabalho quando ignoradas. Revise esta lista antes de considerar qualquer tarefa concluída.

**Sempre:**
- [ ] PYTHONPATH apontando para `packages/` em qualquer comando manual (`shared` não é instalado via pip) — ver seção PYTHONPATH
- [ ] Antes de `git push`: `make test-all` → `ruff format packages/ apps/` → `ruff check --fix . && ruff check .`, nesta ordem — ver seção Pre-push
- [ ] `var(--...)` para cores/fontes no frontend — nunca valores fixos (design system Glassmorphism)
- [ ] `ErrorCode.CONSTANT` de `packages/shared/exceptions/codes.py` — nunca strings literais de erro
- [ ] `config.js` incluído em TODO `index.html` de módulo, nesta ordem: `config.js` → `app.js` → `apiService.js` → `baseController.js` → `script.js`
- [ ] Atualizar `README.md`, `docs/API.md`, `docs/DATABASE.md`, `docs/SETUP.md`, `docs/README.md` e este `AGENTS.md` ao alterar código relevante — ver seção Docs Sync
- [ ] Merge em `main` **somente** a partir de `Develop` — nenhuma outra branch entra em `main` (nem merge nem push direto) — ver seção Commit & Release

**Nunca sem confirmação explícita do usuário:**
- [ ] Adicionar endpoint de escrita em `api-sqlserver` — é somente leitura (`allow_methods=["GET"]`)
- [ ] `CORS_ORIGINS=*` em qualquer ambiente que não seja dev local
- [ ] Editar uma migration do Alembic já mergeada em `main` — sempre criar uma nova
- [ ] Remover ou pular um teste que está falhando
- [ ] Fazer rewrite amplo do repositório — preferir diffs pequenos e focados

---

## Monorepo Structure

- `apps/api-postgres/` — FastAPI principal (porta 8002), JWT + RBAC, PostgreSQL via Alembic
- `apps/api-sqlserver/` — FastAPI somente leitura (porta 8001), endpoints públicos sem JWT
- `apps/agente-ia/` — Agente de IA (RAG, porta 8003): DeepSeek + sentence-transformers + pgvector; assistente de manuais
- `apps/frontend-webapp/` — Portal Alpine.js build CSP (porta 8101), módulos via iframe, sem build/npm (Alpine vendored)
- `packages/shared/` — Pacote Python compartilhado (security, schemas, exceptions, error codes)
- `tests/` — Testes de integração do monorepo (raiz)
- `.opencode/skills/create-standalone-module/` — Skill para criar novos módulos
- `.opencode/skills/extrair-manual-modulo/` — Skill para gerar manuais de uso dos módulos

## Developer Commands

```powershell
make venv              # cria .venv único na raiz e instala deps das três APIs (torch incluso)
make venv-agente       # alias de make venv
make dev-postgres      # uvicorn porta 8002 (Win: scripts/dev-postgres.ps1)
make dev-sqlserver     # uvicorn porta 8001 (Win: scripts/dev-sqlserver.ps1)
make dev-frontend      # http.server porta 8101 (Win: scripts/dev-frontend.ps1)
make dev-agente        # uvicorn porta 8003 (agente de IA / RAG)
make dev-all           # todos (terminais separados via pwsh no Windows)
make dev-kill-port     # Win: remove portproxy rules nas portas dev (req admin)
# Override de porta em qualquer dev-*: make dev-postgres PORT=8012 (idem dev-frontend PORT=8111)
make migrate           # alembic upgrade heads (sistema + módulos, via branches)
make seed              # popula dados iniciais
make test-all          # pytest de todas as APIs + shared + raiz
make test-agente       # pytest do agente-ia
make lint              # ruff check --fix . && ruff check .
make format            # ruff format packages/ apps/
make build             # podman-compose build
make up / down / logs  # podman-compose
make images            # podman build + exporta .tar para Containers/images/
make volumes           # cria Containers/volumes/ para runtime
make clean             # remove __pycache__ e .pytest_cache
make deploy DEST=...   # copia configs para diretório externo
```

**Windows portproxy:** `svchost.exe (iphlpsvc)` pode ocupar portas via `netsh interface portproxy`. Os scripts `.ps1` tentam remover o conflito automaticamente. Se falhar, execute `make dev-kill-port` como Administrador uma vez.

## PYTHONPATH — Crítico

`shared` não é instalado via pip. Todos os comandos precisam de PYTHONPATH apontando para `packages/`:
- **Makefile** já configura automaticamente (`PP_APP`, `PP_ROOT`, `PP_SHARED`)
- **CI** usa `PYTHONPATH=${{ github.workspace }}/packages`
- **Manual (Windows):** `set PYTHONPATH=..\..\packages && python -m pytest tests/ -v`

## Pre-push (obrigatório antes de todo git push)

> **ATENÇÃO:** Estas etapas são MANDATÓRIAS antes de todo `git push`.
> Pular esta verificação causa falha no CI. Execute nesta ordem:

- [ ] `make test-all`
- [ ] `ruff format packages/ apps/`
- [ ] `ruff check --fix . && ruff check .` — sem erros

Config ruff em `apps/api-postgres/ruff.toml`: select E, F, I — ignore E501 — alembic/versions ignora I001.

## Testing

- pytest com markers `unit`, `integration`, `slow` (definidos em `pytest.ini` raiz)
- Testes de integração usam SQLite in-memory com `schema_translate_map` para simular schemas PostgreSQL
- **api-sqlserver** usa `DB_URL_OVERRIDE=sqlite:///:memory:` nos testes (CI usa SQLite)
- Cobertura mínima: 70% (enforced no CI via `--cov-fail-under=70`)
- Testes raiz (`make test-root`) precisam de PYTHONPATH com todos os pacotes

## Commit & Release

- Fluxo de branches: `feat/*` | `feature/*` | `fix/*` → `Develop` → `main`
- **`main` só recebe merge de `Develop`** — nenhuma outra branch pode ser mergeada ou pushada direto em `main`
- Formato: [conventional commits](https://www.conventionalcommits.org/) (parser angular)
- Título em inglês, descrição em português
- `feat` → minor, `fix`/`perf` → patch
- CI em `.github/workflows/release.yml`: push para `main` → lint + testes + semantic-release
- `python-semantic-release` v10 gerenciado via `version_variables` em `pyproject.toml`
- **Fonte canônica**: `apps/api-postgres/app/core/config.py:APP_VERSION`
- `version_variables` sincroniza 3 arquivos: ambos `config.py` + `apps/frontend-webapp/version.json`
- CI usa SQLite (sem PostgreSQL real) — env vars como `DATABASE_URL: "sqlite:///:memory:"`

## Architecture — Non-obvious

- **api-sqlserver** é read-only (`allow_methods=["GET"]` no CORS); só tem `health_router` e `protheus_router`
- **Schemas PostgreSQL**: `iam`, `portal`, `org` — definidos em testes/seed. Módulos implementados: `iam`, `org`, `portal` (em `app/modules/`)
- **Frontend**: `shared/core.css` (tokens CSS), `shared/app.js` (UIFactory), `shared/skinLoader.js` (temas); módulos standalone em `modules/` com `index.html`, `script.js`, `style.css`. **Migração Alpine.js em andamento** (spec: `docs/superpowers/specs/2026-12-16-migracao-alpine-design.md`): build CSP `@alpinejs/csp` vendored em `shared/alpine-csp.min.js` (sem `eval`/`new Function`); lógica no `script.js` (estado reativo + getters), templates `x-for`/`x-text`/`x-show` no HTML; registro via `Alpine.data('xModule', () => new XController())` escutando `alpine:init`. `x-html` proibido; sem arrow functions/template literals/globais/atribuição aninhada em atributos. `window.grindx.controllers` compartilha a classe-base **permanentemente** (sem module system); o bootstrap de instâncias via `DOMContentLoaded` foi eliminado. **Todos os módulos base migrados** para o padrão Alpine (`admin-skins`, `dashboard`, `structure`, `users`, `mensagens`, `admins`, `profile`, `importer`, `configurar-agente`; `home` é estática). **Regra PWA**: qualquer mudança em asset do `STATIC_ASSETS` do `sw.js` exige bump de `CACHE` (`cache.addAll` é atômico — asset trocado sem bump fica obsoleto para quem já tem o cache instalado)
- **Design system**: Glassmorphism, `var(--...)` para tudo, nunca cores/fontes fixas
- **compose.yaml**: ambas as APIs usam `network_mode: "container:grindx-frontend"` (compartilham rede do nginx)
- **Env**: `.env` único na raiz (`env_file=(".env", <raiz>/.env)` nos três `apps/*` — raiz vence sobre `.env` local esquecido) e `env_file` do compose. `.env.example` único na raiz; `APP_NAME`/`APP_VERSION` **não** entram nele (usam o default de cada `config.py`)
- **Containerização**: Podman (não Docker), `podman-compose.yml` — no Windows requer `podman machine` com conexão rootful
- **Volumes no WSL**: `compose.yaml` usa `${HOME:-.}` para paths de volume (não `./` relativo, nem `${PWD}`). Projeto deve estar clonado dentro do filesystem WSL (`~/...`), não em `/mnt/c/...`
- **Ordem de scripts nos módulos**: `config.js` → `app.js` → `apiService.js` → `baseController.js` → `script.js` → (`alpine-csp.min.js` por último, só nos módulos já migrados). Cada módulo inclui só o subconjunto que usa, nessa ordem relativa. `config.js` deve ser incluído em TODO `index.html` de módulo
- **CSP no nginx**: `style-src` inclui `https://fonts.googleapis.com` (Google Fonts); `connect-src` inclui `http://localhost:8002 http://127.0.0.1:8002`
- **API URL no frontend** (`config.js`): sempre constroi `http://{hostname}:8002/v1`. Em producao com proxy, `window.__GRINDX_API_URL` pode ser injetado para sobrescrever
- **Auditoria**: `app/audit/` — `models.py` (`AuditLog`, `Sessao` em schema `org`, migrations 022 e 024), `listeners.py` auto-audita INSERT/UPDATE/DELETE via `before_flush` (contexto por `ContextVar` do middleware `app/middleware/audit_context.py`), `service.py` (sessões), `router.py` (`GET /v1/audit/logs` e `/v1/audit/sessoes`, admin-only). Excluídos da auto-auditoria: `AuditLog`, `Sessao`, `ThemeHistory`. `POST /v1/auth/token` abre sessão com o `token_jti` do refresh; `POST /v1/auth/logout` fecha a mais recente (tiebreaker `id.desc()`); `POST /v1/auth/refresh` exige sessão aberta com o jti e o rotaciona; `change-password` fecha TODAS as sessões abertas. Tokens JWT têm claim `type` (access/refresh) — tokens sem `type` são rejeitados (deploy força re-login). `shortcut:` logout manual fecha só a sessão mais recente; multi-device real → fechar todas no logout
- **Logout server-side**: `shared/serverLogout.js` faz `POST /v1/auth/logout` fire-and-forget (`keepalive: true`, tolerante a falha) no logout manual e por inatividade — incluído no `dashboard.html` após `apiService.js` (módulos iframe rodam `inactivity.js` com `isIframe` e não o chamam)
- **Migrations de módulos (branch labels)**: o import grava migrations em `alembic/modulos/<nome>/versions/` com `branch_labels = "mod_<nome>"` (branch independente, forking no head nativo; numeração global única) e mantém o `version_locations` do `alembic.ini` — nunca mais em `alembic/versions/`. `run_migrations(module_name)` decide `upgrade heads` vs `stamp mod_<nome>@head` (adoção de tabelas órfãs de chain; manifest sem `tables` ou tabelas parciais → recusa). Atualização nunca apaga migration aplicada; desinstalação remove a linha da branch do banco **antes** dos arquivos. Revision órfã → erro com o procedimento de emergência (`docs/DATABASE.md`). O `export.py` da skill `create-standalone-module` apenas empacota (`package`); a única via de instalação é `scripts/import_module.py`. Detalhes: `docs/IMPORTACAO.md` e `docs/DATABASE.md`
- **Módulo frontend `auditoria`**: `frontend_only: true`, consome `/v1/audit/*`; registro no `seed.py` (`modulos_seed`)
- **Mensageiro**: `app/mensagens/` (pacote top-level) + `modules/mensagens/` + `shared/mensagensWidget.js`. Categorias `SISTEMA`/`AVISO` admin-only (remetente NULL = sistema, sem resposta); `POST /v1/mensagens/broadcast` cria uma por usuário ativo; lista por participante (remetente ou destinatário) com `nao_lida` calculado no servidor; arquivamento só pelo destinatário da raiz (thread inteira). Badge/balão do mascote via `mensagensWidget.js` (polling 30s + `visibilitychange`/`focus`); comunicação iframe→pai via `shared/notificationBridge.js` (`grindx:mensagens-atualizar` / `grindx:navegar`). `dashboard.html` inclui `notificationBridge.js` e `mensagensWidget.js` (ambos no precache do `sw.js` — bumpar `CACHE` ao alterar)

## Error Codes

Registro centralizado em `packages/shared/exceptions/codes.py`. Use `ErrorCode.CONSTANT` em vez de strings:
```python
from shared.exceptions.codes import ErrorCode
raise CredenciaisInvalidasError()
```

## Security Gotchas

- **SECRET_KEY**: validada com entropia Shannon (mín. 3.5 bits/caractere) via Pydantic
- **CORS**: modo strict em produção (nunca `*`); `CORS_ORIGINS` lida como string JSON
- **DEV_NETWORK_IP**: adiciona IP local ao CORS dev e CSP `connect-src`
- **Rate limiting**: limits/SlowAPI com chaves duplas (IP anônimo / user_id autenticado) + janela própria para `POST /v1/auth/token` (`LOGIN_RATE_LIMIT_REQUESTS`, default 5/min). `X-Forwarded-For` só é honrado com `TRUST_PROXY_HEADERS=true` (produção atrás do nginx)

## Performance Gotchas

- **Cache**: cachetools TTLCache (15 min TTL) para temas, usuários e portal
- **Índices**: 5 B-tree via migração Alembic (company_themes composite, usuarios role/ativo/empresa_id, portal_modulos aba_id)

## Version Badge nos Módulos

- **Módulos padrão** do monorepo não geram versão própria: exibem a **versão do sistema** (mesma da tela de login, vinda de `version.json` → `window.grindx.version.get()`)
- **Módulos standalone/importados** geram a própria versão (`window.{MODULE}_VERSION` via `scripts/version.py` da skill)
- Badge: `<span class="viz-version" id="viz-version">` dentro de `.page-header-container` no header; CSS `.viz-version` em `shared/core.css`
- Controllers que herdam de `BaseController` chamam `this.setBadgeVersao()` no `init()` (definido em `shared/baseController.js`); módulos IIFE (ex.: `profile`) ou estáticos (ex.: `home`) definem a própria chamada

## New Modules

Usar `.opencode/skills/create-standalone-module/SKILL.md` — cobre backend + frontend + testes + migration + export.

### Import para api-sqlserver

Módulos read-only (consultas a tabelas do Protheus) usam `target_api: "sqlserver"` no `module.json`:

- Backend copiado para `apps/api-sqlserver/app/modules/{nome}/` (sem models, sem base.py)
- Router registrado no `main.py` do api-sqlserver
- Migration, dependency factory e alembic import são **pulados**
- `target_api` pode ser sobrescrito via CLI: `--target-api=sqlserver`
- O fallback `shared/` (frontend + Python) vive na raiz do módulo standalone e é **excluído no export** e **ignorado durante a cópia** (o monorepo tem os `shared` padrão)
- `python scripts/import_module.py {nome} --import-dir={tmp} --target-api=sqlserver` (executado a partir de `apps/api-postgres/`, onde está `scripts/import_module.py`)

### Atualização de módulo

`POST /v1/import/{nome}` com o módulo já instalado é uma **atualização**: troca arquivos/versão, limpa e regenera `main.py`/`dependencies.py`/`alembic/env.py`, roda as migrations antes da resposta e **não** toca em `portal.modulos` nem `usuario_modulo`. Falha de migration devolve `success: false`; revisão órfã no banco recusa a atualização. `IMPORT_AUTO_RESTART=true` (compose do `api-postgres`) reinicia a API após a atualização — default `false` para não matar o `--reload` em dev.

### Módulos frontend-only

Módulos sem backend (reutilizam endpoints de outros módulos) usam `frontend_only: true` no `module.json`:
- Dispensam `schema_name`/`route_prefix` na validação
- Não executam migrações (nem o agendamento em background no router POST)
- Pasta de frontend com nome idêntico ao `module_name`

## Docs Sync

Sempre atualizar `README.md`, `docs/API.md`, `docs/DATABASE.md`, `docs/SETUP.md`, `docs/README.md` e este `AGENTS.md` ao alterar código relevante.
