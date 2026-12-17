/**
 * Configuracao injetada no deploy.
 *
 * Substitua API_BASE_URL pelo IP/host da maquina que roda as APIs.
 *
 * Uso:
 *   1. Editar este arquivo com o IP correto
 *   2. Incluir no HTML antes do apiService.js:
 *      <script src="shared/config.js"></script>
 *      <script src="shared/apiService.js"></script>
 */

// Em produção (onrender.com), usa a API pública — funciona em qualquer
// contexto (dashboard e módulos em iframe, que não herdam __GRINDX_API_URL).
const PROD_API_URL = (location.hostname.indexOf('onrender.com') !== -1)
    ? 'https://api-postgres-jc35.onrender.com/v1'
    : null;

window.GRINDX_CONFIG = {
  // URL base da API principal — usa variavel injetada (window.__GRINDX_API_URL),
  // depois a configurada na tela de login (localStorage) e por fim o padrao.
  API_BASE_URL: window.__GRINDX_API_URL
      || localStorage.getItem('grindx_api_url')
      || PROD_API_URL
      || `${window.location.protocol}//${window.location.hostname}:8002/v1`,

  // Agente de IA (manuais do assistente) — mesmo padrao de override.
  // Default sem /v1: o modulo configurar-agente monta os paths dele.
  AGENT_BASE_URL: (window.__GRINDX_AGENT_URL
      || localStorage.getItem('grindx_agent_url')
      || `${window.location.protocol}//${window.location.hostname}:8003`).replace(/\/+$/, ''),

  // API somente-leitura (SQL Server) — consumida por modulos target_api sqlserver.
  SQLSERVER_BASE_URL: window.__GRINDX_SQLSERVER_URL
      || localStorage.getItem('grindx_sqlserver_url')
      || `${window.location.protocol}//${window.location.hostname}:8001/v1`,
};
