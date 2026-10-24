"""Build the reviewed short reinforcement pack and its non-mutating UI collections."""
import json
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
HERE = Path(__file__).resolve().parent
PACK = 'wellington-dp300-reta-final-20261024'
PREFIX = 'WDP300-RF20261024'
DOCS = 'https://learn.microsoft.com/en-us/sql/relational-databases/system-dynamic-management-objects/'

def doc(name):
    return DOCS + name.replace('.', '-').replace('_', '-') + '-transact-sql?view=sql-server-ver17'

# question, correct option, distractors, memory rule, trap, source, unit, topic
specs = [
 ('SQL Server em VM: você procura login_name, host_name e program_name das sessões. Qual DMV consultar?', 'sys.dm_exec_sessions',
  ['sys.dm_exec_requests', 'sys.dm_exec_connections', 'sys.dm_tran_locks'],
  'SESSIONS = sessão, login e aplicativo. Uma sessão pode estar sleeping, sem requisição ativa.',
  'Sessão e requisição não são sinônimos: a sessão pode existir sem executar uma consulta agora.', doc('sys.dm_exec_sessions'), 'sessions', 'Monitoramento e Diagnóstico'),
 ('SQL Server em VM: onde consultar client_net_address, net_transport e auth_scheme da conexão?', 'sys.dm_exec_connections',
  ['sys.dm_exec_sessions', 'sys.dm_exec_requests', 'sys.dm_exec_query_stats'],
  'CONNECTIONS = conexão, rede e autenticação; SESSIONS = contexto da sessão.',
  'Os campos e a visibilidade variam por plataforma. O cenário aqui é SQL Server em VM.', doc('sys.dm_exec_connections'), 'connections', 'Monitoramento e Diagnóstico'),
 ('Você tem um sql_handle e precisa obter o texto do lote SQL. Qual função usar?', 'sys.dm_exec_sql_text',
  ['sys.dm_exec_query_plan', 'sys.dm_exec_query_plan_stats', 'sys.dm_exec_input_buffer'],
  'SQL_TEXT + sql_handle = texto do lote; os offsets permitem separar a instrução.',
  'Texto SQL e plano de execução são informações diferentes. Input buffer usa sessão/requisição, não sql_handle.', doc('sys.dm_exec_sql_text'), 'sql-text', 'Monitoramento e Diagnóstico'),
 ('Você tem um plan_handle e precisa obter o Showplan XML do plano compilado em cache. Qual função usar?', 'sys.dm_exec_query_plan',
  ['sys.dm_exec_sql_text', 'sys.dm_exec_query_stats', 'sys.dm_exec_cached_plans'],
  'QUERY_PLAN + plan_handle = plano XML; SQL_TEXT + handle = texto SQL.',
  'O plano compilado não garante estatísticas reais da última execução.', doc('sys.dm_exec_query_plan'), 'query-plan', 'Monitoramento e Diagnóstico'),
 ('Qual DMV lista os objetos do cache de planos com size_in_bytes e usecounts?', 'sys.dm_exec_cached_plans',
  ['sys.dm_exec_query_stats', 'sys.dm_exec_requests', 'sys.dm_os_wait_stats'],
  'CACHED_PLANS = objetos e tamanho do cache; QUERY_STATS = estatísticas das consultas.',
  'Usecounts não equivale exatamente ao execution_count de uma consulta.', 'https://learn.microsoft.com/pt-br/sql/relational-databases/system-dynamic-management-objects/sys-dm-exec-cached-plans-transact-sql?view=sql-server-ver17', 'cached-plans', 'Monitoramento e Diagnóstico'),
 ('Para consultar request_mode e request_status dos locks concedidos ou aguardados, qual DMV usar?', 'sys.dm_tran_locks',
  ['sys.dm_os_waiting_tasks', 'sys.dm_exec_requests', 'sys.dm_tran_active_transactions'],
  'TRAN_LOCKS = recurso bloqueado, modo do lock e estado da solicitação.',
  'Uma espera pode ter outras causas. Nem toda espera corresponde a um lock.', doc('sys.dm_tran_locks'), 'locks', 'Monitoramento e Diagnóstico'),
 ('Qual DMV mostra tarefas aguardando recursos agora, com wait_type e wait_duration_ms?', 'sys.dm_os_waiting_tasks',
  ['sys.dm_os_wait_stats', 'sys.dm_db_wait_stats', 'sys.dm_exec_query_stats'],
  'WAITING_TASKS = tarefas esperando AGORA; WAIT_STATS = esperas acumuladas.',
  'O maior contador acumulado não identifica sozinho a tarefa que espera neste instante.', doc('sys.dm_os_waiting_tasks'), 'waiting-tasks', 'Monitoramento e Diagnóstico'),
 ('SQL Server em VM: qual DMV reúne esperas acumuladas da instância desde o início ou último reset?', 'sys.dm_os_wait_stats',
  ['sys.dm_os_waiting_tasks', 'sys.dm_exec_requests', 'sys.query_store_wait_stats'],
  'OS_WAIT_STATS acumula esperas da instância; compare capturas para estudar um intervalo.',
  'Os totais não são um histórico persistente por consulta nem a fila atual de tarefas.', doc('sys.dm_os_wait_stats'), 'instance-waits', 'Monitoramento e Diagnóstico'),
 ('Qual função fornece num_of_reads e io_stall_read_ms por arquivo de dados ou log?', 'sys.dm_io_virtual_file_stats',
  ['sys.dm_db_file_space_usage', 'sys.dm_db_partition_stats', 'sys.dm_db_index_physical_stats'],
  'IO_VIRTUAL_FILE_STATS = I/O e tempo de espera por ARQUIVO. Compare capturas para analisar o período.',
  'Espaço ocupado e fragmentação não são estatísticas de latência de I/O por arquivo.', doc('sys.dm_io_virtual_file_stats'), 'file-io', 'Monitoramento e Diagnóstico'),
 ('Você procura avg_fragmentation_in_percent e page_count de um índice rowstore. Qual função usar?', 'sys.dm_db_index_physical_stats',
  ['sys.dm_db_index_usage_stats', 'sys.dm_db_missing_index_details', 'sys.dm_db_stats_properties'],
  'INDEX_PHYSICAL_STATS = fragmentação e páginas; INDEX_USAGE_STATS = uso do índice.',
  'Fragmentação isolada não determina a manutenção: avalie a carga e o benefício esperado.', doc('sys.dm_db_index_physical_stats'), 'index-physical', 'Desempenho e Otimização'),
 ('Qual DMV fornece user_seeks, user_scans, user_lookups e user_updates dos índices?', 'sys.dm_db_index_usage_stats',
  ['sys.dm_db_index_physical_stats', 'sys.dm_db_missing_index_details', 'sys.dm_db_partition_stats'],
  'INDEX_USAGE_STATS = seeks, scans, lookups e updates; PHYSICAL_STATS = estrutura e fragmentação.',
  'Os contadores podem reiniciar. Ausência de uso num intervalo curto não basta para excluir um índice.', doc('sys.dm_db_index_usage_stats'), 'index-usage', 'Desempenho e Otimização'),
 ('Qual DMV sugere equality_columns, inequality_columns e included_columns para índices ausentes?', 'sys.dm_db_missing_index_details',
  ['sys.dm_db_missing_index_groups', 'sys.dm_db_missing_index_group_stats', 'sys.dm_db_index_usage_stats'],
  'MISSING_INDEX_DETAILS = colunas sugeridas; GROUP_STATS = impacto e frequência estimados.',
  'São sugestões do otimizador: valide sobreposição com índices existentes e custo de escrita.', doc('sys.dm_db_missing_index_details'), 'missing-details', 'Desempenho e Otimização'),
 ('Qual DMV apresenta avg_user_impact e user_seeks para priorizar grupos de índices ausentes?', 'sys.dm_db_missing_index_group_stats',
  ['sys.dm_db_missing_index_details', 'sys.dm_db_missing_index_groups', 'sys.dm_db_index_usage_stats'],
  'MISSING_INDEX_GROUP_STATS = impacto/uso do grupo; DETAILS = colunas da sugestão.',
  'O impacto é estimado. Não representa ganho garantido após criar o índice.', doc('sys.dm_db_missing_index_group_stats'), 'missing-groups', 'Desempenho e Otimização'),
 ('Qual função recebe object_id e stats_id e retorna last_updated e modification_counter?', 'sys.dm_db_stats_properties',
  ['sys.dm_db_index_usage_stats', 'sys.dm_db_index_physical_stats', 'sys.dm_db_partition_stats'],
  'STATS_PROPERTIES = última atualização e modificações da estatística.',
  'Não confunda estatísticas do otimizador com contadores de uso do índice.', doc('sys.dm_db_stats_properties'), 'stats-properties', 'Desempenho e Otimização'),
 ('Qual DMV informa used_page_count, reserved_page_count e row_count aproximado por partição?', 'sys.dm_db_partition_stats',
  ['sys.dm_db_index_physical_stats', 'sys.dm_db_stats_properties', 'sys.dm_io_virtual_file_stats'],
  'PARTITION_STATS = páginas e contagem aproximada de linhas por PARTIÇÃO.',
  'Row_count é aproximado; não equivale a executar COUNT(*) para uma contagem exata.', doc('sys.dm_db_partition_stats'), 'partition-stats', 'Desempenho e Otimização'),
 ('SQL Server em VM Windows: qual DMV mostra available_physical_memory_kb e system_memory_state_desc do sistema operacional?', 'sys.dm_os_sys_memory',
  ['sys.dm_os_process_memory', 'sys.dm_exec_query_memory_grants', 'sys.dm_exec_sessions'],
  'OS_SYS_MEMORY = memória do SISTEMA; OS_PROCESS_MEMORY = memória do PROCESSO SQL.',
  'Memória disponível no Windows não é a mesma informação que o consumo do processo SQL Server.', doc('sys.dm_os_sys_memory'), 'system-memory', 'Monitoramento e Diagnóstico'),
 ('SQL Server em VM: qual DMV informa physical_memory_in_use_kb e process_physical_memory_low do processo SQL?', 'sys.dm_os_process_memory',
  ['sys.dm_os_sys_memory', 'sys.dm_exec_query_memory_grants', 'sys.dm_db_resource_stats'],
  'OS_PROCESS_MEMORY = memória do PROCESSO SQL; OS_SYS_MEMORY = situação do sistema operacional.',
  'Grants de consultas e memória total do processo são medidas diferentes.', doc('sys.dm_os_process_memory'), 'process-memory', 'Monitoramento e Diagnóstico'),
 ('Azure Automation: qual artefato contém o código executado, enquanto o schedule define quando executá-lo?', 'Runbook',
  ['Schedule', 'Module', 'Credential'],
  'RUNBOOK executa; SCHEDULE agenda; MODULE fornece comandos; CREDENTIAL guarda credenciais.',
  'Agendamento é o gatilho; não é o código da automação.', 'https://learn.microsoft.com/en-us/azure/automation/automation-runbook-types', 'runbook', 'Administração e Automação'),
 ('Qual recurso do Azure Policy agrupa várias definições para atribuí-las como um único conjunto?', 'Iniciativa (policy set definition)',
  ['Definição de uma única policy', 'Atribuição de uma policy isolada', 'Tarefa de remediação'],
  'INICIATIVA agrupa políticas; ATRIBUIÇÃO aplica ao escopo; REMEDIAÇÃO trata existentes quando suportada.',
  'Agrupar e atribuir políticas não implica corrigir automaticamente todos os recursos existentes.', 'https://learn.microsoft.com/en-us/azure/governance/policy/concepts/initiative-definition-structure', 'policy-initiative', 'Administração e Automação'),
 ('SQL Server Agent: com Database Mail e operador configurados, onde definir e-mail quando um job falhar?', 'Nas notificações das propriedades do job',
  ['No agendamento das propriedades do job', 'Na categoria das propriedades do job', 'Em um alerta de deadlock da instância'],
  'MAIL envia; OPERADOR recebe; NOTIFICAÇÃO DO JOB escolhe quando avisar.',
  'Notificar falha de um job não exige transformar sua conclusão em alerta de outro evento.', 'https://learn.microsoft.com/en-us/ssms/agent/notify-an-operator-of-job-status', 'agent-notification', 'Administração e Automação'),
 ('Perda tolerável de até 15 minutos de dados e retorno do serviço em até 1 hora: quais são os objetivos?', 'RPO de 15 minutos e RTO de 1 hora',
  ['RPO de 1 hora e RTO de 15 minutos', 'RPO de zero e RTO de 1 hora', 'RPO de 15 minutos e RTO de zero'],
  'RPO = perda de dados tolerável; RTO = tempo tolerável para recuperar o serviço.',
  'RPO mede o ponto de recuperação dos dados; RTO mede o tempo para recuperar a operação.', 'https://learn.microsoft.com/en-us/azure/azure-sql/database/business-continuity-high-availability-disaster-recover-hadr-overview?view=azuresql', 'rpo-rto', 'Alta Disponibilidade e Recuperação de Desastres'),
 ('SQL Server em FULL: há full, diferencial compatível e cadeia de logs íntegra. Qual sequência restaura até um instante desejado?', 'Full → diferencial → logs necessários em ordem; RECOVERY ao concluir',
  ['Diferencial → full → logs necessários em ordem; RECOVERY ao concluir', 'Full com RECOVERY → diferencial → logs necessários em ordem', 'Full → logs em ordem → diferencial; RECOVERY ao concluir'],
  'FULL dá a base; DIFERENCIAL acumula desde o full; LOGS seguem a cadeia; RECOVERY encerra.',
  'Use NORECOVERY enquanto houver backups a aplicar. STOPAT delimita o instante; o diferencial precisa corresponder ao full.', 'https://learn.microsoft.com/en-us/sql/relational-databases/backup-restore/restore-a-sql-server-database-to-a-point-in-time-full-recovery-model?view=sql-server-ver17', 'restore-order', 'Backup e Recuperação'),
]

