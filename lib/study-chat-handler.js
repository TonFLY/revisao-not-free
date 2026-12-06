'use strict';
const { validate, authorize, buildPayload, context } = require('./study-chat-domain');
const { isMicrosoftExam } = require('./db');
const retrieveDocumentation = require('./microsoft-learn').createRetriever();
const BASE_URL = 'https://api.lucodingapi.store/v1/responses';
const PUBLIC_ERRORS = {
  401:'A chave da Lucoding não foi aceita. Confira LUCODING_API_KEY na Vercel.',
  402:'O saldo da API terminou. Confira o painel da Lucoding.',
  403:'O provedor não liberou esta chamada ou este modelo.',
  404:'Modelo ou endpoint indisponível. Confira LUCODING_MODEL na Vercel.',
  429:'O provedor atingiu o limite de uso. Aguarde antes de enviar novamente.'
};
async function readEvents(stream, onEvent) {
  const reader = stream.getReader(), decoder = new TextDecoder();
  let buffer = '', size = 0;
  function consume(final = false) {
    let match;
    while ((match = /\r?\n\r?\n/.exec(buffer))) {
      const frame = buffer.slice(0,match.index); buffer = buffer.slice(match.index + match[0].length);
      const data = frame.split(/\r?\n/).filter(x=>x.startsWith('data:')).map(x=>x.slice(5).trimStart()).join('\n');
      if (data && data !== '[DONE]') onEvent(JSON.parse(data));
    }
    if (final && buffer.trim()) { buffer += '\n\n'; consume(); }
  }
  try {
    for (;;) {
      const {value,done} = await reader.read();
      if (done) { buffer += decoder.decode(); consume(true); break; }
      size += value.byteLength;
      if (size > 500000) throw new Error('Resposta excedeu o limite.');
      buffer += decoder.decode(value,{stream:true}); consume();
    }
  } finally { await reader.cancel().catch(()=>{}); reader.releaseLock(); }
}
function createHandler(deps = {}) {
  return async function handler(req,res) {
    res.setHeader('Cache-Control','private, no-store');
    res.setHeader('X-Content-Type-Options','nosniff');
    if (req.method !== 'POST') { res.setHeader('Allow','POST'); return res.status(405).json({error:'Use POST.'}); }
    const env = deps.env || process.env;
    if (!env.LUCODING_API_KEY || !env.STUDY_CHAT_ACCESS_CODE || env.STUDY_CHAT_ACCESS_CODE.length < 12 || env.STUDY_CHAT_ACCESS_CODE.length > 256) return res.status(503).json({error:'Tutor não configurado. Cadastre LUCODING_API_KEY e STUDY_CHAT_ACCESS_CODE (12 a 256 caracteres) na Vercel.'});
    const code = String(req.headers.authorization || '').replace(/^Bearer /,'');
    if (!authorize(code,env.STUDY_CHAT_ACCESS_CODE)) return res.status(401).json({error:'Informe o código de acesso ao tutor.'});
    // Browser-only same-origin use. No permissive CORS on a paid API.
    const origin = req.headers.origin;
    if (origin) {
      try { if (new URL(origin).host !== req.headers.host) return res.status(403).json({error:'Origem não permitida.'}); }
      catch { return res.status(403).json({error:'Origem inválida.'}); }
    }
    let body, reserved = false, usage = null, started = false, finished = false;
    const controller = new AbortController();
    const timer = setTimeout(()=>controller.abort(),45000);
    const abort = () => { if (!finished) controller.abort(); };
    res.on('close',abort); req.on('aborted',abort);
    const event = (type,data) => {
      if (res.destroyed || res.writableEnded) return;
      if (!started) { res.status(200); res.setHeader('Content-Type','text/event-stream; charset=utf-8'); res.setHeader('X-Accel-Buffering','no'); res.flushHeaders?.(); started = true; }
      res.write('data: ' + JSON.stringify({type,...data}) + '\n\n');
    };
    let store;
    try {
      body = validate(req.body); body.originalHistoryLength=req.body.history.length;
      store = deps.store || require('./study-chat-store');
      const {question,caseDoc} = await store.loadQuestion(body);
      if (!question) return res.status(404).json({error:'Questão não encontrada neste perfil e exame.'});
      // Reject invalid/oversized contexts before any public documentation request.
      context(question,body,caseDoc);
      let documentation;
      if (isMicrosoftExam(body.exam)) {
        documentation = await (deps.retrieveDocumentation || retrieveDocumentation)(question,body,caseDoc,controller.signal);
        if (documentation?.status !== 'consulted' || !documentation.sources?.length) throw Object.assign(new Error('Não foi possível consultar a documentação Microsoft. Nenhum token de IA foi consumido.'),{status:424});
      } else {
        documentation = { status: 'not_applicable', version: 1, sources: [] };
      }
      const {payload,reserved:tokens,historyTrimmed} = buildPayload(body,question,caseDoc,env,documentation);
      if (controller.signal.aborted) return;
      await store.reserve(body,tokens); reserved=true;
      if (controller.signal.aborted) return;
      const response = await (deps.fetch || fetch)(BASE_URL,{
        method:'POST',headers:{'Content-Type':'application/json','Authorization':'Bearer ' + env.LUCODING_API_KEY},
        body:JSON.stringify(payload),signal:controller.signal,redirect:'error'
      });
      if (!response.ok) {
        usage={total_tokens:0};
        await response.body?.cancel();
        const message = PUBLIC_ERRORS[response.status] || (response.status === 400 ? 'O provedor recusou a configuração. Confira o modelo e o suporte à Responses API.' : 'A Lucoding está indisponível. Tente novamente mais tarde.');
        return res.status(response.status === 429 ? 429 : 502).json({error:message});
      }
      let text = '', terminal = false, partial = false;
      event('meta',{history_trimmed:historyTrimmed,documentation});
      const handle = data => {
        if (terminal) return;
        if (data.type === 'response.output_text.delta' || data.type === 'response.refusal.delta') {
          if (typeof data.delta === 'string') { text += data.delta; if (text.length > 50000) throw new Error('Resposta muito grande.'); event('delta',{text:data.delta}); }
        } else if (['response.completed','response.incomplete'].includes(data.type)) {
          usage=data.response?.usage || null; partial=data.type==='response.incomplete'; terminal=true;
          if (data.response?.status === 'failed') throw new Error('Resposta recusada.');
        } else if (data.type === 'response.failed' || data.type === 'error') throw new Error('O provedor interrompeu a resposta.');
      };
      if ((response.headers.get('content-type') || '').includes('text/event-stream')) {
        await readEvents(response.body,handle);
      } else {
        const raw = await response.text(); if (raw.length > 200000) throw new Error('Resposta muito grande.');
        const data = JSON.parse(raw);
        if (!['completed','incomplete'].includes(data.status)) throw new Error('Resposta não concluída.');
        text = (data.output || []).filter(x=>x.type === 'message').flatMap(x=>x.content || []).map(x=>x.type==='output_text'?x.text:x.type==='refusal'?x.refusal:'').join('');
        event('delta',{text}); usage=data.usage || null; terminal=true; partial=data.status==='incomplete';
      }
      if (!terminal || !text.trim()) throw new Error('Resposta incompleta ou vazia.');
      event('done',{usage:usage ? {input_tokens:usage.input_tokens,output_tokens:usage.output_tokens,total_tokens:usage.total_tokens}:null,partial});
    } catch(e) {
      const status = e.status || (e.number===50011 ? 409 : e.number===50012 ? 429 : 500);
      const message = e.status || [50011,50012].includes(e.number) ? e.message : controller.signal.aborted ? 'Resposta interrompida ou tempo de espera excedido. Você pode enviar uma nova pergunta.' : 'Não foi possível responder. Sua pergunta foi preservada. Confira a configuração do tutor ou tente mais tarde.';
      if (!res.destroyed && !res.writableEnded) {
        if (started) event('error',{error:message});
        else res.status(status).json({error:message});
      }
      // Never log provider bodies, keys, prompts, or questions.
      if (!e.status) console.error('[study-chat]',{name:e.name,code:e.code,number:e.number});
    } finally {
      finished = true; clearTimeout(timer); controller.abort(); res.off('close',abort); req.off('aborted',abort);
      if (started && !res.destroyed && !res.writableEnded) res.end();
      if (reserved) await store.settle(body.request_id,usage).catch(()=>console.error('[study-chat] accounting unavailable'));
    }
  };
}
module.exports = createHandler();
module.exports.createHandler = createHandler;
module.exports.readEvents = readEvents;
