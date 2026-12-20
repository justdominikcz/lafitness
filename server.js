"use strict";
const express=require("express");
const path=require("path");
const crypto=require("crypto");
const {promisify}=require("util");
const {Pool}=require("pg");
const scrypt=promisify(crypto.scrypt);
const app=express();
const discordBot=require("./bot");
const databaseConfigured=Boolean(process.env.DATABASE_URL);const pool=databaseConfigured?new Pool({connectionString:process.env.DATABASE_URL,ssl:process.env.DATABASE_URL?.includes("render.com")?{rejectUnauthorized:false}:undefined}):null;
const PORT=process.env.PORT||3000;
const SESSION_DAYS=7;
app.disable("x-powered-by");
app.set("trust proxy",1);
app.use((req,res,next)=>{
 const forwardedProto=String(req.headers["x-forwarded-proto"]||"").split(",")[0].trim();
 if(forwardedProto&&forwardedProto!=="https")return res.redirect(301,"https://"+req.get("host")+req.originalUrl);
 if(req.secure)res.setHeader("Strict-Transport-Security","max-age=31536000; includeSubDomains");
 next();
});
app.use(express.urlencoded({extended:false,limit:"2200kb"}));
app.use(express.json({limit:"2200kb"}));
app.use((req,res,next)=>{if(["POST","PUT","PATCH","DELETE"].includes(req.method)){const origin=req.get("origin");if(origin){try{if(new URL(origin).host!==req.get("host"))return res.status(403).json({error:"Neplatný původ požadavku."})}catch{return res.status(403).json({error:"Neplatný požadavek."})}}}next()});
const asyncRoute=fn=>(req,res,next)=>Promise.resolve(fn(req,res,next)).catch(next);
const randomToken=()=>crypto.randomBytes(32).toString("base64url");
const hashToken=value=>crypto.createHash("sha256").update(value).digest("hex");
const createPkce=()=>{const verifier=crypto.randomBytes(32).toString("base64url");const challenge=crypto.createHash("sha256").update(verifier).digest("base64url");return {verifier,challenge};};
const cleanEmail=value=>String(value||"").trim().toLowerCase();
const validEmail=value=>/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
const cookieOptions={httpOnly:true,secure:true,sameSite:"strict",path:"/",maxAge:SESSION_DAYS*86400000};
async function passwordHash(password){const salt=crypto.randomBytes(16);const key=await scrypt(password,salt,64);return salt.toString("hex")+":"+Buffer.from(key).toString("hex")}
async function passwordVerify(password,stored){try{const [saltHex,keyHex]=stored.split(":");const key=await scrypt(password,Buffer.from(saltHex,"hex"),64);return crypto.timingSafeEqual(Buffer.from(keyHex,"hex"),Buffer.from(key))}catch{return false}}
async function migrate(){
 await pool.query(`
 CREATE TABLE IF NOT EXISTS users(id BIGSERIAL PRIMARY KEY,full_name TEXT NOT NULL,email TEXT NOT NULL UNIQUE,phone TEXT NOT NULL DEFAULT '',password_hash TEXT NOT NULL,role TEXT NOT NULL DEFAULT 'member' CHECK(role IN ('member','staff','admin')),created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),is_active BOOLEAN NOT NULL DEFAULT TRUE);
 ALTER TABLE users ADD COLUMN IF NOT EXISTS username TEXT;
 ALTER TABLE users ADD COLUMN IF NOT EXISTS profile_image TEXT;
 ALTER TABLE users ADD COLUMN IF NOT EXISTS birth_date DATE;
 ALTER TABLE users ADD COLUMN IF NOT EXISTS gender TEXT NOT NULL DEFAULT '';
 ALTER TABLE users ADD COLUMN IF NOT EXISTS tax_id TEXT NOT NULL DEFAULT '';
 ALTER TABLE users ADD COLUMN IF NOT EXISTS street TEXT NOT NULL DEFAULT '';
 ALTER TABLE users ADD COLUMN IF NOT EXISTS house_number TEXT NOT NULL DEFAULT '';
 ALTER TABLE users ADD COLUMN IF NOT EXISTS postal_code TEXT NOT NULL DEFAULT '';
 ALTER TABLE users ADD COLUMN IF NOT EXISTS city TEXT NOT NULL DEFAULT '';
 ALTER TABLE users ADD COLUMN IF NOT EXISTS privacy_consent_at TIMESTAMPTZ;
 ALTER TABLE users ADD COLUMN IF NOT EXISTS marketing_consent BOOLEAN NOT NULL DEFAULT FALSE;
 ALTER TABLE users ADD COLUMN IF NOT EXISTS manual_benefits JSONB NOT NULL DEFAULT '[]'::jsonb;
 ALTER TABLE users ADD COLUMN IF NOT EXISTS must_change_password BOOLEAN NOT NULL DEFAULT FALSE;
 ALTER TABLE users DROP CONSTRAINT IF EXISTS users_role_check;
 ALTER TABLE users ADD CONSTRAINT users_role_check CHECK(role IN ('member','staff','management','admin'));
 UPDATE users SET role='admin' WHERE LOWER(email)='admin@lafitness.ls';
 CREATE UNIQUE INDEX IF NOT EXISTS users_username_unique_idx ON users(LOWER(username)) WHERE username IS NOT NULL;
 CREATE TABLE IF NOT EXISTS sessions(id BIGSERIAL PRIMARY KEY,user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,token_hash TEXT NOT NULL UNIQUE,expires_at TIMESTAMPTZ NOT NULL,created_at TIMESTAMPTZ NOT NULL DEFAULT NOW());
 CREATE INDEX IF NOT EXISTS sessions_token_idx ON sessions(token_hash);
 CREATE TABLE IF NOT EXISTS memberships(id BIGSERIAL PRIMARY KEY,user_id BIGINT NOT NULL REFERENCES users(id),member_number TEXT NOT NULL UNIQUE,plan_name TEXT NOT NULL,starts_on DATE NOT NULL,ends_on DATE NOT NULL,status TEXT NOT NULL CHECK(status IN ('active','inactive','expired','cancelled')),payment_amount NUMERIC(10,2) NOT NULL DEFAULT 0,payment_method TEXT NOT NULL DEFAULT 'other',payment_status TEXT NOT NULL DEFAULT 'recorded',created_by BIGINT REFERENCES users(id),created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW());
 ALTER TABLE users ADD COLUMN IF NOT EXISTS card_number TEXT;
 UPDATE users SET card_number=LPAD((FLOOR(100000000+RANDOM()*900000000))::BIGINT::TEXT,9,'0') WHERE card_number IS NULL;
 CREATE UNIQUE INDEX IF NOT EXISTS users_card_number_unique_idx ON users(card_number);
 CREATE TABLE IF NOT EXISTS member_visits(id BIGSERIAL PRIMARY KEY,user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,staff_id BIGINT REFERENCES users(id) ON DELETE SET NULL,created_at TIMESTAMPTZ NOT NULL DEFAULT NOW());
 CREATE INDEX IF NOT EXISTS member_visits_user_idx ON member_visits(user_id,created_at DESC);
 CREATE TABLE IF NOT EXISTS cashier_transactions(id BIGSERIAL PRIMARY KEY,user_id BIGINT REFERENCES users(id) ON DELETE SET NULL,member_name TEXT NOT NULL DEFAULT '',description TEXT NOT NULL,amount NUMERIC(10,2) NOT NULL,payment_method TEXT NOT NULL CHECK(payment_method IN ('cash','card','transfer','other')),staff_id BIGINT REFERENCES users(id) ON DELETE SET NULL,created_at TIMESTAMPTZ NOT NULL DEFAULT NOW());
 ALTER TABLE cashier_transactions DROP CONSTRAINT IF EXISTS cashier_transactions_payment_method_check;
 UPDATE cashier_transactions SET payment_method='invoice' WHERE payment_method<>'invoice';
 ALTER TABLE cashier_transactions ADD CONSTRAINT cashier_transactions_payment_method_check CHECK(payment_method IN ('invoice'));
 CREATE INDEX IF NOT EXISTS cashier_transactions_user_idx ON cashier_transactions(user_id,created_at DESC);
 ALTER TABLE memberships DROP CONSTRAINT IF EXISTS memberships_member_number_key;
 CREATE INDEX IF NOT EXISTS memberships_member_number_idx ON memberships(member_number);
 CREATE INDEX IF NOT EXISTS memberships_user_idx ON memberships(user_id,created_at DESC);
 CREATE TABLE IF NOT EXISTS membership_events(id BIGSERIAL PRIMARY KEY,membership_id BIGINT NOT NULL REFERENCES memberships(id),user_id BIGINT NOT NULL REFERENCES users(id),actor_id BIGINT NOT NULL REFERENCES users(id),event_type TEXT NOT NULL,details JSONB NOT NULL DEFAULT '{}'::jsonb,created_at TIMESTAMPTZ NOT NULL DEFAULT NOW());
 CREATE TABLE IF NOT EXISTS audit_log(id BIGSERIAL PRIMARY KEY,actor_id BIGINT REFERENCES users(id),action TEXT NOT NULL,target_user_id BIGINT REFERENCES users(id),details JSONB NOT NULL DEFAULT '{}'::jsonb,created_at TIMESTAMPTZ NOT NULL DEFAULT NOW());
 CREATE TABLE IF NOT EXISTS discord_account_links(user_id BIGINT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,discord_user_id TEXT NOT NULL UNIQUE,discord_username TEXT NOT NULL,global_name TEXT,avatar_url TEXT,guild_id TEXT NOT NULL,guild_member BOOLEAN NOT NULL DEFAULT FALSE,role_ids JSONB NOT NULL DEFAULT '[]'::jsonb,linked_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),checked_at TIMESTAMPTZ NOT NULL DEFAULT NOW());
 CREATE TABLE IF NOT EXISTS discord_oauth_states(state_hash TEXT PRIMARY KEY,user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,expires_at TIMESTAMPTZ NOT NULL);
 ALTER TABLE discord_oauth_states ADD COLUMN IF NOT EXISTS code_verifier TEXT;
 CREATE TABLE IF NOT EXISTS career_oauth_states(state_hash TEXT PRIMARY KEY,fields JSONB NOT NULL,expires_at TIMESTAMPTZ NOT NULL);
 ALTER TABLE career_oauth_states ADD COLUMN IF NOT EXISTS code_verifier TEXT;
 DELETE FROM discord_oauth_states WHERE expires_at < NOW();
 `);
 await pool.query("UPDATE users SET email='benjamin.brown@lafitness.ls' WHERE LOWER(full_name)='benjamin brown' AND LOWER(email)='enjamin.rown@lafitness.ls'");
}
async function auth(req,res,next){
 const token=req.cookies?.laf_session || (req.get("cookie")||"").split(";").map(x=>x.trim()).find(x=>x.startsWith("laf_session="))?.slice("laf_session=".length);
 if(!token)return res.status(401).json({error:"Přihlas se prosím."});
 const result=await pool.query("SELECT u.id,u.full_name,u.email,u.username,u.phone,u.birth_date,u.gender,u.tax_id,u.street,u.house_number,u.postal_code,u.city,u.privacy_consent_at,u.marketing_consent,u.profile_image,u.role,u.is_active,u.must_change_password,s.id AS session_id FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=$1 AND s.expires_at>NOW() AND u.is_active=TRUE",[hashToken(decodeURIComponent(token))]);
 if(!result.rowCount)return res.status(401).json({error:"Relace vypršela. Přihlas se znovu."});
 req.user=result.rows[0];req.sessionId=req.user.session_id;next();
}
const requireStaff=(req,res,next)=>["staff","management","admin"].includes(req.user.role)?next():res.status(403).json({error:"Tato část je pouze pro zaměstnance."});
const requireManagement=(req,res,next)=>["management","admin"].includes(req.user.role)?next():res.status(403).json({error:"Tato sekce je dostupná pouze managementu a administrátorům."});
const requireAdmin=(req,res,next)=>req.user.role==="admin"?next():res.status(403).json({error:"Tato akce je pouze pro administrátora."});
const safeUser=u=>({id:u.id,fullName:u.full_name,email:u.email,username:u.username||null,phone:u.phone,birthDate:u.birth_date?String(u.birth_date).slice(0,10):null,gender:u.gender||'',taxId:u.tax_id||'',street:u.street||'',houseNumber:u.house_number||'',postalCode:u.postal_code||'',city:u.city||'',privacyConsentAt:u.privacy_consent_at||null,marketingConsent:u.marketing_consent===true,profileImage:u.profile_image||null,role:u.role,mustChangePassword:u.must_change_password===true});
app.use("/api",(req,res,next)=>{if(!pool)return res.status(503).json({error:"Portál čeká na nastavení DATABASE_URL v Renderu."});next()});
app.get("/healthz",asyncRoute(async(req,res)=>{if(pool)await pool.query("SELECT 1");res.json({ok:true,databaseConfigured,discordBot:{configured:discordBot.configured,connected:discordBot.connected,user:discordBot.user,error:discordBot.error}})}));
app.post("/api/register",asyncRoute(async(req,res)=>{
 const fullName=String(req.body.fullName||"").trim(),nameParts=fullName.normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase().split(/[^a-z0-9]+/).filter(Boolean),email=cleanEmail(req.body.email),phone=String(req.body.phone||"").trim(),password=String(req.body.password||"");
 if(fullName.length<3||fullName.length>120||nameParts.length<2||!validEmail(email)||email.length>254||password.length<10||password.length>128||phone.length>40)return res.status(400).json({error:"Vyplň jméno, platný e-mail a heslo o délce alespoň 10 znaků."});
 const hash=await passwordHash(password),cardNumber=String(crypto.randomInt(100000000,1000000000));
 try{const r=await pool.query("INSERT INTO users(full_name,email,phone,password_hash,card_number) VALUES($1,$2,$3,$4,$5) RETURNING id,full_name,email,phone,role",[fullName,email,phone,hash,cardNumber]);await pool.query("INSERT INTO audit_log(actor_id,action,target_user_id) VALUES($1,'member_registered',$1)",[r.rows[0].id]);res.status(201).json({user:safeUser(r.rows[0]),message:"Registrace proběhla. Členství zatím není aktivní; permici ti vystaví zaměstnanec na místě."})}catch(e){if(e.code==="23505")return res.status(409).json({error:"Účet s tímto e-mailem už existuje."});throw e}
}));
app.post("/api/login",asyncRoute(async(req,res)=>{
 const isForm=req.is("application/x-www-form-urlencoded");
 const identifier=String(req.body.identifier||req.body.email||"").trim().toLowerCase(),password=String(req.body.password||"");
 console.log("[LOGIN] request",JSON.stringify({form:isForm,contentType:req.get("content-type")||null,hasIdentifier:Boolean(identifier),hasPassword:Boolean(password),bodyKeys:Object.keys(req.body||{})}));
 const r=await pool.query("SELECT * FROM users WHERE LOWER(email)=$1 OR LOWER(username)=$1 LIMIT 1",[identifier]);
 if(!r.rowCount||!(await passwordVerify(password,r.rows[0].password_hash))){if(isForm)return res.redirect(303,"/portal?login=invalid");return res.status(401).json({error:"Nesprávný e-mail nebo heslo."});}
 if(!r.rows[0].is_active){await pool.query("INSERT INTO audit_log(actor_id,action) VALUES($1,'inactive_login_attempt')",[r.rows[0].id]);if(isForm)return res.redirect(303,"/portal?login=inactive");return res.json({accountDeactivated:true,message:"Tento účet je deaktivovaný."});}
 const token=randomToken();await pool.query("INSERT INTO sessions(user_id,token_hash,expires_at) VALUES($1,$2,NOW()+INTERVAL '7 days')",[r.rows[0].id,hashToken(token)]);
 res.setHeader("Set-Cookie",`laf_session=${token}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${SESSION_DAYS*86400}`);
 await pool.query("INSERT INTO audit_log(actor_id,action) VALUES($1,'login')",[r.rows[0].id]);if(isForm)return res.redirect(303,"/portal");res.json({user:safeUser(r.rows[0]),mustChangePassword:r.rows[0].must_change_password===true});
}));
app.post("/api/me/change-password",auth,asyncRoute(async(req,res)=>{
 const password=String(req.body.password||"");
 if(password.length<12||password.length>128)return res.status(400).json({error:"Nové heslo musí mít alespoň 12 znaků."});
 const hash=await passwordHash(password);
 await pool.query("UPDATE users SET password_hash=$1,must_change_password=FALSE WHERE id=$2",[hash,req.user.id]);
 await pool.query("INSERT INTO audit_log(actor_id,action) VALUES($1,'password_changed')",[req.user.id]);
 res.json({message:"Heslo bylo změněno. Nyní můžeš pokračovat."});
}));

