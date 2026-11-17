(function (root) {
  const collections = Object.freeze({
    platform: 'Planejar e implementar recursos da plataforma de dados (15–20%)',
    security: 'Implementar um ambiente seguro (20–25%)',
    performance: 'Monitorar, configurar e otimizar recursos de banco de dados (20–25%)',
    automation: 'Configurar e gerenciar a automação de tarefas (15–20%)',
    hadr: 'Planejar e configurar alta disponibilidade e recuperação de desastres (20–25%)',
  });
  if (typeof module === 'object' && module.exports) module.exports = collections;
  else root.AIStudyCollections = collections;
})(globalThis);
