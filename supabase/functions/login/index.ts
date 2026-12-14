import "jsr:@supabase/functions-js/edge-runtime.d.ts";
// login producao: valida pbkdf2$10000$<hex> + salt em public.usuarios; emite sessao HMAC.
const SB=(Deno.env.get('SUPABASE_URL')||'').replace(/\/$/,'');
const SERVICE=Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')||'';
const ORIGINS=['https://swamy-lima.github.io','https://jubsvztslnsdkfgduotm.supabase.co','http://localhost:5173','http://localhost:3000'];
function cors(req:Request){const o=req.headers.get('origin')||'';return{'Access-Control-Allow-Origin':ORIGINS.includes(o)?o:ORIGINS[0],'Access-Control-Allow-Headers':'content-type, authorization, apikey','Access-Control-Allow-Methods':'POST, OPTIONS','Vary':'Origin'};}
function json(req:Request,data:unknown,status=200){return new Response(JSON.stringify(data),{status,headers:{...cors(req),'Content-Type':'application/json'}});}
const enc=new TextEncoder();
const hex=(b:ArrayBuffer)=>[...new Uint8Array(b)].map(x=>x.toString(16).padStart(2,'0')).join('');
function safeEq(a:string,b:string){a=a.toLowerCase();b=b.toLowerCase();if(a.length!==b.length)return false;let d=0;for(let i=0;i<a.length;i++)d|=a.charCodeAt(i)^b.charCodeAt(i);return d===0;}
async function sha(s:string){return hex(await crypto.subtle.digest('SHA-256',enc.encode(s)));}
async function verify(senha:string,stored:string,salt:string){
 const parts=String(stored||'').split('$');
 if(parts[0]==='pbkdf2'&&parts[2]){const iter=parseInt(parts[1])||10000;const key=await crypto.subtle.importKey('raw',enc.encode(senha),'PBKDF2',false,['deriveBits']);const bits=await crypto.subtle.deriveBits({name:'PBKDF2',salt:enc.encode(salt||''),iterations:iter,hash:'SHA-256'},key,256);if(safeEq(hex(bits),parts[2]))return true;}
 const cands=[await sha((salt||'')+senha),await sha(senha+(salt||'')),await sha(senha)];
 const target=parts[0]==='pbkdf2'?parts[2]:stored;
 return cands.some(c=>safeEq(c,String(target||'')));
}
const b64u=(s:string)=>btoa(s).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
async function tokenFor(u:any){const payload=b64u(JSON.stringify({sub:u.login,login:u.login,nome:u.nome,perfil:u.perfil,exp:Math.floor(Date.now()/1000)+12*3600}));const k=await crypto.subtle.importKey('raw',enc.encode(SERVICE),{name:'HMAC',hash:'SHA-256'},false,['sign']);const sig=await crypto.subtle.sign('HMAC',k,enc.encode(payload));return payload+'.'+btoa(String.fromCharCode(...new Uint8Array(sig))).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');}
Deno.serve(async(req)=>{
 if(req.method==='OPTIONS')return new Response(null,{headers:cors(req)});
 if(req.method!=='POST')return json(req,{ok:false,erro:'Metodo nao permitido.'},405);
 let b:any={};try{b=await req.json();}catch{return json(req,{ok:false,erro:'JSON invalido.'},400);}
 const login=String(b.login||b.usuario||'').trim().toLowerCase();const senha=String(b.senha||b.password||'');
 if(!login||!senha)return json(req,{ok:false,erro:'credenciais_invalidas'},401);
 try{
  const r=await fetch(SB+'/rest/v1/usuarios?select=login,nome,perfil,permissoes,hash,salt&login=eq.'+encodeURIComponent(login)+'&limit=1',{headers:{apikey:SERVICE,Authorization:'Bearer '+SERVICE}});
  if(!r.ok)return json(req,{ok:false,erro:'servico_indisponivel'},503);
  const rows=await r.json();const u=Array.isArray(rows)?rows[0]:null;
  if(!u||!(await verify(senha,u.hash||'',u.salt||'')))return json(req,{ok:false,erro:'credenciais_invalidas'},401);
  const token=await tokenFor(u);
  return json(req,{ok:true,token,eu:{login:u.login,nome:u.nome,perfil:u.perfil,permissoes:u.permissoes}});
 }catch{return json(req,{ok:false,erro:'servico_indisponivel'},503);}
});
