"use strict";
let M,page="voyages",q="",ticketFilter="all",H=[],R,trackingTimer=null,trackingMap=null,trackingMapCentered=false;
let trackingMarkers=new Map(),trackingData=[],trackingLinks={},driverToken="",driverWatchId=null,driverStatus="En attente",gpsSending=false,lastGpsSentAt=0;
const $=s=>document.querySelector(s),esc=s=>String(s??"").replace(/[&<>"]/g,c=>"&#"+c.charCodeAt(0)+";");
$("#ticket").addEventListener("close",()=>document.body.classList.remove("ticket-print"));
async function api(path,method="GET",body){
 const r=await fetch("/api/"+path,{method,headers:{"Content-Type":"application/json"},body:body&&JSON.stringify(body)});
 const j=await r.json();if(!r.ok){if(r.status===401&&path!=="login")login();throw new Error(j.error)}return j;
}
function login(){
 M=null;$("#nav").innerHTML="";$("#who").textContent="";$("#dlg").close();$("#ticket").close();document.body.classList.remove("ticket-print");
 if(trackingTimer){clearInterval(trackingTimer);trackingTimer=null}
 $("#app").innerHTML=`<form class="login"><h2>Connexion</h2><label>Identifiant<input name="login" autocomplete="username" required></label><label>Mot de passe<input name="password" type="password" autocomplete="current-password" required></label><p class="err"></p><button class="go">Se connecter</button></form>`;
 $("#app form").onsubmit=async e=>{e.preventDefault();try{await api("login","POST",Object.fromEntries(new FormData(e.target)));await load()}catch(x){$(".err").textContent=x.message}};
}
async function load(){M=await api("me");await draw()}
function label(k,id){const r=M.data[k].find(x=>x.id==id);return !r?"?":k==="bus"?r.immat:k==="chauffeurs"?r.nom:`${r.depart} - ${r.dest}, ${r.date} ${r.heure}`}
const show=(r,[k,,t,o])=>t==="ref"?label(o,r[k]):r[k];
async function draw(){
 if(trackingTimer&&page!=="tracking"){clearInterval(trackingTimer);trackingTimer=null}
 if(trackingMap){trackingMap.remove();trackingMap=null;trackingMarkers.clear();trackingMapCentered=false}
 if(!M.schema[page]&&!["history","report","tracking"].includes(page))page="voyages";
 if(page==="tracking"&&!["admin","gestionnaire"].includes(M.role))page="voyages";
 $("#who").textContent=`· ${M.nom} (${M.role})`;
 $("#nav").innerHTML=Object.entries(M.schema).map(([k,v])=>`<button data-page="${k}" class="${k===page?"on":""}">${v[0]}</button>`).join("")+
  (["admin","gestionnaire"].includes(M.role)?`<button data-page="history" class="${page==="history"?"on":""}">Historique</button>`:"")+
  (["admin","gestionnaire"].includes(M.role)?`<button data-page="tracking" class="${page==="tracking"?"on":""}">Suivi GPS</button>`:"")+
  `<button data-page="report" class="${page==="report"?"on":""}">Rapports</button><button data-out>Déconnexion</button>`;
 if(page==="history"){
  $("#app").innerHTML=`<h2>Historique des opérations</h2><input id="q" aria-label="Rechercher dans l’historique" placeholder="Rechercher par utilisateur, action ou élément" value="${esc(q)}"><div id="tab">Chargement…</div>`;
  $("#q").oninput=e=>{q=e.target.value;historyTable()};
  try{H=(await api("history")).items;historyTable()}catch(x){$("#tab").textContent=x.message}
  return;
 }
 if(page==="report"){
  $("#app").innerHTML=`<h2>Rapports</h2><p><button data-print>Imprimer / enregistrer en PDF</button></p><div id="report">Chargement…</div>`;
  try{R=await api("report");reportView()}catch(x){$("#report").textContent=x.message}
  return;
 }
 if(page==="tracking"){
  $("#app").innerHTML=`<h2>Suivi GPS des bus</h2><p>Les positions sont actualisées automatiquement. Le GPS du chauffeur doit être autorisé sur une connexion HTTPS.</p><div id="tracking-error" class="err"></div><div id="map" role="img" aria-label="Carte des bus suivis"></div><div id="tracking-list">Chargement des voyages…</div>`;
  await loadTracking();
  return;
 }
 const [title,,perm]=M.schema[page];
 $("#app").innerHTML=`<h2>${title}</h2>${perm.create?'<p><button class="go" data-new>Ajouter</button></p>':""}<div class="searchbar"><input id="q" aria-label="Rechercher" placeholder="Rechercher" value="${esc(q)}">${page==="billets"?`<select id="ticket-filter" aria-label="Filtrer par validité"><option value="all" ${ticketFilter==="all"?"selected":""}>Tous les billets</option><option value="valid" ${ticketFilter==="valid"?"selected":""}>Billets valides</option><option value="invalid" ${ticketFilter==="invalid"?"selected":""}>Billets invalides</option></select>`:""}</div><div id="tab"></div>`;
 $("#q").oninput=e=>{q=e.target.value;table()};
 if(page==="billets")$("#ticket-filter").onchange=e=>{ticketFilter=e.target.value;table()};
 table();
}
function historyTable(){
 const actionName={create:"Création",update:"Modification",delete:"Suppression"},kindName={billets:"Passager",colis:"Colis",voyages:"Voyage",bus:"Bus",chauffeurs:"Chauffeur",users:"Utilisateur"};
 const rows=H.filter(x=>[x.actor,actionName[x.action],kindName[x.kind],x.label,JSON.stringify(x.detail||"")].join(" ").toLowerCase().includes(q.toLowerCase()));
 $("#tab").innerHTML=rows.length?`<table><tr><th>Date</th><th>Action</th><th>Élément</th><th>Utilisateur</th><th>Détails</th></tr>${rows.map(x=>{
  const describe=r=>Object.entries(r||{}).filter(([k])=>k!=="id").map(([k,v])=>`${k}: ${v}`).join(" · ");
  const detail=x.detail?[["Avant",x.detail.before],["Après",x.detail.after]].filter(([,r])=>r).map(([label,r])=>`${label} — ${describe(r)}`).join(" | ")||"Détails antérieurs non conservés":"Détails antérieurs non conservés";
  return`<tr><td data-l="Date">${esc(new Date(x.ts).toLocaleString("fr-FR"))}</td><td data-l="Action">${actionName[x.action]||esc(x.action)}</td><td data-l="Élément">${esc(kindName[x.kind]||x.kind)} — ${esc(x.label)}</td><td data-l="Utilisateur">${esc(x.actor)}</td><td data-l="Détails">${esc(detail)}</td></tr>`;
 }).join("")}</table>`:"<p>Aucune opération trouvée.</p>";
}
function reportView(){
 const s=R.summary,fmt=n=>new Intl.NumberFormat("fr-FR").format(n||0);
 $("#report").innerHTML=`<div class="cards">
  <section><b>Voyages</b><strong>${fmt(s.trips)}</strong></section><section><b>Passagers / billets</b><strong>${fmt(s.passengers)}</strong></section>
  <section><b>Billets valides</b><strong>${fmt(s.validTickets)}</strong></section><section><b>Billets invalides</b><strong>${fmt(s.invalidTickets)}</strong></section>
  <section><b>Recettes billets valides</b><strong>${fmt(s.ticketRevenue)} FCFA</strong></section><section><b>Colis</b><strong>${fmt(s.parcels)}</strong></section>
  <section><b>Frais colis enregistrés</b><strong>${fmt(s.parcelFees)} FCFA</strong></section></div>
  <h3>Rapport par voyage</h3>${R.trips.length?`<table><tr><th>Voyage</th><th>Date</th><th>Bus</th><th>Passagers</th><th>Valides</th><th>Invalides</th><th>Recettes billets valides</th><th>Colis</th></tr>${R.trips.map(t=>`<tr>
   <td data-l="Voyage">${esc(t.depart)} → ${esc(t.dest)}</td><td data-l="Date">${esc(t.date)}</td><td data-l="Bus">${esc(M.data.bus.find(b=>Number(b.id)===Number(t.bus))?.immat||"?")}</td>
   <td data-l="Passagers">${fmt(t.passengers)}</td><td data-l="Valides">${fmt(t.validTickets)}</td><td data-l="Invalides">${fmt(t.invalidTickets)}</td><td data-l="Recettes billets valides">${fmt(t.ticketRevenue)} FCFA</td><td data-l="Colis">${fmt(t.parcels)}</td></tr>`).join("")}</table>`:"<p>Aucun voyage enregistré.</p>"}`;
}
function loadLeaflet(){
 if(window.L)return Promise.resolve();
 return new Promise((resolve,reject)=>{
  let script=document.querySelector("script[data-leaflet]");
  if(script?.dataset.failed){script.remove();script=null}
  if(!document.querySelector("link[data-leaflet]")){
   const css=document.createElement("link");
   css.rel="stylesheet";css.href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css";
   css.integrity="sha256-p4NxAoJBhIIN+hmNHrzRCf9tD/miZyoHS5obTRR9BMY=";css.crossOrigin="anonymous";css.dataset.leaflet="";
   document.head.append(css);
  }
  if(!script){
   script=document.createElement("script");script.src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js";
   script.integrity="sha256-20nQCchB9co0qIjJZRGuk2/Z9VM+kNiyxNV1lvTlZBo=";script.crossOrigin="anonymous";script.dataset.leaflet="";
   script.onload=()=>{script.dataset.loaded="true";resolve()};
   script.onerror=()=>{script.dataset.failed="true";reject(new Error("Impossible de charger la bibliothèque de carte."))};
   document.head.append(script);
  }else if(script.dataset.loaded)resolve();
  else{script.addEventListener("load",resolve,{once:true});script.addEventListener("error",()=>reject(new Error("Impossible de charger la bibliothèque de carte.")),{once:true})}
 });
}
function waNumber(phone){
 const digits=String(phone||"").replace(/\D/g,"");
 return digits?(digits.startsWith("235")?digits:"235"+digits.replace(/^0+/,"")):"";
}
const trackingLinkState=t=>t.shared?"Lien actif":t.hasLink?"Lien expiré":t.status==="Suivi arrêté"?"Lien révoqué":"Aucun lien";
function renderTrackingList(){
 const target=$("#tracking-list");if(!target)return;
 if(!trackingData.length){target.innerHTML="<p>Aucun voyage à suivre.</p>";return}
 target.innerHTML=trackingData.map(t=>{
  const url=trackingLinks[t.id]?location.origin+trackingLinks[t.id]:"";
  const phone=String(t.chauffeurTel||"").replace(/[^\d+]/g,"");
  const number=waNumber(t.chauffeurTel);
  const message=`Bonjour ${t.chauffeur}, merci de nous indiquer l’avancement du voyage ${t.depart} - ${t.dest}.${url?` Voici le lien GPS : ${url}`:""}`;
  const whatsapp=number?`<a class="button-link" target="_blank" rel="noopener" href="https://wa.me/${number}?text=${encodeURIComponent(message)}">WhatsApp</a>`:"";
  return`<section class="track-card"><h3>${esc(t.bus)} · ${esc(t.depart)} → ${esc(t.dest)}</h3>
   <p>${esc(t.date)} à ${esc(t.heure)} · Chauffeur : ${esc(t.chauffeur)}</p>
   <p>Avancement : <b id="tracking-status-${t.id}">${esc(t.status)}</b> · Accès : <span id="tracking-link-state-${t.id}">${trackingLinkState(t)}</span> · Dernière position : <span id="tracking-time-${t.id}">${t.locationAt?esc(new Date(t.locationAt).toLocaleString("fr-FR")):"aucune"}</span></p>
   <p>${phone?`<a class="button-link" href="tel:${encodeURIComponent(phone)}">Appeler</a> `:""}${whatsapp}</p>
   ${url?`<label>Lien GPS à transmettre au chauffeur<input readonly value="${esc(url)}"></label><button data-copy="${esc(url)}">Copier le lien</button>`:""}
   <button data-track-link="${t.id}">${t.hasLink?"Remplacer / renouveler le lien":"Créer un lien sécurisé"}</button>
   ${t.hasLink?` <button data-track-revoke="${t.id}">Révoquer le lien</button>`:""}
  </section>`;
 }).join("");
}
function updateTrackingList(){
 for(const t of trackingData){
  const status=$("#tracking-status-"+t.id),linkState=$("#tracking-link-state-"+t.id),time=$("#tracking-time-"+t.id);
  if(status)status.textContent=t.status;
  if(linkState)linkState.textContent=trackingLinkState(t);
  if(time)time.textContent=t.locationAt?new Date(t.locationAt).toLocaleString("fr-FR"):"aucune";
 }
}
function updateTrackingMap(){
 if(!trackingMap)return;
 const L=window.L,positioned=trackingData.filter(t=>t.latitude!==null&&t.longitude!==null&&Number.isFinite(Number(t.latitude))&&Number.isFinite(Number(t.longitude)));
 const seen=new Set();
 if(!positioned.length)trackingMapCentered=false;
 for(const t of positioned){
  const coords=[Number(t.latitude),Number(t.longitude)],popup=`<b>${esc(t.bus)}</b><br>${esc(t.depart)} → ${esc(t.dest)}<br>${esc(t.status)}`;
  seen.add(t.id);
  if(trackingMarkers.has(t.id))trackingMarkers.get(t.id).setLatLng(coords).setPopupContent(popup);
  else trackingMarkers.set(t.id,L.marker(coords).addTo(trackingMap).bindPopup(popup));
 }
 for(const [id,marker] of trackingMarkers)if(!seen.has(id)){trackingMap.removeLayer(marker);trackingMarkers.delete(id)}
 if(!trackingMapCentered&&positioned.length){
  const bounds=L.latLngBounds(positioned.map(t=>[Number(t.latitude),Number(t.longitude)]));
  if(positioned.length===1)trackingMap.setView(bounds.getCenter(),12);else trackingMap.fitBounds(bounds,{padding:[24,24],maxZoom:10});
  trackingMapCentered=true;
 }
}
async function refreshTracking(){
 try{
  trackingData=(await api("tracking")).trips;
  updateTrackingList();updateTrackingMap();
  const error=$("#tracking-error");if(error)error.textContent="";
 }catch(x){const error=$("#tracking-error");if(error)error.textContent=x.message}
}
async function loadTracking(){
 try{
  trackingData=(await api("tracking")).trips;renderTrackingList();
  try{
   await loadLeaflet();
   const L=window.L;trackingMap=L.map("map").setView([15,18.7],5);
   L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png",{
    maxZoom:19,attribution:'&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
    referrerPolicy:"strict-origin-when-cross-origin"
   }).addTo(trackingMap);
   trackingMap.whenReady(()=>{trackingMap.invalidateSize();updateTrackingMap()});
   updateTrackingMap();
  }catch(x){$("#tracking-error").textContent=x.message}
  if(trackingTimer)clearInterval(trackingTimer);
  trackingTimer=setInterval(refreshTracking,5000);
 }catch(x){const error=$("#tracking-error");if(error)error.textContent=x.message}
}
async function driverApi(path,method="GET",body){
 const r=await fetch("/api/driver/"+path,{method,headers:{"Authorization":"Bearer "+driverToken,"Content-Type":"application/json"},body:body&&JSON.stringify(body)});
 const j=await r.json();if(!r.ok){const error=new Error(j.error||"Erreur de suivi GPS.");error.status=r.status;throw error}return j;
}
function showDriverMessage(message,isError=false){
 const el=$("#driver-message");if(el){el.textContent=message;el.className=isError?"err":"notice"}
}
function renderDriverStatuses(){
 const target=$("#driver-statuses");if(!target)return;
 target.innerHTML=["En attente","En route","Arrêt","En retard","Arrivé"].map(s=>`<button data-driver-status="${esc(s)}" class="${driverStatus===s?"on":""}">${esc(s)}</button>`).join(" ");
}
function renderDriver(info){
 driverStatus=info.status;
 $("#nav").innerHTML="";$("#who").textContent="";
 $("#app").innerHTML=`<h2>Suivi du voyage</h2><section class="driver-trip"><h3>${esc(info.trip.depart)} → ${esc(info.trip.dest)}</h3>
  <p>${esc(info.trip.date)} à ${esc(info.trip.heure)} · Bus ${esc(info.trip.bus)}</p><p>Chauffeur : ${esc(info.trip.chauffeur)}</p>
  <p>État actuel : <b id="driver-current-status">${esc(info.status)}</b></p><div id="driver-statuses" class="status-buttons"></div>
  <p id="driver-message" class="notice">Choisissez votre état et activez le GPS pendant le trajet.</p>
  <button id="driver-start" class="go" data-driver-start ${driverStatus==="Arrivé"?"disabled":""}>Démarrer le partage GPS</button> <button id="driver-stop" data-driver-stop disabled>Arrêter le partage GPS</button>
  <p>Le lien expire le ${esc(new Date(info.expiresAt).toLocaleString("fr-FR"))}. Vous pouvez arrêter le GPS à tout moment.</p></section>`;
 renderDriverStatuses();
}
async function openDriverPage(){
 $("#nav").innerHTML="";$("#who").textContent="";
 const fromLink=location.hash.slice(1),token=fromLink||sessionStorage.getItem("horizon-driver-token")||"";
 if(!/^[a-f0-9]{64}$/.test(token)){ $("#app").innerHTML="<h2>Accès chauffeur</h2><p class=\"err\">Ouvrez le lien de suivi fourni par votre agence.</p>";return}
 driverToken=token;sessionStorage.setItem("horizon-driver-token",token);
 if(fromLink)history.replaceState(null,"",location.pathname);
 $("#app").innerHTML="<h2>Suivi du voyage</h2><p>Vérification du lien…</p>";
 try{renderDriver(await driverApi("trip"))}catch(x){sessionStorage.removeItem("horizon-driver-token");$("#app").innerHTML=`<h2>Accès chauffeur</h2><p class="err">${esc(x.message)}</p>`}
}
function stopDriverGps(){
 if(driverWatchId!==null){navigator.geolocation.clearWatch(driverWatchId);driverWatchId=null}
 const start=$("#driver-start"),stop=$("#driver-stop");
 if(start)start.disabled=driverStatus==="Arrivé";
 if(stop)stop.disabled=true;
}
function startDriverGps(){
 if(!window.isSecureContext){showDriverMessage("Le partage GPS exige une adresse HTTPS (ou localhost).",true);return}
 if(!navigator.geolocation){showDriverMessage("Ce navigateur ne prend pas en charge la géolocalisation.",true);return}
 if(driverWatchId!==null)return;
 if(driverStatus==="Arrivé"){showDriverMessage("Le voyage est marqué arrivé ; le suivi GPS est terminé.",true);return}
 try{
  driverWatchId=navigator.geolocation.watchPosition(async position=>{
   if(gpsSending||Date.now()-lastGpsSentAt<10000)return;
   gpsSending=true;
   try{
    await driverApi("location","POST",{latitude:position.coords.latitude,longitude:position.coords.longitude,accuracy:position.coords.accuracy});
    lastGpsSentAt=Date.now();showDriverMessage("Position partagée à "+new Date().toLocaleTimeString("fr-FR")+".");
   }catch(x){showDriverMessage(x.message,true);if(x.status===401||x.status===409)stopDriverGps()}
   finally{gpsSending=false}
  },error=>{
   const message={1:"Autorisation GPS refusée. Autorisez la localisation dans les réglages du navigateur.",2:"Position GPS indisponible.",3:"Délai d’obtention GPS dépassé."};
   showDriverMessage(message[error.code]||"Erreur de géolocalisation.",true);stopDriverGps();
  },{enableHighAccuracy:true,maximumAge:5000,timeout:20000});
  $("#driver-start").disabled=true;$("#driver-stop").disabled=false;
  showDriverMessage("Recherche de la position GPS…");
 }catch(x){driverWatchId=null;showDriverMessage("Impossible de démarrer le GPS : "+x.message,true)}
}
async function setDriverStatus(status){
 try{
  const result=await driverApi("status","POST",{status});driverStatus=result.status;
  const current=$("#driver-current-status");if(current)current.textContent=driverStatus;
  const start=$("#driver-start");if(start)start.disabled=driverStatus==="Arrivé"||driverWatchId!==null;
  renderDriverStatuses();showDriverMessage("État mis à jour : "+driverStatus+".");
  if(driverStatus==="Arrivé")stopDriverGps();
 }catch(x){showDriverMessage(x.message,true)}
}
function printTicket(r){
 if(!r?.valid)throw new Error("Billet invalide : "+(r?.reason||"enregistrement introuvable."));
 const trip=M.data.voyages.find(x=>Number(x.id)===Number(r.voyage));
 const bus=trip&&M.data.bus.find(x=>Number(x.id)===Number(trip.bus));
 const driver=trip&&M.data.chauffeurs.find(x=>Number(x.id)===Number(trip.chauffeur));
 if(!trip||!bus)throw new Error("Impossible de préparer le billet : voyage ou bus introuvable.");
 const d=$("#ticket"),money=new Intl.NumberFormat("fr-FR").format(Number(r.prix));
 d.innerHTML=`<article class="ticket-paper">
  <div class="ticket-head"><b>Horizon Transport</b><span>Billet de voyage</span></div>
  <p class="ticket-code">${esc(r.ticketCode)}</p>
  <p class="ticket-valid">Billet valide</p>
  <div class="ticket-grid">
   <section><small>Passager</small><b>${esc(r.nom)}</b></section><section><small>Téléphone</small><b>${esc(r.tel)}</b></section>
   <section><small>Départ</small><b>${esc(trip.depart)}</b></section><section><small>Destination</small><b>${esc(trip.dest)}</b></section>
   <section><small>Date et heure</small><b>${esc(trip.date)} à ${esc(trip.heure)}</b></section><section><small>Siège</small><b>${esc(r.siege)}</b></section>
   <section><small>Descente</small><b>${esc(r.descente)}</b></section><section><small>Bus</small><b>${esc(bus.immat)}</b></section>
   ${driver?`<section><small>Chauffeur</small><b>${esc(driver.nom)}</b></section>`:""}
  </div>
  <p class="ticket-price">Prix du billet : <b>${money} FCFA</b></p>
  <p class="ticket-note">Présentez ce billet à l’embarquement et conservez-le pendant le voyage.</p>
 </article><div class="ticket-actions"><button type="button" data-ticket-close>Fermer</button> <button type="button" class="go" data-ticket-print>Imprimer le billet</button></div>`;
 document.body.classList.add("ticket-print");d.showModal();
}
function table(){
 const [,all,perm]=M.schema[page],F=all.filter(f=>f[2]!=="password"),colis=page==="colis";
 const tickets=page==="billets",rows=M.data[page].filter(r=>(!tickets||ticketFilter==="all"||(ticketFilter==="valid")===r.valid)&&((colis?"C-"+r.id+" ":"")+F.map(f=>show(r,f)).join(" ")+(tickets?` B-${r.id} ${r.reason} ${r.createdBy}`:"")).toLowerCase().includes(q.toLowerCase()));
 $("#tab").innerHTML=rows.length?`<table><tr>${colis||tickets?"<th>Code</th>":""}${F.map(f=>`<th>${f[1]}</th>`).join("")}${tickets?"<th>Validité</th><th>Enregistré par</th>":""}<th></th></tr>${rows.map(r=>`<tr>${colis?`<td data-l="Code"><b>C-${r.id}</b></td>`:tickets?`<td data-l="Code"><b>${esc(r.ticketCode)}</b></td>`:""}${F.map(f=>`<td data-l="${f[1]}">${esc(show(r,f))}</td>`).join("")}${tickets?`<td data-l="Validité" title="${esc(r.reason)}">${r.valid?"Valide":"Invalide — "+esc(r.reason)}</td><td data-l="Enregistré par">${esc(r.createdBy)}</td>`:""}<td>${tickets&&r.valid?`<button data-ticket="${r.id}">Imprimer le billet</button> `:""}${perm.update?`<button data-edit="${r.id}">Modifier</button> `:""}${perm.delete?`<button data-del="${r.id}">Supprimer</button>`:""}</td></tr>`).join("")}</table>`:"<p>Aucun élément.</p>";
}
function edit(r){
 const d=$("#dlg");
 d.innerHTML=`<form><h2>${r?"Modifier":"Ajouter"}</h2>${M.schema[page][1].map(([k,l,t,o])=>{const v=r?.[k]??"";const opts=t==="ref"?M.data[o].map(x=>[x.id,label(o,x.id)]):t==="sel"?o.map(x=>[x,x]):null;
 return `<label>${l}${opts?`<select name="${k}" required><option value="">Choisir</option>${opts.map(([a,b])=>`<option value="${esc(a)}" ${a==v?"selected":""}>${esc(b)}</option>`).join("")}</select>`:`<input name="${k}" type="${t}" value="${esc(v)}" ${k==="arrets"||(k==="password"&&r)?"":"required"}>`}</label>`}).join("")}<p class="err"></p><button type="button" data-close>Fermer</button> <button class="go">Enregistrer</button></form>`;
 d.querySelector("form").onsubmit=async e=>{e.preventDefault();try{const saved=await api(page+(r?"/"+r.id:""),r?"PUT":"POST",Object.fromEntries(new FormData(e.target)));d.close();await load();if(page==="billets"&&!r)printTicket(M.data.billets.find(x=>x.id===saved.id))}catch(x){const p=d.querySelector(".err");if(p)p.textContent=x.message}};
 d.showModal();
}
document.onclick=async e=>{
 const b=e.target.closest("button");if(!b)return;const d=b.dataset;
 if(location.pathname==="/chauffeur"){
  if("driverStart" in d)startDriverGps();
  if("driverStop" in d)stopDriverGps();
  if(d.driverStatus)setDriverStatus(d.driverStatus);
  return;
 }
 if(!M)return;
 try{
  if(d.page){page=d.page;q="";ticketFilter="all";await load()}
  if(d.trackLink){
   const result=await api("tracking/"+d.trackLink+"/link","POST",{});
   trackingLinks[d.trackLink]=result.path;await refreshTracking();renderTrackingList();
  }
  if(d.trackRevoke&&confirm("Révoquer le lien et arrêter le partage de position ?")){
   await api("tracking/"+d.trackRevoke+"/revoke","POST",{});delete trackingLinks[d.trackRevoke];await refreshTracking();renderTrackingList();
  }
  if(d.copy){
   try{await navigator.clipboard.writeText(d.copy);alert("Lien copié. Envoyez-le au chauffeur par WhatsApp.")}
   catch(x){alert("Copie impossible. Sélectionnez et copiez le lien affiché.")}
  }
  if("print" in d){document.body.classList.remove("ticket-print");window.print()}
  if(d.ticket)printTicket(M.data.billets.find(x=>x.id==d.ticket));
  if("ticketPrint" in d){document.body.classList.add("ticket-print");window.print()}
  if("ticketClose" in d)$("#ticket").close();
  if("out" in d){await api("logout","POST",{});trackingLinks={};login()}
  if("new" in d)edit();
  if(d.edit)edit(M.data[page].find(x=>x.id==d.edit));
  if("close" in d)$("#dlg").close();
  if(d.del&&confirm("Supprimer définitivement ?")){await api(page+"/"+d.del,"DELETE",{});await load()}
 }catch(x){alert(x.message)}
};
if(location.pathname==="/chauffeur"){
 window.addEventListener("pagehide",stopDriverGps);
 openDriverPage();
}else load().catch(()=>login());
