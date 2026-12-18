function membershipStatusInfo(m){
 const dateOnly=value=>{const v=String(value??"").trim();const iso=v.match(/^(\d{4}-\d{2}-\d{2})/);if(iso)return iso[1];const d=new Date(v);if(Number.isNaN(d.getTime()))return "";return d.getFullYear()+"-"+String(d.getMonth()+1).padStart(2,"0")+"-"+String(d.getDate()).padStart(2,"0")};
 const now=new Date(),today=now.getFullYear()+"-"+String(now.getMonth()+1).padStart(2,"0")+"-"+String(now.getDate()).padStart(2,"0");
 const start=dateOnly(m.starts_on),end=dateOnly(m.ends_on),status=String(m.membership_status||"").trim().toLowerCase();
 const active=status==="active"&&Boolean(start)&&Boolean(end)&&start<=today&&end>=today;
 const ever=Number(m.memberships_issued||0)>0||Boolean(m.plan_name);
 return {active,ever,start,end,status,state:active?"active":ever?"inactive":"never",label:active?"Aktivní permice":ever?(status==="active"&&end&&end<today?"Propadlá permice":"Neaktivní permice"):"Bez permice"};
}
const $=s=>document.querySelector(s);const $$=s=>[...document.querySelectorAll(s)];let currentUser=null,selectedMember=null;function showMessage(target,text,error=false){const el=$(target);el.textContent=text;el.classList.toggle("error",error)}async function api(url,options={}){const r=await fetch(url,{credentials:"same-origin",headers:{"Content-Type":"application/json",...(options.headers||{})},...options});const data=await r.json().catch(()=>({}));if(!r.ok)throw new Error(data.error||"Požadavek se nepodařilo dokončit.");return data}function formData(form){return Object.fromEntries(new FormData(form).entries())}function switchTab(tab){$$(".tab").forEach(b=>b.classList.toggle("active",b.dataset.tab===tab));$("#loginForm").classList.toggle("hidden",tab!=="login");$("#registerForm").classList.toggle("hidden",tab!=="register");showMessage("#authMessage","")}$$(".tab").forEach(b=>b.addEventListener("click",()=>switchTab(b.dataset.tab)));function hideViews(){$("#authView").classList.add("hidden");$("#memberView").classList.add("hidden");$("#staffView").classList.add("hidden");$(".portal-heading").classList.add("hidden");$(".header-logout").classList.add("hidden")}function memberDashboard(data){
 hideViews();setProfilePhoto(data.user.profileImage,data.user.fullName);$(".header-logout").classList.remove("hidden");$("#memberView").classList.remove("hidden");
 $("#memberName").textContent=data.user.fullName.split(" ")[0];$("#memberEmail").textContent=data.user.email;$("#memberPhone").textContent=data.user.phone||"Telefon nebyl vyplněn";
 const card=$("#membershipCard"),m=data.membership,number=data.cardNumber||"—";
 const today=new Date().toISOString().slice(0,10),active=m&&m.status==="active"&&String(m.starts_on).slice(0,10)<=today&&String(m.ends_on).slice(0,10)>=today;
 card.innerHTML=`<div class="card-top"><img src="/assets/la-fitness-logo.svg" alt="LA Fitness"><span>DIGITÁLNÍ ČLENSKÁ KARTA</span></div><div class="card-state">${active?"● AKTIVNÍ ČLENSTVÍ":"BEZ AKTIVNÍ PERMICE"}</div><h3>${active?escapeHtml(m.plan_name):(m?"Členství není aktivní":"Členství zatím není aktivní")}</h3><p>${active?"Platnost: "+formatDate(m.starts_on)+" – "+formatDate(m.ends_on):"Tvůj účet je připravený. Pro získání vstupu navštiv recepci LA Fitness, kde ti zaměstnanec vystaví permici."}</p><div class="card-barcode-band"><svg id="memberBarcode" aria-label="Čárový kód členské karty"></svg><strong>${escapeHtml(number)}</strong></div><div class="card-bottom"><span>LA FITNESS</span><span>${active?"AKTIVNÍ ČLEN":"REGISTROVANÝ ČLEN"}</span></div>`;
 if(window.JsBarcode&&/^\\d{9}$/.test(number)){try{JsBarcode("#memberBarcode",number,{format:"CODE128",displayValue:false,margin:12,height:64,width:2.1,background:"transparent",lineColor:"#ffffff"});}catch(err){console.error("Barcode render failed",err)}}
 const st=data.stats||{};$("#memberStats").innerHTML=[[st.memberships_issued||0,"Vystavené permice"],[st.visits||0,"Zaznamenané vstupy"],[Number(st.total_spent||0).toLocaleString("cs-CZ")+" $","Útrata celkem"]].map(([v,l])=>`<div class="summary-item"><strong>${escapeHtml(v)}</strong><span>${l}</span></div>`).join("");
 const methodLabels={invoice:"Faktura",cash:"Hotově",card:"Platební karta",transfer:"Bankovní převod",other:"Jiný způsob"};
 const method=m?.payment_method||data.transactions?.[0]?.payment_method||"";
 $("#memberPaymentMethod").textContent=methodLabels[method]||"ZATÍM NEZADÁNO";
 $("#memberPaymentStatus").textContent=m?(m.payment_status==="paid"?"ZAPLACENO":m.payment_status==="pending"?"ČEKÁ NA ÚHRADU":"PLATBA ZAŘAZENA"):data.transactions?.length?"POSLEDNÍ PLATBA EVIDOVÁNA":"ZATÍM BEZ PLATEB";
 $("#memberPaymentNote").textContent=m?"Způsob úhrady aktuálního nebo posledního členství.":"Způsob úhrady posledního zaznamenaného nákupu.";
 $("#memberRenewText").textContent=active?"Tvé členství je aktivní do "+formatDate(m.ends_on)+". Můžeš si včas zajistit jeho pokračování.":"Nemáš platné členství nebo se jeho platnost blíží ke konci?";
 $("#memberRenewInfo").onclick=()=>$("#memberRenewNote").classList.toggle("hidden");
 const tx=data.transactions||[],memberships=data.memberships||[],visits=data.visits||[];
 const money=v=>Number(v||0).toLocaleString("cs-CZ")+" $";
 const date=v=>v?formatDate(String(v).slice(0,10)): "—";
 const methodName=v=>methodLabels[v]||"Neuvedeno";
 const empty="<p class='form-note'>Zatím zde nejsou žádné záznamy.</p>";
 const renderTab=tab=>{
  $$(".member-history-tabs button").forEach(b=>b.classList.toggle("active",b.dataset.memberTab===tab));
  const box=$("#memberHistoryContent");
  if(tab==="payments"){
   box.innerHTML=tx.length?`<div class="member-data-table"><div class="member-data-head"><span>Popis</span><span>Částka</span><span>Datum</span><span>Stav</span></div>${tx.map(t=>`<div class="member-data-row"><span><strong>${escapeHtml(t.description)}</strong><small>${methodName(t.payment_method)}</small></span><strong>${money(t.amount)}</strong><span>${date(t.created_at)}</span><span class="member-state-pill is-paid">Zaúčtováno</span></div>`).join("")}</div>`:empty;
  }else if(tab==="invoices"){
   box.innerHTML=tx.length?`<div class="member-data-table"><div class="member-data-head"><span>Nákup / služba</span><span>Částka</span><span>Datum</span><span>Úhrada</span></div>${tx.map(t=>`<div class="member-data-row"><span><strong>${escapeHtml(t.description)}</strong><small>Doklad č. ${escapeHtml(t.id)}</small></span><strong>${money(t.amount)}</strong><span>${date(t.created_at)}</span><span>${methodName(t.payment_method)}</span></div>`).join("")}</div><p class="form-note">Přehled evidovaných nákupů a plateb. Samostatné soubory faktur zatím portál neeviduje.</p>`:empty;
  }else if(tab==="contracts"){
   box.innerHTML=memberships.length?`<div class="member-data-table"><div class="member-data-head"><span>Členství / permice</span><span>Částka</span><span>Platnost</span><span>Stav</span></div>${memberships.map(x=>{const st=String(x.starts_on).slice(0,10),en=String(x.ends_on).slice(0,10),valid=x.status==="active"&&st<=today&&en>=today;const label=valid?"Aktivní":x.status==="cancelled"?"Zrušená":x.status==="active"&&en<today?"Propadlá":x.status==="active"&&st>today?"Budoucí":"Neaktivní";return `<div class="member-data-row"><span><strong>${escapeHtml(x.plan_name)}</strong><small>Permice č. ${escapeHtml(x.member_number||x.id)}</small></span><strong>${money(x.payment_amount)}</strong><span>${date(x.starts_on)} – ${date(x.ends_on)}</span><span class="member-state-pill ${valid?"is-paid":"is-muted"}">${label}</span></div>`}).join("")}</div>`:empty;
  }else{
   box.innerHTML=visits.length?`<div class="member-data-table"><div class="member-data-head"><span>Vstup</span><span>Datum a čas</span><span></span><span>Stav</span></div>${visits.map(v=>`<div class="member-data-row"><span><strong>Vstup do LA Fitness</strong></span><span>${new Date(v.created_at).toLocaleString("cs-CZ")}</span><span>—</span><span class="member-state-pill is-paid">Zaznamenáno</span></div>`).join("")}</div>`:empty;
  }
 };
 $$(".member-history-tabs button").forEach(b=>b.onclick=()=>renderTab(b.dataset.memberTab));
 renderTab("payments");
}
function formatDate(v){return new Date(v+"T00:00:00").toLocaleDateString("cs-CZ")}function escapeHtml(v){return String(v??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]))}let foundMembers=[];
function discountLabels(ids,manual=[]){const r=Array.isArray(ids)?ids:[],m=Array.isArray(manual)?manual:[],a=[];if(r.includes("1582461304030109724")||m.includes("discount10"))a.push("10% sleva");if(r.includes("1582804239212879912")||m.includes("discount25"))a.push("25% sleva");if(r.includes("1582804280715518133")||m.includes("discount50"))a.push("50% sleva");if(r.includes("1582804322041725090")||m.includes("free_entry"))a.push("1× bezplatný vstup");if(r.includes("1582868070345740430")||m.includes("law_enforcement"))a.push("LAW Enforcement · 25% na vše");return [...new Set(a)]}
async function loadMemberHistory(id){
 const box=$("#memberMembershipHistory");box.textContent="Načítám historii permic…";
 const d=await api("/api/staff/members/"+id+"/memberships");
 box.innerHTML=d.memberships.length?d.memberships.map(m=>{
  const start=String(m.starts_on||"").slice(0,10),end=String(m.ends_on||"").slice(0,10),today=new Date().toISOString().slice(0,10);
  const isCurrent=m.status==="active"&&start<=today&&end>=today;
  const status=isCurrent?"Aktivní":m.status==="cancelled"?"Předčasně zrušená":m.status==="active"&&end<today?"Propadlá":m.status==="active"&&start>today?"Budoucí":"Neaktivní";
  return "<article class='membership-history-item'><div class='membership-history-copy'><strong>"+escapeHtml(m.plan_name)+"</strong><small>"+escapeHtml(start)+" – "+escapeHtml(end)+" · "+status+" · "+Number(m.payment_amount||0).toLocaleString("cs-CZ")+" $</small></div>"+(m.status==="active"&&end>=today?"<button type='button' class='cancel-membership-btn' data-cancel-membership='"+m.id+"' data-member-id='"+id+"'>Zrušit permici</button>":"")+"</article>";
 }).join(""):"Zatím nebyla vystavena žádná permice.";
}
$("#memberMembershipHistory").addEventListener("click",async event=>{
 const button=event.target.closest("[data-cancel-membership]");if(!button)return;
 const memberId=button.dataset.memberId,membershipId=button.dataset.cancelMembership;
 if(!confirm("Opravdu předčasně zrušit tuto permici? Člen ji už nebude moci použít pro vstup."))return;
 button.disabled=true;
 try{const result=await api("/api/staff/members/"+memberId+"/memberships/"+membershipId+"/cancel",{method:"POST"});showMessage("#globalMessage",result.message);await loadMemberHistory(memberId);await loadMembers();const member=foundMembers.find(x=>String(x.id)===String(memberId));if(member)renderMemberDetail(member)}
 catch(err){showMessage("#globalMessage",err.message,true);button.disabled=false}
});