old = json.loads((ROOT / 'study-packs/wellington-dp300-20261021/questions.json').read_text())['questions']
score = json.loads((ROOT / 'study-packs/wellington-dp300-score-20261022/questions.json').read_text())['questions']
by_key = {q['reinforcement']['key']: q for q in old + score}

def old_key(unit, n):
    return f'WDP300-20261021-{unit}-{n:02}'

dmv_old = [old_key('last-plan', n) for n in (1, 2, 3, 4)] + \
          [old_key('resource-history', n) for n in range(1, 7)] + \
          [old_key('tempdb-dmvs', n) for n in (1, 2, 6)]
score_keys = [f'WDP300-SCORE20261022-{unit}-{n:02}' for unit, n in [('Q01', 1), ('Q01', 2), ('Q02', 2), ('Q08', 2), ('Q17', 2)]]
security = [old_key(u, n) for u, n in [
 ('audit-objects',1), ('audit-objects',2), ('ae-keys',1), ('ae-keys',2),
 ('ae-randomized',1), ('ae-randomized',2), ('database-roles',1), ('database-roles',2),
 ('database-roles',3), ('principals',1), ('security-scopes',1), ('ad-entra',1),
 ('oauth',1), ('masking',1), ('custom-roles',1)]]
recovery = [old_key(u, n) for u, n in [('pitr',1),('pitr',2),('corruption',2),('geo',1),
 ('failover-group',1),('zone-redundancy',1),('asr',1),('witness',1)]]
