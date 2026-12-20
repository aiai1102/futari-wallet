import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile,readdir} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
import sessionHandler from '../api/statement-edit-session.js';
import editsHandler from '../api/statement-edits.js';

const ORIGIN='https://wallet.example.test';
const DB='https://supabase.example.test';
const blue={id:'123e4567-e89b-42d3-a456-426614174000',email:'blue@memory-map.app',token:'test.blue.token'};
const green={id:'123e4567-e89b-42d3-a456-426614174001',email:'green@memory-map.app',token:'test.green.token'};
const stranger={id:'123e4567-e89b-42d3-a456-426614174002',email:blue.email,token:'test.stranger.token'};
const day='2026-12-01', original='ABC PAYMENT\\支店';
const source={description:original,type:'expense',amount_yen:900};
const key=JSON.stringify([day,'expense',900,original]);
const env={
  VERCEL_ENV:'production',SUPABASE_URL:DB,SUPABASE_SERVICE_ROLE_KEY:'test-service-role',
  WALLET_AUTH_ANON_KEY:'test-publishable-key',WALLET_AUTH_ORIGIN:ORIGIN,BANK_STATEMENT_START_ON:'2026-12-01',
  WALLET_AUTH_MEMBERS:JSON.stringify({blue:{id:blue.id,email:blue.email},green:{id:green.id,email:green.email}})
};

function request(method,{token,origin=ORIGIN,body,month='2026-12'}={}) {
  return {method,headers:{origin,'content-type':'application/json',
    ...(token?{cookie:'__Host-wallet-statement-edit='+token}:{})},query:{month},body};
}
async function dispatch(handler,req) {
  const res={code:200,headers:{},data:null,setHeader(k,v){this.headers[k]=v;},
    status(code){this.code=code;return this;},json(value){this.data=value;return this;}};
  return await handler(req,res);
}

