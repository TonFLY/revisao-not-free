// Public MCP endpoint: no SQL connection, no user data, no arbitrary queries.
const tools=[{name:'verificar_conexao',description:'Confirma que o servidor MCP do Guia de Estudos está acessível. Não consulta o SQL Server.',inputSchema:{type:'object',properties:{},additionalProperties:false}}];
const reply=(id,result)=>({jsonrpc:'2.0',id,result});
module.exports=async(req,res)=>{
 res.setHeader('Cache-Control','no-store');
 res.setHeader('Content-Type','application/json; charset=utf-8');
 res.setHeader('X-Content-Type-Options','nosniff');
 if(req.method==='GET')return res.status(405).json({error:'Use POST'});
 if(req.method!=='POST')return res.status(405).end();
 const body=req.body;
 if(!body||typeof body!=='object'||Array.isArray(body)||body.jsonrpc!=='2.0'||typeof body.method!=='string')
  return res.status(400).json({jsonrpc:'2.0',id:body?.id??null,error:{code:-32600,message:'Invalid Request'}});
 if(body.id===undefined||body.id===null)return res.status(202).end();
 const id=body.id;
 if(body.method==='initialize')return res.json(reply(id,{protocolVersion:'2025-03-26',capabilities:{tools:{listChanged:false}},serverInfo:{name:'guia-estudos-publico',version:'1.0.0'}}));
 if(body.method==='ping')return res.json(reply(id,{}));
 if(body.method==='tools/list')return res.json(reply(id,{tools}));
 if(body.method==='tools/call'){
  if(body.params?.name!=='verificar_conexao')return res.json({jsonrpc:'2.0',id,error:{code:-32602,message:'Ferramenta não encontrada'}});
  return res.json(reply(id,{content:[{type:'text',text:'Conexão MCP estabelecida com o Guia de Estudos. Este endpoint público não acessa o banco de dados.'}]}));
 }
 return res.json({jsonrpc:'2.0',id,error:{code:-32601,message:'Method not found'}});
};