automation = [old_key(u, 1) for u in ('index-maintenance','elastic-jobs','sql-iaas')]
migration = [old_key('arm-ssdt', n) for n in (1,2,3)] + [old_key('vm-iops',2)]
existing_keys = dmv_old + score_keys + security + recovery + automation + migration
assert len(existing_keys) == 48 and len(set(existing_keys)) == 48
letter_counts = Counter(by_key[k]['correct'] for k in existing_keys)
created = []

for number, (question, answer, distractors, memory, trap, source, unit, topic) in enumerate(specs, 1):
    letter = min('ABCD', key=lambda x: (letter_counts[x], (ord(x)-65-number) % 4))
    letter_counts[letter] += 1
    options = list(distractors)
    options.insert(ord(letter)-65, answer)
    key = f'{PREFIX}-{unit}-01'
    q = dict(exam='DP-300', question=question, question_type='single_choice', origin='legacy',
             topic='Decoreba - ' + topic, difficulty='medio', status='pendente',
             correct=letter, explanation=memory, why_correct=f'{answer}. {memory}',
             exam_keyword=unit.replace('-', ' '), memory_rule=memory, trap=trap,
             source_name='Microsoft Learn | ' + key, source_url=source, verified=True,
             points=1, realism_level=1,
             reinforcement=dict(pack_id=PACK,key=key,unit=unit,priority='reta final',
                                correct_text=answer,reviewed_on='2026-10-24'))
    for l, option in zip('abcd', options):
        q['option_'+l] = option
        q['why_'+l+'_wrong'] = '' if l.upper() == letter else trap
    created.append(q)

