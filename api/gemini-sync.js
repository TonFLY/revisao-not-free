'use strict';
// External synchronization is disabled until per-account consent and scoped authorization exist.
module.exports = async (req, res) => res.status(404).json({error:'Integracao indisponivel na edicao comercial.'});
