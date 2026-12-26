"use strict";
const http=require("node:http"),fs=require("node:fs"),crypto=require("node:crypto"),{DatabaseSync}=require("node:sqlite");
const db=new DatabaseSync(process.env.DB||"agence.db");
db.exec(`CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY,login TEXT UNIQUE,nom TEXT,role TEXT,hash TEXT,actif TEXT);
CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY,uid INTEGER,exp INTEGER);
CREATE TABLE IF NOT EXISTS data(id INTEGER PRIMARY KEY AUTOINCREMENT,kind TEXT,json TEXT);
CREATE TABLE IF NOT EXISTS audit(ts TEXT,uid INTEGER,action TEXT,kind TEXT,rid INTEGER);
CREATE TABLE IF NOT EXISTS bus_tracking(trip_id INTEGER PRIMARY KEY,token_hash TEXT,expires_at INTEGER,status TEXT NOT NULL DEFAULT 'En attente',latitude REAL,longitude REAL,accuracy REAL,location_at INTEGER,status_at INTEGER)`);
const auditColumns=new Set(db.prepare("PRAGMA table_info(audit)").all().map(c=>c.name));
if(!auditColumns.has("detail"))db.exec("ALTER TABLE audit ADD COLUMN detail TEXT");
if(!auditColumns.has("actor_name"))db.exec("ALTER TABLE audit ADD COLUMN actor_name TEXT");

const V="N’Djamena,Moundou,Sarh,Abéché,Kélo,Doba,Koumra,Bongor,Pala,Mongo,Am-Timan,Ati,Biltine,Mao,Bol,Massakory,Moussoro,Guélendeng,Faya-Largeau".split(",");
const ROLES=["admin","gestionnaire","agent"];
const TRACKING_STATUSES=["En attente","En route","Arrêt","En retard","Arrivé"];
const S={
voyages:["Voyages",[["depart","Départ","sel",V],["dest","Destination","sel",V],["arrets","Points d’arrêt","text"],["date","Date","date"],["heure","Heure","time"],["bus","Bus","ref","bus"],["chauffeur","Chauffeur","ref","chauffeurs"]]],
billets:["Passagers",[["voyage","Voyage","ref","voyages"],["nom","Passager","text"],["tel","Téléphone","tel"],["siege","Siège","number"],["descente","Descend à","sel",V],["prix","Prix (FCFA)","number"]]],
colis:["Colis",[["voyage","Voyage","ref","voyages"],["en","Expéditeur","text"],["et","Tél. expéditeur","tel"],["rn","Destinataire","text"],["rt","Tél. destinataire","tel"],["desc","Description","text"],["poids","Poids (kg)","number"],["prix","Frais (FCFA)","number"],["paie","Paiement","sel",["Payé au départ","À payer à l’arrivée"]],["statut","Statut","sel",["Enregistré","En route","Arrivé","Retiré"]]]],
bus:["Bus",[["immat","Immatriculation","text"],["marque","Marque","text"],["places","Places","number"]]],
chauffeurs:["Chauffeurs",[["nom","Nom","text"],["tel","Téléphone","tel"]]],
users:["Utilisateurs",[["login","Identifiant","text"],["nom","Nom complet","text"],["role","Rôle","sel",ROLES],["actif","Actif","sel",["oui","non"]],["password","Mot de passe (10 caractères min.)","password"]]]};

// Droits : appliqués côté serveur
function can(role,action,kind){
 if(role==="admin")return true;
 if(kind==="users")return false;
 if(role==="gestionnaire")return true;
 return action==="read"||(action!=="delete"&&(kind==="billets"||kind==="colis"));
}
const sha=t=>crypto.createHash("sha256").update(t).digest("hex");
const hashPw=(p,salt=crypto.randomBytes(16).toString("hex"))=>salt+":"+crypto.scryptSync(p,salt,64).toString("hex");
const checkPw=(p,h)=>crypto.timingSafeEqual(Buffer.from(hashPw(p,h.split(":")[0])),Buffer.from(h));
const DUMMY=hashPw("inexistant");

