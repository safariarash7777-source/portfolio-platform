const input=document.querySelector('input'),statusText=document.querySelector('[role=status]');
async function show(){
 const token=input.value.trim();input.value='';
 try{
 const key=await crypto.subtle.importKey('raw',await crypto.subtle.digest('SHA-256',new TextEncoder().encode(token)),'AES-GCM',false,['decrypt']);
 const res=await fetch('./try.bin',{cache:'no-store'});if(!res.ok) throw Error();
 const bytes=new Uint8Array(await res.arrayBuffer());
 const content=await crypto.subtle.decrypt({name:'AES-GCM',iv:bytes.slice(0,12)},key,bytes.slice(12));
 const html=new TextDecoder().decode(content);
 const frame=document.createElement('iframe');frame.title='ثبت دارایی آزمایشی';frame.setAttribute('sandbox','allow-scripts');frame.allowFullscreen=true;frame.srcdoc=html;
 document.body.replaceChildren(frame);
 }catch{statusText.textContent='نسخهٔ آزمایشی باز نشد. کد بازبینی و اتصال را بررسی کنید.'}
}
document.querySelector('button').onclick=show;
input.onkeydown=e=>{if(e.key==='Enter')show()};