const benefitOptions=[["discount10","10% sleva"],["discount25","25% sleva"],["discount50","50% sleva"],["free_entry","1 bezplatný vstup"],["law_enforcement","LAW Enforcement · 25% na vše"]];
function renderBenefitEditor(m){const box=$("#memberBenefitOptions");box.innerHTML=benefitOptions.map(([id,label])=>"<label class='benefit-option'><input type='checkbox' value='"+id+"' "+((m.manual_benefits||[]).includes(id)?"checked":"")+"><span>"+label+"</span></label>").join("");box.dataset.memberId=m.id;}
$("#saveMemberBenefits").addEventListener("click",async()=>{const box=$("#memberBenefitOptions"),id=box.dataset.memberId,benefits=[...box.querySelectorAll("input:checked")].map(x=>x.value),button=$("#saveMemberBenefits");button.disabled=true;try{const r=await api("/api/staff/members/"+id+"/benefits",{method:"PUT",body:JSON.stringify({benefits})});showMessage("#globalMessage",r.message);const m=foundMembers.find(x=>String(x.id)===String(id));if(m){m.manual_benefits=r.benefits;renderMemberDetail(m)}}catch(err){showMessage("#globalMessage",err.message,true)}finally{button.disabled=false}});
function renderMemberDetail(m){
 $("#memberDetailName").textContent=m.full_name;
 $("#memberDetailEmail").textContent=m.email||"—";
 $("#memberDetailPhone").textContent=m.phone||"Telefon nebyl vyplněn";
 $("#memberDetailCard").textContent=m.card_number||"—";
 $("#memberDetailStatus").textContent="Účet je deaktivovaný";
 $("#memberDetailStatus").className="account-inactive";
 $("#memberDetailStatus").classList.toggle("hidden",Boolean(m.is_active));
 const membershipInfo=membershipStatusInfo(m),membershipStart=membershipInfo.start,membershipEnd=membershipInfo.end,membershipStatus=membershipInfo.status,membershipActive=membershipInfo.active;
 const membershipState=membershipActive?"Aktivní permice":m.plan_name?(membershipStatus==="active"&&membershipEnd<today?"Propadlá permice":"Neaktivní permice"):"Bez permice";
 const membershipBadgeState=membershipActive?"active":(Number(m.memberships_issued||0)>0||Boolean(m.plan_name))?"inactive":"never";
 const membershipBadge=$("#memberDetailMembershipBadge");membershipBadge.textContent=membershipBadgeState==="active"?"Aktivní permice":membershipBadgeState==="inactive"?"Neaktivní / propadlá permice":"Bez historie permic";membershipBadge.className="member-profile-membership-badge member-profile-membership-"+membershipBadgeState;
 $("#memberDetailMembership").textContent=m.plan_name?m.plan_name+" · "+membershipStart+" – "+membershipEnd+" · "+membershipState:"Bez vystavené permice";
 $("#memberDetailStats").textContent="Vystavené permice: "+(m.memberships_issued||0)+" · Vstupy: "+(m.visits||0)+" · Útrata: "+Number(m.total_spent||0).toLocaleString("cs-CZ")+" $";
 $("#memberAccountToggle").dataset.id=m.id;
 $("#memberAccountToggle").dataset.active=String(m.is_active);
 $("#memberAccountToggle").textContent=m.is_active?"Deaktivovat účet":"Aktivovat účet";
 $("#memberAccountDelete").classList.toggle("hidden",m.is_active||!["management","admin"].includes(currentUser?.role));
 $("#memberAccountDelete").dataset.id=m.id;
 $("#memberDiscounts").textContent=discountLabels(m.discord_role_ids||[],m.manual_benefits||[]).join(" · ")||"Bez aktivních slev";renderBenefitEditor(m);$("#memberDetailPanel").classList.remove("hidden");loadMemberHistory(m.id).catch(err=>showMessage("#globalMessage",err.message,true));
 $("#memberDetailPanel").scrollIntoView({behavior:"smooth",block:"nearest"});
}
async function loadMembers(){
 const q=$("#memberSearch").value.trim(),box=$("#memberResults");
 $("#memberDetailPanel").classList.add("hidden");
 if(q.length<2){foundMembers=[];box.innerHTML="<p class=\"form-note\">Zadej alespoň 2 znaky jména, příjmení, e-mailu nebo telefonního čísla a klikni na Vyhledat.</p>";return}
 box.innerHTML="<p class=\"form-note\">Vyhledávám člena…</p>";
 const data=await api("/api/staff/members?q="+encodeURIComponent(q));
 foundMembers=data.members||[];
 if(!foundMembers.length){box.innerHTML="<p class=\"form-note\">Žádný člen odpovídající zadaným údajům nebyl nalezen.</p>";return}
 box.innerHTML=foundMembers.map(m=>{const today=new Date().toISOString().slice(0,10),active=m.membership_status==="active"&&String(m.starts_on||"").slice(0,10)<=today&&String(m.ends_on||"").slice(0,10)>=today,ever=Number(m.memberships_issued||0)>0||Boolean(m.plan_name),state=active?"active":ever?"inactive":"never",label=active?"Aktivní permice":ever?"Neaktivní / propadlá permice":"Bez historie permic";return "<button type=\"button\" class=\"member-search-result\" data-open-member=\""+m.id+"\"><span class=\"member-result-info\"><strong>"+escapeHtml(m.full_name)+"</strong><span class=\"member-result-membership member-result-"+state+"\">"+label+"</span><small>"+escapeHtml(m.email||"")+" · "+escapeHtml(m.phone||"Telefon neuveden")+"</small></span><span class=\"member-result-arrow\">Otevřít profil ↗</span></button>"}).join("");
}
$("#memberResults").addEventListener("click",event=>{const row=event.target.closest("[data-open-member]");if(!row)return;const member=foundMembers.find(m=>String(m.id)===row.dataset.openMember);if(member)renderMemberDetail(member)});
$("#memberDetailClose").addEventListener("click",()=>$("#memberDetailPanel").classList.add("hidden"));
$("#memberAccountToggle").addEventListener("click",async()=>{const button=$("#memberAccountToggle"),id=button.dataset.id,active=button.dataset.active!=="true",name=$("#memberDetailName").textContent;if(!confirm((active?"Aktivovat":"Deaktivovat")+" účet "+name+"?"))return;button.disabled=true;try{const result=await api("/api/staff/members/"+id+"/status",{method:"PATCH",body:JSON.stringify({isActive:active})});showMessage("#globalMessage",result.message);await loadMembers();const updated=foundMembers.find(m=>String(m.id)===String(id));if(updated)renderMemberDetail(updated)}catch(err){showMessage("#globalMessage",err.message,true)}finally{button.disabled=false}});
$("#memberAccountDelete").addEventListener("click",async()=>{const button=$("#memberAccountDelete"),id=button.dataset.id,name=$("#memberDetailName").textContent;if(!confirm("Opravdu trvale smazat členský účet "+name+"? Smazání nelze vrátit a odstraní se i historie členství."))return;button.disabled=true;try{const result=await api("/api/staff/members/"+id,{method:"DELETE"});showMessage("#globalMessage",result.message);$("#memberDetailPanel").classList.add("hidden");await loadMembers()}catch(err){showMessage("#globalMessage","Účet se nepodařilo smazat: "+err.message,true)}finally{button.disabled=false}});
function switchStaffSection(name){
 $$(".staff-menu-item").forEach(b=>b.classList.toggle("active",b.dataset.staffSection===name));
 $("#staffMembersSection").classList.toggle("hidden",name!=="members");
 $("#cashSection").classList.toggle("hidden",name!=="cash");
 $("#employeeCreate").classList.toggle("hidden",name!=="employees");
}
$("#staffSectionTabs")?.addEventListener("click",e=>{const b=e.target.closest("[data-staff-section]");if(b&&!b.classList.contains("hidden"))switchStaffSection(b.dataset.staffSection)});
function showStaffPage(name){const pages={home:"#staffHome",members:"#staffMembersPage",cash:"#staffCashPage",management:"#staffManagementPage"};Object.entries(pages).forEach(([key,selector])=>$(selector).classList.toggle("hidden",key!==name));$$(".la-nav [data-page]").forEach(button=>button.classList.toggle("active",button.dataset.page===name));if(name==="members")$("#memberDetailPanel").classList.add("hidden");if(name==="cash")loadCashier().catch(err=>showMessage("#globalMessage",err.message,true));}
$(".la-nav").addEventListener("click",event=>{const button=event.target.closest("[data-page]");if(!button||button.classList.contains("hidden"))return;showStaffPage(button.dataset.page);});
$$("[data-open-page]").forEach(button=>button.addEventListener("click",()=>showStaffPage(button.dataset.openPage)));
function updateStaffDate(){const now=new Date();$("#staffDateTime").textContent=now.toLocaleString("cs-CZ",{weekday:"long",day:"numeric",month:"long",year:"numeric",hour:"2-digit",minute:"2-digit"});$("#staffToday").textContent=now.toLocaleDateString("cs-CZ",{weekday:"long",day:"numeric",month:"long",year:"numeric"});}
updateStaffDate();setInterval(updateStaffDate,60000);
async function staffDashboard(data){
 hideViews();$(".header-logout").classList.remove("hidden");$("#staffView").classList.remove("hidden");
 const canManage=["management","admin"].includes(data.user.role);
 $("#staffIdentity").textContent=data.user.fullName+" · "+(data.user.role==="admin"?"Administrátor":data.user.role==="management"?"Management":"Zaměstnanec");
 $("#staffWelcome").textContent="Dobrý den, "+data.user.fullName+"!";
 $("#managementNav").classList.toggle("hidden",!canManage);
 $("#adminSummary").classList.toggle("hidden",data.user.role!=="admin");
 showStaffPage("home");
 $("#memberResults").innerHTML="<p class='form-note'>Zadej alespoň 2 znaky jména, příjmení, e-mailu nebo telefonního čísla a klikni na Vyhledat.</p>";
 if(data.user.role==="admin"){
  try{const summary=await api("/api/admin/summary");$("#adminSummary").innerHTML=[["members","Registrovaní členové"],["active_members","Aktivní permice"],["employees","Zaměstnanci"]].map(([k,l])=>`<div class="summary-item"><strong>${summary[k]}</strong><span>${l}</span></div>`).join("")}catch(err){showMessage("#globalMessage","Nepodařilo se načíst souhrn: "+err.message,true)}
 }
 if(canManage){
  document.querySelectorAll('#employeeForm select[name="role"],#employeeEditForm select[name="role"]').forEach(select=>{const option=select.querySelector('option[value="admin"]');if(option)option.hidden=data.user.role!=="admin";});
  try{await loadEmployees()}catch(err){showMessage("#globalMessage","Nepodařilo se načíst správu zaměstnanců: "+err.message,true)}
 }
}
let profileImageDraft=null,linkedAppAvatarUrl=null;
const discordResult=new URLSearchParams(location.search).get("discord");if(discordResult){history.replaceState(null,"",location.pathname);setTimeout(()=>{if($("#profileModal"))$("#profileModal").classList.remove("hidden");loadDiscordLink();showMessage("#discordMessage",discordResult==="linked"?"Aplikace byla úspěšně připojena.":"Propojení Discordu se nepodařilo. Zkus to znovu.",discordResult!=="linked")},500)}
function initials(name){return String(name||"U").trim().split(/\s+/).slice(0,2).map(x=>x[0]||"").join("").toUpperCase()||"U"}
function setProfilePhoto(image,name){const header=$("#headerProfileImage"),headerInitials=$("#headerProfileInitials"),preview=$("#profilePhotoPreview"),previewInitials=$("#profilePhotoInitials");const letters=initials(name);header.src=image||"";header.classList.toggle("has-image",!!image);headerInitials.textContent=letters;headerInitials.classList.toggle("hidden",!!image);preview.style.backgroundImage=image?("url("+JSON.stringify(image)+")"):"none";previewInitials.textContent=letters;previewInitials.classList.toggle("hidden",!!image)}
function openProfile(){const user=currentUser||{};$("#profilePasswordPanel").classList.add("hidden");$("#profilePasswordToggle").textContent="Změnit heslo";$("#profilePasswordForm").reset();loadDiscordLink();profileImageDraft=user.profileImage||null;const form=$("#profileForm");for(const key of ["fullName","email","phone","birthDate","gender","taxId","street","houseNumber","postalCode","city"])form.elements[key].value=user[key]||"";form.elements.privacyConsent.checked=Boolean(user.privacyConsentAt);form.elements.privacyConsent.disabled=Boolean(user.privacyConsentAt);form.elements.privacyConsent.required=!user.privacyConsentAt;form.elements.marketingConsent.checked=Boolean(user.marketingConsent);$("#privacyConsentInfo").textContent=user.privacyConsentAt?"Souhlas se zpracováním osobních údajů byl udělen a je evidován.":"Pro uložení profilu potvrď seznámení se zásadami ochrany osobních údajů.";$("#profilePhotoInput").value="";setProfilePhoto(profileImageDraft,user.fullName);$("#profileMessage").textContent="";$("#profileMessage").classList.remove("error");$("#profileModal").classList.remove("hidden")}
function closeProfile(){$("#profileModal").classList.add("hidden")}
$("#profileOpen").addEventListener("click",openProfile);$("#profileClose").addEventListener("click",closeProfile);$("#profileModal").addEventListener("click",e=>{if(e.target===$("#profileModal"))closeProfile()});
$("#profilePhotoInput").addEventListener("change",()=>{const file=$("#profilePhotoInput").files[0];if(!file)return;if(!["image/png","image/jpeg","image/webp"].includes(file.type)||file.size>1300000){showMessage("#profileMessage","Vyber PNG, JPG nebo WEBP do 1,3 MB.",true);$("#profilePhotoInput").value="";return}const reader=new FileReader();reader.onload=()=>{profileImageDraft=String(reader.result);setProfilePhoto(profileImageDraft,$("#profileForm").elements.fullName.value)};reader.onerror=()=>showMessage("#profileMessage","Fotku se nepodařilo načíst.",true);reader.readAsDataURL(file)});