test('wallet edits use only the allowlisted identities and write shared metadata to real Postgres',async() => {
  const oldFetch=globalThis.fetch;
  const oldEnv=Object.fromEntries(Object.keys(env).map(k=>[k,process.env[k]]));
  Object.assign(process.env,env);
  const p=new PGlite();
  try {
    await p.exec('create role anon; create role authenticated; create role service_role bypassrls;');
    const base=await readFile(new URL('../supabase/migrations/20261130043140_wallet_bank_statements.sql',import.meta.url),'utf8');
    await p.exec(base);
    const dir=new URL('../supabase/migrations/',import.meta.url);
    const migration=(await readdir(dir)).find(f=>f.endsWith('_wallet_shared_statement_edits.sql'));
    assert.ok(migration);
    await p.exec(await readFile(new URL(migration,dir),'utf8'));
    const setItems=items=>p.query(`insert into public.wallet_bank_statement_days(account_key,spent_on,retrieved_at,items)
      values('v_neobank_shared',$1,now(),$2::jsonb) on conflict(account_key,spent_on) do update set items=excluded.items`,[day,JSON.stringify(items)]);
    await setItems([source]);
    const audit=[];
    let mfa=false;
    globalThis.fetch=async(path,opts)=>{
      const url=new URL(path);
      assert.equal(opts.redirect,'error');
      assert.ok(opts.signal instanceof AbortSignal);
      assert.equal(url.origin,DB);
      audit.push(url.pathname);
      const auth=url.pathname.startsWith('/auth/');
      assert.equal(opts.headers.apikey,auth?env.WALLET_AUTH_ANON_KEY:env.SUPABASE_SERVICE_ROLE_KEY);
      if(url.pathname==='/auth/v1/token'){
        assert.equal(url.searchParams.get('grant_type'),'password');
        assert.equal(opts.headers.Authorization,undefined);
        const input=JSON.parse(opts.body);
        const user=[blue,green].find(x=>x.email===input.email);
        return user && input.password==='mock-only' ? Response.json({access_token:user.token,expires_in:3600})
          : Response.json({}, {status:400});
      }
      if(url.pathname==='/auth/v1/user'){
        const account=[blue,green,stranger].find(x=>opts.headers.Authorization==='Bearer '+x.token);
        return account ? Response.json({id:account.id,email:account.email,email_confirmed_at:'2026-01-01T00:00:00Z',
          factors: mfa && account===blue ? [{status:'verified',factor_type:'totp'}] : []})
          : Response.json({}, {status:401});
      }
      assert.equal(opts.headers.Authorization,'Bearer '+env.SUPABASE_SERVICE_ROLE_KEY);
      await p.exec('set role service_role');
      try {
        if(url.pathname.endsWith('/wallet_statement_edits')){
          assert.deepEqual(url.searchParams.getAll('spent_on'),['gte.2026-12-01','lte.2026-12-31']);
          const out=await p.query(`select spent_on::text,statement_type,amount_yen,source_description,display_name,memo
            from public.wallet_statement_edits where spent_on between '2026-12-01' and '2026-12-31'`);
          return Response.json(out.rows);
        }
        if(url.pathname.endsWith('/wallet_change_statement_edit')){
          const x=JSON.parse(opts.body);
          const out=await p.query('select public.wallet_change_statement_edit($1,$2,$3,$4,$5,$6,$7) as ok',
            [x.p_day,x.p_type,x.p_amount,x.p_description,x.p_name,x.p_memo,x.p_delete]);
          return Response.json(out.rows[0].ok);
        }
        throw Error('unexpected upstream');
      } finally { await p.exec('reset role'); }
    };

    assert.deepEqual((await dispatch(sessionHandler,request('GET'))).data,{authenticated:false});
    assert.equal((await dispatch(editsHandler,request('GET'))).code,401);
    assert.equal((await dispatch(editsHandler,request('GET',{token:stranger.token}))).code,401);
    assert.equal((await dispatch(editsHandler,request('PUT',{token:stranger.token,body:{key,name:'blocked',memo:''}}))).code,401);
    assert.equal((await dispatch(editsHandler,request('PUT',{token:blue.token,origin:'https://other.example.test',body:{key,name:'blocked',memo:''}}))).code,403);
    assert.equal((await dispatch(sessionHandler,request('POST',{origin:'https://other.example.test',body:{action:'login',username:'blue',password:'mock-only'}}))).code,403);
    assert.equal((await dispatch(sessionHandler,request('POST',{body:{action:'login',username:'blue',password:'bad'}}))).code,401);
    assert.equal((await dispatch(sessionHandler,request('POST',{body:{action:'login',username:'unknown',password:'mock-only'}}))).code,401);
    for(const [username,user] of [['blue',blue],['green',green]]){
      const signedIn=await dispatch(sessionHandler,request('POST',{body:{action:'login',username,password:'mock-only'}}));
      assert.equal(signedIn.code,200);
      assert.deepEqual(signedIn.data,{authenticated:true});
      assert.equal(signedIn.headers['Set-Cookie'],'__Host-wallet-statement-edit='+user.token+'; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=900');
      assert.equal(JSON.stringify(signedIn.data).includes(user.token),false);
    }
    mfa=true;
    assert.equal((await dispatch(sessionHandler,request('POST',{body:{action:'login',username:'blue',password:'mock-only'}}))).code,401);
    assert.equal((await dispatch(editsHandler,request('GET',{token:blue.token}))).code,401);
    mfa=false;
    const logout=await dispatch(sessionHandler,request('POST',{token:blue.token,body:{action:'logout'}}));
    assert.deepEqual(logout.data,{authenticated:false});
    assert.match(logout.headers['Set-Cookie'],/Max-Age=0$/);
    for(const invalid of [' '+key,key.replace(day,'2026-11-31'),key.replace(day,'0000-12-01')]){
      assert.equal((await dispatch(editsHandler,request('PUT',{token:blue.token,body:{key:invalid,name:'invalid',memo:''}}))).code,400);
    }
    assert.equal((await dispatch(editsHandler,request('PUT',{token:blue.token,body:{key,name:'X'.repeat(81),memo:''}}))).code,400);
    assert.equal((await dispatch(editsHandler,request('PUT',{token:blue.token,body:{key,name:'',memo:'X'.repeat(301)}}))).code,400);
    assert.equal((await dispatch(editsHandler,request('GET',{token:blue.token,month:'2026-13'}))).code,400);
    assert.equal((await dispatch(editsHandler,request('PUT',{token:blue.token,body:{key,name:'晩ごはん',memo:'2人で'}}))).code,200);
    assert.deepEqual((await dispatch(editsHandler,request('GET',{token:green.token}))).data,{edits:[{key,name:'晩ごはん',memo:'2人で'}]});
    assert.equal((await dispatch(editsHandler,request('PUT',{token:green.token,body:{key,name:'おすし',memo:'変更'}}))).code,200);
    assert.deepEqual((await dispatch(editsHandler,request('GET',{token:blue.token}))).data,{edits:[{key,name:'おすし',memo:'変更'}]});
    assert.deepEqual((await p.query('select items from public.wallet_bank_statement_days')).rows,[{items:[source]}]);
    assert.equal((await p.query('select count(*)::int as n from public.wallet_statement_edits')).rows[0].n,1);
    await setItems([source,source]);
    assert.equal((await dispatch(editsHandler,request('PUT',{token:blue.token,body:{key,name:'blocked',memo:''}}))).code,409);
    assert.equal((await dispatch(editsHandler,request('DELETE',{token:blue.token,body:{key}}))).code,409);
    await setItems([]);
    assert.equal((await dispatch(editsHandler,request('PUT',{token:blue.token,body:{key,name:'blocked',memo:''}}))).code,409);
    await setItems([source]);
    assert.equal((await dispatch(editsHandler,request('DELETE',{token:green.token,body:{key}}))).code,200);
    assert.deepEqual((await dispatch(editsHandler,request('GET',{token:blue.token}))).data,{edits:[]});

    for(const role of ['anon','authenticated']){
      await p.exec('set role '+role);
      try {
        await assert.rejects(p.query('select * from public.wallet_statement_edits'),/permission denied/);
        await assert.rejects(p.query('select public.wallet_change_statement_edit($1,$2,$3,$4,$5,$6,true)',[day,'expense',900,original,'','']),/permission denied/);
      } finally {await p.exec('reset role');}
    }
    const before=audit.length;
    process.env.VERCEL_ENV='preview';
    assert.deepEqual((await dispatch(sessionHandler,request('GET',{token:blue.token}))).data,{authenticated:false,enabled:false});
    assert.equal((await dispatch(editsHandler,request('PUT',{token:blue.token,body:{key,name:'blocked',memo:''}}))).code,503);
    assert.equal(audit.length,before,'preview never calls Auth or the production DB');
  } finally {
    globalThis.fetch=oldFetch;
    for(const [k,v] of Object.entries(oldEnv)) if(v===undefined) delete process.env[k]; else process.env[k]=v;
    await p.close();
  }
});