if(!db.prepare("SELECT 1 FROM users").get()){
 const p=process.env.ADMIN_PASSWORD||"";
 if(p.length<10){console.error("Définissez ADMIN_PASSWORD (10 caractères minimum) au premier démarrage.");process.exit(1)}
 db.prepare("INSERT INTO users(login,nom,role,hash,actif) VALUES('admin','Administrateur','admin',?,'oui')").run(hashPw(p));
}
class Err extends Error{constructor(code,msg){super(msg);this.code=code}}
const list=k=>k==="users"?db.prepare("SELECT id,login,nom,role,actif FROM users").all():db.prepare(`SELECT d.id,d.json,
 (SELECT COALESCE(a.actor_name,u.nom) FROM audit a LEFT JOIN users u ON u.id=a.uid WHERE a.kind=d.kind AND a.rid=d.id AND a.action='create' ORDER BY a.rowid LIMIT 1) createdBy,
 (SELECT a.ts FROM audit a WHERE a.kind=d.kind AND a.rid=d.id AND a.action='create' ORDER BY a.rowid LIMIT 1) createdAt
 FROM data d WHERE d.kind=? ORDER BY d.id DESC`).all(k).map(r=>({...JSON.parse(r.json),id:r.id,createdBy:r.createdBy||"Inconnu (ancien enregistrement)",createdAt:r.createdAt||null}));
const find=(k,id)=>list(k).find(x=>x.id===Number(id));
function record(kind,id){
 if(kind==="users")return db.prepare("SELECT id,login,nom,role,actif FROM users WHERE id=?").get(id)||null;
 const r=db.prepare("SELECT id,json FROM data WHERE id=? AND kind=?").get(id,kind);
 return r?{...JSON.parse(r.json),id:Number(r.id)}:null;
}
function driverAccess(req){
 const token=/^Bearer ([a-f0-9]{64})$/.exec(req.headers.authorization||"")?.[1];
 const access=token&&db.prepare("SELECT * FROM bus_tracking WHERE token_hash=? AND expires_at>?").get(sha(token),Date.now());
 if(!access)throw new Err(401,"Lien chauffeur invalide, révoqué ou expiré.");
 return access;
}
function trackingTrips(){
 clearExpiredTracking();
 const buses=list("bus"),drivers=list("chauffeurs"),now=Date.now();
 return list("voyages").map(trip=>{
  const state=db.prepare("SELECT token_hash,expires_at,status,latitude,longitude,accuracy,location_at,status_at FROM bus_tracking WHERE trip_id=?").get(trip.id);
  const bus=buses.find(x=>Number(x.id)===Number(trip.bus)),driver=drivers.find(x=>Number(x.id)===Number(trip.chauffeur));
  return{id:trip.id,depart:trip.depart,dest:trip.dest,date:trip.date,heure:trip.heure,bus:bus?.immat||"Bus inconnu",
   chauffeur:driver?.nom||"Chauffeur inconnu",chauffeurTel:driver?.tel||"",status:state?.status||"Non partagé",
   hasLink:Boolean(state?.token_hash),shared:Boolean(state?.token_hash&&state.expires_at>now),expiresAt:state?.expires_at||null,
   latitude:state?.latitude??null,longitude:state?.longitude??null,accuracy:state?.accuracy??null,
   locationAt:state?.location_at||null,statusAt:state?.status_at||null};
 });
}
function ticketValidity(ticket,tickets,buses,trips){
 const trip=trips.find(x=>Number(x.id)===Number(ticket.voyage));
 if(!trip)return{valid:false,reason:"Voyage introuvable"};
 const bus=buses.find(x=>Number(x.id)===Number(trip.bus));
 if(!bus)return{valid:false,reason:"Bus introuvable"};
 const seat=Number(ticket.siege),places=Number(bus.places);
 if(!Number.isInteger(seat)||seat<1||!Number.isInteger(places)||seat>places)return{valid:false,reason:"Numéro de siège hors capacité du bus"};
 if(tickets.some(x=>x.id!==ticket.id&&Number(x.voyage)===Number(ticket.voyage)&&Number(x.siege)===seat))return{valid:false,reason:"Siège déjà réservé pour ce voyage"};
 return{valid:true,reason:"Billet valide"};
}
function auditLabel(kind,id,detail){
 if(!detail)return `${kind} #${id}`;
 if(kind==="billets")return `B-${id} · ${detail.nom}`;
 if(kind==="colis")return `C-${id} · ${detail.rn}`;
 if(kind==="voyages")return `${detail.depart} → ${detail.dest}`;
 if(kind==="bus")return detail.immat;
 if(kind==="chauffeurs"||kind==="users")return detail.nom||detail.login;
 return `${kind} #${id}`;
}

