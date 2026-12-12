const input=document.querySelector('input'),statusText=document.querySelector('[role=status]');
async function show(){
 const token=input.value.trim();input.value='';
 try{
 const key=await crypto.subtle.importKey('raw',await crypto.subtle.digest('SHA-256',new TextEncoder().encode(token)),'AES-GCM',false,['decrypt']);
 const res=await fetch('./gallery.bin',{cache:'no-store'});if(!res.ok) throw Error();
 const bytes=new Uint8Array(await res.arrayBuffer());
 const content=await crypto.subtle.decrypt({name:'AES-GCM',iv:bytes.slice(0,12)},key,bytes.slice(12));
 const files=JSON.parse(new TextDecoder().decode(content));
 const decode=s=>Uint8Array.from(atob(s),x=>x.charCodeAt(0));
 let html=new TextDecoder().decode(decode(files['index.html'])).replace("media-src 'self'; img-src 'self'","media-src blob:; img-src blob:");
 for(const name of Object.keys(files)) if(name!=='index.html'){
 const mime=name.endsWith('mp4')?'video/mp4':name.endsWith('jpg')?'image/jpeg':'image/png';
 const url=URL.createObjectURL(new Blob([decode(files[name])],{type:mime}));
 html=html.replaceAll('"'+name+'"','"'+url+'"');
 }
 const frame=document.createElement('iframe');frame.title='فیلم‌های آزمون عضو';frame.setAttribute('sandbox','allow-same-origin');frame.allowFullscreen=true;frame.srcdoc=html;
 document.body.replaceChildren(frame);
 }catch{statusText.textContent='گالری باز نشد. کد بازبینی و اتصال را بررسی کنید.'}
}
document.querySelector('button').onclick=show;
input.onkeydown=e=>{if(e.key==='Enter')show()};
