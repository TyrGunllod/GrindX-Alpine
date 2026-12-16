# ==========================================
# Módulo {entity_name} — Standalone
# ==========================================

MODULE := {module_name}
ENTITY := {entity_name}

.PHONY: test test-unit test-integration dev-backend dev-frontend db-init db-init-dry package export dry-run import clean version version-dry-run help

# ==========================================
# Testes
# ==========================================

test:
	@python -m pytest app/modules/$(MODULE)/tests/ -v --tb=short

test-unit:
	@python -m pytest app/modules/$(MODULE)/tests/ -v --tb=short -k "unit"

test-integration:
	@python -m pytest app/modules/$(MODULE)/tests/ -v --tb=short -k "integration"

# ==========================================
# Desenvolvimento — padrão pop-docs
# ==========================================

dev-backend:
	uvicorn app.main:app --host 0.0.0.0 --port 7000 --reload

# Serve a raiz do modulo: o caminho absoluto /shared/... resolve para {module_root}/shared/
# (uma unica copia do fallback). Abrir a aba em http://localhost:7080/{frontend_prefix}_{tab}/index.html
# Nao usar 'cd frontend/{frontend_prefix}_{tab}': quebraria o /shared/... e exigiria copia por aba.
dev-frontend:
	python -m http.server 7080

# ==========================================
# Banco de dados (standalone)
# ==========================================

# O standalone nao tem alembic.ini: database.sql e o caminho padrao para criar o
# schema e as tabelas. Idempotente - pode rodar de novo sem perder dado.
# Dentro do GrindX use a migration, nunca este arquivo.
db-init:
	@python scripts/db_init.py

db-init-dry:
	@python scripts/db_init.py --dry-run

# ==========================================
# Empacotamento & Exportação
# ==========================================

package:
	@python -m app.modules.$(MODULE).export package
	@echo.
	@echo Zip gerado: dist/modulo-$(MODULE)-vX.Y.Z.zip (versao do module.json)
	@echo Estrutura:
	@python -c "import glob,zipfile; z=sorted(glob.glob('dist/modulo-$(MODULE)-*.zip'))[-1]; print('\n'.join(['  '+f for f in zipfile.ZipFile(z).namelist()[:10]])); print(f'  ... ({len(zipfile.ZipFile(z).namelist())} arquivos total)')"

dry-run:
	@python -m app.modules.$(MODULE).export package --dry-run

# ==========================================
# Importação
# ==========================================

import: package
	@echo.
	@echo Copiando zip para import/ do GrindX...
	@python -c "import glob,shutil,os; z=sorted(glob.glob('dist/modulo-$(MODULE)-*.zip'))[-1]; os.makedirs('../GrindX/import',exist_ok=True); shutil.copy2(z,'../GrindX/import/'); print('Copiado para ../GrindX/import/' + os.path.basename(z))"
	@echo.
	@echo Proximo passo: importar via API ou frontend
	@echo   API:  curl -X POST -H "Authorization: Bearer ^<token^>" "http://localhost:8000/v1/import/$(MODULE)?force=true"
	@echo   Frontend: Gestao -> Importar Modulos -> $(ENTITY) -> Importar

# ==========================================
# Versionamento (conventional commits)
# ==========================================

version-dry-run:
	@python scripts/version.py --dry-run

version:
	@python scripts/version.py

# ==========================================
# Utilitários
# ==========================================

clean:
	@echo Limpando caches...
	@if exist dist rmdir /s /q dist
	@for /d /r . %%d in (__pycache__) do @if exist "%%d" rmdir /s /q "%%d"
	@if exist .pytest_cache rmdir /s /q .pytest_cache
	@echo Limpeza concluida

help:
	@echo.
	@echo Modulo $(ENTITY) — Comandos disponibles:
	@echo.
	@echo   make test             Roda todos os testes
	@echo   make test-unit        Roda apenas testes unitarios
	@echo   make test-integration Roda apenas testes de integracao
	@echo   make dev-backend      Inicia API FastAPI (porta 7000)
	@echo   make dev-frontend     Inicia frontend estatico (porta 7080)
	@echo   make db-init          Cria schema e tabelas via database.sql (standalone)
	@echo   make package          Gera o zip para importacao
	@echo   make dry-run          Simula a geracao do zip
	@echo   make version-dry-run  Simula a proxima versao sem alterar arquivos
	@echo   make version          Gera proxima versao + changelog + tag git
	@echo   make clean            Limpa caches e __pycache__
	@echo   make help             Exibe esta ajuda
	@echo