const DISCORD_GUILD_ID="1582461304030109718";
const DISCORD_REDIRECT_URI="https://lafitness.onrender.com/api/auth/discord/callback";
app.post("/api/career/authorize",asyncRoute(async(req,res)=>{
 if(!process.env.DISCORD_CLIENT_ID||!process.env.DISCORD_CLIENT_SECRET)return res.status(503).json({error:"Discord OAuth2 není kompletně nastavené."});
 const fields={name:String(req.body.name||"").trim(),email:cleanEmail(req.body.email),phone:String(req.body.phone||"").trim(),message:String(req.body.message||"").trim(),experience:String(req.body.experience||"").trim(),whyYou:String(req.body.whyYou||"").trim()};
 if(!fields.name||!validEmail(fields.email)||!fields.phone||!fields.message||!fields.experience||!fields.whyYou)return res.status(400).json({error:"Vyplň prosím všechna pole žádosti."});
 const state=randomToken();
 const pkce=createPkce();
 await pool.query("INSERT INTO career_oauth_states(state_hash,fields,code_verifier,expires_at) VALUES($1,$2::jsonb,$3,NOW()+make_interval(mins => 15))",[hashToken(state),JSON.stringify(fields),pkce.verifier]);
 const params=new URLSearchParams({client_id:process.env.DISCORD_CLIENT_ID,response_type:"code",redirect_uri:DISCORD_REDIRECT_URI,scope:"identify guilds.members.read",state,prompt:"consent",code_challenge:pkce.challenge,code_challenge_method:"S256"});
 res.json({authorizeUrl:"https://discord.com/oauth2/authorize?"+params.toString()});
}));
app.get("/api/auth/discord/start",auth,asyncRoute(async(req,res)=>{
 if(!process.env.DISCORD_CLIENT_ID||!process.env.DISCORD_CLIENT_SECRET)return res.status(503).json({error:"Discord OAuth2 není kompletně nastavené."});
 const state=randomToken();
 const pkce=createPkce();
 await pool.query("INSERT INTO discord_oauth_states(state_hash,user_id,code_verifier,expires_at) VALUES($1,$2,$3,NOW()+INTERVAL '10 minutes')",[hashToken(state),req.user.id,pkce.verifier]);
 const params=new URLSearchParams({client_id:process.env.DISCORD_CLIENT_ID,response_type:"code",redirect_uri:DISCORD_REDIRECT_URI,scope:"identify guilds.members.read",state,prompt:"consent",code_challenge:pkce.challenge,code_challenge_method:"S256"});
 res.redirect("https://discord.com/oauth2/authorize?"+params.toString());
}));
app.get("/api/auth/discord/callback",asyncRoute(async(req,res)=>{
 const code=String(req.query.code||""),state=String(req.query.state||""),issuer=String(req.query.iss||"");
 if(!code||!state)return res.redirect("/kariera?apply=error");
 if(issuer!=="https://discord.com"){console.warn("[Discord OAuth] Rejected callback with unexpected issuer:",issuer||"missing");return res.redirect("/kariera?apply=discord_error");}
 const careerPending=await pool.query("DELETE FROM career_oauth_states WHERE state_hash=$1 AND expires_at>NOW() RETURNING fields,code_verifier",[hashToken(state)]);
 if(careerPending.rowCount){
  const fields=careerPending.rows[0].fields;
  const codeVerifier=careerPending.rows[0].code_verifier;
  if(!codeVerifier)return res.redirect("/kariera?apply=discord_error");
  const tokenResponse=await fetch("https://discord.com/api/v10/oauth2/token",{method:"POST",headers:{"Content-Type":"application/x-www-form-urlencoded"},body:new URLSearchParams({client_id:process.env.DISCORD_CLIENT_ID,client_secret:process.env.DISCORD_CLIENT_SECRET,grant_type:"authorization_code",code,redirect_uri:DISCORD_REDIRECT_URI,code_verifier:codeVerifier})});
  const tokenData=await tokenResponse.json();
  if(!tokenResponse.ok||!tokenData.access_token)return res.redirect("/kariera?apply=discord_error");
  const headers={Authorization:"Bearer "+tokenData.access_token};
  const userResponse=await fetch("https://discord.com/api/v10/users/@me",{headers});
  const discordUser=await userResponse.json();
  if(!userResponse.ok)return res.redirect("/kariera?apply=discord_error");
  const memberResponse=await fetch("https://discord.com/api/v10/users/@me/guilds/"+DISCORD_GUILD_ID+"/member",{headers});
  const guildMember=memberResponse.ok?await memberResponse.json():null;
  if(!guildMember)return res.redirect("/kariera?apply=join_server");
  if(typeof discordBot.createCareerApplication!=="function")return res.redirect("/kariera?apply=bot_unavailable");
  try{await discordBot.createCareerApplication({discordUserId:discordUser.id,fields});}
  catch(error){console.error("[Career application] Discord thread creation failed:",error);return res.redirect("/kariera?apply=send_error");}
  return res.redirect("/kariera?apply=success");
 }
 const pending=await pool.query("DELETE FROM discord_oauth_states WHERE state_hash=$1 AND expires_at>NOW() RETURNING user_id,code_verifier",[hashToken(state)]);
 if(!pending.rowCount||!pending.rows[0].code_verifier)return res.redirect("/portal?discord=state_error");
 const userId=pending.rows[0].user_id;
 const tokenResponse=await fetch("https://discord.com/api/v10/oauth2/token",{method:"POST",headers:{"Content-Type":"application/x-www-form-urlencoded"},body:new URLSearchParams({client_id:process.env.DISCORD_CLIENT_ID,client_secret:process.env.DISCORD_CLIENT_SECRET,grant_type:"authorization_code",code,redirect_uri:DISCORD_REDIRECT_URI,code_verifier:pending.rows[0].code_verifier})});
 const tokenData=await tokenResponse.json();
 if(!tokenResponse.ok||!tokenData.access_token){console.error("[Discord OAuth] Token exchange failed:",tokenData.error||tokenResponse.status);return res.redirect("/portal?discord=token_error")}
 const headers={Authorization:"Bearer "+tokenData.access_token};
 const userResponse=await fetch("https://discord.com/api/v10/users/@me",{headers});
 const discordUser=await userResponse.json();
 if(!userResponse.ok)return res.redirect("/portal?discord=user_error");
 const memberResponse=await fetch("https://discord.com/api/v10/users/@me/guilds/"+DISCORD_GUILD_ID+"/member",{headers});
 const guildMember=memberResponse.ok?await memberResponse.json():null;
 const avatar=discordUser.avatar?"https://cdn.discordapp.com/avatars/"+discordUser.id+"/"+discordUser.avatar+".png?size=128":null;
 let importedAvatar=null;
 if(avatar){
  try{
   const imageResponse=await fetch(avatar);
   const imageType=(imageResponse.headers.get("content-type")||"").split(";")[0].toLowerCase();
   const imageBuffer=Buffer.from(await imageResponse.arrayBuffer());
   if(imageResponse.ok&&["image/png","image/jpeg","image/webp"].includes(imageType)&&imageBuffer.length<=1300000)importedAvatar="data:"+imageType+";base64,"+imageBuffer.toString("base64");
  }catch(error){console.error("[Discord] Avatar import failed:",error.message)}
 }
 await pool.query("INSERT INTO discord_account_links(user_id,discord_user_id,discord_username,global_name,avatar_url,guild_id,guild_member,role_ids,linked_at,checked_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8::jsonb,NOW(),NOW()) ON CONFLICT(user_id) DO UPDATE SET discord_user_id=EXCLUDED.discord_user_id,discord_username=EXCLUDED.discord_username,global_name=EXCLUDED.global_name,avatar_url=EXCLUDED.avatar_url,guild_id=EXCLUDED.guild_id,guild_member=EXCLUDED.guild_member,role_ids=EXCLUDED.role_ids,linked_at=NOW(),checked_at=NOW()",[userId,discordUser.id,discordUser.username,discordUser.global_name||null,avatar,DISCORD_GUILD_ID,Boolean(guildMember),JSON.stringify(guildMember?.roles||[])]);
 if(importedAvatar)await pool.query("UPDATE users SET profile_image=$1 WHERE id=$2",[importedAvatar,userId]);
 await pool.query("INSERT INTO audit_log(actor_id,action,target_user_id) VALUES($1,'discord_account_linked',$1)",[userId]);
 res.redirect("/portal?discord=linked");
}));
app.post("/api/career/apply",auth,asyncRoute(async(req,res)=>{
 const fields={name:String(req.body.name||"").trim(),email:cleanEmail(req.body.email),phone:String(req.body.phone||"").trim(),message:String(req.body.message||"").trim(),experience:String(req.body.experience||"").trim(),whyYou:String(req.body.whyYou||"").trim()};
 if(!fields.name||!validEmail(fields.email)||!fields.phone||!fields.message||!fields.experience||!fields.whyYou)return res.status(400).json({error:"Vyplň prosím všechna pole žádosti."});
 const linked=await pool.query("SELECT discord_user_id,guild_member FROM discord_account_links WHERE user_id=$1",[req.user.id]);
 if(!linked.rowCount||!linked.rows[0].guild_member)return res.status(409).json({error:"Před odesláním žádosti nejprve propoj Discord účet a připoj se na náš Discord server."});
 if(typeof discordBot.createCareerApplication!=="function")return res.status(503).json({error:"Discord bot není připravený přijímat žádosti."});
 const result=await discordBot.createCareerApplication({discordUserId:linked.rows[0].discord_user_id,fields});
 await pool.query("INSERT INTO audit_log(actor_id,action,target_user_id,details) VALUES($1,'career_application_submitted',$1,$2::jsonb)",[req.user.id,JSON.stringify({discordThreadId:result.threadId})]);
 res.status(201).json({ok:true,message:"Tvoje žádost byla úspěšně odeslána."});
}));
app.get("/api/me/discord",auth,asyncRoute(async(req,res)=>{
 const r=await pool.query("SELECT discord_user_id,discord_username,global_name,avatar_url,guild_id,guild_member,role_ids,linked_at,checked_at FROM discord_account_links WHERE user_id=$1",[req.user.id]);
 if(!r.rowCount)return res.json({linked:false,guildId:DISCORD_GUILD_ID});
 const x=r.rows[0];
 let profileImageResult=await pool.query("SELECT profile_image FROM users WHERE id=$1",[req.user.id]);
 let profileImage=profileImageResult.rows[0]?.profile_image||null;
 if(!profileImage&&x.avatar_url){
  try{
   const imageResponse=await fetch(x.avatar_url);
   const imageType=(imageResponse.headers.get("content-type")||"").split(";")[0].toLowerCase();
   const imageBuffer=Buffer.from(await imageResponse.arrayBuffer());
   if(imageResponse.ok&&["image/png","image/jpeg","image/webp"].includes(imageType)&&imageBuffer.length<=1300000){
    profileImage="data:"+imageType+";base64,"+imageBuffer.toString("base64");
    await pool.query("UPDATE users SET profile_image=$1 WHERE id=$2 AND profile_image IS NULL",[profileImage,req.user.id]);
   }
  }catch(error){console.error("[Discord] Automatic avatar import failed:",error.message)}
 }
 let roleNames=[];
 if(x.guild_member&&process.env.DISCORD_BOT_TOKEN){
  try{
   const rolesResponse=await fetch("https://discord.com/api/v10/guilds/"+DISCORD_GUILD_ID+"/roles",{headers:{Authorization:"Bot "+process.env.DISCORD_BOT_TOKEN}});
   if(rolesResponse.ok){
    const guildRoles=await rolesResponse.json();
    const memberRoleIds=Array.isArray(x.role_ids)?x.role_ids:[];
    roleNames=guildRoles.filter(role=>memberRoleIds.includes(role.id)&&role.name!=="@everyone").map(role=>role.name);
   }else console.error("[Discord] Role name lookup failed:",rolesResponse.status);
  }catch(error){console.error("[Discord] Role name lookup failed:",error.message)}
 }
 res.json({linked:true,username:x.discord_username,globalName:x.global_name,avatarUrl:x.avatar_url,profileImage,guildMember:x.guild_member,roleNames,linkedAt:x.linked_at,checkedAt:x.checked_at});
}));
app.delete("/api/me/discord",auth,asyncRoute(async(req,res)=>{
 await pool.query("DELETE FROM discord_account_links WHERE user_id=$1",[req.user.id]);
 await pool.query("INSERT INTO audit_log(actor_id,action,target_user_id) VALUES($1,'discord_account_unlinked',$1)",[req.user.id]);
 res.json({message:"Aplikace byla odpojena."});
}));
app.post("/api/logout",auth,asyncRoute(async(req,res)=>{await pool.query("DELETE FROM sessions WHERE id=$1",[req.sessionId]);res.setHeader("Set-Cookie","laf_session=; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=0");res.json({ok:true})}));
app.patch("/api/me/profile",auth,asyncRoute(async(req,res)=>{
 const fullName=String(req.body.fullName||"").trim(),email=cleanEmail(req.body.email),phone=String(req.body.phone||"").trim();
 const birthDate=String(req.body.birthDate||"").trim(),gender=String(req.body.gender||"").trim(),taxId=String(req.body.taxId||"").trim();
 const street=String(req.body.street||"").trim(),houseNumber=String(req.body.houseNumber||"").trim(),postalCode=String(req.body.postalCode||"").trim(),city=String(req.body.city||"").trim();
 const marketingConsent=req.body.marketingConsent===true,privacyConsent=req.body.privacyConsent===true,profileImage=req.body.profileImage===null?null:String(req.body.profileImage||"");
 if(fullName.length<3||fullName.length>120||!validEmail(email)||phone.length>40)return res.status(400).json({error:"Zkontroluj jméno, e-mail a telefon."});
 if(birthDate&&!/^\d{4}-\d{2}-\d{2}$/.test(birthDate))return res.status(400).json({error:"Zadej platné datum narození."});
 if(gender&&!["male","female","other","unspecified"].includes(gender))return res.status(400).json({error:"Vyber platnou možnost pohlaví."});
 if(taxId.length>30||street.length>120||houseNumber.length>30||postalCode.length>20||city.length>100)return res.status(400).json({error:"Některý údaj je příliš dlouhý."});
 if(profileImage&&(!/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(profileImage)||profileImage.length>1800000))return res.status(400).json({error:"Profilová fotka musí být PNG, JPG nebo WEBP a mít maximálně 1,3 MB."});
 const duplicate=await pool.query("SELECT id FROM users WHERE LOWER(email)=LOWER($1) AND id<>$2 LIMIT 1",[email,req.user.id]);
 if(duplicate.rowCount)return res.status(409).json({error:"Tento e-mail už používá jiný účet."});
 const updated=await pool.query("UPDATE users SET full_name=$1,email=$2,phone=$3,profile_image=$4,birth_date=$5,gender=$6,tax_id=$7,street=$8,house_number=$9,postal_code=$10,city=$11,privacy_consent_at=CASE WHEN $12 THEN COALESCE(privacy_consent_at,NOW()) ELSE privacy_consent_at END,marketing_consent=$13 WHERE id=$14 RETURNING *",[fullName,email,phone,profileImage||null,birthDate||null,gender,taxId,street,houseNumber,postalCode,city,privacyConsent,marketingConsent,req.user.id]);
 res.json({user:safeUser(updated.rows[0]),message:"Profil byl aktualizován."});
}));
app.patch("/api/me/password",auth,asyncRoute(async(req,res)=>{
 const currentPassword=String(req.body.currentPassword||""),newPassword=String(req.body.newPassword||""),confirmPassword=String(req.body.confirmPassword||"");
 if(!currentPassword||!newPassword||!confirmPassword)return res.status(400).json({error:"Vyplň současné heslo i obě pole nového hesla."});
 if(newPassword.length<12)return res.status(400).json({error:"Nové heslo musí mít alespoň 12 znaků."});
 if(newPassword!==confirmPassword)return res.status(400).json({error:"Nová hesla se neshodují."});
 if(newPassword===currentPassword)return res.status(400).json({error:"Nové heslo se musí lišit od současného."});
 const found=await pool.query("SELECT password_hash FROM users WHERE id=$1",[req.user.id]);
 if(!found.rowCount||!(await passwordVerify(currentPassword,found.rows[0].password_hash)))return res.status(401).json({error:"Současné heslo není správné."});
 const hash=await passwordHash(newPassword);
 await pool.query("UPDATE users SET password_hash=$1,must_change_password=FALSE WHERE id=$2",[hash,req.user.id]);
 res.json({message:"Heslo bylo úspěšně změněno."});
}));
app.get("/api/me",auth,asyncRoute(async(req,res)=>{
 const user=safeUser(req.user);
 const [m,stats,transactions,card,memberships,visits]=await Promise.all([
  pool.query("SELECT id,member_number,plan_name,starts_on,ends_on,status,payment_amount,payment_method,payment_status FROM memberships WHERE user_id=$1 ORDER BY created_at DESC,id DESC LIMIT 1",[req.user.id]),
  pool.query("SELECT (SELECT COUNT(*)::int FROM membership_events WHERE user_id=$1 AND event_type='membership_issued') AS memberships_issued,(SELECT COUNT(*)::int FROM member_visits WHERE user_id=$1) AS visits,(SELECT COALESCE(SUM(amount),0)::numeric(12,2) FROM cashier_transactions WHERE user_id=$1) AS total_spent",[req.user.id]),
  pool.query("SELECT id,description,amount,payment_method,created_at FROM cashier_transactions WHERE user_id=$1 ORDER BY created_at DESC LIMIT 100",[req.user.id]),
  pool.query("SELECT card_number FROM users WHERE id=$1",[req.user.id]),
  pool.query("SELECT id,member_number,plan_name,starts_on,ends_on,status,payment_amount,payment_method,payment_status,created_at FROM memberships WHERE user_id=$1 ORDER BY created_at DESC,id DESC",[req.user.id]),
  pool.query("SELECT id,created_at FROM member_visits WHERE user_id=$1 ORDER BY created_at DESC LIMIT 100",[req.user.id])
 ]);
 res.json({user,membership:m.rows[0]||null,cardNumber:card.rows[0]?.card_number||null,stats:stats.rows[0],transactions:transactions.rows,memberships:memberships.rows,visits:visits.rows,mustChangePassword:Boolean(req.user.must_change_password)});
}));
app.get("/_admin-setup/:token",(req,res)=>{
 const expected=process.env.ADMIN_SETUP_TOKEN;
 if(!expected||!crypto.timingSafeEqual(Buffer.from(String(req.params.token)),Buffer.from(expected)))return res.status(404).send("Stránka nebyla nalezena.");
 res.type("html").send('<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>LA Fitness – nastavení administrátora</title><body style="font:16px system-ui;background:#06102b;color:#fff;max-width:620px;margin:12vh auto;padding:24px"><h1>Vytvoření administrátorského účtu</h1><p>Tímto jednorázovým krokem vznikne účet admin@lafitness.ls s uživatelským jménem admin. Heslo vygeneruje server a zobrazí ho pouze jednou.</p><button id="go" style="padding:14px 22px;background:#ffc400;border:0;border-radius:8px;font-weight:700;cursor:pointer">Vytvořit administrátorský účet</button><pre id="result" style="white-space:pre-wrap;overflow-wrap:anywhere"></pre><script>document.getElementById("go").onclick=async()=>{const b=document.getElementById("go");b.disabled=true;const r=await fetch(location.pathname,{method:"POST"});const d=await r.json();document.getElementById("result").textContent=r.ok?"Účet vytvořen.\\nUživatelské jméno: "+d.username+"\\nE-mail: "+d.email+"\\nHeslo: "+d.password+"\\n\\nUlož si heslo nyní; znovu se nezobrazí.":(d.error||"Nastala chyba.");};</script></body>');
});
app.post("/_admin-setup/:token",asyncRoute(async(req,res)=>{
 const expected=process.env.ADMIN_SETUP_TOKEN,provided=String(req.params.token||"");
 if(!expected||provided.length!==expected.length||!crypto.timingSafeEqual(Buffer.from(provided),Buffer.from(expected)))return res.status(404).json({error:"Stránka nebyla nalezena."});
 const count=await pool.query("SELECT COUNT(*)::int AS n FROM users WHERE role='admin'");
 if(count.rows[0].n>0)return res.status(409).json({error:"Administrátorský účet již existuje. Jednorázové nastavení je uzavřeno."});
 const password=crypto.randomBytes(18).toString("base64url")+"aA7!";
 const hash=await passwordHash(password);
 try{
  const r=await pool.query("INSERT INTO users(full_name,email,username,password_hash,role) VALUES($1,$2,$3,$4,'admin') RETURNING id,full_name,email,username,phone,role",["LA Fitness Administrator","admin@lafitness.ls","admin",hash]);
  await pool.query("INSERT INTO audit_log(actor_id,action,target_user_id) VALUES($1,'admin_bootstrapped',$1)",[r.rows[0].id]);
  res.setHeader("Cache-Control","no-store");
  res.status(201).json({username:"admin",email:"admin@lafitness.ls",password});
 }catch(e){if(e.code==="23505")return res.status(409).json({error:"Účet admin@lafitness.ls nebo uživatelské jméno admin již existuje."});throw e}
}));
app.get("/api/staff/members",auth,requireStaff,asyncRoute(async(req,res)=>{
 const q=String(req.query.q||"").trim().slice(0,100);
 const r=await pool.query(`SELECT u.id,u.full_name,u.email,u.phone,u.is_active,u.created_at,u.card_number,COALESCE(d.role_ids,'[]'::jsonb) AS discord_role_ids,COALESCE(u.manual_benefits,'[]'::jsonb) AS manual_benefits,m.member_number,m.plan_name,m.starts_on,m.ends_on,m.status AS membership_status,(SELECT COUNT(*)::int FROM membership_events me WHERE me.user_id=u.id AND me.event_type='membership_issued') AS memberships_issued,(SELECT COUNT(*)::int FROM member_visits v WHERE v.user_id=u.id) AS visits,(SELECT COALESCE(SUM(ct.amount),0)::numeric(12,2) FROM cashier_transactions ct WHERE ct.user_id=u.id) AS total_spent FROM users u LEFT JOIN discord_account_links d ON d.user_id=u.id LEFT JOIN LATERAL(SELECT * FROM memberships WHERE user_id=u.id ORDER BY created_at DESC,id DESC LIMIT 1)m ON TRUE WHERE u.role='member' AND ($1='' OR u.full_name ILIKE $2 OR u.email ILIKE $2 OR u.phone ILIKE $2 OR COALESCE(m.member_number,'') ILIKE $2 OR u.card_number ILIKE $2 OR (length($3)>0 AND regexp_replace(COALESCE(u.phone,''),'[^0-9]','','g') ILIKE '%'||$3||'%')) ORDER BY u.created_at DESC LIMIT 100`,[q,q?`%${q}%`:"",q.replace(/\\D/g,"")]);
 res.json({members:r.rows});
}));
app.put("/api/staff/members/:id/benefits",auth,requireStaff,asyncRoute(async(req,res)=>{
 const id=Number(req.params.id);
 const allowed=["discount10","discount25","discount50","free_entry","law_enforcement"];
 const benefits=Array.isArray(req.body.benefits)?[...new Set(req.body.benefits.map(String))]:null;
 if(!Number.isSafeInteger(id)||id<1||!benefits||benefits.some(x=>!allowed.includes(x)))return res.status(400).json({error:"Neplatné výhody profilu."});
 const r=await pool.query("UPDATE users SET manual_benefits=$1::jsonb WHERE id=$2 AND role='member' RETURNING id,manual_benefits",[JSON.stringify(benefits),id]);
 if(!r.rowCount)return res.status(404).json({error:"Člen nebyl nalezen."});
 await pool.query("INSERT INTO audit_log(actor_id,action,target_user_id,details) VALUES($1,'member_benefits_updated',$2,$3)",[req.user.id,id,JSON.stringify({benefits})]);
 res.json({benefits:r.rows[0].manual_benefits,message:"Výhody profilu byly uloženy."});
}));
app.get("/api/staff/members/:id/memberships",auth,requireStaff,asyncRoute(async(req,res)=>{
 const id=Number(req.params.id);if(!Number.isSafeInteger(id)||id<1)return res.status(400).json({error:"Neplatné ID člena."});
 const user=await pool.query("SELECT id FROM users WHERE id=$1 AND role='member'",[id]);if(!user.rowCount)return res.status(404).json({error:"Člen nebyl nalezen."});
 const rows=await pool.query("SELECT id,member_number,plan_name,starts_on,ends_on,status,payment_amount,payment_method,payment_status,created_at FROM memberships WHERE user_id=$1 ORDER BY created_at DESC",[id]);
 const events=await pool.query("SELECT id,membership_id,event_type,details,created_at FROM membership_events WHERE user_id=$1 ORDER BY created_at DESC",[id]);
 res.json({memberships:rows.rows,events:events.rows});
}));
app.post("/api/staff/members/:id/memberships/:membershipId/cancel",auth,requireStaff,asyncRoute(async(req,res)=>{
 const userId=Number(req.params.id),membershipId=Number(req.params.membershipId);
 if(!Number.isSafeInteger(userId)||userId<1||!Number.isSafeInteger(membershipId)||membershipId<1)return res.status(400).json({error:"Neplatný účet nebo permice."});
 const client=await pool.connect();
 try{
  await client.query("BEGIN");
  const m=await client.query("SELECT id,user_id,plan_name,status,starts_on,ends_on FROM memberships WHERE id=$1 AND user_id=$2 FOR UPDATE",[membershipId,userId]);
  if(!m.rowCount){await client.query("ROLLBACK");return res.status(404).json({error:"Permice nebyla nalezena."});}
  if(m.rows[0].status!=="active"){await client.query("ROLLBACK");return res.status(409).json({error:"Tato permice už není aktivní."});}
  const updated=await client.query("UPDATE memberships SET status='cancelled',updated_at=NOW() WHERE id=$1 RETURNING *",[membershipId]);
  await client.query("INSERT INTO membership_events(membership_id,user_id,actor_id,event_type,details) VALUES($1,$2,$3,'membership_cancelled',$4)",[membershipId,userId,req.user.id,JSON.stringify({planName:m.rows[0].plan_name,startsOn:String(m.rows[0].starts_on).slice(0,10),endsOn:String(m.rows[0].ends_on).slice(0,10),reason:"Předčasně zrušeno zaměstnancem"})]);
  await client.query("INSERT INTO audit_log(actor_id,action,target_user_id,details) VALUES($1,'membership_cancelled',$2,$3)",[req.user.id,userId,JSON.stringify({membershipId,planName:m.rows[0].plan_name})]);
  await client.query("COMMIT");
  res.json({membership:updated.rows[0],message:"Permice byla předčasně zrušena."});
 }catch(e){await client.query("ROLLBACK");throw e}finally{client.release()}
}));
app.patch("/api/staff/members/:id/status",auth,requireStaff,asyncRoute(async(req,res)=>{
 const id=Number(req.params.id),active=req.body.isActive===true;
 if(!Number.isSafeInteger(id)||id<1)return res.status(400).json({error:"Neplatné ID účtu."});
 const r=await pool.query("UPDATE users SET is_active=$1 WHERE id=$2 AND role='member' RETURNING id,full_name,email,is_active",[active,id]);
 if(!r.rowCount)return res.status(404).json({error:"Členský účet nebyl nalezen."});
 await pool.query("DELETE FROM sessions WHERE user_id=$1",[id]);
 await pool.query("INSERT INTO audit_log(actor_id,action,target_user_id,details) VALUES($1,$2,$3,$4)",[req.user.id,active?"member_activated":"member_deactivated",id,JSON.stringify({email:r.rows[0].email})]);
 res.json({member:r.rows[0],message:active?"Členský účet byl aktivován.":"Členský účet byl deaktivován."});
}));
app.delete("/api/staff/members/:id",auth,requireManagement,asyncRoute(async(req,res)=>{
 const id=Number(req.params.id);
 if(!Number.isSafeInteger(id)||id<1)return res.status(400).json({error:"Neplatné ID účtu."});
 const client=await pool.connect();
 try{
  await client.query("BEGIN");
  const user=await client.query("SELECT id,full_name,email,is_active FROM users WHERE id=$1 AND role='member' FOR UPDATE",[id]);
  if(!user.rowCount){await client.query("ROLLBACK");return res.status(404).json({error:"Členský účet nebyl nalezen."});}
  if(user.rows[0].is_active){await client.query("ROLLBACK");return res.status(409).json({error:"Před smazáním je nutné členský účet nejprve deaktivovat."});}
  await client.query("DELETE FROM membership_events WHERE user_id=$1 OR actor_id=$1 OR membership_id IN (SELECT id FROM memberships WHERE user_id=$1)",[id]);
  await client.query("UPDATE audit_log SET actor_id=NULL,target_user_id=NULL,details=details||$1::jsonb WHERE actor_id=$2 OR target_user_id=$2",[JSON.stringify({deletedAccountId:id,deletedEmail:user.rows[0].email}),id]);
  await client.query("UPDATE memberships SET created_by=NULL WHERE created_by=$1",[id]);
  await client.query("DELETE FROM memberships WHERE user_id=$1",[id]);
  await client.query("DELETE FROM sessions WHERE user_id=$1",[id]);
  await client.query("DELETE FROM users WHERE id=$1",[id]);
  await client.query("INSERT INTO audit_log(actor_id,action,target_user_id,details) VALUES($1,'member_deleted',NULL,$2)",[req.user.id,JSON.stringify({deletedAccountId:id,fullName:user.rows[0].full_name,email:user.rows[0].email})]);
  await client.query("COMMIT");
  res.json({message:"Členský účet byl trvale smazán."});
 }catch(e){await client.query("ROLLBACK");throw e}finally{client.release()}
}));
app.post("/api/staff/members/:id/check-in",auth,requireStaff,asyncRoute(async(req,res)=>{
 const id=Number(req.params.id);if(!Number.isSafeInteger(id)||id<1)return res.status(400).json({error:"Neplatné ID člena."});
 const member=await pool.query("SELECT u.id FROM users u JOIN memberships m ON m.user_id=u.id WHERE u.id=$1 AND u.role='member' AND u.is_active=TRUE AND m.status='active' AND m.starts_on<=CURRENT_DATE AND m.ends_on>=CURRENT_DATE ORDER BY m.created_at DESC LIMIT 1",[id]);
 if(!member.rowCount)return res.status(409).json({error:"Člen nemá aktivní permici nebo účet."});
 await pool.query("INSERT INTO member_visits(user_id,staff_id) VALUES($1,$2)",[id,req.user.id]);
 await pool.query("INSERT INTO audit_log(actor_id,action,target_user_id) VALUES($1,'member_check_in',$2)",[req.user.id,id]);
 const count=await pool.query("SELECT COUNT(*)::int AS visits FROM member_visits WHERE user_id=$1",[id]);
 res.status(201).json({message:"Vstup byl zaznamenán.",visits:count.rows[0].visits});
}));
app.post("/api/staff/cashier/transactions",auth,requireStaff,asyncRoute(async(req,res)=>{
 const memberNumber=String(req.body.memberNumber||"").trim(),description=String(req.body.description||"").trim(),amount=Number(req.body.amount),method="invoice";
 if(!description||description.length>160||!Number.isFinite(amount)||amount<=0||amount>1000000)return res.status(400).json({error:"Zkontroluj popis a částku."});
 const membershipItems=description.split(",").map(x=>x.trim()).filter(x=>/^Permice typ [1-3]\s*[–-]\s*(týdenní|měsíční|2 měsíce|3 měsíce)$/i.test(x));
 let member=null;
 if(memberNumber){
  const digits=memberNumber.replace(/\D/g,"");
  const found=await pool.query("SELECT id,full_name,card_number FROM users WHERE role='member' AND is_active=TRUE AND (card_number=$1 OR LOWER(email)=LOWER($1) OR ($2<>'' AND regexp_replace(COALESCE(phone,''),'[^0-9]','','g')=$2)) ORDER BY CASE WHEN card_number=$1 THEN 0 WHEN LOWER(email)=LOWER($1) THEN 1 ELSE 2 END LIMIT 2",[memberNumber,digits]);
  if(!found.rowCount)return res.status(404).json({error:"Aktivní člen s tímto číslem karty, e-mailem nebo telefonem nebyl nalezen."});
  if(found.rowCount>1)return res.status(409).json({error:"Podle tohoto telefonu bylo nalezeno více členů. Použij e-mail nebo číslo karty."});
  member=found.rows[0];
 }
 if(membershipItems.length&&!member)return res.status(400).json({error:"Pro vystavení permice nejprve vyhledej a vyber konkrétního člena."});
 const client=await pool.connect();
 try{
  await client.query("BEGIN");
  let membership=null;
  if(member&&membershipItems.length){
   const starts=new Date().toISOString().slice(0,10);
   const durationDays=membershipItems.reduce((max,item)=>{
    const value=item.toLowerCase();
    const days=value.endsWith("týdenní")?7:value.endsWith("2 měsíce")?60:value.endsWith("3 měsíce")?90:30;
    return Math.max(max,days);
   },0);
   const endsDate=new Date(starts+"T00:00:00.000Z");
   endsDate.setUTCDate(endsDate.getUTCDate()+durationDays-1);
   const ends=endsDate.toISOString().slice(0,10);
   const plan=[...new Set(membershipItems)].join(", ");
   const status="active";
   const inserted=await client.query("INSERT INTO memberships(user_id,member_number,plan_name,starts_on,ends_on,status,payment_amount,payment_method,created_by) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *",[member.id,member.card_number,plan,starts,ends,status,amount,method,req.user.id]);
   membership=inserted.rows[0];
   for(const item of membershipItems){
    await client.query("INSERT INTO membership_events(membership_id,user_id,actor_id,event_type,details) VALUES($1,$2,$3,'membership_issued',$4)",[membership.id,member.id,req.user.id,JSON.stringify({planName:item,startsOn:starts,endsOn:ends,paymentAmount:amount,paymentMethod:method,source:"cashier"})]);
   }
  }
  const result=await client.query("INSERT INTO cashier_transactions(user_id,member_name,description,amount,payment_method,staff_id) VALUES($1,$2,$3,$4,$5,$6) RETURNING id,member_name,description,amount,payment_method,created_at",[member?.id||null,member?.full_name||"Nezařazený prodej",description,amount,method,req.user.id]);
  if(member)await client.query("INSERT INTO audit_log(actor_id,action,target_user_id,details) VALUES($1,'cashier_sale',$2,$3)",[req.user.id,member.id,JSON.stringify({transactionId:result.rows[0].id,amount,description,membershipId:membership?.id||null})]);
  await client.query("COMMIT");
  res.status(201).json({transaction:result.rows[0],membership,message:membership?"Platba byla zaevidována a permice byla připsána do účtu člena.":"Platba byla zaevidována."});
 }catch(e){await client.query("ROLLBACK");throw e}finally{client.release()}
}));
app.get("/api/staff/cashier/transactions",auth,requireStaff,asyncRoute(async(req,res)=>{
 const r=await pool.query("SELECT id,member_name,description,amount,payment_method,created_at FROM cashier_transactions ORDER BY created_at DESC LIMIT 50");
 const total=await pool.query("SELECT COALESCE(SUM(amount),0)::numeric(12,2) AS total FROM cashier_transactions WHERE created_at::date=CURRENT_DATE");
 res.json({transactions:r.rows,todayTotal:total.rows[0].total});
}));
app.post("/api/staff/members/:id/membership",auth,requireStaff,asyncRoute(async(req,res)=>{
 const userId=Number(req.params.id),plan=String(req.body.planName||"").trim(),starts=String(req.body.startsOn||""),ends=String(req.body.endsOn||""),amount=Number(req.body.paymentAmount||0),method=String(req.body.paymentMethod||"other");
 if(!Number.isSafeInteger(userId)||!plan||plan.length>80||!/^\d{4}-\d{2}-\d{2}$/.test(starts)||!/^\d{4}-\d{2}-\d{2}$/.test(ends)||ends<starts||!Number.isFinite(amount)||amount<0||amount>1000000||!["cash","card","transfer","other"].includes(method))return res.status(400).json({error:"Zkontroluj typ permice, datumy a údaje o platbě."});
 const client=await pool.connect();try{await client.query("BEGIN");const u=await client.query("SELECT id,full_name FROM users WHERE id=$1 AND role='member' AND is_active=TRUE FOR UPDATE",[userId]);if(!u.rowCount){await client.query("ROLLBACK");return res.status(404).json({error:"Člen nebyl nalezen."})}
 const card=await client.query("SELECT card_number FROM users WHERE id=$1",[userId]);const number=card.rows[0].card_number;const status=ends<new Date().toISOString().slice(0,10)?"expired":"active";
 const old=await client.query("SELECT id FROM memberships WHERE user_id=$1 ORDER BY created_at DESC LIMIT 1",[userId]);
 let m;if(old.rowCount)m=await client.query("UPDATE memberships SET member_number=$1,plan_name=$2,starts_on=$3,ends_on=$4,status=$5,payment_amount=$6,payment_method=$7,payment_status='recorded',created_by=$8,updated_at=NOW() WHERE id=$9 RETURNING *",[number,plan,starts,ends,status,amount,method,req.user.id,old.rows[0].id]);else m=await client.query("INSERT INTO memberships(user_id,member_number,plan_name,starts_on,ends_on,status,payment_amount,payment_method,created_by) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *",[userId,number,plan,starts,ends,status,amount,method,req.user.id]);
 await client.query("INSERT INTO membership_events(membership_id,user_id,actor_id,event_type,details) VALUES($1,$2,$3,'membership_issued',$4)",[m.rows[0].id,userId,req.user.id,JSON.stringify({planName:plan,startsOn:starts,endsOn:ends,paymentAmount:amount,paymentMethod:method})]);
 if(amount>0)await client.query("INSERT INTO cashier_transactions(user_id,member_name,description,amount,payment_method,staff_id) VALUES($1,$2,$3,$4,$5,$6)",[userId,u.rows[0].full_name,"Permice: "+plan,amount,method,req.user.id]);
 await client.query("INSERT INTO audit_log(actor_id,action,target_user_id,details) VALUES($1,'membership_issued',$2,$3)",[req.user.id,userId,JSON.stringify({membershipId:m.rows[0].id})]);await client.query("COMMIT");res.status(201).json({membership:m.rows[0],message:"Permice byla vystavena."});
 }catch(e){await client.query("ROLLBACK");throw e}finally{client.release()}
}));
app.post("/api/admin/employees/generate-password",auth,requireManagement,asyncRoute(async(req,res)=>{
 const alphabet="ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%&*";
 const bytes=crypto.randomBytes(20);
 let password="";
 for(let i=0;i<bytes.length;i++)password+=alphabet[bytes[i]%alphabet.length];
 password+="aA7!";
 res.json({password});
}));
app.post("/api/admin/employees",auth,requireManagement,asyncRoute(async(req,res)=>{
 const fullName=String(req.body.fullName||"").trim(),nameParts=fullName.normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase().split(/[^a-z0-9]+/).filter(Boolean),email=nameParts.length>=2?cleanEmail(nameParts[0]+"."+nameParts.slice(1).join(".")+"@lafitness.ls"):"",phone=String(req.body.phone||"").trim(),role=req.body.role;
 const allowedRoles=req.user.role==="admin"?["staff","management","admin"]:["staff","management"];
 if(fullName.length<3||fullName.length>120||!validEmail(email)||email.length>254||phone.length>40||!allowedRoles.includes(role))return res.status(400).json({error:"Vyplň platné údaje a oprávněnou roli. Management může zakládat zaměstnance a management, administrátory pouze administrátor."});
 const alphabet="ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%&*";
 const bytes=crypto.randomBytes(24);let temporaryPassword="";
 for(let i=0;i<bytes.length;i++)temporaryPassword+=alphabet[bytes[i]%alphabet.length];
 temporaryPassword+="aA7!";
 const hash=await passwordHash(temporaryPassword);try{const r=await pool.query("INSERT INTO users(full_name,email,phone,password_hash,role,must_change_password) VALUES($1,$2,$3,$4,$5,TRUE) RETURNING id,full_name,email,phone,role",[fullName,email,phone,hash,role]);await pool.query("INSERT INTO audit_log(actor_id,action,target_user_id) VALUES($1,'employee_created',$2)",[req.user.id,r.rows[0].id]);res.status(201).json({user:safeUser(r.rows[0]),temporaryPassword})}catch(e){if(e.code==="23505")return res.status(409).json({error:"Tento e-mail už existuje."});throw e}
}));
app.get("/api/admin/employees",auth,requireManagement,asyncRoute(async(req,res)=>{
 const r=await pool.query("SELECT id,full_name,email,phone,role,is_active,created_at FROM users WHERE role IN ('staff','management','admin') AND ($1=TRUE OR role<>'admin') ORDER BY CASE role WHEN 'admin' THEN 1 WHEN 'management' THEN 2 ELSE 3 END,full_name ASC",[req.user.role==="admin"]);
 res.json({employees:r.rows});
}));
app.post("/api/admin/employees/:id/reset-password",auth,requireManagement,asyncRoute(async(req,res)=>{
 const id=Number(req.params.id);
 if(!Number.isSafeInteger(id)||id<1)return res.status(400).json({error:"Neplatné ID účtu."});
 const target=await pool.query("SELECT id,role FROM users WHERE id=$1 AND role IN ('staff','management','admin')",[id]);
 if(!target.rowCount)return res.status(404).json({error:"Zaměstnanecký účet nebyl nalezen."});
 if(req.user.role!=="admin"&&target.rows[0].role==="admin")return res.status(403).json({error:"Administrátorské účty může spravovat pouze administrátor."});
 if(id===Number(req.user.id))return res.status(400).json({error:"Nemůžeš resetovat heslo právě přihlášeného účtu."});
 const alphabet="ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%&*";
 const bytes=crypto.randomBytes(24);let password="";
 for(let i=0;i<bytes.length;i++)password+=alphabet[bytes[i]%alphabet.length];
 password+="aA7!";
 const hash=await passwordHash(password);
 await pool.query("UPDATE users SET password_hash=$1,must_change_password=TRUE WHERE id=$2",[hash,id]);
 await pool.query("INSERT INTO audit_log(actor_id,action,target_user_id) VALUES($1,'employee_password_reset',$2)",[req.user.id,id]);
 res.json({temporaryPassword:password,message:"Dočasné heslo bylo nastaveno. Zaměstnanec si ho musí při přihlášení změnit."});
}));
app.patch("/api/admin/employees/:id",auth,requireManagement,asyncRoute(async(req,res)=>{
 const id=Number(req.params.id),fullName=String(req.body.fullName||"").trim(),email=cleanEmail(req.body.email),phone=String(req.body.phone||"").trim(),role=req.body.role,active=req.body.isActive===true,password=String(req.body.password||"");
 if(!Number.isSafeInteger(id)||id<1||fullName.length<3||fullName.length>120||!validEmail(email)||email.length>254||phone.length>40||!["staff","management","admin"].includes(role)||(req.user.role!=="admin"&&role==="admin")||(password&&(password.length<12||password.length>128)))return res.status(400).json({error:"Zkontroluj údaje a oprávnění k nastavení role. Management nemůže spravovat administrátorské účty."});
 if(id===Number(req.user.id)&&(!active||role!==req.user.role))return res.status(400).json({error:"Svůj vlastní účet nemůžeš deaktivovat ani změnit na jinou úroveň oprávnění."});
 const admins=await pool.query("SELECT COUNT(*)::int AS n FROM users WHERE role='admin' AND is_active=TRUE");
 const target=await pool.query("SELECT role,is_active FROM users WHERE id=$1 AND role IN ('staff','management','admin')",[id]);
 if(!target.rowCount)return res.status(404).json({error:"Zaměstnanecký účet nebyl nalezen."});
 if(req.user.role!=="admin"&&target.rows[0].role==="admin")return res.status(403).json({error:"Administrátorské účty může spravovat pouze administrátor."});
 if(target.rows[0].role==="admin"&&target.rows[0].is_active&&(!active||role!=="admin")&&admins.rows[0].n<=1)return res.status(400).json({error:"Nelze odebrat nebo deaktivovat posledního aktivního administrátora."});
 try{
  let r;
  if(password){const hash=await passwordHash(password);r=await pool.query("UPDATE users SET full_name=$1,email=$2,phone=$3,role=$4,is_active=$5,password_hash=$6,must_change_password=TRUE WHERE id=$7 RETURNING id,full_name,email,phone,role,is_active",[fullName,email,phone,role,active,hash,id]);}
  else r=await pool.query("UPDATE users SET full_name=$1,email=$2,phone=$3,role=$4,is_active=$5 WHERE id=$6 RETURNING id,full_name,email,phone,role,is_active",[fullName,email,phone,role,active,id]);
  await pool.query("INSERT INTO audit_log(actor_id,action,target_user_id,details) VALUES($1,'employee_updated',$2,$3)",[req.user.id,id,JSON.stringify({role,isActive:active,passwordChanged:Boolean(password)})]);
  if(!active)await pool.query("DELETE FROM sessions WHERE user_id=$1",[id]);
  res.json({employee:r.rows[0],message:"Zaměstnanecký účet byl upraven."});
 }catch(e){if(e.code==="23505")return res.status(409).json({error:"Tento e-mail už používá jiný účet."});throw e}
}));
app.delete("/api/admin/employees/:id",auth,requireManagement,asyncRoute(async(req,res)=>{
 const id=Number(req.params.id);
 if(!Number.isSafeInteger(id)||id<1)return res.status(400).json({error:"Neplatné ID účtu."});
 if(id===Number(req.user.id))return res.status(400).json({error:"Svůj vlastní účet nemůžeš smazat."});
 const client=await pool.connect();
 try{
  await client.query("BEGIN");
  const user=await client.query("SELECT id,full_name,email,role,is_active FROM users WHERE id=$1 AND role IN ('staff','management','admin') FOR UPDATE",[id]);
  if(!user.rowCount){await client.query("ROLLBACK");return res.status(404).json({error:"Zaměstnanecký účet nebyl nalezen."});}
  const target=user.rows[0];
  if(req.user.role!=="admin"&&target.role==="admin"){await client.query("ROLLBACK");return res.status(403).json({error:"Administrátorské účty může mazat pouze administrátor."});}
  if(target.is_active){await client.query("ROLLBACK");return res.status(409).json({error:"Před smazáním je nutné zaměstnanecký účet nejprve deaktivovat."});}
  if(target.role==="admin"){
   const admins=await client.query("SELECT COUNT(*)::int AS n FROM users WHERE role='admin' AND is_active=TRUE");
   if(admins.rows[0].n<=1){await client.query("ROLLBACK");return res.status(409).json({error:"Nelze smazat poslední aktivní administrátorský účet."});}
  }
  await client.query("DELETE FROM membership_events WHERE user_id=$1 OR actor_id=$1 OR membership_id IN (SELECT id FROM memberships WHERE user_id=$1)",[id]);
  await client.query("UPDATE audit_log SET actor_id=NULL,target_user_id=NULL,details=details||$1::jsonb WHERE actor_id=$2 OR target_user_id=$2",[JSON.stringify({deletedAccountId:id,deletedEmail:target.email}),id]);
  await client.query("UPDATE memberships SET created_by=NULL WHERE created_by=$1",[id]);
  await client.query("DELETE FROM memberships WHERE user_id=$1",[id]);
  await client.query("DELETE FROM sessions WHERE user_id=$1",[id]);
  await client.query("DELETE FROM users WHERE id=$1",[id]);
  await client.query("INSERT INTO audit_log(actor_id,action,target_user_id,details) VALUES($1,'employee_deleted',NULL,$2)",[req.user.id,JSON.stringify({deletedAccountId:id,fullName:target.full_name,email:target.email})]);
  await client.query("COMMIT");
  res.json({message:"Zaměstnanecký účet byl trvale smazán."});
 }catch(e){await client.query("ROLLBACK");throw e}finally{client.release()}
}));
app.get("/api/admin/summary",auth,requireAdmin,asyncRoute(async(req,res)=>{
 const r=await pool.query("SELECT COUNT(*) FILTER(WHERE role='member')::int AS members,COUNT(*) FILTER(WHERE role IN ('staff','management','admin'))::int AS employees,COUNT(*) FILTER(WHERE role='member' AND id IN(SELECT user_id FROM memberships WHERE status='active' AND starts_on<=CURRENT_DATE AND ends_on>=CURRENT_DATE))::int AS active_members FROM users WHERE is_active=TRUE");
 res.json(r.rows[0]);
}));
app.use(express.static(path.join(__dirname,"public"),{extensions:["html"],setHeaders:(res,filePath)=>{if(filePath.endsWith(".html")){res.setHeader("Cache-Control","no-store, no-cache, must-revalidate, proxy-revalidate");res.setHeader("Pragma","no-cache");res.setHeader("Expires","0");}}}));
app.get("/portal",(req,res)=>{res.setHeader("Cache-Control","no-store, no-cache, must-revalidate, proxy-revalidate");res.setHeader("Pragma","no-cache");res.setHeader("Expires","0");res.sendFile(path.join(__dirname,"public","portal.html"))});
app.get("/kontakty",(req,res)=>res.sendFile(path.join(__dirname,"public","kontakty.html")));
app.get("/o-kancelari",(req,res)=>res.sendFile(path.join(__dirname,"public","o-kancelari.html")));
app.use((err,req,res,next)=>{console.error("[SERVER ERROR]",err);if(req.path==="/api/login"&&req.is("application/x-www-form-urlencoded"))return res.redirect(303,"/portal?login=servererror");res.status(500).json({error:"Něco se pokazilo. Zkus to prosím znovu."})});
(pool?migrate():Promise.resolve()).then(()=>app.listen(PORT,()=>console.log("LA Fitness server listening on "+PORT))).catch(e=>{console.error("Database startup failed:",e);process.exit(1)});
