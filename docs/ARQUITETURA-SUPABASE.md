# Arquitetura Supabase direto

## Caminho principal
- Front (visual intacto) -> data-service.js (DataService/ApiAdapter)
- login -> Edge login existente (Supabase Auth, rate limit, CORS GitHub Pages)
- demais actions -> Edge app-api (valida JWT, service_role so no servidor)
- Apps Script: fora do caminho principal; fallback atras de flag desligada (appsScriptFallback:false)

## UI progressiva / cache / prioridade
- loginAll convertido para login rapido: painel abre com cache local/skeleton
- all em background; getConfig cache 60s SWR; all cache 15s SWR
- dedupe de leituras em voo; ping/warm/heartbeat em idle (prioridade baixa)
- metodos padronizados: login, getAll, getConfig, saveConfig, list/create/update/remove, request
- adapters: supabase-edge (atual), firebase (pronto, sem URL), apps-script (fallback desligado)

## Seguranca
- Sem anon key e sem service_role no front
- Producao: Data API desligada; acesso somente via Edge
- Homologacao: RLS ligado, policies authenticated; Edge valida JWT antes de qualquer dado
- CORS restrito as origens do app

## Gargalos removidos
- Login nao aguarda mais o payload completo (loginAll) para abrir o painel
- getConfig repetido (warm + login + aplicarPublicado) deduplicado/cacheado
- clone().json() sobre payload completo no login eliminado do caminho critico
- Restam (proxima etapa, sem risco visual): index.html 828 KB no-store com imagens base64,
  4 familias de fontes e polling DOM 200-600 ms dos patches antigos

## Backup e rollback
- Backup: branch backup-antes-login-perf-2026-12-14 (main df22f45)
- Rollback oficial: restaurar main a partir da branch de backup e aguardar pages-build-deployment
- Prova antes do oficial: CI validar na branch + Edges publicadas na homologacao + login testado