function clean(kind,body,id){
 const o={};
 for(const [k,label,type,opt] of S[kind][1]){
  const v=String(body[k]??"").trim();
  if(k==="password"){if((!id||v)&&v.length<10)throw new Err(400,"Mot de passe : 10 caractères minimum.");o[k]=v;continue}
  if(!v&&k!=="arrets")throw new Err(400,"Champ obligatoire : "+label);
  if(v.length>200||(type==="number"&&!(Number(v)>=0))||(type==="sel"&&!opt.includes(v))||(type==="ref"&&!find(opt,v)))throw new Err(400,"Valeur invalide : "+label);
  o[k]=v;
 }
 const others=list(kind).filter(x=>x.id!==id);
 if(kind==="billets"){
  const bus=find("bus",find("voyages",o.voyage).bus),s=Number(o.siege);
  if(!Number.isInteger(s)||s<1||s>Number(bus.places))throw new Err(400,"Ce bus a "+bus.places+" places.");
  if(others.some(x=>x.voyage===o.voyage&&Number(x.siege)===s))throw new Err(409,"Siège déjà réservé.");
 }
 if(kind==="bus"&&others.some(x=>x.immat.toLowerCase()===o.immat.toLowerCase()))throw new Err(409,"Immatriculation déjà enregistrée.");
 if(kind==="users"&&others.some(x=>x.login===o.login))throw new Err(409,"Identifiant déjà utilisé.");
 return o;
}
function write(user,kind,id,body){
 if(id&&!find(kind,id))throw new Err(404,"Introuvable.");
 const o=clean(kind,body,id);
 if(kind==="users"){
  if(id===user.id&&(o.role!=="admin"||o.actif!=="oui"))throw new Err(400,"Vous ne pouvez pas retirer vos propres droits.");
  if(!id)return db.prepare("INSERT INTO users(login,nom,role,actif,hash) VALUES(?,?,?,?,?)").run(o.login,o.nom,o.role,o.actif,hashPw(o.password)).lastInsertRowid;
  db.prepare("UPDATE users SET login=?,nom=?,role=?,actif=? WHERE id=?").run(o.login,o.nom,o.role,o.actif,id);
  if(o.password)db.prepare("UPDATE users SET hash=? WHERE id=?").run(hashPw(o.password),id);
  if(o.password||o.actif==="non")db.prepare("DELETE FROM sessions WHERE uid=?").run(id);
  return id;
 }
 if(!id)return db.prepare("INSERT INTO data(kind,json) VALUES(?,?)").run(kind,JSON.stringify(o)).lastInsertRowid;
 db.prepare("UPDATE data SET json=? WHERE id=?").run(JSON.stringify(o),id);
 if(kind==="voyages")db.prepare("UPDATE bus_tracking SET token_hash=NULL,expires_at=0,status='Suivi arrêté',latitude=NULL,longitude=NULL,accuracy=NULL,location_at=NULL,status_at=? WHERE trip_id=?").run(Date.now(),id);
 return id;
}
const FILES={"/":["index.html","text/html"],"/chauffeur":["index.html","text/html"],"/app.js":["app.js","text/javascript"],"/manifest.json":["manifest.json","application/manifest+json"],"/icon.svg":["icon.svg","image/svg+xml"]};
const fails=new Map();
const clearExpiredTracking=()=>db.prepare("UPDATE bus_tracking SET latitude=NULL,longitude=NULL,accuracy=NULL,location_at=NULL WHERE expires_at<=? AND latitude IS NOT NULL").run(Date.now());
clearExpiredTracking();
setInterval(clearExpiredTracking,60*60*1000).unref();
async function readBody(req){
 if(!String(req.headers["content-type"]).startsWith("application/json"))throw new Err(415,"JSON requis.");
 let s="";for await(const c of req){s+=c;if(s.length>10000)throw new Err(413,"Requête trop grande.")}
 try{return JSON.parse(s)||{}}catch{throw new Err(400,"JSON invalide.")}
}
http.createServer(async(req,res)=>{
 res.setHeader("Content-Security-Policy","default-src 'self'; script-src 'self' https://unpkg.com; style-src 'self' 'unsafe-inline' https://unpkg.com; img-src 'self' data: https://unpkg.com https://*.tile.openstreetmap.org; frame-ancestors 'none'");
 res.setHeader("X-Content-Type-Options","nosniff");res.setHeader("Referrer-Policy","no-referrer");res.setHeader("Cache-Control","no-store");
 res.setHeader("Permissions-Policy","geolocation=(self)");
 const send=(code,obj)=>{res.writeHead(code,{"Content-Type":"application/json; charset=utf-8"});res.end(JSON.stringify(obj))};
 const cookie=(v,age)=>res.setHeader("Set-Cookie",`sid=${v}; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=${age}`);
 try{
  const path=req.url.split("?")[0];
  if(FILES[path]){const [f,t]=FILES[path];res.writeHead(200,{"Content-Type":t+"; charset=utf-8"});return res.end(fs.readFileSync(__dirname+"/public/"+f))}
  const [,api,kind,rawId,subaction]=path.split("/");if(api!=="api")throw new Err(404,"Introuvable.");
  if(kind==="login"&&req.method==="POST"){
   const b=await readBody(req),login=String(b.login),f=fails.get(login)||{n:0,t:0};
   if(f.n>=5&&Date.now()-f.t<9e5)throw new Err(429,"Trop d’essais. Réessayez dans 15 minutes.");
   const u=db.prepare("SELECT * FROM users WHERE login=?").get(login);
   const ok=checkPw(String(b.password),u?u.hash:DUMMY);
   if(!ok||!u||u.actif!=="oui"){fails.set(login,{n:f.n+1,t:Date.now()});throw new Err(401,"Identifiants incorrects.")}
   fails.delete(login);const token=crypto.randomBytes(32).toString("hex");
   db.prepare("INSERT INTO sessions VALUES(?,?,?)").run(sha(token),u.id,Date.now()+288e5);cookie(token,28800);return send(200,{});
  }
  if(kind==="driver"){
   const access=driverAccess(req),trip=record("voyages",access.trip_id);
   if(!trip)throw new Err(404,"Voyage introuvable.");
   if(req.method==="GET"&&rawId==="trip")return send(200,{trip:{
    depart:trip.depart,dest:trip.dest,date:trip.date,heure:trip.heure,
    bus:find("bus",trip.bus)?.immat||"Bus inconnu",chauffeur:find("chauffeurs",trip.chauffeur)?.nom||"Chauffeur inconnu"
   },status:access.status,expiresAt:access.expires_at});
   if(req.method==="POST"&&rawId==="location"){
    if(access.status==="Arrivé")throw new Err(409,"Le voyage est marqué arrivé ; le partage GPS est arrêté.");
    const b=await readBody(req),latitude=Number(b.latitude),longitude=Number(b.longitude),accuracy=Number(b.accuracy);
    if(!Number.isFinite(latitude)||latitude < -90||latitude > 90||!Number.isFinite(longitude)||longitude < -180||longitude > 180||!Number.isFinite(accuracy)||accuracy<0||accuracy>100000)throw new Err(400,"Coordonnées GPS invalides.");
    const now=Date.now();
    const updated=db.prepare("UPDATE bus_tracking SET latitude=?,longitude=?,accuracy=?,location_at=? WHERE trip_id=? AND token_hash=? AND expires_at>? AND status<>'Arrivé'").run(latitude,longitude,accuracy,now,access.trip_id,access.token_hash,now);
    if(!updated.changes)throw new Err(401,"Lien chauffeur invalide, révoqué ou expiré.");
    return send(200,{updatedAt:now});
   }
   if(req.method==="POST"&&rawId==="status"){
    const b=await readBody(req),status=String(b.status||"");
    if(!TRACKING_STATUSES.includes(status))throw new Err(400,"État d’avancement invalide.");
    const now=Date.now();
    const updated=db.prepare("UPDATE bus_tracking SET status=?,status_at=? WHERE trip_id=? AND token_hash=? AND expires_at>?").run(status,now,access.trip_id,access.token_hash,now);
    if(!updated.changes)throw new Err(401,"Lien chauffeur invalide, révoqué ou expiré.");
    return send(200,{status,updatedAt:now});
   }
   throw new Err(404,"Introuvable.");
  }
  const token=/(?:^|; )sid=([a-f0-9]{64})/.exec(req.headers.cookie||"")?.[1];
  const user=token&&db.prepare("SELECT u.* FROM sessions s JOIN users u ON u.id=s.uid WHERE s.token=? AND s.exp>? AND u.actif='oui'").get(sha(token),Date.now());
  if(!user)throw new Err(401,"Veuillez vous connecter.");
  if(kind==="logout"&&req.method==="POST"){await readBody(req);db.prepare("DELETE FROM sessions WHERE token=?").run(sha(token));cookie("",0);return send(200,{})}
  if(kind==="me"){
   const schema={},data={};
   for(const k in S)if(can(user.role,"read",k)){schema[k]=[...S[k],{create:can(user.role,"create",k),update:can(user.role,"update",k),delete:k!=="users"&&can(user.role,"delete",k)}];data[k]=list(k)}
   if(data.billets)data.billets=data.billets.map(t=>({ ...t,ticketCode:`B-${t.id}`,...ticketValidity(t,data.billets,data.bus,data.voyages)}));
   return send(200,{nom:user.nom,role:user.role,schema,data});
  }
  if(kind==="tracking"){
   if(!["admin","gestionnaire"].includes(user.role))throw new Err(403,"Suivi réservé aux gestionnaires et administrateurs.");
   if(req.method==="GET"&&!rawId)return send(200,{trips:trackingTrips()});
   if(req.method==="POST"&&rawId&&subaction==="link"){
    const trip=record("voyages",rawId);
    if(!trip)throw new Err(404,"Voyage introuvable.");
    const linkToken=crypto.randomBytes(32).toString("hex"),now=Date.now(),expiresAt=now+72*60*60*1000;
    db.prepare(`INSERT INTO bus_tracking(trip_id,token_hash,expires_at,status,latitude,longitude,accuracy,location_at,status_at)
     VALUES(?,?,?,'En attente',NULL,NULL,NULL,NULL,?)
     ON CONFLICT(trip_id) DO UPDATE SET token_hash=excluded.token_hash,expires_at=excluded.expires_at,status='En attente',latitude=NULL,longitude=NULL,accuracy=NULL,location_at=NULL,status_at=excluded.status_at`).run(Number(rawId),sha(linkToken),expiresAt,now);
    return send(200,{path:"/chauffeur#"+linkToken,expiresAt});
   }
   if(req.method==="POST"&&rawId&&subaction==="revoke"){
    const result=db.prepare("UPDATE bus_tracking SET token_hash=NULL,expires_at=0,status='Suivi arrêté',latitude=NULL,longitude=NULL,accuracy=NULL,location_at=NULL,status_at=? WHERE trip_id=?").run(Date.now(),Number(rawId));
    if(!result.changes)throw new Err(404,"Aucun lien de suivi pour ce voyage.");
    return send(200,{});
   }
   throw new Err(404,"Introuvable.");
  }
  if(kind==="history"){
   if(req.method!=="GET")throw new Err(405,"Méthode refusée.");
   if(!["admin","gestionnaire"].includes(user.role))throw new Err(403,"Historique réservé aux gestionnaires et administrateurs.");
   const items=db.prepare(`SELECT a.ts,a.action,a.kind,a.rid,a.detail,COALESCE(a.actor_name,u.nom,'Compte inconnu') actor
    FROM audit a LEFT JOIN users u ON u.id=a.uid ORDER BY a.rowid DESC LIMIT 500`).all().map(r=>{
     const stored=r.detail?JSON.parse(r.detail):null;
     const detail=stored&&Object.hasOwn(stored,"before")&&Object.hasOwn(stored,"after")?stored:stored?{before:null,after:stored}:null;
     return{ts:r.ts,action:r.action,kind:r.kind,rid:r.rid,actor:r.actor,label:auditLabel(r.kind,r.rid,detail?.after||detail?.before),detail};
    });
   return send(200,{items});
  }
  if(kind==="report"){
   if(req.method!=="GET")throw new Err(405,"Méthode refusée.");
   const tickets=list("billets"),buses=list("bus"),trips=list("voyages"),parcels=list("colis");
   const ticketChecks=tickets.map(t=>({...t,...ticketValidity(t,tickets,buses,trips)}));
   const tripsReport=trips.map(t=>{
    const tripTickets=ticketChecks.filter(x=>Number(x.voyage)===Number(t.id));
    const tripParcels=parcels.filter(x=>Number(x.voyage)===Number(t.id));
    return{...t,passengers:tripTickets.length,validTickets:tripTickets.filter(x=>x.valid).length,
     invalidTickets:tripTickets.filter(x=>!x.valid).length,
     ticketRevenue:tripTickets.filter(x=>x.valid).reduce((sum,x)=>sum+Number(x.prix),0),parcels:tripParcels.length};
   });
   return send(200,{summary:{
    trips:trips.length,passengers:tickets.length,validTickets:ticketChecks.filter(x=>x.valid).length,
    invalidTickets:ticketChecks.filter(x=>!x.valid).length,
    ticketRevenue:ticketChecks.filter(x=>x.valid).reduce((sum,x)=>sum+Number(x.prix),0),
    parcels:parcels.length,parcelFees:parcels.reduce((sum,x)=>sum+Number(x.prix),0)
   },trips:tripsReport});
  }
  if(!Object.hasOwn(S,kind))throw new Err(404,"Introuvable.");
  const id=rawId?Number(rawId):0,action={POST:"create",PUT:"update",DELETE:"delete"}[req.method];
  if(!action||(action==="create")===Boolean(id))throw new Err(405,"Méthode refusée.");
  if(!can(user.role,action,kind))throw new Err(403,"Action non autorisée pour votre rôle.");
  const body=await readBody(req);let rid=id,before=action==="create"?null:record(kind,id),after=null;
  if(action==="delete"){
   if(kind==="users")throw new Err(400,"Désactivez le compte au lieu de le supprimer.");
   const used=Object.keys(S).some(k=>S[k][1].some(f=>f[3]===kind&&list(k).some(r=>Number(r[f[0]])===id)));
   if(used)throw new Err(409,"Élément utilisé ailleurs : suppression impossible.");
   db.prepare("DELETE FROM data WHERE id=? AND kind=?").run(id,kind);
   if(kind==="voyages")db.prepare("DELETE FROM bus_tracking WHERE trip_id=?").run(id);
  }else{rid=write(user,kind,id,body);after=record(kind,rid)}
  const detail={before,after:action==="delete"?null:after};
  db.prepare("INSERT INTO audit(ts,uid,action,kind,rid,detail,actor_name) VALUES(?,?,?,?,?,?,?)").run(new Date().toISOString(),user.id,action,kind,rid,JSON.stringify(detail),user.nom);
  send(200,{id:rid});
 }catch(e){if(!(e instanceof Err))console.error(e);send(e instanceof Err?e.code:500,{error:e instanceof Err?e.message:"Erreur du serveur."})}
}).listen(process.env.PORT||3000,"127.0.0.1",()=>console.log("http://localhost:"+(process.env.PORT||3000)));
