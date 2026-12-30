#!/usr/bin/env bash
# Builds a throwaway database from the repository schema and runs every tests/*_database.sql.
# Usage: PGHOST=... PGPORT=... PGUSER=postgres tests/sql/run.sh   (needs psql and a superuser)
set -euo pipefail
cd "$(dirname "$0")/../.."
DB=${TEST_DATABASE:-apoiarcred_test}
psql -v ON_ERROR_STOP=1 -q -d postgres -c "drop database if exists $DB" -c "create database $DB"
P=(psql -v ON_ERROR_STOP=1 -q -d "$DB")
"${P[@]}" -f tests/sql/supabase_stub.sql
# schema.sql is the cumulative schema; the vault extension is replaced by the stub.
sed 's/^create extension if not exists supabase_vault with schema vault.*$/-- vault provided by the stub/' supabase/schema.sql | "${P[@]}" >/dev/null
# Upgrades applied in production after schema.sql was last regenerated, in order.
for upgrade in upgrade_crm_campanhas_reuso upgrade_amigoz_reuso_status upgrade_amigoz_campanhas_avulsas \
  upgrade_digimais_campaign_batches upgrade_painel_sync_pro upgrade_api_campanha_convenio \
  upgrade_crm_preservar_etapa_importacao upgrade_crm_import_timeout upgrade_fila_resiliente upgrade_tenants_foundation upgrade_tenants_access upgrade_tenants_crm upgrade_tenants_users upgrade_tenants_resources upgrade_tenants_platform upgrade_tenants_delete upgrade_tenants_painel upgrade_tenants_campaign_actions upgrade_tenants_security upgrade_queue_health upgrade_painel_contadores upgrade_painel_campanhas upgrade_painel_escopo upgrade_robo_pendentes upgrade_simuladores upgrade_inadimplencia upgrade_painel_crm_totais upgrade_consigx_campaign_batches upgrade_consigx_horarios upgrade_campaign_redo upgrade_crm_import_campanha_unica upgrade_amigoz_saque_classificacao upgrade_amigoz_retentativa upgrade_digimais_saldo_indisponivel upgrade_api_claim_capacidade upgrade_modulos upgrade_painel_inicio upgrade_atendimento upgrade_tabelas_convenio upgrade_saque_promotora upgrade_lotes_modulo upgrade_margem_convenios upgrade_boleto_campos upgrade_boleto_entrega upgrade_consigx_logins upgrade_consigx_logins_uf upgrade_consigx_robos_admin upgrade_consigx_convenios_outros upgrade_consigx_prefeituras upgrade_amigoz_saque_cpf upgrade_banco_tabelas upgrade_integracoes_tenant upgrade_boleto_direto upgrade_saque_convenios upgrade_bancos_acessos upgrade_atendimento_revisao upgrade_permissoes_modulos upgrade_atendimento_equipe upgrade_bancos_tenant upgrade_simular_unico upgrade_ia_boleto upgrade_ia_boleto_prompt_livre upgrade_cobranca_boletos upgrade_ia_boleto_caso_real upgrade_ia_boleto_revisao upgrade_ia_boleto_endereco upgrade_atendimento_devolver upgrade_atendimento_reabrir upgrade_atendimento_adicionais upgrade_ia_boleto_equipe upgrade_ia_boleto_valor upgrade_higienizacao upgrade_amigoz_campanha_ao_vivo upgrade_higienizacao_parceiro upgrade_higienizacao_preco_parceiro upgrade_higienizacao_exportar upgrade_atendimento_so_principal upgrade_consigx_matricula upgrade_banco_nome_parceiro upgrade_banco_proprio_livre upgrade_master_lote_250 upgrade_saldo_recarga upgrade_saldo_reserva upgrade_higienizacao_telefones_export upgrade_higienizacao_pedido_auto upgrade_boleto_arquivos_20 upgrade_boleto_master_retencao; do
  "${P[@]}" -f "supabase/$upgrade.sql" >/dev/null
done
status=0
for test in ${ONLY_TESTS:-tests/*_database.sql}; do
  if "${P[@]}" -f "$test" >/dev/null 2>"/tmp/$(basename "$test").err"; then echo "PASS $(basename "$test")"
  else echo "FAIL $(basename "$test"): $(grep -m1 ERROR "/tmp/$(basename "$test").err")"; status=1; fi
done
exit $status
