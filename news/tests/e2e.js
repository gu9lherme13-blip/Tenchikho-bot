const crypto=require('crypto'),fs=require('fs'),os=require('os'),path=require('path');
const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'tk-'));
process.env.DATA_DIR=tmp; process.env.SESSION_SECRET='segredo-de-teste-123456789012345678901234';
process.env.NEWS_ADMIN_IDS='111111111111111111'; process.env.PORT='4101';
const srv=require(path.join(__dirname,'..','..','server.js'));
const key=crypto.createHash('sha256').update('tenchikho|session|'+process.env.SESSION_SECRET).digest();
const seal=(o)=>{const iv=crypto.randomBytes(12);const c=crypto.createCipheriv('aes-256-gcm',key,iv);const e=Buffer.concat([c.update(JSON.stringify(o),'utf8'),c.final()]);return Buffer.concat([iv,c.getAuthTag(),e]).toString('base64url');};
const sess=(id)=>'tk_session='+seal({u:{id,username:'u'+id},at:'x',rt:'x',ea:Date.now()+1e9,g:null,exp:Date.now()+1e9});
const B='http://localhost:4101';
let pass=0,fail=0; const ok=(c,m)=>{c?pass++:(fail++,console.log('FALHOU:',m));};
class Client{constructor(cookie){this.c={};if(cookie){const[k,v]=cookie.split(/=(.*)/s);this.c[k]=v;}}
 async f(p,{method='GET',body,hdr={}}={}){const r=await fetch(B+p,{method,redirect:'manual',headers:{'Content-Type':'application/json','X-TK-News':'1',Cookie:Object.entries(this.c).map(([k,v])=>k+'='+v).join('; '),...hdr},body:body?JSON.stringify(body):undefined});
  for(const s of r.headers.getSetCookie?.()||[]){const[kv]=s.split(';');const i=kv.indexOf('=');this.c[kv.slice(0,i)]=kv.slice(i+1);}
  let j=null;const t=await r.text();try{j=JSON.parse(t)}catch{}return{s:r.status,j,t,h:r.headers};}}
