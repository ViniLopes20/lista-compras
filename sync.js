// Marcações compartilhadas entre todos que abrem o site (Firebase Realtime Database, via REST).
// Sem internet, a marcação fica guardada no aparelho e é enviada quando a conexão voltar.
const DB_URL = "https://lista-compras-2b681-default-rtdb.firebaseio.com";

// O id vem do nome do item, não da posição: dá para incluir ou reordenar itens sem trocar marcações.
// Renomear um item faz ele voltar a ficar desmarcado.
function slug(...parts){
  return parts.join(" ").normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase()
    .replace(/[^a-z0-9]+/g,"-").replace(/^-|-$/g,"");
}

// lista: nome no banco. antigos: marcações da versão antiga ({id: true/false}), enviadas uma única vez.
function criarLista({lista, antigos, aoMudar, statusEl}){
  const url = DB_URL.replace(/\/$/,"")+"/listas/"+lista+".json";
  const ler = k => { try{ return JSON.parse(localStorage.getItem(k)) || {}; }catch(e){ return {}; } };
  const gravar = (k,v) => { try{ localStorage.setItem(k, JSON.stringify(v)); }catch(e){} };
  const kRemoto = lista+"-remoto", kPendente = lista+"-pendente", kMigrado = lista+"-migrado";

  let remoto = ler(kRemoto);      // última versão conhecida do banco
  let pendente = ler(kPendente);  // marcado aqui e ainda não confirmado pelo banco
  let conectado = false, enviando = false, falhou = false, fonte = null, ultimoSinal = 0, timer = null;
  let recebidos = new Set();      // ids que chegaram do banco durante um envio

  const atual = () => ({...remoto, ...pendente});
  let visto = JSON.stringify(atual());

  function atualizar(){
    gravar(kRemoto, remoto); gravar(kPendente, pendente);
    const n = Object.keys(pendente).length;
    const texto = n && (falhou || !conectado)
      ? "Sem conexão. "+(n===1 ? "1 marcação ainda não apareceu" : n+" marcações ainda não apareceram")+" para os outros."
      : conectado ? "Lista compartilhada: todo mundo vê o que já foi marcado."
      : "Conectando à lista compartilhada…";
    if(statusEl.textContent !== texto) statusEl.textContent = texto;
    statusEl.classList.toggle("off", !conectado || falhou);
    const agora = JSON.stringify(atual());
    if(agora !== visto){ visto = agora; aoMudar(); }
  }

  function migrar(){
    if(ler(kMigrado).ok) return;
    for(const [id,v] of Object.entries(antigos)) if(!(id in remoto) && !(id in pendente)) pendente[id] = v;
    gravar(kMigrado, {ok:1});
  }

  function receber(ev, substitui){
    ultimoSinal = Date.now();
    const {path, data} = JSON.parse(ev.data);
    if(path === "/"){
      if(substitui) remoto = {};
      Object.entries(data||{}).forEach(([id,v])=>{ if(v===null) delete remoto[id]; else remoto[id]=v; recebidos.add(id); });
    } else {
      const id = path.slice(1);
      if(data===null) delete remoto[id]; else remoto[id] = data;
      recebidos.add(id);
    }
    if(!conectado){ conectado = true; migrar(); }
    atualizar();
    enviar();
  }

  function conectar(){
    if(fonte) fonte.close();
    conectado = false; ultimoSinal = Date.now();
    fonte = new EventSource(url);
    fonte.addEventListener("put", ev=>receber(ev,true));
    fonte.addEventListener("patch", ev=>receber(ev,false));
    fonte.addEventListener("keep-alive", ()=>{ ultimoSinal = Date.now(); });
    fonte.onerror = ()=>{ conectado = false; atualizar(); };
  }

  async function enviar(){
    if(enviando || !Object.keys(pendente).length) return;
    enviando = true; clearTimeout(timer);
    const lote = {...pendente}; recebidos = new Set();
    try{
      const r = await fetch(url, {method:"PATCH", body:JSON.stringify(lote), signal:AbortSignal.timeout(10000)});
      if(!r.ok) throw new Error("HTTP "+r.status);
      falhou = false;
      for(const id in lote){
        if(!recebidos.has(id)) remoto[id] = lote[id];
        if(pendente[id] === lote[id]) delete pendente[id];
      }
    }catch(e){ falhou = true; console.warn("Não foi possível salvar as marcações:", e); }
    enviando = false;
    atualizar();
    if(Object.keys(pendente).length) timer = setTimeout(enviar, falhou ? 5000 : 0);
  }

  // O celular derruba a conexão em segundo plano: reconecta ao voltar ou se o banco ficar mudo.
  const verificar = ()=>{ if(fonte.readyState===2 || Date.now()-ultimoSinal > 75000) conectar(); };
  setInterval(verificar, 5000);
  document.addEventListener("visibilitychange", ()=>{ if(!document.hidden){ verificar(); enviar(); } });
  window.addEventListener("online", ()=>{ conectar(); enviar(); });

  return {
    iniciar(){ conectar(); atualizar(); enviar(); },
    marcado(id, padrao){ const a = atual(); return id in a ? !!a[id] : !!padrao; },
    marcar(mudancas){ Object.assign(pendente, mudancas); atualizar(); enviar(); }
  };
}