by_key.update({q['reinforcement']['key']: q for q in created})
new_dmv_keys = [q['reinforcement']['key'] for q in created[:17]]
new_auto_keys = [q['reinforcement']['key'] for q in created[17:20]]
new_recovery_keys = [q['reinforcement']['key'] for q in created[20:]]
# Start with recognizing sessions/requests/connections, then progress to similar names and history.
dmv_keys = new_dmv_keys[:2] + score_keys[:2] + new_dmv_keys[2:5] + dmv_old[:4] + \
           new_dmv_keys[5:8] + score_keys[2:4] + new_dmv_keys[8:9] + dmv_old[10:] + \
           new_dmv_keys[9:15] + score_keys[4:] + new_dmv_keys[15:] + dmv_old[4:10]
other_keys = security + new_recovery_keys + recovery + new_auto_keys + automation + migration
assert len(dmv_keys) == 35 and len(set(dmv_keys)) == 35
assert len(other_keys) == 35 and not set(dmv_keys) & set(other_keys)

config = dict(version=1, user_id='wellington', exam='DP-300', updated_on='2026-10-24', collections=[
 dict(id='dmvs-reta-final',label='DMVs e diagnóstico',description='Reconheça nomes, escopo e janela dos dados. Faça blocos de 10 e retome os erros.', keys=dmv_keys),
 dict(id='reta-final-completa',label='Reta final completa',description='35 itens de DMVs e diagnóstico + 35 dos outros pontos fracos. Seus resultados continuam sendo registrados normalmente.',keys=dmv_keys+other_keys),
 dict(id='outros-pontos-fracos',label='Outros pontos fracos',description='Segurança, backup, alta disponibilidade, automação e implantação.',keys=other_keys)
])
pack = dict(version='1.0',pack_id=PACK,exam='DP-300',target_user_id='wellington',
            created_date='2026-10-24',total=len(score_keys)+len(created),
            note='Somente os itens ausentes selecionados para a reta final. Conferir as chaves antes de importar; o importador web não deduplica.',
            questions=[by_key[k] for k in score_keys] + created)
HERE.mkdir(exist_ok=True)
(HERE/'questions.json').write_text(json.dumps(pack, ensure_ascii=False, indent=2)+'\n',encoding='utf-8')
(HERE/'selection.json').write_text(json.dumps(config, ensure_ascii=False, indent=2)+'\n',encoding='utf-8')
js = '(function(root){\n  const config = '+json.dumps(config,ensure_ascii=False,indent=2)+';\n'
js += "  if (typeof module === 'object' && module.exports) module.exports = config;\n  else root.DecorebaCollections = config;\n})(typeof window !== 'undefined' ? window : this);\n"
(ROOT/'public/decoreba-collections.js').write_text(js,encoding='utf-8')
print(json.dumps(dict(selected=70,dmvs=35,reused_in_app=43,from_previous_complement=5,new_questions=len(created),to_import=pack['total'],letters=dict(letter_counts)),ensure_ascii=False))