$("#profilePhotoRemove").addEventListener("click",()=>{profileImageDraft=null;$("#profilePhotoInput").value="";setProfilePhoto(null,$("#profileForm").elements.fullName.value)});
$("#profileForm").addEventListener("submit",async e=>{e.preventDefault();const button=e.submitter;button.disabled=true;try{const d=formData(e.target);d.profileImage=profileImageDraft;d.privacyConsent=e.target.elements.privacyConsent.checked;d.marketingConsent=e.target.elements.marketingConsent.checked;const result=await api("/api/me/profile",{method:"PATCH",body:JSON.stringify(d)});currentUser=result.user;setProfilePhoto(currentUser.profileImage,currentUser.fullName);$("#staffIdentity").textContent=currentUser.fullName+" · "+(currentUser.role==="admin"?"Administrátor":currentUser.role==="management"?"Management":"Zaměstnanec");$("#staffWelcome").textContent="Dobrý den, "+currentUser.fullName+"!";$("#memberName").textContent=currentUser.fullName.split(" ")[0];$("#memberEmail").textContent=currentUser.email;$("#memberPhone").textContent=currentUser.phone||"Telefon nebyl vyplněn";showMessage("#profileMessage",result.message);setTimeout(closeProfile,700)}catch(err){showMessage("#profileMessage",err.message,true)}finally{button.disabled=false}});

