'use strict';
// DP-300 automation domain, intentionally narrow to avoid general monitoring/backup items.
// Categories are explicit and reusable for later topic collections.
const normalize=s=>String(s||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();
const has=(s,r)=>r.test(s);
const knownQuestions={
 'SQL Server Agent — jobs, agendas, alertas e diagnóstico':[7160,7162,7266,7345,7373,7414,7568,11730,11920],
 'Azure SQL — Elastic Jobs e tarefas de banco':[7267,7357,11728,11729],
 'Implantação — ARM, Bicep e troubleshooting':[7212,7408,7446,7490,7563],
 'Implantação — Azure PowerShell e CLI':[7262,7351,7565],
 'Azure Automation — runbooks, alertas e falhas':[7144,7171,7223,7353,7519,7616,11835,11918]
};
const curated=new Map(Object.entries(knownQuestions).flatMap(([category,ids])=>ids.map(id=>[id,category])));

function classifyAutomationQuestion(row){
 if(String(row.domain_code||'').toLowerCase()==='automation'){
   const keyword=normalize(row.exam_keyword||'');
   if(/elastic jobs/.test(keyword))return 'Azure SQL — Elastic Jobs e tarefas de banco';
   if(/azure automation/.test(keyword))return 'Azure Automation — runbooks, alertas e falhas';
   if(/azure powershell|azure cli/.test(keyword))return 'Implantação — Azure PowerShell e CLI';
   if(/arm|bicep/.test(keyword))return 'Implantação — ARM, Bicep e troubleshooting';
   return 'SQL Server Agent — jobs, agendas, alertas e diagnóstico';
 }
 const fixed=curated.get(Number(row.id));if(fixed)return fixed;
 const t=normalize(row.question);
 // Elastic Jobs may use sp_add_job procedures too, so give explicit Azure signals precedence.
 if(has(t,/elastic job|elastic database job|elasticjobs|trabalhos elasticos|trabalho elastico|agente de trabalhos elasticos|elastic job agent|job agent|job database|target group.{0,120}(?:job|database)/))
   return 'Azure SQL — Elastic Jobs e tarefas de banco';
 // SQL Agent: jobs, steps, schedules, proxies, operator notifications and errors.
 if(has(t,/sql server agent|sql agent|sp_(?:add|update|delete|start|stop)_(?:job|jobstep|schedule|alert|operator)|sysjob(?:history|activity|steps|schedules)|sqlagent(?:user|reader|operator)role|job step|jobstep|job history|job schedule|job owner|job proxy|proxy account|operador do agent|trabalho do sql server agent|trabalhos do sql server agent|etapa do trabalho|etapas do trabalho|agendamento de (?:job|trabalho)|agendar (?:um |o )?(?:job|trabalho)|on_fail_action|on_success_action|retry_attempts|freq_type|freq_interval|database mail.{0,90}(?:job|agent|operator)|(?:job|agent).{0,90}database mail/))
   return 'SQL Server Agent — jobs, agendas, alertas e diagnóstico';
 // Azure SQL elastic jobs, including executions, groups and credentials.
 // Infrastructure-as-code and database provisioning with ARM and Bicep.
 if(has(t,/\bbicep\b|arm template|arm model|modelo (?:arm|do azure resource manager)|azure resource manager template|microsoft\.sql\/servers|az deployment |new-azresourcegroupdeployment|what-if deployment|deployment history|deployment operation|implantac(?:ao|oes) (?:arm|bicep)|implantar (?:modelo|template) arm/))
   return 'Implantação — ARM, Bicep e troubleshooting';
 // Azure PowerShell/CLI tasks: require database/deployment context.
 if(has(t,/\b(?:new|set|get|remove)-azsql(?:server|database|instance)|\bnew-azresourcegroup\b|\bconnect-azaccount\b|\baz sql (?:db|server|mi)\b|\baz group create\b|\baz deployment\b|\baz resource create\b/))
   return 'Implantação — Azure PowerShell e CLI';
 if(has(t,/(?:azure automation|automation account|runbook|runbook hibrid|hybrid runbook|automation schedule|automacao do azure|conta de automacao)/))
   return 'Azure Automation — runbooks, alertas e falhas';
 // General instructions about Azure SQL deployment, but exclude migration alone.
 if(has(t,/(?:implantar|implantacao|provisionar|provisionamento|deploy|deployment|deploying).{0,100}(?:azure sql database|servidor logico sql|sql server resource|azure sql managed instance)/) &&
    !has(t,/database migration service|azure migrate|migracao online|migrar banco/))
   return 'Implantação — ARM, Bicep e troubleshooting';
 // Generic admin category alone is deliberately insufficient: it also contains unrelated questions.
 return null;
}
module.exports={classifyAutomationQuestion,normalize};

const collections = require('../public/ai-collections');
const topicDomains = new Map([
  ['migracao, implantacao e dimensionamento', 'platform'],
  ['seguranca e acesso', 'security'],
  ['desempenho e otimizacao', 'performance'],
  ['monitoramento e diagnostico', 'performance'],
  ['monitoramento e diagnostico - extended events', 'performance'],
  ['administracao e automacao', 'automation'],
  ['alta disponibilidade e recuperacao de desastres', 'hadr'],
  ['backup e recuperacao', 'hadr'],
]);

function classifyStudyQuestion(row) {
  const topic = String(row.topic || '').trim();
  const code = normalize(row.domain_code).trim();
  const topicDomain = topicDomains.get(normalize(topic).replace(/^decoreba\s*[-–—:]\s*/, ''));
  const automationCategory = classifyAutomationQuestion(row);
  const domain = Object.hasOwn(collections, code) ? code
    : code === 'migration' ? 'platform'
      : automationCategory ? 'automation' : topicDomain;
  return domain ? { domain, category: (domain === 'automation' && automationCategory) || topic || collections[domain] } : null;
}
module.exports.classifyStudyQuestion = classifyStudyQuestion;
