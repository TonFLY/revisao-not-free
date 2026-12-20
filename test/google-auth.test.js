'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const oidc=require('../lib/google-oidc');
const now=Math.floor(Date.now()/1000),c={clientId:'test.apps.googleusercontent.com'},nonce=oidc.random();
const payload={iss:'https://accounts.google.com',aud:c.clientId,exp:now+600,iat:now,nonce,sub:'stable-google-id',email:'User@example.test',email_verified:true,name:'User'};
test('OIDC verified claims require issuer, audience, nonce, expiry, verified email and subject',()=>{
  assert.deepEqual(oidc.validateClaims(payload,c,nonce),{subject:'stable-google-id',email:'user@example.test',name:'User'});
  for(const patch of [{iss:'https://evil.test'},{aud:'wrong'},{azp:'wrong'},{exp:now-1},{iat:now+120},{nonce:'replayed'},{sub:''},{email_verified:false},{email_verified:'true'},{email:'invalid'}])
    assert.throws(()=>oidc.validateClaims({...payload,...patch},c,nonce),/inválida/);
});
test('PKCE uses S256 and no access beyond sign-in identity',()=>{
  const verifier=oidc.random(),state=oidc.random();
  const url=new URL(oidc.authorizationUrl({clientId:c.clientId,redirectUri:'https://saas.example.test/api/auth/google/callback'},state,nonce,verifier));
  assert.equal(url.origin,'https://accounts.google.com');assert.equal(url.searchParams.get('scope'),'openid email profile');
  assert.equal(url.searchParams.get('response_type'),'code');assert.equal(url.searchParams.get('state'),state);
  assert.equal(url.searchParams.get('nonce'),nonce);assert.equal(url.searchParams.get('code_challenge'),oidc.challenge(verifier));
  assert.ok(!url.searchParams.has('client_secret'));assert.ok(!url.searchParams.has('code_verifier'));assert.ok(!url.searchParams.has('access_type'));
});
test('configuration fails closed on invalid origin and disallows HTTP production',()=>{
  const keys=['APP_ORIGIN','GOOGLE_CLIENT_ID','GOOGLE_CLIENT_SECRET','AUTH_ALLOW_INSECURE_LOCALHOST','NODE_ENV'];
  const saved=Object.fromEntries(keys.map(k=>[k,process.env[k]]));
  try{
    Object.assign(process.env,{GOOGLE_CLIENT_ID:c.clientId,GOOGLE_CLIENT_SECRET:'fake-test-secret',APP_ORIGIN:'https://saas.example.test'});
    assert.equal(oidc.config().secure,true);
    for(const origin of ['https://saas.example.test/path','https://user:pass@saas.example.test','http://evil.test','https://saas.example.test/']){
      process.env.APP_ORIGIN=origin;assert.throws(()=>oidc.config());
    }
    process.env.APP_ORIGIN='http://127.0.0.1:3000';process.env.AUTH_ALLOW_INSECURE_LOCALHOST='true';process.env.NODE_ENV='development';
    assert.equal(oidc.config().secure,false);
    process.env.NODE_ENV='production';assert.throws(()=>oidc.config());
  }finally{for(const k of keys){if(saved[k]===undefined)delete process.env[k];else process.env[k]=saved[k]}}
});
