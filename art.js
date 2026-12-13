/* Produktzeichnungen, Symbole und Butler-Figur (aus dem Entwurf übernommen) */
const sh=`<ellipse cx="60" cy="108" rx="34" ry="5" fill="#000" opacity=".12"/>`;
const lab=(t,y,c='#fff')=>t?`<text x="60" y="${y}" text-anchor="middle" font-family="Inter,Arial" font-weight="700" font-size="10" fill="${c}">${t}</text>`:'';
const BOT=(x,dy,c,c2,neck=12)=>`<g transform="translate(${x-60} ${dy})"><rect x="54" y="${14+12-neck}" width="12" height="7" rx="2" fill="${c2}"/><path d="M54 ${21+12-neck}h12v${neck}c7 3 10 7 10 13v50a6 6 0 0 1-6 6H50a6 6 0 0 1-6-6V46c0-6 3-10 10-13z" fill="${c}"/><path d="M48 48h5v50h-5z" fill="#fff" opacity=".35"/></g>`;
const ART={
 carton:p=>`${sh}<path d="M32 42 46 22h28l14 20z" fill="${p.c2}"/><path d="M46 22h28v-6H46z" fill="${p.c2}" opacity=".8"/><rect x="32" y="42" width="56" height="64" rx="3" fill="${p.c}"/><rect x="74" y="42" width="14" height="64" fill="#000" opacity=".1"/><rect x="32" y="62" width="56" height="22" fill="${p.c2}"/>${lab(p.t,77)}`,
 bottle:p=>`${sh}<rect x="52" y="12" width="16" height="9" rx="2" fill="${p.c2}"/><path d="M53 21h14v10c8 4 12 9 12 16v52a8 8 0 0 1-8 8H49a8 8 0 0 1-8-8V47c0-7 4-12 12-16z" fill="${p.c}"/><path d="M47 44h6v58h-6z" fill="#fff" opacity=".35"/><rect x="41" y="60" width="38" height="22" fill="${p.c2}"/>${lab(p.t,75)}`,
 six:p=>`${sh}${BOT(30,8,p.c,p.c2)}${BOT(90,8,p.c,p.c2)}${BOT(60,2,p.c,p.c2)}<rect x="18" y="72" width="84" height="18" rx="3" fill="${p.c2}"/>${lab(p.t,84)}`,
 wine:p=>`${sh}<rect x="54" y="8" width="12" height="16" rx="2" fill="${p.c2}"/><path d="M54 24h12v18c8 4 12 10 12 18v42a6 6 0 0 1-6 6H48a6 6 0 0 1-6-6V60c0-8 4-14 12-18z" fill="${p.c}"/><path d="M47 62h5v40h-5z" fill="#fff" opacity=".3"/><rect x="42" y="68" width="36" height="26" fill="#f6f1e6"/>${lab(p.t,84,'#5a1a22')}`,
 sekt:p=>`${sh}<path d="M53 6h14v20h-14z" fill="${p.c2}"/><path d="M54 26h12v14c9 5 13 11 13 20v42a6 6 0 0 1-6 6H47a6 6 0 0 1-6-6V60c0-9 4-15 13-20z" fill="${p.c}"/><path d="M41 66h38v24H41z" fill="${p.c2}"/>${lab(p.t,82,'#2a2000')}`,
 beer:p=>`${sh}${BOT(60,0,p.c,p.c2,18)}<rect x="44" y="64" width="32" height="20" rx="2" fill="${p.c2}"/>${lab(p.t,78,'#3a2200')}`,
 loaf:p=>`${sh}<rect x="16" y="46" width="88" height="58" rx="24" fill="${p.c}"/><path d="M16 74c0-16 10-28 44-28s44 12 44 28" fill="${p.c2}"/>${[34,52,70,88].map(x=>`<path d="M${x-6} 56l10 12" stroke="#fff" stroke-opacity=".45" stroke-width="3" stroke-linecap="round"/>`).join('')}`,
 rolls:p=>`${sh}${[[38,70],[82,70],[60,52]].map(([x,y])=>`<ellipse cx="${x}" cy="${y+18}" rx="24" ry="16" fill="${p.c}"/><ellipse cx="${x}" cy="${y+13}" rx="22" ry="12" fill="${p.c2}"/><path d="M${x-10} ${y+10}q10 6 20 0" stroke="#fff" stroke-opacity=".5" stroke-width="3" fill="none"/>`).join('')}`,
 banana:p=>`${sh}<path d="M20 52c10 34 54 48 82 24-30 10-62 0-74-28z" fill="${p.c}"/><path d="M26 44c14 30 50 40 76 22-26 4-56-4-68-28z" fill="${p.c2}"/><path d="M18 50l-4-6 6-3 6 5z" fill="#5b4a1c"/>`,
 apple:p=>`${sh}<circle cx="44" cy="72" r="26" fill="${p.c}"/><circle cx="78" cy="76" r="24" fill="${p.c2}"/><circle cx="36" cy="64" r="7" fill="#fff" opacity=".35"/><path d="M44 46q2-10 8-12" stroke="#5b3a1c" stroke-width="3" fill="none"/><path d="M52 40q10-8 16 0-10 6-16 0z" fill="#3c9a3c"/>`,
 grapes:p=>`${sh}<path d="M60 22q4-8 12-10" stroke="#5b3a1c" stroke-width="3" fill="none"/>${[[48,36],[64,36],[80,38],[40,52],[56,52],[72,52],[48,68],[64,68],[56,84],[64,98]].map(([x,y])=>`<circle cx="${x}" cy="${y}" r="10" fill="${p.c}"/><circle cx="${x-3}" cy="${y-3}" r="2.5" fill="#fff" opacity=".4"/>`).join('')}`,
 tomato:p=>`${sh}${[[42,72,24],[78,74,22],[60,52,20]].map(([x,y,r])=>`<circle cx="${x}" cy="${y}" r="${r}" fill="${p.c}"/><circle cx="${x-8}" cy="${y-8}" r="5" fill="#fff" opacity=".35"/><path d="M${x} ${y-r-2}l5 6 7-1-5 5 3 6-7-3-6 4 1-7-6-4h8z" fill="#2f8f3a"/>`).join('')}`,
 cuke:p=>`${sh}<rect x="14" y="58" width="92" height="28" rx="14" fill="${p.c}" transform="rotate(-18 60 72)"/><rect x="20" y="62" width="80" height="6" rx="3" fill="#fff" opacity=".25" transform="rotate(-18 60 72)"/>`,
 lettuce:p=>`${sh}<circle cx="60" cy="70" r="36" fill="${p.c2}"/>${[[44,60],[76,60],[60,84],[60,52]].map(([x,y])=>`<circle cx="${x}" cy="${y}" r="20" fill="${p.c}" opacity=".9"/>`).join('')}<path d="M60 50v40M44 64l16 14 16-14" stroke="#fff" stroke-opacity=".5" stroke-width="2.5" fill="none"/>`,
 potato:p=>`${sh}<path d="M28 34h64l6 66a6 6 0 0 1-6 6H28a6 6 0 0 1-6-6z" fill="${p.c2}"/><g fill="${p.c}">${[[44,60],[70,56],[54,82],[80,84],[38,88]].map(([x,y])=>`<ellipse cx="${x}" cy="${y}" rx="14" ry="11"/>`).join('')}</g><g stroke="#fff" stroke-opacity=".5">${[0,1,2,3,4,5].map(i=>`<path d="M${24+i*14} 34l-4 72M${24+i*14} 34l14 72"/>`).join('')}</g>`,
 carrot:p=>`${sh}${[36,56,76].map((x,i)=>`<g transform="rotate(${(i-1)*12} ${x+6} 70)"><path d="M${x} 40h12l-4 62-4 4z" fill="${p.c}"/><path d="M${x+6} 40c-6-14-2-22 0-26 2 4 6 12 0 26z" fill="#3c9a3c"/></g>`).join('')}`,
 tub:p=>`${sh}<path d="M26 46h68l-8 58H34z" fill="${p.c}"/><path d="M84 46h10l-8 58h-8z" fill="#000" opacity=".1"/><ellipse cx="60" cy="46" rx="36" ry="9" fill="${p.c2}"/><rect x="30" y="64" width="60" height="20" fill="${p.c2}"/>${lab(p.t,78)}`,
 block:p=>`${sh}<path d="M18 62l22-16h62l-22 16z" fill="${p.c2}"/><rect x="18" y="62" width="62" height="40" fill="${p.c}"/><path d="M80 62l22-16v40l-22 16z" fill="#000" opacity=".12"/>${lab(p.t,86,'#3a2a00')}`,
 eggs:p=>`${sh}${[30,48,66,84].map(x=>`<ellipse cx="${x+4}" cy="56" rx="9" ry="12" fill="${p.c2}"/>`).join('')}<path d="M16 60h88l-6 42H22z" fill="${p.c}"/>${lab(p.t,90,'#4a4a4a')}`,
 cheese:p=>`${sh}${[0,1,2].map(i=>`<rect x="${26+i*6}" y="${40+i*8}" width="62" height="50" rx="4" fill="${p.c}" stroke="#fff" stroke-opacity=".6" stroke-width="2"/>`).join('')}${[[54,74,5],[72,86,4],[48,92,3],[80,68,3]].map(([x,y,r])=>`<circle cx="${x}" cy="${y}" r="${r}" fill="${p.c2}"/>`).join('')}`,
 tray:p=>`${sh}<path d="M14 66h92l-6 36H20z" fill="#e9edf1"/><path d="M14 66h92l-4 6H18z" fill="#cfd6de"/><path d="M24 70c8-12 26-16 40-12s28 0 32 6c2 10-6 22-36 24S20 84 24 70z" fill="${p.c}"/><path d="M34 70c10-6 26-6 40 0" stroke="${p.c2}" stroke-width="4" fill="none" stroke-linecap="round"/><rect x="66" y="84" width="34" height="14" rx="2" fill="#fff"/>${lab(p.t,94,'#333')}`,
 bag:p=>`${sh}<path d="M34 30h52l4 76H30z" fill="${p.c}"/><path d="M34 30l6-12h40l6 12z" fill="${p.c2}"/><rect x="78" y="30" width="12" height="76" fill="#000" opacity=".12"/><circle cx="58" cy="70" r="16" fill="${p.c2}"/>${lab(p.t,74,'#fff')}`,
 box:p=>`${sh}<path d="M30 26l12-8h50l-12 8z" fill="${p.c2}"/><rect x="30" y="26" width="50" height="80" fill="${p.c}"/><path d="M80 26l12-8v80l-12 8z" fill="#000" opacity=".15"/><rect x="36" y="44" width="38" height="30" rx="4" fill="#fff" opacity=".9"/>${lab(p.t,63,p.c)}`,
 flat:p=>`${sh}<path d="M14 72l20-12h72l-20 12z" fill="${p.c2}"/><rect x="14" y="72" width="72" height="30" fill="${p.c}"/><path d="M86 72l20-12v30l-20 12z" fill="#000" opacity=".15"/>${lab(p.t,91)}`,
 can:p=>`${sh}<rect x="34" y="30" width="52" height="74" rx="4" fill="#c9d1d9"/><ellipse cx="60" cy="30" rx="26" ry="6" fill="#e6eaee"/><rect x="34" y="42" width="52" height="50" fill="${p.c}"/><rect x="36" y="42" width="6" height="50" fill="#fff" opacity=".3"/><circle cx="60" cy="64" r="12" fill="${p.c2}"/>${lab(p.t,86)}`,
 bar:p=>`${sh}<g transform="rotate(-12 60 70)"><rect x="18" y="50" width="84" height="40" rx="3" fill="${p.c}"/><rect x="18" y="50" width="26" height="40" fill="#5a3418"/>${[0,1].map(i=>`<path d="M${22} ${56+i*16}h18" stroke="#3e2410" stroke-width="2"/>`).join('')}<rect x="54" y="62" width="40" height="14" rx="2" fill="${p.c2}"/></g>`,
 paper:p=>`${sh}${[[40,74],[80,74],[40,42],[80,42]].map(([x,y])=>`<rect x="${x-20}" y="${y-14}" width="40" height="32" rx="5" fill="#fff" stroke="#cfd6de"/><ellipse cx="${x}" cy="${y-14}" rx="20" ry="6" fill="#f4f6f8" stroke="#cfd6de"/><ellipse cx="${x}" cy="${y-14}" rx="6" ry="2.2" fill="#b9a37c"/>`).join('')}<rect x="18" y="86" width="84" height="18" rx="3" fill="${p.c}"/>${lab(p.t,98)}`,
 squeeze:p=>`${sh}<rect x="50" y="10" width="20" height="12" rx="3" fill="${p.c2}"/><path d="M44 24h32l6 18v58a6 6 0 0 1-6 6H44a6 6 0 0 1-6-6V42z" fill="${p.c}"/><path d="M44 46h6v54h-6z" fill="#fff" opacity=".35"/><rect x="38" y="62" width="44" height="22" fill="#fff"/>${lab(p.t,77,p.c)}`,
 jar:p=>`${sh}<rect x="34" y="22" width="52" height="14" rx="3" fill="${p.c2}"/><rect x="30" y="34" width="60" height="72" rx="12" fill="${p.c}"/><path d="M38 44h6v52h-6z" fill="#fff" opacity=".35"/><rect x="30" y="60" width="60" height="24" fill="#fff" opacity=".92"/>${lab(p.t,76,p.c)}`,
 custom:p=>`<rect width="120" height="120" fill="none"/><text x="60" y="74" text-anchor="middle" font-family="Space Grotesk,Arial" font-size="40" font-weight="700" fill="#8593A3">${esc((p.n||'?')[0])}</text>`
};
const I=d=>`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const IC={
 einkauf:I('<path d="M3 4h2l2.4 11h10.8L21 7H6.2"/><circle cx="9.5" cy="19.5" r="1.5"/><circle cx="17" cy="19.5" r="1.5"/>'),
 fahrt:I('<path d="M5 16V11l2-5h10l2 5v5"/><path d="M3 16h18v3H3z"/><circle cx="7.5" cy="13" r="1"/><circle cx="16.5" cy="13" r="1"/>'),
 technik:I('<rect x="5" y="2.5" width="14" height="19" rx="2.5"/><path d="M10 18h4"/>'),
 besuch:I('<path d="M4 20v-1a5 5 0 0 1 5-5h0a5 5 0 0 1 5 5v1"/><circle cx="9" cy="8" r="3.5"/><path d="M16 4.5a3.5 3.5 0 0 1 0 7M18 14a5 5 0 0 1 3 5v1"/>'),
 arzt:I('<rect x="3" y="7" width="18" height="13" rx="2"/><path d="M9 7V5h6v2M12 10.5v6M9 13.5h6"/>'),
 defekt:I('<path d="M14.5 6.5a4 4 0 0 0-5.3 5.3L4 17l3 3 5.2-5.2a4 4 0 0 0 5.3-5.3l-2.5 2.5-2.5-.5-.5-2.5z"/>'),
 print:I('<path d="M7 9V3h10v6M7 17H4v-7h16v7h-3"/><rect x="7" y="14" width="10" height="7"/>'),
 sonst:I('<path d="M9 18h6M10 21h4"/><path d="M12 3a6 6 0 0 0-3.5 10.9c.6.5 1 1.2 1 2V16h5v-.1c0-.8.4-1.5 1-2A6 6 0 0 0 12 3z"/>'),
 notfall:I('<path d="M12 3l9.5 17h-19z"/><path d="M12 10v4.5M12 17.5v.5"/>'),
 back:I('<path d="M15 5l-7 7 7 7"/>'),
 mic:I('<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/>'),
 cam:I('<path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/>'),
 heart:I('<path d="M12 20s-7-4.5-9-9a4.7 4.7 0 0 1 9-3 4.7 4.7 0 0 1 9 3c-2 4.5-9 9-9 9z" fill="currentColor"/>'),
 bell:I('<path d="M6 16V11a6 6 0 0 1 12 0v5l2 2H4z"/><path d="M10 20a2 2 0 0 0 4 0"/>'),
 tick:I('<path d="M5 12l5 5 9-10"/>'),
 star:I('<path d="M12 3l2.7 5.6 6.1.8-4.4 4.3 1 6.1L12 17l-5.4 2.8 1-6.1L3.2 9.4l6.1-.8z" fill="currentColor"/>'),
 phone:I('<path d="M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2z"/>'),
 doc:I('<path d="M6 3h8l4 4v14H6z"/><path d="M14 3v4h4M9 12h6M9 16h6"/>'),
 search:I('<circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4"/>')
};
const sz=(svg,n)=>svg.replace('<svg',`<svg width="${n}" height="${n}"`);

let BUTLER=`<svg viewBox="0 0 120 120" aria-hidden="true"><circle cx="60" cy="60" r="58" fill="var(--tint)"/><path d="M18 112c4-24 20-34 42-34s38 10 42 34z" fill="var(--brand)"/><path d="M48 80l12 26 12-26z" fill="#fff"/><path d="M52 84l8 5-8 5zM68 84l-8 5 8 5z" fill="var(--sig)"/><circle cx="60" cy="88.5" r="2.4" fill="#007e98"/><rect x="52" y="64" width="16" height="16" rx="4" fill="#e8b996"/><ellipse cx="60" cy="48" rx="21" ry="23" fill="#f1c6a3"/><path d="M38 46c0-16 10-24 22-24s22 8 22 22c-6-8-14-10-26-10-8 0-14 4-18 12z" fill="#3b3f4a"/><circle cx="52" cy="50" r="2.4" fill="#1d2430"/><circle cx="68" cy="50" r="2.4" fill="#1d2430"/><path d="M52 60q8 6 16 0" stroke="#7a4a35" stroke-width="2.4" fill="none" stroke-linecap="round"/><circle cx="46" cy="58" r="3.5" fill="#e88f7a" opacity=".35"/><circle cx="74" cy="58" r="3.5" fill="#e88f7a" opacity=".35"/></svg>`;
const BUTLER_SVG=BUTLER;

/* Sammelkarten (Version 4) */
const CARDS=[['dackel','Dackel Dieter','#c27a3e','long'],['katze','Katze Klara','#f2a541','point'],['igel','Igel Ingo','#a7835f','spike'],['eule','Eule Erna','#9a7bd1','tuft'],['fuchs','Fuchs Fritz','#ee7a1f','point'],['schild','Schildkröte Schorsch','#7cc35a','none'],['pingu','Pinguin Paula','#2b3340','none'],['hoernchen','Hörnchen Hanni','#c8582a','round'],['kuh','Kuh Liesel','#f4f4f4','horn'],['huhn','Huhn Hilde','#f4ead6','comb'],['frosch','Frosch Franz','#5aa63e','eyes'],['gold','Goldener Butler','#FFB400','gold']];
function cardArt(c){const[id,n,col,t]=c;
 if(t=='gold')return `<svg viewBox="0 0 100 120" aria-hidden="true"><rect width="100" height="120" rx="10" fill="#FFB400"/><rect x="5" y="5" width="90" height="110" rx="7" fill="#fff4cc"/><svg x="14" y="10" width="72" height="72" viewBox="0 0 120 120">${BUTLER_SVG.replace(/^<svg[^>]*>/,'').replace(/<\/svg>$/,'')}</svg><text x="50" y="96" text-anchor="middle" font-size="10" font-weight="700" fill="#7a5200">${n}</text><text x="50" y="110" text-anchor="middle" font-size="10" fill="#b37a00">★★★</text></svg>`;
 let ears='';switch(t){case'point':ears=`<path d="M27 44l3-24 16 14zM73 44l-3-24-16 14z" fill="${col}"/>`;break;case'round':ears=`<circle cx="30" cy="34" r="10" fill="${col}"/><circle cx="70" cy="34" r="10" fill="${col}"/>`;break;case'long':ears=`<ellipse cx="24" cy="62" rx="9" ry="19" fill="#7a4520"/><ellipse cx="76" cy="62" rx="9" ry="19" fill="#7a4520"/>`;break;case'spike':ears=Array.from({length:11},(_,i)=>{const a=Math.PI*(.95+i*.11);return `<path d="M${(50+28*Math.cos(a)).toFixed(1)} ${(56+28*Math.sin(a)).toFixed(1)}l${(11*Math.cos(a)).toFixed(1)} ${(11*Math.sin(a)).toFixed(1)}" stroke="#5a4030" stroke-width="7" stroke-linecap="round"/>`}).join('');break;case'tuft':ears=`<path d="M30 38l-5-16 13 9zM70 38l5-16-13 9z" fill="${col}"/>`;break;case'horn':ears=`<path d="M31 38q-12-8-8-20q5 9 13 13zM69 38q12-8 8-20q-5 9-13 13z" fill="#e8d9b0"/>`;break;case'comb':ears=`<path d="M40 33q2-13 8-5q4-11 8 0q6-8 6 6z" fill="#d23a2e"/>`;break;case'eyes':ears=`<circle cx="36" cy="36" r="11" fill="${col}"/><circle cx="64" cy="36" r="11" fill="${col}"/>`;break;case'antler':ears=`<path d="M33 36q-6-14-14-18M27 26q-8 0-12-6M27 26l-2-12M67 36q6-14 14-18M73 26q8 0 12-6M73 26l2-12" stroke="#7a5230" stroke-width="4" fill="none" stroke-linecap="round"/><ellipse cx="26" cy="46" rx="8" ry="5" fill="${col}"/><ellipse cx="74" cy="46" rx="8" ry="5" fill="${col}"/>`;break;case'bunny':ears=`<ellipse cx="38" cy="20" rx="7" ry="20" fill="${col}"/><ellipse cx="62" cy="20" rx="7" ry="20" fill="${col}"/><ellipse cx="38" cy="22" rx="3.5" ry="14" fill="#f2b8c6"/><ellipse cx="62" cy="22" rx="3.5" ry="14" fill="#f2b8c6"/>`;break;case'mane':ears=`<circle cx="50" cy="56" r="38" fill="#b5651d"/>`+Array.from({length:14},(_,i)=>{const a=i/14*Math.PI*2;return `<circle cx="${(50+34*Math.cos(a)).toFixed(1)}" cy="${(56+34*Math.sin(a)).toFixed(1)}" r="8" fill="#a0521a"/>`}).join('');break}
 const shell=id=='schild'?`<ellipse cx="50" cy="98" rx="36" ry="13" fill="#2f7a3a"/><path d="M26 98h48M38 88v20M62 88v20" stroke="#1d5a2a" stroke-width="2"/>`:'';
 const patch=SEASON_PATCH[id]||(id=='pingu'?`<ellipse cx="50" cy="62" rx="17" ry="18" fill="#fff"/>`:id=='kuh'?`<circle cx="37" cy="44" r="6" fill="#333"/><circle cx="66" cy="68" r="5" fill="#333"/><ellipse cx="50" cy="68" rx="12" ry="8" fill="#f2b8b0"/>`:id=='fuchs'?`<path d="M32 62q18 22 36 0q-18 10-36 0z" fill="#fff"/>`:'');
 const eyes=t=='tuft'?`<circle cx="40" cy="52" r="9" fill="#fff"/><circle cx="60" cy="52" r="9" fill="#fff"/><circle cx="40" cy="52" r="4" fill="#222"/><circle cx="60" cy="52" r="4" fill="#222"/>`:t=='eyes'?`<circle cx="36" cy="36" r="5.5" fill="#fff"/><circle cx="64" cy="36" r="5.5" fill="#fff"/><circle cx="36" cy="36" r="2.8" fill="#222"/><circle cx="64" cy="36" r="2.8" fill="#222"/>`:`<circle cx="41" cy="52" r="3.6" fill="#222"/><circle cx="59" cy="52" r="3.6" fill="#222"/><circle cx="42" cy="51" r="1.1" fill="#fff"/><circle cx="60" cy="51" r="1.1" fill="#fff"/>`;
 const nose=(t=='comb'||t=='tuft'||id=='pingu'||id=='kueken'||id=='rabe')?`<path d="M45 59h10l-5 8z" fill="#f2a01e"/>`:t=='eyes'?`<path d="M38 66q12 8 24 0" stroke="#2a5a20" stroke-width="2.5" fill="none" stroke-linecap="round"/>`:`<ellipse cx="50" cy="63" rx="5" ry="3.5" fill="#3a2a22"/><path d="M44 69q6 5 12 0" stroke="#3a2a22" stroke-width="2" fill="none" stroke-linecap="round"/>`;
 return `<svg viewBox="0 0 100 120" aria-hidden="true"><rect width="100" height="120" rx="10" style="fill:color-mix(in srgb,${col} 28%,#fff)"/>${shell}${ears}<circle cx="50" cy="56" r="26" fill="${col}" stroke="#0002"/>${patch}${eyes}${nose}${c[4]?SEASON_DECO[c[4]]:''}<rect x="6" y="94" width="88" height="20" rx="5" fill="#fff" opacity=".85"/><text x="50" y="108" text-anchor="middle" font-size="9.5" font-weight="700" fill="#1d2430">${n}</text></svg>`;
}
/* Jahreszeiten-Karten (Version 6): je 3 Tiere pro Jahreszeit, mit kleinem Zubehör */
const SEASONS=[['winter','Winter','❄'],['fruehling','Frühling','✿'],['sommer','Sommer','☀'],['herbst','Herbst','🍂']];
CARDS.push(
 ['rentier','Rentier Rudi','#a0703c','antler','winter'],['eisbaer','Eisbär Emil','#eef2f7','round','winter'],['schneeeule','Schneeeule Selma','#f4f4f4','tuft','winter'],
 ['hase','Hase Hoppel','#d8c3a5','bunny','fruehling'],['lamm','Lamm Lotte','#f7f1e3','round','fruehling'],['kueken','Küken Kalle','#ffd84a','none','fruehling'],
 ['seehund','Seehund Sven','#8a9aa8','none','sommer'],['papagei','Papagei Paco','#2fb35a','comb','sommer'],['loewe','Löwe Leo','#e7a93b','mane','sommer'],
 ['waschbaer','Waschbär Willi','#8d8d8d','round','herbst'],['rabe','Rabe Rocco','#2c2f38','none','herbst'],['dachs','Dachs Dora','#a3a3a3','round','herbst']);
const SEASON_PATCH={
 rentier:`<circle cx="50" cy="64" r="5" fill="#d93025"/>`,
 lamm:`<circle cx="38" cy="36" r="9" fill="#fff"/><circle cx="50" cy="32" r="9" fill="#fff"/><circle cx="62" cy="36" r="9" fill="#fff"/>`,
 seehund:`<circle cx="40" cy="64" r="1.4" fill="#333"/><circle cx="60" cy="64" r="1.4" fill="#333"/><path d="M30 62h12M58 62h12" stroke="#333" stroke-width="1"/>`,
 waschbaer:`<path d="M28 50q22-12 44 0v8q-22-8-44 0z" fill="#2a2a2a"/>`,
 dachs:`<path d="M44 30h12v26h-12z" fill="#fff"/><path d="M34 34l6 20M66 34l-6 20" stroke="#222" stroke-width="6"/>`,
 eisbaer:`<ellipse cx="50" cy="66" rx="11" ry="8" fill="#fff"/>`,
 rabe:`<path d="M30 40l10 6M70 40l-10 6" stroke="#555" stroke-width="2"/>`
};
const SEASON_DECO={
 winter:`<path d="M30 76q20 10 40 0v6q-20 9-40 0z" fill="#d93025"/><path d="M62 80l4 14h-7z" fill="#b3261e"/>${[[14,16],[86,22],[16,78],[88,70]].map(([x,y])=>`<text x="${x}" y="${y}" text-anchor="middle" font-size="10" fill="#7fb3e6">❄</text>`).join('')}`,
 fruehling:`<g transform="translate(76 26)">${[0,72,144,216,288].map(a=>`<ellipse rx="4" ry="7" fill="#f48fb1" transform="rotate(${a}) translate(0 -6)"/>`).join('')}<circle r="4" fill="#ffd54f"/></g><path d="M8 92q8-10 12 0q6-8 10 0" stroke="#4caf50" stroke-width="3" fill="none"/>`,
 sommer:`<circle cx="84" cy="16" r="9" fill="#ffca28"/><g stroke="#ffca28" stroke-width="2">${[0,45,90,135,180,225,270,315].map(a=>`<path d="M84 16m${(12*Math.cos(a*Math.PI/180)).toFixed(1)} ${(12*Math.sin(a*Math.PI/180)).toFixed(1)}l${(4*Math.cos(a*Math.PI/180)).toFixed(1)} ${(4*Math.sin(a*Math.PI/180)).toFixed(1)}"/>`).join('')}</g><rect x="33" y="47" width="14" height="9" rx="3" fill="#222" opacity=".85"/><rect x="53" y="47" width="14" height="9" rx="3" fill="#222" opacity=".85"/><path d="M47 51h6" stroke="#222" stroke-width="2"/>`,
 herbst:`<path d="M80 12q10 6 6 18q-12 2-14-8q2-8 8-10z" fill="#e65100"/><path d="M78 28l8-14" stroke="#8d3a00" stroke-width="1.5"/><path d="M12 80q8-4 12 4q-6 8-14 2z" fill="#f9a825"/>`
};
/* Weitere Symbole (Version 4) */
Object.assign(IC, {
  sun: I('<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>'),
  trash: I('<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v6M14 11v6"/>'),
  gift: I('<rect x="3.5" y="8" width="17" height="4" rx="1"/><path d="M5 12v8h14v-8M12 8v12M12 8c-2-4-6-4-6-1.5S10 8 12 8zM12 8c2-4 6-4 6-1.5S14 8 12 8z"/>'),
  chart: I('<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>'),
  repeat: I('<path d="M17 2l3 3-3 3M4 11V9a4 4 0 0 1 4-4h12M7 22l-3-3 3-3M20 13v2a4 4 0 0 1-4 4H4"/>'),
  grid: I('<rect x="3.5" y="3.5" width="7" height="7" rx="1.5"/><rect x="13.5" y="3.5" width="7" height="7" rx="1.5"/><rect x="3.5" y="13.5" width="7" height="7" rx="1.5"/><rect x="13.5" y="13.5" width="7" height="7" rx="1.5"/>'),
  home: I('<path d="M3 11l9-7 9 7M5 10v10h14V10"/>'),
  play: I('<path d="M7 4l13 8-13 8z"/>'),
  up: I('<path d="M6 15l6-6 6 6"/>'),
  down: I('<path d="M6 9l6 6 6-6"/>'),
  sound: I('<path d="M4 9v6h4l5 4V5L8 9zM16 9a4 4 0 0 1 0 6M18.5 6.5a8 8 0 0 1 0 11"/>'),
  plant: I('<path d="M12 21v-9M12 12c0-4-3-7-8-7 0 5 3 7 8 7zM12 14c0-4 3-7 8-7 0 5-3 7-8 7z"/>'),
  dog: I('<path d="M8 4l-4 3v4l3 1v7h3v-4h4v4h3v-7l3-1V7l-4-3H8z"/>'),
  key: I('<circle cx="8" cy="15" r="4"/><path d="M11 12l9-9M16 7l3 3"/>')
});
/* Version 5 */
Object.assign(IC, {
  chat: I('<path d="M4 5h16v11H9l-5 4z"/><path d="M8 9h8M8 12h5"/>'),
  image: I('<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="10" r="2"/><path d="M21 16l-5-5-9 9"/>'),
  book: I('<path d="M4 4h6a2 2 0 0 1 2 2v14a2 2 0 0 0-2-2H4zM20 4h-6a2 2 0 0 0-2 2v14a2 2 0 0 1 2-2h6z"/>'),
  receipt: I('<path d="M6 3h12v18l-2-1.5-2 1.5-2-1.5-2 1.5-2-1.5L6 21z"/><path d="M9 8h6M9 12h6M9 16h3"/>'),
  toggle: I('<rect x="2" y="7" width="20" height="10" rx="5"/><circle cx="16" cy="12" r="3"/>'),
  text: I('<path d="M5 6V4h14v2M12 4v16M9 20h6"/>')
});