$("#profilePasswordToggle").addEventListener("click",()=>{const panel=$("#profilePasswordPanel"),opening=panel.classList.contains("hidden");panel.classList.toggle("hidden",!opening);$("#profilePasswordToggle").textContent=opening?"Zavřít změnu hesla":"Změnit heslo";if(!opening)$("#profilePasswordForm").reset()});
$("#profilePasswordForm").addEventListener("submit",async e=>{e.preventDefault();const form=e.currentTarget,button=form.querySelector('button[type="submit"]'),data=formData(form);if(data.newPassword!==data.confirmPassword){showMessage("#profilePasswordMessage","Nová hesla se neshodují.",true);return}button.disabled=true;try{const result=await api("/api/me/password",{method:"PATCH",body:JSON.stringify(data)});form.reset();showMessage("#profilePasswordMessage",result.message)}catch(err){showMessage("#profilePasswordMessage",err.message,true)}finally{button.disabled=false}});
document.querySelectorAll("[data-password-toggle]").forEach(button=>button.addEventListener("click",()=>{const field=document.getElementById(button.dataset.passwordToggle);if(!field)return;const visible=field.type==="password";field.type=visible?"text":"password";button.setAttribute("aria-label",visible?"Skrýt heslo":"Zobrazit heslo");button.setAttribute("title",visible?"Skrýt heslo":"Zobrazit heslo");button.setAttribute("aria-pressed",String(visible));button.innerHTML=visible?'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 3l18 18"/><path d="M10.6 10.6a2 2 0 0 0 2.8 2.8"/><path d="M9.9 5.2A10.8 10.8 0 0 1 12 5c6.4 0 10 7 10 7a17 17 0 0 1-3.1 3.8M6.2 6.2C3.5 8 2 12 2 12s3.6 7 10 7a10.7 10.7 0 0 0 4-.8"/></svg>':'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/></svg>'}));
async function loadDiscordLink(){
 try{
  const d=await api("/api/me/discord");
  if(d.linked&&d.profileImage&&!currentUser?.profileImage){currentUser.profileImage=d.profileImage;profileImageDraft=d.profileImage;setProfilePhoto(d.profileImage,currentUser.fullName||"");}
  const status=$("#discordStatus"),details=$("#discordAccountDetails"),roles=$("#discordRoleList"),connect=$("#discordConnect"),disconnect=$("#discordDisconnect");
  if(!d.linked){status.textContent="Nepřipojeno";details.innerHTML="<p class='form-note'>Připoj externí aplikaci ke svému účtu.</p>";roles.classList.add("hidden");connect.classList.remove("hidden");disconnect.classList.add("hidden");return}
  status.textContent=d.guildMember?"Připojeno · člen ověřen":"Připojeno · členství neověřeno";
  const avatar=d.avatarUrl?"<img src='"+escapeHtml(d.avatarUrl)+"' alt=''>":"<span class='discord-avatar-fallback'>A</span>";
  details.innerHTML="<div class='discord-linked-user'>"+avatar+"<div><strong>"+escapeHtml(d.globalName||d.username)+"</strong><small>@"+escapeHtml(d.username)+"</small></div></div><p class='form-note'>"+(d.guildMember?"Členství v LA Fitness bylo ověřeno.":"Aplikace je připojená, ale členství v LA Fitness nebylo ověřeno.")+"</p>";
  roles.innerHTML=d.guildMember&&d.roleNames&&d.roleNames.length?"<strong>Ověřené role</strong><div>"+d.roleNames.map(x=>"<code>"+escapeHtml(x)+"</code>").join("")+"</div>":"<p class='form-note'>Žádné přiřazené role.</p>";
  roles.classList.remove("hidden");connect.classList.add("hidden");disconnect.classList.remove("hidden");
 }catch(err){showMessage("#discordMessage",err.message,true)}
}
$("#discordConnect").addEventListener("click",()=>{window.location.href="/api/auth/discord/start"});
$("#discordDisconnect").addEventListener("click",async()=>{const b=$("#discordDisconnect");b.disabled=true;try{const d=await api("/api/me/discord",{method:"DELETE"});showMessage("#discordMessage",d.message);await loadDiscordLink()}catch(err){showMessage("#discordMessage",err.message,true)}finally{b.disabled=false}});
async function enter(data){currentUser=data.user;if(data.user.role==="member"){const me=await api("/api/me");memberDashboard(me)}else await staffDashboard(data)}async function restore(){hideViews();try{const data=await api("/api/me");await enter(data)}catch{hideViews();$(".portal-heading").classList.remove("hidden");$("#authView").classList.remove("hidden")}}$("#backToLogin").addEventListener("click",()=>{ $("#deactivatedNotice").classList.add("hidden");$("#authView").classList.remove("deactivated-mode");$(".portal-shell").classList.remove("deactivated-session");$(".portal-heading").classList.remove("hidden");$("#authView .tab-row").classList.remove("hidden");$("#loginForm").classList.remove("hidden");$("#authMessage").classList.remove("hidden");$("#authMessage").textContent="";$("#loginForm").reset();switchTab("login")});$("#loginForm").addEventListener("submit",async e=>{e.preventDefault();const button=e.submitter||$("#loginForm button[type=submit]");button.disabled=true;button.textContent="Přihlašuji…";try{const d=await api("/api/login",{method:"POST",body:JSON.stringify(formData(e.target))});if(d.accountDeactivated){showMessage("#authMessage",d.message,true);return}await enter(d); }catch(err){showMessage("#authMessage",err.message,true)}finally{button.disabled=false;button.innerHTML='Přihlásit se <span>↗</span>'}});
$("#registerForm").addEventListener("submit",async e=>{e.preventDefault();try{const d=await api("/api/register",{method:"POST",body:JSON.stringify(formData(e.target))});showMessage("#authMessage",d.message);e.target.reset();switchTab("login")}catch(err){showMessage("#authMessage",err.message,true)}});$$(".logout-btn").forEach(b=>b.addEventListener("click",async()=>{try{await api("/api/logout",{method:"POST"})}catch{}location.reload()}));$("#searchMembers").addEventListener("click",()=>loadMembers().catch(e=>showMessage("#globalMessage",e.message,true)));$("#memberSearch").addEventListener("keydown",e=>{if(e.key==="Enter")loadMembers().catch(err=>showMessage("#globalMessage",err.message,true))});function employeeEmailFromName(name){const parts=String(name||"").normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);if(parts.length<2)return "";return parts[0]+"."+parts.slice(1).join(".")+"@lafitness.ls"}
function generateEmployeePassword(){const alphabet="ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%&*";const bytes=new Uint32Array(18);crypto.getRandomValues(bytes);let value="";for(let i=0;i<bytes.length;i++)value+=alphabet[bytes[i]%alphabet.length];return value+"aA7!"}
$("#employeeForm [name=fullName]").addEventListener("input",e=>{$("#generatedEmployeeEmail").textContent=employeeEmailFromName(e.target.value)||"Zobrazí se po zadání jména a příjmení";});
$("#employeeForm").addEventListener("submit",async e=>{e.preventDefault();const data=formData(e.target);data.email=employeeEmailFromName(data.fullName);if(!data.email){showMessage("#globalMessage","Zadej jméno i příjmení zaměstnance.",true);return}try{const result=await api("/api/admin/employees",{method:"POST",body:JSON.stringify(data)});showMessage("#globalMessage","Účet vytvořen. Firemní e-mail: "+result.user.email+" · Dočasné heslo: "+result.temporaryPassword+" — ulož si ho, později se znovu nezobrazí.");e.target.reset();$("#generatedEmployeeEmail").textContent="Zobrazí se po zadání jména a příjmení";await loadEmployees()}catch(err){showMessage("#globalMessage",err.message,true)}});
async function loadEmployees(){
 const data=await api("/api/admin/employees");
 const box=$("#employeeResults");
 const count=$("#employeeCount");
 const query=($("#employeeSearch")?.value||"").trim().toLocaleLowerCase("cs-CZ");
 const employees=data.employees||[];
 count.textContent=employees.length+" účtů";
 const filtered=employees.filter(x=>(x.full_name+" "+x.email).toLocaleLowerCase("cs-CZ").includes(query));
 if(!filtered.length){
  box.innerHTML="<p class='form-note'>"+(employees.length?"Žádné účty neodpovídají hledání.":"Zatím nebyl vytvořen žádný zaměstnanecký účet.")+"</p>";
  return;
 }
 box.innerHTML=filtered.map(x=>`<article class="employee-row">
  <div class="employee-avatar">${escapeHtml((x.full_name||"?").trim().charAt(0).toUpperCase())}</div>
  <div class="employee-main"><strong>${escapeHtml(x.full_name)}</strong><small>${escapeHtml(x.email)}${x.phone?" · "+escapeHtml(x.phone):""}</small></div>
  <span class="employee-role ${x.role==="admin"?"is-admin":x.role==="management"?"is-management":"is-staff"}">${x.role==="admin"?"Administrátor":x.role==="management"?"Management":"Zaměstnanec"}</span>
  <span class="employee-status ${x.is_active?"is-active":"is-inactive"}">${x.is_active?"Aktivní":"Deaktivovaný"}</span>
  <button type="button" class="employee-edit-btn" data-edit-employee="${x.id}">Upravit</button>
  ${!x.is_active?'<button type="button" class="employee-delete-btn" data-delete-employee="'+x.id+'">Smazat účet</button>':""}
 </article>`).join("");
 box.querySelectorAll("[data-edit-employee]").forEach(b=>b.addEventListener("click",()=>openEmployeeEdit(employees.find(x=>Number(x.id)===Number(b.dataset.editEmployee)))));
 box.querySelectorAll("[data-delete-employee]").forEach(b=>b.addEventListener("click",async()=>{
  const employee=employees.find(x=>Number(x.id)===Number(b.dataset.deleteEmployee));
  if(!employee||employee.is_active)return;
  if(!confirm("Opravdu trvale smazat deaktivovaný účet "+employee.full_name+"? Tuto akci nelze vrátit."))return;
  b.disabled=true;
  try{const result=await api("/api/admin/employees/"+employee.id,{method:"DELETE"});showMessage("#globalMessage",result.message);await loadEmployees()}
  catch(err){showMessage("#globalMessage",err.message,true);b.disabled=false}
 }));
}
function openEmployeeEdit(x){
 if(!x)return;
 const f=$("#employeeEditForm");
 f.elements.id.value=x.id;
 f.elements.fullName.value=x.full_name||"";
 f.elements.email.value=x.email||"";
 f.elements.phone.value=x.phone||"";
 f.elements.password.value="";
 f.elements.role.value=x.role;
 f.elements.isActive.value=String(x.is_active);
 $("#employeeEditPanel").classList.remove("hidden");
 $("#employeeEditPanel").scrollIntoView({behavior:"smooth",block:"start"});
}
$("#resetEmployeePassword").addEventListener("click",async()=>{const id=$("#employeeEditForm").elements.id.value;if(!id)return;const b=$("#resetEmployeePassword");b.disabled=true;try{const result=await api("/api/admin/employees/"+id+"/reset-password",{method:"POST",body:"{}"});$("#employeeResetPassword").textContent=result.temporaryPassword;$("#employeeEditForm").elements.password.value=result.temporaryPassword;showMessage("#globalMessage",result.message+" Heslo: "+result.temporaryPassword)}catch(err){showMessage("#globalMessage",err.message,true)}finally{b.disabled=false}});
$("#employeeEditForm").addEventListener("submit",async e=>{
 e.preventDefault();
 const d=formData(e.target);
 const id=d.id;
 delete d.id;
 d.isActive=d.isActive==="true";
 try{
  const r=await api("/api/admin/employees/"+id,{method:"PATCH",body:JSON.stringify(d)});
  showMessage("#globalMessage",r.message);
  $("#employeeEditPanel").classList.add("hidden");
  await loadEmployees();
 }catch(err){showMessage("#globalMessage",err.message,true)}
});
$("#cancelEmployeeEdit").addEventListener("click",()=>$("#employeeEditPanel").classList.add("hidden"));
$("#employeeSearch").addEventListener("input",()=>loadEmployees().catch(err=>showMessage("#globalMessage",err.message,true)));
let cashChosenMember=null,cashCart=[];
const cashMoney=n=>Number(n||0).toLocaleString("en-US",{maximumFractionDigits:2})+" $";
function cashierVoucher(){
 if(!cashChosenMember||!cashCart.length)return null;
 const roles=Array.isArray(cashChosenMember.discord_role_ids)?cashChosenMember.discord_role_ids:[],manual=Array.isArray(cashChosenMember.manual_benefits)?cashChosenMember.manual_benefits:[];
 const law=roles.includes("1582868070345740430")||manual.includes("law_enforcement");
 const free=roles.includes("1582804322041725090")||manual.includes("free_entry");
 const percent=law?25:roles.includes("1582804280715518133")||manual.includes("discount50")?50:roles.includes("1582804239212879912")||manual.includes("discount25")?25:roles.includes("1582461304030109724")||manual.includes("discount10")?10:0;
 const eligible=cashCart.filter(p=>law||p.category!=="sortiment");
 let discount=eligible.reduce((sum,p)=>sum+p.price,0)*(percent/100),label=law?"Voucher LAW Enforcement":percent?"Voucher "+percent+"% sleva":"";
 if(free){
  const entry=cashCart.find(p=>/vstup|entry/i.test(p.name));
  if(entry&&entry.price>discount){discount=entry.price;label="Voucher FREE vstup";}
 }
 discount=Math.min(discount,cashCart.reduce((sum,p)=>sum+p.price,0));
 return discount>0?{label,discount}:null;
}
function renderCashCart(){
 const items=$("#cashCartItems"),voucher=cashierVoucher(),base=cashCart.reduce((sum,p)=>sum+p.price,0),total=Math.max(0,base-(voucher?.discount||0));
 items.innerHTML=cashCart.length?cashCart.map((p,i)=>`<div class="cash-cart-item"><div><strong>${escapeHtml(p.name)}</strong><small>${cashMoney(p.price)}</small></div><button type="button" data-remove-item="${i}" aria-label="Odebrat položku">×</button></div>`).join("")+(voucher?`<div class="cash-cart-voucher"><div class="cash-voucher-arrow">↳</div><div class="cash-voucher-copy"><strong>${escapeHtml(voucher.label)}</strong><small>Sleva uplatněná na účet zákazníka</small></div><span class="cash-voucher-qty">1 ks</span><strong class="cash-voucher-price">-${cashMoney(voucher.discount)}</strong></div>`:""):'<div class="cash-cart-empty">Zatím nebyla vybrána žádná položka.</div>';
 items.querySelectorAll("[data-remove-item]").forEach(b=>b.addEventListener("click",()=>{cashCart.splice(Number(b.dataset.removeItem),1);renderCashCart()}));
 $("#cashCartCount").textContent=cashCart.length+(voucher?" + 1 voucher":" položek");
 $("#cashCartTotal").textContent=cashMoney(total);
 $("#cashierForm [name=amount]").value=total?total.toFixed(2):"";
 $("#cashierForm [name=description]").value=[...cashCart.map(x=>x.name),...(voucher?[voucher.label]:[])].join(", ");
}
async function loadCashier(){const d=await api("/api/staff/cashier/transactions");$("#cashTodayTotal").textContent=cashMoney(d.todayTotal)}
function cashierBenefitLabels(member){
 const roles=Array.isArray(member?.discord_role_ids)?member.discord_role_ids:[],manual=Array.isArray(member?.manual_benefits)?member.manual_benefits:[],labels=[];
 if(roles.includes("1582461304030109724")||manual.includes("discount10"))labels.push("10% sleva");
 if(roles.includes("1582804239212879912")||manual.includes("discount25"))labels.push("25% sleva");
 if(roles.includes("1582804280715518133")||manual.includes("discount50"))labels.push("50% sleva");
 if(roles.includes("1582804322041725090")||manual.includes("free_entry"))labels.push("1 bezplatný vstup");
 if(roles.includes("1582868070345740430")||manual.includes("law_enforcement"))labels.push("LAW Enforcement · 25% na vše");
 return [...new Set(labels)];
}
async function searchCashMember(autoSelectId=null){const q=$("#cashMemberSearch").value.trim();if(!q){$("#cashMemberResults").innerHTML="<p class='form-note'>Zadej číslo karty, e-mail nebo telefon.</p>";return}try{const d=await api("/api/staff/members?q="+encodeURIComponent(q));const members=d.members||[];$("#cashMemberResults").innerHTML=members.length?members.map(m=>`<button type="button" class="cash-member-result" data-member-id="${m.id}"><strong>${escapeHtml(m.full_name)}</strong><small>${escapeHtml(m.email)} · Karta: ${escapeHtml(m.card_number||"—")} · Telefon: ${escapeHtml(m.phone||"—")}</small></button>`).join(""):"<p class='form-note'>Žádný klient nebyl nalezen.</p>";$("#cashMemberResults").querySelectorAll(".cash-member-result").forEach(btn=>btn.addEventListener("click",()=>{const m=members.find(x=>String(x.id)===btn.dataset.memberId);if(!m)return;cashChosenMember=m;$("#cashierForm [name=memberNumber]").value=m.card_number||m.email;$("#cashSelectedMember").classList.remove("hidden");const membershipInfo=membershipStatusInfo(m),membershipStart=membershipInfo.start,membershipEnd=membershipInfo.end,membershipStatus=membershipInfo.status,membershipActive=membershipInfo.active,hasEverHadMembership=membershipInfo.ever,membershipState=membershipInfo.state,membershipLabel=membershipInfo.active?"Aktivní":hasEverHadMembership?(membershipStatus==="active"&&membershipEnd?"Vypršela":"Neaktivní"):"Zatím bez permice";$("#cashSelectedMember").innerHTML=`<div class="cash-selected-head"><div class="cash-selected-identity"><strong>${escapeHtml(m.full_name)}</strong><small>${escapeHtml(m.email)} · Karta: ${escapeHtml(m.card_number||"—")}</small><div class="cash-member-benefits">${cashierBenefitLabels(m).length?cashierBenefitLabels(m).map(x=>"<span>"+escapeHtml(x)+"</span>").join(""):"<span class=\"no-benefit\">Bez přidělených slev a výhod</span>"}</div></div><button type="button" id="cashClearMember" class="cash-remove-member">Odebrat</button></div><div class="cash-membership-check"><span class="cash-membership-caption">STAV ČLENSTVÍ</span><span class="cash-membership-pill membership-state-${membershipState}">${escapeHtml(membershipLabel)}</span><button type="button" id="cashCheckMembership" class="cash-membership-toggle">Zobrazit detail permice</button></div><div id="cashMembershipDetails" class="cash-membership-details hidden">${m.plan_name?`<div><small>TYP PERMICE</small><strong>${escapeHtml(m.plan_name)}</strong></div><div><small>PLATNOST</small><strong>${escapeHtml(m.starts_on||"—")} – ${escapeHtml(m.ends_on||"—")}</strong></div>`:`<p>Klient zatím nemá vystavenou žádnou permici.</p>`}<div><small>STAV ÚČTU</small><strong>${m.is_active?"Aktivní":"Deaktivovaný"}</strong></div></div>`;$("#cashSelectedMember").classList.remove("membership-state-active","membership-state-inactive","membership-state-never");$("#cashSelectedMember").classList.add("membership-state-"+membershipState);$("#cashMemberResults").innerHTML="";$("#cashCheckMembership").addEventListener("click",()=>{$("#cashMembershipDetails").classList.toggle("hidden");$("#cashCheckMembership").textContent=$("#cashMembershipDetails").classList.contains("hidden")?"Zobrazit detail permice":"Skrýt detail permice"});$("#cashClearMember").addEventListener("click",()=>{cashChosenMember=null;$("#cashierForm [name=memberNumber]").value="";$("#cashSelectedMember").classList.add("hidden")})}));if(autoSelectId){const refreshed=$("#cashMemberResults").querySelector(`[data-member-id="${CSS.escape(String(autoSelectId))}"]`);if(refreshed)refreshed.click()}}catch(err){$("#cashMemberResults").innerHTML=`<p class="message error">${escapeHtml(err.message)}</p>`}}
$("#cashMemberSearchBtn").addEventListener("click",searchCashMember);
$("#cashRefreshBtn").addEventListener("click",async()=>{const btn=$("#cashRefreshBtn");btn.disabled=true;btn.textContent="↻ Obnovuji…";try{await loadCashier();cashChosenMember=null;cashCart=[];renderCashCart();$("#cashMemberSearch").value="";$("#cashMemberResults").innerHTML="";$("#cashSelectedMember").classList.add("hidden");$("#cashierForm [name=memberNumber]").value="";$("#cashAmount").value="";$("#cashMessage").textContent="";showMessage("#cashMessage","Pokladna byla obnovena. Účet i zákazník byly vymazány.")}catch(err){showMessage("#cashMessage",err.message,true)}finally{btn.disabled=false;btn.innerHTML="<span aria-hidden=\"true\">⟳</span> Obnovit"}});$("#cashMemberSearch").addEventListener("keydown",e=>{if(e.key==="Enter"){e.preventDefault();searchCashMember()}});
$$(" .cash-pos-product".trim()).forEach(btn=>btn.addEventListener("click",()=>{cashCart.push({name:btn.dataset.product,price:Number(btn.dataset.price),category:btn.dataset.category||"ostatní"});renderCashCart();btn.classList.add("selected");setTimeout(()=>btn.classList.remove("selected"),220)}));
$$(".cash-category").forEach(btn=>btn.addEventListener("click",()=>{$$(".cash-category").forEach(x=>x.classList.toggle("active",x===btn));const products=$$(".cash-pos-product");let visible=0;products.forEach(p=>{const show=btn.dataset.category==="all"||p.dataset.category===btn.dataset.category;p.classList.toggle("hidden",!show);if(show)visible++});$("#cashEmptyCategory").classList.toggle("hidden",visible>0)}));
$("#cashClearCart").addEventListener("click",()=>{cashCart=[];$("#cashierForm").reset();renderCashCart();showMessage("#cashMessage","Účet byl vymazán.")});
$("#cashierForm").addEventListener("submit",async e=>{e.preventDefault();try{const d=formData(e.target);if(!cashCart.length){showMessage("#cashMessage","Nejprve vyber produkt.",true);return}if(!cashChosenMember){showMessage("#cashMessage","Nejprve vyhledej a vyber klienta.",true);return}const voucher=cashierVoucher();d.description=[...cashCart.map(x=>x.name),...(voucher?[voucher.label]:[])].join(", ");d.items=[...cashCart.map(x=>({name:x.name,price:x.price,category:x.category})),...(voucher?[{name:voucher.label,price:-voucher.discount,category:"voucher"}]:[])];d.amount=Math.max(0,cashCart.reduce((sum,p)=>sum+p.price,0)-(voucher?.discount||0));if(!d.description){showMessage("#cashMessage","Vyber produkt.",true);return}const r=await api("/api/staff/cashier/transactions",{method:"POST",body:JSON.stringify(d)});showMessage("#cashMessage",r.message);const refreshedMemberId=cashChosenMember?.id||null;cashCart=[];cashChosenMember=null;e.target.reset();renderCashCart();await loadCashier();if($("#cashMemberSearch").value.trim())await searchCashMember(refreshedMemberId);else $("#cashSelectedMember").classList.add("hidden")}catch(err){showMessage("#cashMessage",err.message,true)}});
$("#forcePasswordForm").addEventListener("submit",async e=>{e.preventDefault();const d=formData(e.target);if(d.password!==d.confirmPassword){$("#forcePasswordMessage").textContent="Hesla se neshodují.";return}try{const r=await api("/api/me/change-password",{method:"POST",body:JSON.stringify({password:d.password})});$("#forcePasswordMessage").textContent=r.message;$("#forcePasswordView").classList.add("hidden");e.target.reset()}catch(err){$("#forcePasswordMessage").textContent=err.message}});
restore();