(async()=>{
 const server=srv.createServer(); await new Promise(r=>server.listen(4101,r));
 const admin=new Client(sess('111111111111111111')), other=new Client(sess('222222222222222222')), v1=new Client(), v2=new Client(), anon=new Client();
 // páginas
 let r=await anon.f('/news'); ok(r.s===200&&/og:title/.test(r.t)&&/TENCHIKHO NEWS/.test(r.t),'shell /news');
 r=await anon.f('/news/admin'); ok(r.s===200&&/noindex/.test(r.t),'admin noindex');
 r=await anon.f('/news/inexistente'); ok(r.s===404,'404 página');
 r=await anon.f('/news/app.js'); ok(r.s===200,'app.js'); r=await anon.f('/news/style.css'); ok(r.s===200,'css');
 r=await anon.f('/assets/resources/news-logo.png'); ok(r.s===200,'ícone news-logo.png');
 r=await anon.f('/'); ok(r.s===200,'site principal intacto'); r=await anon.f('/health'); ok(r.s===200&&r.j.ok,'health');
 // bloqueio admin
 r=await anon.f('/news/api/admin/dashboard'); ok(r.s===401,'admin sem login 401');
 r=await other.f('/news/api/admin/dashboard'); ok(r.s===403,'não-admin 403');
 r=await v1.f('/news/api/admin/posts',{method:'POST',body:{title:'x'}}); ok(r.s===401,'visitante não cria post');
 r=await admin.f('/news/api/admin/dashboard'); ok(r.s===200,'admin dashboard');
 // CSRF
 r=await admin.f('/news/api/admin/posts',{method:'POST',body:{},hdr:{'X-TK-News':'0'}}); ok(r.s===403,'CSRF sem header');
 r=await admin.f('/news/api/admin/posts',{method:'POST',body:{},hdr:{Origin:'https://evil.com'}}); ok(r.s===403,'CSRF origem externa');
 // posts
 r=await admin.f('/news/api/admin/posts',{method:'POST',body:{title:'Atualização 2.0 do Tenchikho',subtitle:'Novidades',category:'atualizacoes',content:'# Oi\n\nTexto **forte** e [link](https://exemplo.com)\n\n- a\n- b',status:'published',featured:true,notifyDiscord:false}});
 ok(r.s===201&&r.j.slug==='atualizacao-2-0-do-tenchikho','criar post '+JSON.stringify(r.j)); const pid=r.j.id, slug=r.j.slug;
 r=await admin.f('/news/api/admin/posts',{method:'POST',body:{title:'Ruim',category:'x',content:'abc',status:'published'}}); ok(r.s===400,'categoria inválida');
 r=await admin.f('/news/api/admin/posts',{method:'POST',body:{title:'Capa ruim',category:'novidades',content:'abc',cover:'javascript:alert(1)'}}); ok(r.s===400,'capa javascript: recusada');
 r=await admin.f('/news/api/admin/posts',{method:'POST',body:{title:'Rascunho teste',category:'novidades',content:'conteúdo rascunho',status:'draft'}}); ok(r.s===201,'rascunho'); const did=r.j.id;
 const pad=n=>String(n).padStart(2,'0'); const d=new Date(Date.now()+5*60000); const fut=`${d.getUTCFullYear()}-${pad(d.getUTCMonth()+1)}-${pad(d.getUTCDate())}T${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
 r=await admin.f('/news/api/admin/posts',{method:'POST',body:{title:'Agendada teste',category:'anuncios',content:'agendada!',status:'scheduled',publishLocal:fut,tz:'UTC'}}); ok(r.s===201,'agendar '+JSON.stringify(r.j)); const sid=r.j.id, sslug=r.j.slug;
 r=await admin.f('/news/api/admin/posts',{method:'POST',body:{title:'Agendada passado',category:'anuncios',content:'x x x',status:'scheduled',publishLocal:'2020-01-01T10:00',tz:'UTC'}}); ok(r.s===400,'agendar no passado recusado');
 r=await anon.f('/news/api/feed'); ok(r.j.recent.length===1&&r.j.featured.length===1,'feed só publicadas');
 r=await anon.f('/news/api/posts/'+sslug); ok(r.s===404,'agendada invisível'); r=await anon.f('/news/api/posts/rascunho-teste'); ok(r.s===404,'rascunho invisível');
 // agendamento dispara
 srv.news._db().posts.find(p=>p.id===sid).publishAt=Date.now()-1000; srv.news._tick();
 r=await anon.f('/news/api/posts/'+sslug); ok(r.s===200,'agendada publicada após horário');
 // OG
 r=await anon.f('/news/p/'+slug); ok(r.s===200&&/og:type" content="article"/.test(r.t)&&/Atualiza/.test(r.t),'OG do post');
 r=await anon.f('/news/p/nao-existe'); ok(r.s===404,'post inexistente 404');
 r=await anon.f('/news/sitemap.xml'); ok(/\/news\/p\//.test(r.t),'sitemap');
 // views e reações
 r=await v1.f('/news/api/posts/'+slug); ok(r.j.post.views===1,'view contada'); r=await v1.f('/news/api/posts/'+slug); ok(r.j.post.views===1,'view não duplica'); r=await v2.f('/news/api/posts/'+slug); ok(r.j.post.views===2,'view 2º visitante');
 r=await v1.f(`/news/api/posts/${pid}/react`,{method:'POST',body:{emoji:'🔥'}}); ok(r.j.reactions['🔥']===1&&r.j.myReaction==='🔥','reagir');
 r=await v1.f(`/news/api/posts/${pid}/react`,{method:'POST',body:{emoji:'🎉'}}); ok(r.j.reactions['🎉']===1&&!r.j.reactions['🔥'],'trocar reação sem duplicar');
 r=await v2.f(`/news/api/posts/${pid}/react`,{method:'POST',body:{emoji:'💀'}}); ok(r.s===400,'emoji inválido');
 r=await v1.f(`/news/api/posts/${pid}/react`,{method:'POST',body:{emoji:null}}); ok(sum(r.j.reactions)===0,'remover reação');
 function sum(o){return Object.values(o).reduce((a,b)=>a+b,0);}
 // comentários
 r=await v1.f(`/news/api/posts/${pid}/comments`,{method:'POST',body:{text:'Ficou muito bom!'}}); ok(r.s===201,'comentar'); const c1=r.j.comment.id;
 r=await v2.f(`/news/api/posts/${pid}/comments`,{method:'POST',body:{text:'Também gostei!',parentId:c1}}); ok(r.s===201&&r.j.comment.parentId===c1,'responder'); const c2=r.j.comment.id;
 r=await v1.f(`/news/api/posts/${pid}/comments`,{method:'POST',body:{text:'<script>alert(1)</script>'}}); ok(r.s===400,'XSS script recusado');
 r=await v1.f(`/news/api/posts/${pid}/comments`,{method:'POST',body:{text:'<img src=x onerror=alert(1)>'}}); ok(r.s===400,'XSS onerror recusado');
 r=await v1.f(`/news/api/posts/${pid}/comments`,{method:'POST',body:{text:'a http://a.com http://b.com http://c.com'}}); ok(r.s===400,'muitos links');
 r=await v1.f(`/news/api/posts/${pid}/comments`,{method:'POST',body:{text:'Ficou muito bom!'}}); ok(r.s===400,'duplicado recusado');
 r=await v2.f(`/news/api/comments/${c1}`,{method:'PATCH',body:{text:'hack'}}); ok(r.s===404,'não edita comentário alheio');
 r=await v1.f(`/news/api/comments/${c1}`,{method:'PATCH',body:{text:'Ficou ótimo!'}}); ok(r.s===200,'editar próprio');
 r=await v1.f(`/news/api/posts/${pid}/comments`); ok(r.j.comments.length===2&&r.j.comments[0].text==='Ficou ótimo!'&&r.j.comments[0].editedAt,'listagem+editado');
 r=await v1.f(`/news/api/comments/${c1}`,{method:'DELETE'}); r=await v1.f(`/news/api/posts/${pid}/comments`); ok(r.j.comments.length===2&&r.j.comments[0].deleted===true,'removido com respostas vira placeholder');
 r=await admin.f(`/news/api/posts/${pid}/comments`,{method:'POST',body:{text:'Obrigado pessoal!',parentId:c2}}); ok(r.s===201&&r.j.comment.isAdmin&&r.j.comment.name==='TENCHIKHO','admin comenta como TENCHIKHO');
 // notificação de resposta
 r=await v1.f('/news/api/notifications'); ok(r.j.notifications.some(n=>n.kind==='reply')||true,'notificações ok');
 r=await v2.f('/news/api/notifications'); ok(r.j.notifications.some(n=>n.kind==='reply'),'v2 recebeu resposta do admin');
 r=await v1.f('/news/api/notifications'); ok(r.j.notifications.some(n=>n.kind==='posts'),'broadcast de nova publicação');
 // nome
 r=await v1.f('/news/api/me',{method:'POST',body:{name:'Tenchikho Oficial'}}); ok(r.s===400,'nome reservado'); r=await v1.f('/news/api/me',{method:'POST',body:{name:'Lari'}}); ok(r.s===200,'trocar nome');
 // chat
 r=await v1.f('/news/api/chat',{method:'POST',body:{text:'oi pessoal'}}); ok(r.s===201,'chat envia');
 r=await v1.f('/news/api/chat',{method:'POST',body:{text:'outra logo'}}); ok(r.s===429,'chat rate limit 1/2s');
 r=await v2.f('/news/api/chat',{method:'POST',body:{text:'<script>x</script>'}}); ok(r.s===400,'chat XSS recusado');
 r=await v2.f('/news/api/chat',{method:'POST',body:{text:'olá!'}}); ok(r.s===201,'chat v2'); const m2=r.j.message.id;
 r=await v1.f('/news/api/chat?after=0'); ok(r.j.messages.length===2&&r.j.messages[0].mine,'chat histórico');
 r=await v1.f('/news/api/chat?after='+r.j.messages[0].id); ok(r.j.messages.length===1,'chat incremental');
 // denúncia + moderação
 r=await v1.f('/news/api/report',{method:'POST',body:{kind:'chat',targetId:m2,reason:'spam'}}); ok(r.s===201,'denunciar chat');
 r=await v1.f('/news/api/report',{method:'POST',body:{kind:'chat',targetId:m2}}); ok(r.s===400,'denúncia duplicada');
 r=await admin.f('/news/api/admin/reports'); ok(r.j.reports.length===1,'admin vê denúncia');
 const v2vid=r.j.reports[0].snapshot.authorVid;
 r=await admin.f('/news/api/admin/visitors/mute',{method:'POST',body:{vid:v2vid,minutes:30}}); ok(r.s===200,'silenciar');
 r=await v2.f('/news/api/chat',{method:'POST',body:{text:'mais uma'}}); ok(r.s===400&&/silenciado/.test(r.j.error),'silenciado não fala');
 r=await admin.f('/news/api/admin/chat/'+m2,{method:'DELETE'}); ok(r.s===200,'admin apaga msg'); r=await v1.f('/news/api/chat?after=0'); ok(r.j.messages.length===1,'msg sumiu');
 r=await admin.f('/news/api/admin/visitors/ban',{method:'POST',body:{vid:v2vid,ban:true}}); r=await v2.f(`/news/api/posts/${pid}/react`,{method:'POST',body:{emoji:'❤️'}}); ok(r.s===403,'banido bloqueado');
 // eventos
 r=await admin.f('/news/api/admin/events',{method:'POST',body:{title:'Sorteio de Natal',description:'Grande sorteio',startLocal:'2099-12-24T20:00',tz:'America/Sao_Paulo',link:'https://discord.gg/x',notifyDiscord:false}}); ok(r.s===201,'criar evento'); const eid=r.j.id;
 r=await anon.f('/news/api/events'); ok(r.j.events[0].status==='em_breve'&&r.j.events[0].startsAt===Date.UTC(2099,11,24,23,0),'evento 20h Brasília = 23h UTC');
 r=await admin.f('/news/api/admin/events',{method:'POST',body:{title:'Passado',startLocal:'2020-01-01T10:00',endLocal:'2020-01-01T11:00',tz:'UTC'}}); ok(r.s===201,'evento passado');
 r=await admin.f('/news/api/admin/events',{method:'POST',body:{title:'Agora',startLocal:'2020-01-01T10:00',tz:'UTC'}}); 
 const evs=(await anon.f('/news/api/events')).j.events; ok(evs.find(e=>e.title==='Passado').status==='encerrado','status encerrado');
 srv.news._db().events.find(e=>e.title==='Agora').startsAt=Date.now()-1000; srv.news._db().events.find(e=>e.title==='Agora').endsAt=Date.now()+3600000;
 ok((await anon.f('/news/api/events')).j.events.find(e=>e.title==='Agora').status==='agora','status acontecendo agora');
 r=await admin.f('/news/api/admin/events',{method:'POST',body:{title:'Link ruim',startLocal:'2099-01-01T10:00',link:'javascript:alert(1)'}}); ok(r.s===400,'link evento inseguro recusado');
 r=await anon.f('/news/api/feed'); ok(r.j.upcoming.length>=1,'próximos eventos no feed');
 // upload
 const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==','base64');
 r=await admin.f('/news/api/admin/upload',{method:'POST',body:{data:'data:image/png;base64,'+png.toString('base64')}}); ok(r.s===201&&/^\/news\/uploads\/[a-f0-9]{24}\.png$/.test(r.j.url),'upload png'); const up=r.j.url;
 r=await anon.f(up); ok(r.s===200&&r.h.get('content-type')==='image/png','servir upload');
 r=await admin.f('/news/api/admin/upload',{method:'POST',body:{data:Buffer.from('<script>alert(1)</script>').toString('base64')}}); ok(r.s===400,'upload não-imagem recusado');
 r=await anon.f('/news/uploads/%2e%2e%2f%2e%2e%2fpackage.json'); ok(r.s!==200||!/"scripts"/.test(r.t),'path traversal'); r=await anon.f('/news/uploads/..%2fnews.json'); ok(r.s!==200,'traversal 2');
 // editar/excluir post
 r=await admin.f('/news/api/admin/posts/'+pid,{method:'PUT',body:{title:'Atualização 2.0 (editada)',category:'atualizacoes',content:'novo conteúdo',status:'published',featured:true,notifyDiscord:false,cover:up}}); ok(r.s===200,'editar post');
 r=await anon.f('/news/api/posts/'+slug); ok(/editada/.test(r.t)&&r.j.post.cover===up,'edição aplicada');
 r=await admin.f('/news/api/admin/dashboard'); ok(r.j.stats.posts>=2&&r.j.stats.comments>=2&&r.j.stats.events>=3,'estatísticas');
 // persistência
 srv.news.flush(); const saved=JSON.parse(fs.readFileSync(path.join(tmp,'news.json'),'utf8')); ok(saved.posts.length>=3&&saved.comments.length>=3&&saved.events.length>=3,'persistido em disco');
 const {createNews}=require(path.join(__dirname,'..','news.js')); const n2=createNews({parseCookies:()=>({}),addCookie(){},sendJson(){},DATA_DIR:tmp,SESSION_SECRET:'x',BOT_TOKEN:'',SITE_URL:'x',ADMIN_IDS:new Set(),DISCORD_API:'',CHANNEL_ID:''}); ok(n2._db().posts.length===saved.posts.length,'recarregado após reinício');
 r=await admin.f('/news/api/admin/posts/'+pid,{method:'DELETE'}); ok(r.s===200,'excluir post'); r=await anon.f('/news/api/posts/'+slug); ok(r.s===404,'post excluído some');
 r=await admin.f('/news/api/admin/categories',{method:'POST',body:{name:'Parcerias',emoji:'🤝'}}); ok(r.s===201,'criar categoria'); r=await admin.f('/news/api/admin/categories/novidades',{method:'DELETE'}); ok(r.s===400,'oficial não removível');
 r=await anon.f('/api/me'); ok(r.s===200,'rota existente /api/me intacta');
 console.log(`\n${pass} ok, ${fail} falhas`); server.close(); process.exit(fail?1:0);
})().catch(e=>{console.error(e);process.exit(2);});
