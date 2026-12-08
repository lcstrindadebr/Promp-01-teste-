// Dicionário único de status (Swiss design · ancoragem A4): cada resultado tem sempre o mesmo nome curto,
// a mesma cor e o mesmo ícone, em qualquer tela. A cor nunca vem sozinha: o texto vai junto.
// Tons: ok (verde, resultado bom), neu (cinza, neutro), warn (âmbar, atenção), err (vermelho, bloqueio), run (andamento).
const statusIcons={
 ok:'<path d="M20 6 9 17l-5-5"/>',
 coin:'<circle cx="12" cy="12" r="9"/><path d="M12 7v10M9.5 9.5c0-1 1-1.5 2.5-1.5s2.5.6 2.5 1.7c0 2.6-5 1.4-5 4 0 1.1 1 1.8 2.5 1.8s2.5-.5 2.5-1.5"/>',
 minus:'<circle cx="12" cy="12" r="9"/><path d="M8 12h8"/>',
 x:'<path d="M18 6 6 18M6 6l12 12"/>',
 alert:'<path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0zM12 9v4M12 17h.01"/>',
 redo:'<path d="M21 12a9 9 0 1 1-3-6.7L21 8M21 3v5h-5"/>',
 eye:'<path d="M1 12s4-7 11-7 11 7 11 7-4 7-11 7S1 12 1 12z"/><circle cx="12" cy="12" r="3"/>',
 clock:'<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
 spin:'<path d="M21 12a9 9 0 1 1-6.2-8.6"/>',
 tag:'<path d="M20.6 13.4 13.4 20.6a2 2 0 0 1-2.8 0L3 13V3h10l7.6 7.6a2 2 0 0 1 0 2.8zM7.5 7.5h.01"/>'
};
// Chave: o rótulo que o painel já usa (statusNames em supabase.js). Valor: [nome curto, tom, ícone, o que significa].
const statusDictionary={
 'Concluída':['Cliente','ok','ok','Tem saldo para operar.'],
 'Saque disponível':['Saque disponível','ok','coin','Amigoz liberou saque no cartão.'],
 'Cliente · saldo indisponível':['Saldo indisponível','neu','minus','É cliente, mas sem saldo hoje.'],
 'Não é cliente':['Não é cliente','neu','x','Não localizado no banco.'],
 'Não encontrado':['Não encontrado','neu','x','Não localizado no banco.'],
 'Já vendeu':['Já vendeu','neu','tag','Outra empresa já operou o cliente.'],
 'Inadimplência administrativa':['Inadimplência adm.','err','alert','Bloqueado para venda.'],
 'Inadimplência jurídica':['Inadimplência jurídica','err','alert','Bloqueado para venda.'],
 'Erro':['Erro','warn','redo','A consulta falhou; pode refazer.'],
 'Consulta interrompida':['Interrompida','warn','redo','Parou no meio; pode refazer.'],
 'Revisão':['Revisão','warn','eye','Precisa de conferência manual.'],
 'Aguardando':['Na fila','neu','clock','Aguardando a vez.'],
 'Processando':['Consultando','run','spin','Sendo consultada agora.']
};
function statusInfo(label){
 const d=statusDictionary[label];
 return d?{label:d[0],tone:d[1],icon:d[2],meaning:d[3]}:{label:String(label||'—'),tone:'neu',icon:'clock',meaning:''};
}
function statusTag(label){
 const s=statusInfo(label),esc=typeof escapeHTML==='function'?escapeHTML:v=>String(v);
 return `<span class="st st-${s.tone}" title="${esc(s.meaning||s.label)}"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${statusIcons[s.icon]}</svg>${esc(s.label)}</span>`;
}
// CPF sempre no mesmo formato e mascarado nas listas (ancoragem A5): 123.•••.•••-45.
function maskCpf(value){
 const d=String(value??'').replace(/\D/g,'');
 return d.length===11?`${d.slice(0,3)}.•••.•••-${d.slice(9)}`:String(value??'');
}
// As etiquetas já existentes (.pill com statusTone) passam a seguir os mesmos tons do dicionário:
// âmbar = atenção (erro, revisão, interrompida), vermelho = bloqueio (inadimplência), cinza = neutro.
if(typeof statusTones==='object'&&statusTones){
 for(const [label,info] of Object.entries(statusDictionary)){
  statusTones[label]={ok:'ok',warn:'warn',err:'err',neu:'muted',run:'run'}[info[1]];
 }
 statusTones['Aguardando']='wait';statusTones['Já vendeu']='muted';
}
